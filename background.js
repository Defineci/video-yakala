import { extFromUrl, isYouTube } from './lib/util.js';
import { applyHeaders } from './lib/net.js';

const FILE_EXT = ['mp4', 'webm', 'mkv', 'mov', 'm4v', 'flv', 'ogv', 'mp3', 'm4a', 'ogg', 'opus', 'aac', 'wav'];
const MAX_ITEMS = 80;
const sentHeaders = new Map();

// storage yazmaları sırayla yapılsın ki aynı anda gelen istekler birbirini ezmesin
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
  // bazı siteler dosyayı parça parça ister; bu parametreler atılınca tamamı gelir
  if (u.searchParams.has('bytestart')) {
    u.searchParams.delete('bytestart');
    u.searchParams.delete('byteend');
  }
  return u.href;
}

function addItem(tabId, item) {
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
    await chrome.action.setBadgeText({ tabId, text: '↓' });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#1f9d63' });
  });
}

const clearTab = (tabId) => serial(async () => {
  await chrome.storage.session.remove([`tab:${tabId}`, `drm:${tabId}`]);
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
  if (kind === 'file' && size && size < 100 * 1024) return; // arayüz sesleri vb.
  addItem(d.tabId, { url, kind, mime, size: kind === 'file' ? size : 0, headers: sentHeaders.get(d.requestId) || {} });
}, filter, ['responseHeaders']);

chrome.tabs.onRemoved.addListener((tabId) => {
  serial(() => chrome.storage.session.remove([`tab:${tabId}`, `drm:${tabId}`]));
});

/* ---------- indirme işleri ---------- */

const jobKey = (id) => `job:${id}`;
const getJob = async (id) => (await chrome.storage.session.get(jobKey(id)))[jobKey(id)];
const allJobs = async () => Object.entries(await chrome.storage.session.get(null)).filter(([k]) => k.startsWith('job:')).map(([, v]) => v);
const active = (job) => job.state === 'running' || job.state === 'saving';

function updateJob(id, patch) {
  return serial(async () => {
    const job = await getJob(id);
    if (!job) return;
    Object.assign(job, patch);
    await chrome.storage.session.set({ [jobKey(id)]: job });
    await badge(job);
  });
}

// pencere kapalıyken ilerleme simgenin üstünde görünür
async function badge(job) {
  if (job.tabId == null) return;
  let text = '↓';
  if (job.state === 'done') text = '✓';
  else if (job.state === 'error') text = '!';
  else if (job.live) text = 'REC';
  else if (job.total) text = `${Math.floor((job.done || 0) / job.total * 100)}%`;
  await chrome.action.setBadgeText({ tabId: job.tabId, text }).catch(() => {});
}

// Birleştirme ve parçalı indirme için görünmeyen arka plan belgesi. Tarayıcı desteklemiyorsa sabitlenmiş sekme.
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
      await chrome.offscreen.createDocument({ url: 'engine.html', reasons: ['BLOBS', 'WORKERS'], justification: 'Video parçalarını indirip tek dosyada birleştirmek' });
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
  throw new Error('İndirme motoru başlatılamadı');
}

function runInEngine(job) {
  return engineLock(async () => {
    await ensureEngine();
    await chrome.runtime.sendMessage({ target: 'engine', type: 'run', job });
  }).catch((e) => updateJob(job.id, { state: 'error', error: e.message }));
}

function closeEngineTab() {
  return engineLock(async () => {
    const { engineTab } = await chrome.storage.session.get('engineTab');
    if (engineTab == null || (await allJobs()).some((j) => j.via === 'engine' && active(j))) return;
    await chrome.storage.session.remove('engineTab');
    await chrome.tabs.remove(engineTab).catch(() => {});
  });
}

