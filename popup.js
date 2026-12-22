import { isYouTube, fileName, fmtSize, fmtTime, extFromUrl, ytdlpCommand, resolution } from './lib/util.js';
import { getText, applyHeaders } from './lib/net.js';
import { parseM3u8 } from './lib/hls.js';
import { parseMpd } from './lib/dash.js';
import { getSettings, setSettings, onSettings, applyTheme, pickQuality } from './lib/settings.js';
import { loadI18n, applyI18n, watchLanguage, t } from './lib/i18n.js';

let cfg = await getSettings();
await loadI18n();
applyTheme(cfg.theme);
applyI18n();
document.body.classList.remove('loading');

const list = document.getElementById('list');
const saveAs = document.getElementById('saveAs');
const params = new URLSearchParams(location.search);
const tab = params.has('tabId')
  ? await chrome.tabs.get(+params.get('tabId'))
  : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];

const info = new Map();     // item.id -> stream or file details
const chosen = new Map();   // group key -> quality picked by the user
const live = new Map();     // job.id -> live state of a browser download

saveAs.checked = cfg.saveAs;
saveAs.onchange = () => setSettings({ saveAs: saveAs.checked });
document.getElementById('settings').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };
document.getElementById('clear').onclick = async () => {
  const all = await chrome.storage.session.get(null);
  const finished = Object.keys(all).filter((k) => k.startsWith('job:') && ['done', 'error'].includes(all[k].state));
  await chrome.storage.session.remove([`tab:${tab.id}`, `drm:${tab.id}`, `thumb:${tab.id}`, ...finished]);
  await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
};
onSettings((now) => {
  cfg = now;
  applyTheme(cfg.theme);
  saveAs.checked = cfg.saveAs;
  render();
});
watchLanguage(() => { applyI18n(); render(); });

const command = (type, extra) => chrome.runtime.sendMessage({ type, ...extra });

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

const button = (text, className, onclick) => el('button', { textContent: text, className, onclick });

const SVG = {
  video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9.5 5 2.5-5 2.5z" fill="currentColor"/></svg>',
  audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
  empty: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m0 0-4.5-4.5M12 15l4.5-4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>'
};
const icon = (name) => el('span', { innerHTML: SVG[name] }).firstChild;

/* ---------- video details ---------- */

const streamInfo = (v) => ({ res: resolution(v), bandwidth: v.bandwidth || 0 });

async function inspect(item) {
  info.set(item.id, { loading: true });
  try {
    const { text, url } = await getText(item.url, { headers: item.headers, tries: 2 });
    if (item.kind === 'dash') {
      const m = parseMpd(text, url);
      info.set(item.id, { drm: m.drm, live: m.live, duration: m.duration, children: [], streams: (m.video.length ? m.video : m.audio).map(streamInfo) });
    } else {
      const p = parseM3u8(text, url);
      if (p.master) {
        const entry = { drm: p.drm, children: [...p.variants, ...p.audios].map((v) => v.url), streams: p.variants.map(streamInfo) };
        info.set(item.id, entry);
        render();
        try {
          const first = await getText(p.variants[0].url, { headers: item.headers, tries: 2 });
          const media = parseM3u8(first.text, first.url);
          Object.assign(entry, { duration: media.duration, live: media.live, drm: entry.drm || media.drm });
        } catch { /* the video can be saved without knowing its length */ }
      } else {
        info.set(item.id, { drm: p.drm, live: p.live, duration: p.duration, children: [], streams: [] });
      }
    }
  } catch (e) {
    info.set(item.id, { error: e.params ? t(e.message, e.params) : t(e.message), children: [], streams: [] });
  }
  render();
}

// Resolution, length and a preview frame of direct files are read from the start of the file.
const waiting = [];
let reading = 0;

function probe(item) {
  info.set(item.id, { loading: true });
  waiting.push(item);
  pump();
}

function pump() {
  while (reading < 4 && waiting.length) {
    const item = waiting.shift();
    reading++;
    readMeta(item).finally(() => { reading--; render(); pump(); });
  }
}

