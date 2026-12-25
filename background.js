import { extFromUrl, isYouTube, fail } from './lib/util.js';
import { applyHeaders } from './lib/net.js';
import { DEFAULTS, getSettings, onSettings } from './lib/settings.js';
import { loadI18n, t } from './lib/i18n.js';
import { autoCheck, noteInstalled } from './lib/update.js';

const FILE_EXT = ['mp4', 'webm', 'mkv', 'mov', 'm4v', 'flv', 'ogv', 'mp3', 'm4a', 'ogg', 'opus', 'aac', 'wav'];
const MAX_ITEMS = 80;
const sentHeaders = new Map();

// Settings are cached here and refreshed whenever the user changes them.
let cfg = DEFAULTS;
getSettings().then((s) => { cfg = s; });
onSettings((s) => { cfg = s; tooSmall.clear(); });

// Storage writes happen one after another so requests arriving together cannot overwrite each other.
let queue = Promise.resolve();
const serial = (fn) => (queue = queue.then(fn).catch((e) => console.warn(e)));

function classify(url, mime) {
  const ext = extFromUrl(url);
  if (mime.startsWith('text/html')) return null;
  if (/mpegurl/.test(mime) || ext === 'm3u8') return 'hls';
  if (/dash\+xml/.test(mime) || ext === 'mpd') return 'dash';
  if (['ts', 'm4s', 'm4f', 'cmfv', 'cmfa'].includes(ext) || /mp2t|iso\.segment/.test(mime)) return null;
  if (/\b(seg|segment|frag|fragment|chunk)[-_]?\d+/i.test(url.split('?')[0])) return null;
  if (/^(video|audio)\//.test(mime)) return 'file';
  if (FILE_EXT.includes(ext) && (!mime || /octet-stream/.test(mime))) return 'file';
  return null;
}

function cleanUrl(url) {
  const u = new URL(url);
  u.hash = '';
  // some sites ask for the file piece by piece; without these parameters the whole file comes back
  if (u.searchParams.has('bytestart')) {
    u.searchParams.delete('bytestart');
    u.searchParams.delete('byteend');
  }
  return u.href;
}

const setBadge = (tabId, text) => {
  if (!cfg.badge && text) return Promise.resolve();
  return chrome.action.setBadgeText({ tabId, text }).catch(() => {});
};

// Direct files below the minimum size (interface sounds and the like); also keeps the page scan from re-adding them.
const tooSmall = new Set();
const removeItem = (tabId, url) => serial(async () => {
  const key = `tab:${tabId}`;
  const list = (await chrome.storage.session.get(key))[key];
  if (list?.some((x) => x.url === url)) await chrome.storage.session.set({ [key]: list.filter((x) => x.url !== url) });
});

function addItem(tabId, item) {
  if (tooSmall.has(item.url)) return Promise.resolve();
  return serial(async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || isYouTube(tab.url || '') || isYouTube(item.url)) return;
    const key = `tab:${tabId}`;
    const list = (await chrome.storage.session.get(key))[key] || [];
    const old = list.find((x) => x.url === item.url);
    if (old) {
      let changed = false;
      if (item.size > (old.size || 0)) { old.size = item.size; changed = true; }
      if (item.headers.origin && !old.headers.origin) { old.headers = item.headers; changed = true; }
      if (!changed) return;
    } else {
      list.push({ ...item, id: crypto.randomUUID(), title: tab.title || '', pageUrl: tab.url || '' });
      if (list.length > MAX_ITEMS) list.shift();
    }
    await chrome.storage.session.set({ [key]: list });
    if (cfg.badge) {
      await chrome.action.setBadgeText({ tabId, text: '↓' });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#1f9d63' });
    }
  });
}

const tabKeys = (tabId) => [`tab:${tabId}`, `drm:${tabId}`, `thumb:${tabId}`];

const clearTab = (tabId) => serial(async () => {
  await chrome.storage.session.remove(tabKeys(tabId));
  await chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
});

const filter = { urls: ['http://*/*', 'https://*/*'], types: ['main_frame', 'sub_frame', 'xmlhttprequest', 'media', 'object', 'other'] };
const own = (d) => d.tabId < 0 || d.initiator?.startsWith('chrome-extension://');