async function failOrphans(reason) {
  for (const job of await allJobs()) {
    if (job.via === 'engine' && active(job)) await updateJob(job.id, { state: 'error', error: reason });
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

// Doğrudan dosya indirme. Sunucu reddederse sayfa bilgisiyle arka plandan tekrar denenir.
async function syncBrowserDownload(downloadId) {
  const job = (await allJobs()).find((j) => j.via === 'browser' && j.downloadId === downloadId && active(j));
  if (!job) return;
  const [d] = await chrome.downloads.search({ id: downloadId });
  if (!d || d.state === 'in_progress') return;
  if (d.state === 'complete') return updateJob(job.id, { state: 'done', bytes: d.fileSize });
  if (/^SERVER_/.test(d.error || '')) {
    await updateJob(job.id, { via: 'engine', downloadId: null });
    return runInEngine({ ...job, via: 'engine', downloadId: null });
  }
  if (d.error === 'USER_CANCELED') return serial(() => chrome.storage.session.remove(jobKey(job.id)));
  return updateJob(job.id, { state: 'error', error: 'İndirme yarıda kesildi' });
}

chrome.downloads.onChanged.addListener((delta) => { if (delta.state) syncBrowserDownload(delta.id); });

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { engineTab } = await chrome.storage.session.get('engineTab');
  if (tabId !== engineTab) return;
  await chrome.storage.session.remove('engineTab');
  await failOrphans('İndirme sekmesi kapatıldı');
});

const commands = {
  async start({ job }) { await start(job); },
  async cancel({ id }) {
    const job = await getJob(id);
    if (!job) return;
    await serial(() => chrome.storage.session.remove(jobKey(id)));
    if (job.via === 'engine') await chrome.runtime.sendMessage({ target: 'engine', type: 'cancel', id }).catch(() => {});
    else if (job.downloadId != null) await chrome.downloads.cancel(job.downloadId).catch(() => {});
    if (job.tabId != null) await chrome.action.setBadgeText({ tabId: job.tabId, text: '↓' }).catch(() => {});
  },
  async stop({ id }) { await chrome.runtime.sendMessage({ target: 'engine', type: 'stop', id }); },
  async dismiss({ id }) { await serial(() => chrome.storage.session.remove(jobKey(id))); },
  async check() { if (!(await engineLock(engineAlive))) await failOrphans('İndirme beklenmedik şekilde durdu'); },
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
  // bu komutlar yalnızca eklentinin kendi sayfalarından kabul edilir
  if (Object.hasOwn(commands, msg.type)) {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return;
    commands[msg.type](msg, sender).then((r) => reply(r || { ok: true }), (e) => reply({ error: e.message }));
    return true;
  }
  const tabId = sender.tab?.id;
  if (tabId == null) return;
  if (msg.type === 'drm') serial(() => chrome.storage.session.set({ [`drm:${tabId}`]: true }));
  if (msg.type === 'dom-media' && /^https?:/.test(msg.url)) {
    const url = cleanUrl(msg.url);
    const kind = classify(url, (msg.mime || '').split(';')[0].toLowerCase()) || (msg.element ? 'file' : null);
    if (!kind || /\.(ts|m4s)(\?|$)/.test(url)) return;
    let referer;
    try {
      const page = new URL(sender.url);
      referer = page.origin === new URL(url).origin ? sender.url : page.origin + '/';
    } catch { /* yok say */ }
    addItem(tabId, { url, kind, mime: msg.mime || '', size: 0, headers: { referer } });
  }
});

/* ---------- kendini yenileme ---------- */
// guncelle.js yeni dosyaları yazınca guncelleme.json değişir; eklenti uygun olduğunda kendini yeniler.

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
  // devam eden indirme varsa bitmesini bekle; bir dahaki kontrolde tekrar bakılır
  const fresh = (j) => Date.now() - j.created < 6 * 3600e3;
  if ((await allJobs()).some((j) => active(j) && fresh(j))) return;
  chrome.runtime.reload();
}

chrome.alarms.get('update-check').then((alarm) => { if (!alarm) chrome.alarms.create('update-check', { periodInMinutes: 1 }); });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === 'update-check') checkForUpdate(); });
chrome.runtime.onStartup.addListener(checkForUpdate);
checkForUpdate();