async function readMeta(item) {
  await applyHeaders(item.url, item.headers);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 6000);
    video.onloadedmetadata = video.onerror = () => { clearTimeout(timer); resolve(); };
    video.src = item.url;
  });
  const meta = {
    width: video.videoWidth,
    height: video.videoHeight,
    duration: isFinite(video.duration) ? video.duration : 0,
    audio: video.readyState > 0 && !video.videoWidth
  };
  if (video.videoWidth) {
    // seek a little way in so the preview is a real picture, not a black first frame
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 4000);
      video.onseeked = video.onerror = () => { clearTimeout(timer); resolve(); };
      try { video.currentTime = Math.min(1, (video.duration || 2) / 4); } catch { resolve(); }
    });
    meta.frame = video;
  } else {
    video.removeAttribute('src');
    video.load();
  }
  info.set(item.id, meta);
}

// Several files of the same video (360p, 720p, ...) are shown as one card.
const RES_TOKEN = /\d{3,4}p(?![a-z])|\d{3,4}x\d{3,4}|(?<=[_\-./])(?:uhd|fhd|hd|sd)(?=[_\-./])/gi;

function groupKey(item) {
  if (item.kind !== 'file') return item.id;
  try {
    const u = new URL(item.url);
    const plain = u.pathname.replace(RES_TOKEN, '#');
    return plain === u.pathname ? item.id : u.host + plain;
  } catch { return item.id; }
}

function group(items) {
  const groups = [];
  for (const item of items) {
    const key = groupKey(item);
    const duration = info.get(item.id)?.duration;
    let g = groups.find((x) => x.key === key && (!duration || !x.duration || Math.abs(x.duration - duration) < 1.5));
    if (!g) groups.push((g = { key, items: [] }));
    g.items.push(item);
    g.duration ||= duration;
  }
  return groups;
}

function fileExt(item) {
  const fromUrl = extFromUrl(item.url);
  if (['mp4', 'webm', 'mkv', 'mov', 'm4v', 'flv', 'ogv', 'mp3', 'm4a', 'ogg', 'opus', 'aac', 'wav'].includes(fromUrl)) return fromUrl;
  const map = { 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'video/x-flv': 'flv', 'video/quicktime': 'mov', 'audio/webm': 'webm', 'audio/ogg': 'ogg' };
  return map[item.mime] || (item.mime.startsWith('audio/') ? 'm4a' : 'mp4');
}

// The choices of the quality menu: [{ value, label, res, size }]
function qualitiesFor(g) {
  const first = g.items[0];
  if (first.kind !== 'file') {
    const meta = info.get(first.id) || {};
    if (meta.streams?.length) {
      return meta.streams.map((s, i) => {
        const size = s.bandwidth && meta.duration && !meta.live ? s.bandwidth / 8 * meta.duration : 0;
        // the size is the useful number; the bitrate is shown only when the size cannot be estimated
        const label = [s.res ? `${s.res}p` : '', size ? `~${fmtSize(size)}` : s.bandwidth ? `${(s.bandwidth / 1e6).toFixed(1)} Mbps` : '']
          .filter(Boolean).join(' · ') || t('popup_default');
        return { value: String(i), label, res: s.res, size };
      });
    }
    return [{ value: '0', label: meta.loading ? t('popup_reading') : t('popup_single') }];
  }
  return g.items
    .map((item) => {
      const meta = info.get(item.id) || {};
      const res = resolution(meta);
      const name = res ? `${res}p` : meta.loading ? t('popup_reading') : meta.audio ? t('popup_audioOnly') : t('popup_single');
      return { value: item.url, label: [name, fmtSize(item.size)].filter(Boolean).join(' · '), res, size: item.size };
    })
    .sort((a, b) => (b.res || 0) - (a.res || 0));
}

/* ---------- downloading ---------- */