chrome.webRequest.onBeforeRequest.addListener((d) => {
  if (d.type === 'main_frame' && d.tabId >= 0) clearTab(d.tabId);
}, filter);

chrome.webRequest.onSendHeaders.addListener((d) => {
  if (own(d)) return;
  const h = {};
  for (const { name, value } of d.requestHeaders || []) {
    const n = name.toLowerCase();
    if (n === 'referer' || n === 'origin') h[n] = value;
  }
  sentHeaders.set(d.requestId, h);
  if (sentHeaders.size > 500) sentHeaders.delete(sentHeaders.keys().next().value);
}, filter, ['requestHeaders', 'extraHeaders']);

chrome.webRequest.onHeadersReceived.addListener((d) => {
  if (own(d) || d.statusCode < 200 || d.statusCode >= 300) return;
  const head = {};
  for (const { name, value } of d.responseHeaders || []) head[name.toLowerCase()] = value || '';
  const mime = (head['content-type'] || '').split(';')[0].trim().toLowerCase();
  const url = cleanUrl(d.url);
  const kind = classify(url, mime);
  if (!kind) return;
  const total = head['content-range']?.match(/\/(\d+)$/)?.[1];
  const partialUrl = url !== d.url.split('#')[0];
  const size = partialUrl ? 0 : +(total || head['content-length'] || 0);
  if (kind === 'file' && size && size < cfg.minSize * 1e6) {
    tooSmall.add(url);
    if (tooSmall.size > 500) tooSmall.delete(tooSmall.values().next().value);
    removeItem(d.tabId, url);
    return;
  }
  addItem(d.tabId, { url, kind, mime, size: kind === 'file' ? size : 0, headers: sentHeaders.get(d.requestId) || {} });
}, filter, ['responseHeaders']);

chrome.tabs.onRemoved.addListener((tabId) => {
  serial(() => chrome.storage.session.remove(tabKeys(tabId)));
});

/* ---------- download jobs ---------- */

const jobKey = (id) => `job:${id}`;
const getJob = async (id) => (await chrome.storage.session.get(jobKey(id)))[jobKey(id)];
const allJobs = async () => Object.entries(await chrome.storage.session.get(null)).filter(([k]) => k.startsWith('job:')).map(([, v]) => v);
const active = (job) => job.state === 'running' || job.state === 'saving';
const shortName = (job) => (job.name || '').split('/').pop();

function updateJob(id, patch) {
  return serial(async () => {
    const job = await getJob(id);
    if (!job) return;
    const before = job.state;
    Object.assign(job, patch);
    await chrome.storage.session.set({ [jobKey(id)]: job });
    await badge(job);
    if (before !== job.state && (job.state === 'done' || job.state === 'error')) notify(job).catch((e) => console.warn(e));
  });
}

// With the popup closed, progress shows on top of the toolbar icon.
async function badge(job) {
  if (job.tabId == null || !cfg.badge) return;
  let text = '↓';
  if (job.state === 'done') text = '✓';
  else if (job.state === 'error') text = '!';
  else if (job.paused) text = 'II';
  else if (job.live) text = 'REC';
  else if (job.total) text = `${Math.floor((job.done || 0) / job.total * 100)}%`;
  await chrome.action.setBadgeText({ tabId: job.tabId, text }).catch(() => {});
}

async function notify(job) {
  if (!cfg.notify || !chrome.notifications) return;
  await loadI18n();
  const ok = job.state === 'done';
  chrome.notifications.create(job.id, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: t(ok ? 'notify_done' : 'notify_failed'),
    message: ok ? shortName(job) : `${shortName(job)}: ${t(job.error, job.errorParams)}`
  });
}

chrome.notifications?.onClicked.addListener(async (id) => {
  const job = await getJob(id);
  if (job?.downloadId != null) chrome.downloads.show(job.downloadId);
  chrome.notifications.clear(id);
});

// Merging and segmented downloads run in an invisible background document (a pinned tab if the browser has none).
let engineQueue = Promise.resolve();
const engineLock = (fn) => {
  const run = engineQueue.then(fn);
  engineQueue = run.catch(() => {});
  return run;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const engineAlive = async () => {
  try { return (await chrome.runtime.sendMessage({ target: 'engine', type: 'ping' }))?.alive === true; }
  catch { return false; }
};

async function ensureEngine() {
  if (await engineAlive()) return;
  let created = false;
  if (chrome.offscreen) {
    try {
      await chrome.offscreen.createDocument({ url: 'engine.html', reasons: ['BLOBS', 'WORKERS'], justification: 'Download video segments and merge them into one file' });
      created = true;
    } catch (e) { console.warn(e); }
  }
  if (!created) {
    const tab = await chrome.tabs.create({ url: 'engine.html', active: false, pinned: true });
    await chrome.storage.session.set({ engineTab: tab.id });
  }
  for (let i = 0; i < 60; i++) {
    if (await engineAlive()) return;
    await wait(100);
  }
  throw fail('err_engineStart');
}

function runInEngine(job) {
  return engineLock(async () => {
    await ensureEngine();
    await chrome.runtime.sendMessage({ target: 'engine', type: 'run', job });
  }).catch((e) => updateJob(job.id, { state: 'error', error: e.message, errorParams: e.params }));
}

function closeEngineTab() {
  return engineLock(async () => {
    const { engineTab } = await chrome.storage.session.get('engineTab');
    if (engineTab == null || (await allJobs()).some((j) => j.via === 'engine' && active(j))) return;
    await chrome.storage.session.remove('engineTab');
    await chrome.tabs.remove(engineTab).catch(() => {});
  });
}

async function failOrphans(error) {
  for (const job of await allJobs()) {
    if (job.via === 'engine' && active(job)) await updateJob(job.id, { state: 'error', error });
  }
}

async function start(request) {
  const job = { ...request, id: crypto.randomUUID(), state: 'running', via: request.kind === 'file' ? 'browser' : 'engine', done: 0, total: 0, bytes: 0, created: Date.now() };
  await serial(() => chrome.storage.session.set({ [jobKey(job.id)]: job }));
  await badge(job);
  if (job.via === 'engine') { runInEngine(job); return; }
  try {
    const downloadId = await chrome.downloads.download({ url: job.url, filename: `${job.name}.${job.ext}`, saveAs: job.saveAs, conflictAction: 'uniquify' });
    await updateJob(job.id, { downloadId });
    await syncBrowserDownload(downloadId);
  } catch (e) {
    await updateJob(job.id, { state: 'error', error: e.message });
  }
}

// Direct file download. If the server refuses, the engine retries in the background with the page's headers.
async function syncBrowserDownload(downloadId) {
  const job = (await allJobs()).find((j) => j.via === 'browser' && j.downloadId === downloadId && active(j));
  if (!job) return;
  const [d] = await chrome.downloads.search({ id: downloadId });
  if (!d || d.state === 'in_progress') return;
  if (d.state === 'complete') return updateJob(job.id, { state: 'done', bytes: d.fileSize, paused: false });
  if (/^SERVER_/.test(d.error || '')) {
    await updateJob(job.id, { via: 'engine', downloadId: null });
    return runInEngine({ ...job, via: 'engine', downloadId: null });
  }
  if (d.error === 'USER_CANCELED') return serial(() => chrome.storage.session.remove(jobKey(job.id)));
  return updateJob(job.id, { state: 'error', error: 'err_interruptedDownload' });
}

chrome.downloads.onChanged.addListener(async (delta) => {
  if (delta.state) syncBrowserDownload(delta.id);
  if (delta.paused) {
    const job = (await allJobs()).find((j) => j.via === 'browser' && j.downloadId === delta.id && active(j));
    if (job) updateJob(job.id, { paused: delta.paused.current });
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { engineTab } = await chrome.storage.session.get('engineTab');
  if (tabId !== engineTab) return;
  await chrome.storage.session.remove('engineTab');
  await failOrphans('err_engineTabClosed');
});

async function setPaused(id, paused) {
  const job = await getJob(id);
  if (!job || job.state !== 'running' || job.live) return;
  if (job.via === 'engine') {
    await chrome.runtime.sendMessage({ target: 'engine', type: paused ? 'pause' : 'resume', id }).catch(() => {});
  } else if (job.downloadId != null) {
    await (paused ? chrome.downloads.pause(job.downloadId) : chrome.downloads.resume(job.downloadId)).catch(() => {});
    await updateJob(id, { paused });
  }
}

const commands = {
  async start({ job }) { await start(job); },
  async cancel({ id }) {
    const job = await getJob(id);
    if (!job) return;
    await serial(() => chrome.storage.session.remove(jobKey(id)));
    if (job.via === 'engine') await chrome.runtime.sendMessage({ target: 'engine', type: 'cancel', id }).catch(() => {});
    else if (job.downloadId != null) await chrome.downloads.cancel(job.downloadId).catch(() => {});
    if (job.tabId != null) await setBadge(job.tabId, cfg.badge ? '↓' : '');
  },
  async pause({ id }) { await setPaused(id, true); },
  async resume({ id }) { await setPaused(id, false); },
  async stop({ id }) { await chrome.runtime.sendMessage({ target: 'engine', type: 'stop', id }); },
  async dismiss({ id }) { await serial(() => chrome.storage.session.remove(jobKey(id))); },
  async check() { if (!(await engineLock(engineAlive))) await failOrphans('err_engineStopped'); },
  async 'job-update'({ id, patch }) { await updateJob(id, patch); },
  async headers({ url, headers }, sender) { await applyHeaders(url, headers, sender.tab?.id ?? -1); },
  async save({ url, filename, saveAs }) {
    return { downloadId: await chrome.downloads.download({ url, filename, saveAs, conflictAction: 'uniquify' }) };
  },
  async 'download-state'({ downloadId }) {
    const [d] = await chrome.downloads.search({ id: downloadId });
    return { state: d?.state || 'interrupted' };
  },
  async 'engine-idle'() { closeEngineTab(); }
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.target === 'engine') return;
  // these commands are accepted from the extension's own pages only
  if (Object.hasOwn(commands, msg.type)) {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
    commands[msg.type](msg, sender).then((r) => reply(r || { ok: true }), (e) => reply({ error: e.message }));
    return true;
  }
  const tabId = sender.tab?.id;
  if (tabId == null) return;
  if (msg.type === 'drm') serial(() => chrome.storage.session.set({ [`drm:${tabId}`]: true }));
  if (msg.type === 'thumb' && /^https?:/.test(msg.url || '')) {
    serial(async () => {
      const key = `thumb:${tabId}`;
      const old = (await chrome.storage.session.get(key))[key];
      // a player poster beats the page's share image
      if (!old || (msg.poster && !old.poster)) await chrome.storage.session.set({ [key]: { url: msg.url, poster: !!msg.poster } });
    });
  }
  if (msg.type === 'dom-media' && /^https?:/.test(msg.url)) {
    const url = cleanUrl(msg.url);
    const kind = classify(url, (msg.mime || '').split(';')[0].toLowerCase()) || (msg.element ? 'file' : null);
    if (!kind || /\.(ts|m4s)(\?|$)/.test(url)) return;
    let referer;
    try {
      const page = new URL(sender.url);
      referer = page.origin === new URL(url).origin ? sender.url : page.origin + '/';
    } catch { /* ignore */ }
    addItem(tabId, { url, kind, mime: msg.mime || '', size: 0, headers: { referer } });
  }
});