async function download(g, qualities, selected) {
  const first = g.items[0];
  const item = first.kind === 'file' ? g.items.find((i) => i.url === selected) || first : first;
  const res = qualities.find((q) => q.value === selected)?.res;
  let site = '';
  try { site = new URL(item.pageUrl || item.url).hostname.replace(/^www\./, ''); } catch { /* none */ }
  let name = fileName(cfg.template, { title: item.title, site, date: new Date().toISOString().slice(0, 10) });
  if (cfg.addRes && qualities.length > 1 && res) name += ` (${res}p)`;
  if (cfg.subfolder) name = `${cfg.subfolder}/${name}`;
  await command('start', {
    job: {
      kind: item.kind,
      url: item.url,
      headers: item.headers,
      name,
      ext: item.kind === 'file' ? fileExt(item) : 'mp4',
      quality: item.kind === 'file' ? 0 : +selected,
      saveAs: cfg.saveAs,
      connections: cfg.connections,
      speedLimit: cfg.speedLimit,
      tabId: tab.id,
      itemUrls: g.items.map((i) => i.url)
    }
  });
}

const latest = new Map();   // job.id -> newest stored job (button handlers must not use the object they were drawn with)
const jobNow = (job) => (job.via === 'browser' ? { ...job, ...live.get(job.id) } : job);
const message = (key, params) => (key ? t(key, params) : '');

// What the progress area shows for a running job.
function progressOf(now) {
  if (now.state === 'saving') return { text: t(now.step || 'step_saving') };
  if (now.live) return { text: `● ${t('popup_recording')} · ${fmtTime(now.seconds) || '0:00'} · ${fmtSize(now.bytes) || '0 B'}` };
  const known = now.total > 0;
  const pct = known ? Math.min(100, Math.floor(now.done / now.total * 100)) : null;
  const parts = [];
  if (known && (now.via === 'browser' || now.unit === 'bytes')) parts.push(`${fmtSize(now.done)} / ${fmtSize(now.total)}`);
  else if (known && now.done > 0) parts.push(`${fmtSize(now.bytes)} / ~${fmtSize(now.bytes / now.done * now.total)}`);
  else if (now.bytes) parts.push(fmtSize(now.bytes));
  if (now.paused) parts.push(t('popup_paused'));
  else if (now.speed) parts.push(`${fmtSize(now.speed)}/s`);
  let left = 0;
  if (known && !now.paused && now.done > 0) {
    left = now.via === 'browser' ? (now.speed ? (now.total - now.done) / now.speed : 0) : (now.elapsed || 0) * (now.total - now.done) / now.done;
  }
  const eta = left > 1 && isFinite(left) ? t('popup_left', { time: fmtTime(left) }) : '';
  return { pct, text: parts.join(' · '), eta };
}

function paint(box, job) {
  latest.set(job.id, job);
  const now = jobNow(job);
  const bar = box.querySelector('progress');
  if (!bar) return;
  const p = progressOf(now);
  if (p.pct != null && job.state === 'running' && !now.live) {
    bar.max = 100;
    bar.value = p.pct;
  } else bar.removeAttribute('value');
  box.querySelector('.pct').textContent = p.pct != null && !now.live && job.state === 'running' ? `${p.pct}%` : '';
  box.querySelector('.jobtext').textContent = p.text;
  box.querySelector('.eta').textContent = p.eta || '';
  const pause = box.querySelector('.pause');
  if (pause) pause.textContent = now.paused ? t('popup_resume') : t('popup_pause');
}

function jobView(job) {
  const box = el('div', { className: 'job' });
  box.dataset.job = job.id;
  const note = job.note ? el('div', { className: 'note', textContent: t(job.note) }) : null;
  if (job.state === 'done') {
    const show = job.downloadId != null ? button(t('popup_show'), '', () => chrome.downloads.show(job.downloadId)) : null;
    box.append(...[el('div', { className: 'ok', textContent: `✓ ${t('popup_done')}` }), note,
      el('div', { className: 'row' }, show, button(t('popup_close'), 'link', () => command('dismiss', { id: job.id })))].filter(Boolean));
  } else if (job.state === 'error') {
    box.append(el('div', { className: 'err', textContent: t('popup_failed', { reason: message(job.error, job.errorParams) }) }),
      el('div', { className: 'row' }, button(t('popup_close'), '', () => command('dismiss', { id: job.id }))));
  } else {
    const row = el('div', { className: 'row' });
    if (job.live && job.state === 'running') {
      const stop = button(t('popup_stop'), 'primary', () => { stop.disabled = true; command('stop', { id: job.id }); });
      row.append(stop);
    } else if (job.state === 'running') {
      row.append(button(t('popup_pause'), 'pause', () => command(jobNow(latest.get(job.id) || job).paused ? 'resume' : 'pause', { id: job.id })));
    }
    row.append(button(t('popup_cancel'), '', () => command('cancel', { id: job.id })));
    box.append(...[el('progress'), el('div', { className: 'jobline' }, el('span', { className: 'pct' }), el('span', { className: 'jobtext muted' }), el('span', { className: 'eta muted' })), note, row].filter(Boolean));
    paint(box, job);
  }
  return box;
}