/* ---------- self reload ---------- */
// When guncelle.js writes new files it changes guncelleme.json (the name is kept for installs older than 1.3);
// the extension reloads itself as soon as no download is running.

const readStamp = async () => {
  try { return (await (await fetch(chrome.runtime.getURL('guncelleme.json'), { cache: 'no-store' })).text()).trim(); }
  catch { return null; }
};

async function checkForUpdate() {
  const now = await readStamp();
  if (now === null) return;
  const { stamp } = await chrome.storage.session.get('stamp');
  if (stamp === undefined) return chrome.storage.session.set({ stamp: now });
  if (stamp === now) return;
  // wait for running downloads to finish; the next check looks again
  const fresh = (j) => Date.now() - j.created < 6 * 3600e3;
  if ((await allJobs()).some((j) => active(j) && fresh(j))) return;
  chrome.runtime.reload();
}

chrome.alarms.get('update-check').then((alarm) => { if (!alarm) chrome.alarms.create('update-check', { periodInMinutes: 1 }); });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'update-check') return;
  checkForUpdate(); // new files on disk?
  autoCheck();      // a newer version on GitHub? (at most once an hour)
});
chrome.runtime.onInstalled.addListener(noteInstalled);
chrome.runtime.onStartup.addListener(checkForUpdate);
checkForUpdate();