// Progress of direct files is read from the browser's own download list.
setInterval(async () => {
  const jobs = Object.values(await chrome.storage.session.get(null)).filter((j) => j?.via === 'browser' && j.state === 'running' && j.downloadId != null);
  for (const job of jobs) {
    const [d] = await chrome.downloads.search({ id: job.downloadId });
    if (!d) continue;
    const before = live.get(job.id);
    const at = Date.now();
    const instant = before && !d.paused ? (d.bytesReceived - before.bytes) / Math.max(0.1, (at - before.at) / 1000) : 0;
    live.set(job.id, {
      done: d.bytesReceived, bytes: d.bytesReceived, total: Math.max(d.totalBytes, 0), at, paused: d.paused,
      speed: before?.speed ? before.speed * 0.6 + instant * 0.4 : instant
    });
    const box = list.querySelector(`[data-job="${job.id}"]`);
    if (box) paint(box, job);
  }
}, 500);

/* ---------- list ---------- */

function copy(node, text) {
  navigator.clipboard.writeText(text).then(() => {
    const old = node.textContent;
    node.textContent = t('popup_copied');
    setTimeout(() => (node.textContent = old), 1200);
  });
}

function thumbOf(g, meta, tag, pageThumb) {
  const box = el('div', { className: 'thumb' });
  // a real frame from the file itself beats the page's picture
  const frame = g.items.map((i) => info.get(i.id)?.frame).find((v) => v && v.videoWidth && v.readyState >= 2);
  const placeholder = () => icon(meta.audio ? 'audio' : 'video');
  if (frame) box.append(frame);
  else if (pageThumb) {
    const img = el('img', { src: pageThumb, alt: '', referrerPolicy: 'no-referrer' });
    img.onerror = () => { img.replaceWith(placeholder()); };
    box.append(img);
  } else box.append(placeholder());
  box.append(el('span', { className: `tag${meta.live ? ' live' : ''}`, textContent: meta.live ? t('popup_live') : tag }));
  if (!meta.live && meta.duration) box.append(el('span', { className: 'dur', textContent: fmtTime(meta.duration) }));
  return box;
}

function card(g, job, pageThumb) {
  const first = g.items[0];
  const meta = info.get(first.id) || {};
  let host = '';
  try { host = new URL(first.url).hostname; } catch { /* none */ }
  const tag = first.kind === 'file' ? fileExt(first).toUpperCase() : first.kind.toUpperCase();
  const frameMeta = g.items.map((i) => info.get(i.id)).find((m) => m?.frame) || meta;
  const thumb = thumbOf(g, { ...meta, audio: meta.audio || frameMeta.audio, duration: meta.duration || frameMeta.duration }, tag, pageThumb);

  const sub = el('div', { className: 'sub muted', textContent: host });
  const infoBox = el('div', { className: 'info' },
    el('div', { className: 'title', textContent: first.title || host, title: first.url }), sub);
  const children = [thumb, infoBox];

  if (meta.drm) {
    children.push(el('div', { className: 'alert', textContent: t('popup_drm') }));
  } else {
    const qualities = qualitiesFor(g);
    const current = () => {
      const picked = chosen.get(g.key);
      return qualities.some((q) => q.value === picked) ? picked : qualities[pickQuality(qualities, cfg.quality)].value;
    };
    const busy = job && ['running', 'saving'].includes(job.state);
    const select = el('select', { disabled: busy || qualities.length < 2, title: t('popup_quality') });
    select.setAttribute('aria-label', t('popup_quality'));
    for (const q of qualities) select.append(el('option', { value: q.value, textContent: q.label }));
    select.value = current();
    select.onchange = () => { chosen.set(g.key, select.value); select.blur(); };
    const controls = el('div', { className: 'controls' }, select);
    if (!busy) {
      const go = button(meta.live ? t('popup_record') : t('popup_download'), 'primary', () => { go.disabled = true; download(g, qualities, current()); });
      go.disabled = !!meta.loading;
      controls.append(go);
    }
    infoBox.append(controls);
    if (job) children.push(jobView(job));

    const link = button(t('popup_copyLink'), 'link', () => copy(link, current().startsWith('http') ? current() : first.url));
    const cmd = button(t('popup_ytdlp'), 'link', () => copy(cmd, ytdlpCommand(current().startsWith('http') ? current() : first.url, first.headers.referer)));
    children.push(el('div', { className: 'links' }, link, cmd));
  }
  if (meta.error) children.push(el('div', { className: 'note', textContent: t('popup_listFailed', { reason: meta.error }) }));
  return el('div', { className: 'vcard' }, ...children);
}

let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const data = await chrome.storage.session.get(null);
  if (seq !== renderSeq) return;
  // do not redraw while a quality menu is open
  if (document.activeElement?.tagName === 'SELECT') return;

  const youtube = isYouTube(tab.url || '');
  const items = youtube ? [] : data[`tab:${tab.id}`] || [];
  const jobs = Object.entries(data).filter(([k]) => k.startsWith('job:')).map(([, v]) => v).sort((a, b) => b.created - a.created);
  const pageThumb = data[`thumb:${tab.id}`]?.url || '';

  for (const item of items) if (item.kind !== 'file' && !info.has(item.id)) inspect(item);
  const children = new Set([...info.values()].flatMap((m) => m.children || []));
  const hasStream = items.some((i) => i.kind !== 'file');
  const visible = items
    .filter((i) => !children.has(i.url))
    .filter((i) => !(hasStream && i.kind === 'file' && i.size && i.size < 2 * 1024 * 1024))
    .sort((a, b) => (a.kind === 'file') - (b.kind === 'file') || (b.size || 0) - (a.size || 0));
  for (const item of visible.slice(0, 20)) if (item.kind === 'file' && !info.has(item.id)) probe(item);

  const shown = new Set();
  const groups = group(visible);
  const nodes = groups.map((g) => {
    const job = jobs.find((j) => j.tabId === tab.id && g.items.some((i) => j.itemUrls.includes(i.url)));
    if (job) shown.add(job.id);
    return card(g, job, pageThumb);
  });

  if (data[`drm:${tab.id}`]) nodes.unshift(el('div', { className: 'alert', style: 'margin-bottom:10px', textContent: t('popup_drmPage') }));
  if (youtube) {
    nodes.push(el('div', { className: 'empty muted' }, icon('empty'), el('strong', { textContent: t('popup_youtube') })));
  } else if (!groups.length) {
    nodes.push(el('div', { className: 'empty muted' }, icon('empty'), el('strong', { textContent: t('popup_emptyTitle') }), t('popup_emptyHint')));
  }
  // downloads started from another tab or an earlier page
  const others = jobs.filter((j) => !shown.has(j.id));
  if (others.length) {
    nodes.push(el('div', { className: 'section muted', textContent: t('popup_others') }),
      ...others.map((j) => el('div', { className: 'card' }, el('div', { className: 'title', textContent: j.name.split('/').pop() }), jobView(j))));
  }

  document.getElementById('count').textContent = groups.length ? t('popup_count', { n: groups.length }) : '';
  list.replaceChildren(...nodes);
}

chrome.storage.session.onChanged.addListener((changes) => {
  let redraw = false;
  for (const [key, { oldValue, newValue }] of Object.entries(changes)) {
    if (key === `tab:${tab.id}` || key === `drm:${tab.id}` || key === `thumb:${tab.id}`) redraw = true;
    if (!key.startsWith('job:')) continue;
    const box = list.querySelector(`[data-job="${key.slice(4)}"]`);
    const same = box && oldValue && newValue && ['state', 'live', 'note', 'via', 'downloadId'].every((f) => oldValue[f] === newValue[f]);
    if (same) paint(box, newValue);
    else redraw = true;
  }
  if (redraw) render();
});

command('check');
render();
