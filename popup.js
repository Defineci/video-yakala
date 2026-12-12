import { isYouTube, safeName, fmtSize, fmtTime, extFromUrl, ytdlpCommand, resolution } from './lib/util.js';
import { getText, applyHeaders } from './lib/net.js';
import { parseM3u8 } from './lib/hls.js';
import { parseMpd } from './lib/dash.js';

const list = document.getElementById('list');
const saveAs = document.getElementById('saveAs');
const params = new URLSearchParams(location.search);
const tab = params.has('tabId')
  ? await chrome.tabs.get(+params.get('tabId'))
  : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];

const info = new Map();     // item.id -> manifest veya dosya bilgisi
const chosen = new Map();   // kart -> seçilen çözünürlük
const live = new Map();     // job.id -> tarayıcı indirmesinin anlık durumu

saveAs.checked = !!(await chrome.storage.local.get('saveAs')).saveAs;
saveAs.onchange = () => chrome.storage.local.set({ saveAs: saveAs.checked });
document.getElementById('clear').onclick = async () => {
  const all = await chrome.storage.session.get(null);
  const finished = Object.keys(all).filter((k) => k.startsWith('job:') && ['done', 'error'].includes(all[k].state));
  await chrome.storage.session.remove([`tab:${tab.id}`, `drm:${tab.id}`, ...finished]);
  await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
};

const command = (type, extra) => chrome.runtime.sendMessage({ type, ...extra });

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

function button(text, className, onclick) {
  return el('button', { textContent: text, className, onclick });
}

/* ---------- video bilgileri ---------- */

const streamLabel = (v) => [resolution(v) ? `${resolution(v)}p` : '', v.bandwidth ? `${(v.bandwidth / 1e6).toFixed(1)} Mbps` : ''].filter(Boolean).join(' · ') || 'Varsayılan';
const streamQuality = (v, i) => ({ value: String(i), label: streamLabel(v), res: resolution(v) });

async function inspect(item) {
  info.set(item.id, { loading: true });
  try {
    const { text, url } = await getText(item.url, { headers: item.headers, tries: 2 });
    if (item.kind === 'dash') {
      const m = parseMpd(text, url);
      info.set(item.id, { drm: m.drm, live: m.live, duration: m.duration, children: [], qualities: (m.video.length ? m.video : m.audio).map(streamQuality) });
    } else {
      const p = parseM3u8(text, url);
      if (p.master) {
        const entry = { drm: p.drm, children: [...p.variants, ...p.audios].map((v) => v.url), qualities: p.variants.map(streamQuality) };
        info.set(item.id, entry);
        render();
        try {
          const first = await getText(p.variants[0].url, { headers: item.headers, tries: 2 });
          const media = parseM3u8(first.text, first.url);
          Object.assign(entry, { duration: media.duration, live: media.live, drm: entry.drm || media.drm });
        } catch { /* süre bilgisi olmadan da indirilebilir */ }
      } else {
        info.set(item.id, { drm: p.drm, live: p.live, duration: p.duration, children: [], qualities: [] });
      }
    }
  } catch (e) {
    info.set(item.id, { error: e.message, children: [], qualities: [] });
  }
  render();
}

// Doğrudan dosyaların çözünürlüğü ve süresi dosyanın başından okunur.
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
  video.preload = 'metadata';
  video.muted = true;
  await new Promise((resolve) => {
    const t = setTimeout(resolve, 6000);
    video.onloadedmetadata = video.onerror = () => { clearTimeout(t); resolve(); };
    video.src = item.url;
  });
  info.set(item.id, {
    width: video.videoWidth,
    height: video.videoHeight,
    duration: isFinite(video.duration) ? video.duration : 0,
    audio: video.readyState > 0 && !video.videoWidth
  });
  video.removeAttribute('src');
  video.load();
}

// Aynı videonun 360p/720p gibi ayrı dosyaları tek kartta toplanır.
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

function qualitiesFor(g) {
  const first = g.items[0];
  if (first.kind !== 'file') {
    const meta = info.get(first.id) || {};
    if (meta.qualities?.length) return meta.qualities;
    return [{ value: '0', label: meta.loading ? 'Okunuyor…' : 'Tek seçenek' }];
  }
  return g.items
    .map((item) => {
      const meta = info.get(item.id) || {};
      const res = resolution(meta);
      const name = res ? `${res}p` : meta.loading ? 'Okunuyor…' : meta.audio ? 'Yalnız ses' : 'Tek seçenek';
      return { value: item.url, label: [name, fmtSize(item.size)].filter(Boolean).join(' · '), res };
    })
    .sort((a, b) => (b.res || 0) - (a.res || 0));
}

/* ---------- indirme ---------- */

async function download(g, qualities, selected) {
  const first = g.items[0];
  const item = first.kind === 'file' ? g.items.find((i) => i.url === selected) || first : first;
  const res = qualities.find((q) => q.value === selected)?.res;
  const name = safeName(item.title) + (qualities.length > 1 && res ? ` (${res}p)` : '');
  await command('start', {
    job: {
      kind: item.kind,
      url: item.url,
      headers: item.headers,
      name,
      ext: item.kind === 'file' ? fileExt(item) : 'mp4',
      quality: item.kind === 'file' ? 0 : +selected,
      saveAs: saveAs.checked,
      tabId: tab.id,
      itemUrls: g.items.map((i) => i.url)
    }
  });
}

function jobText(job) {
  const now = job.via === 'browser' ? { ...job, ...live.get(job.id) } : job;
  if (job.state === 'saving') return job.step || 'Kaydediliyor…';
  if (now.live) return `● Kaydediliyor · ${fmtTime(now.seconds) || '0:00'} · ${fmtSize(now.bytes) || '0 B'}`;
  const pct = now.total ? `%${Math.floor(now.done / now.total * 100)}` : '';
  return [`İndiriliyor ${pct}`.trim(), fmtSize(now.bytes), now.speed ? `${fmtSize(now.speed)}/sn` : ''].filter(Boolean).join(' · ');
}

function paint(box, job) {
  const now = job.via === 'browser' ? { ...job, ...live.get(job.id) } : job;
  const bar = box.querySelector('progress');
  if (!bar) return;
  if (job.state === 'running' && !now.live && now.total) {
    bar.max = now.total;
    bar.value = now.done;
  } else bar.removeAttribute('value');
  box.querySelector('.jobtext').textContent = jobText(job);
}

function jobView(job) {
  const box = el('div', { className: 'job' });
  box.dataset.job = job.id;
  const note = job.note ? el('div', { className: 'warn', textContent: job.note }) : null;
  if (job.state === 'done') {
    const show = job.downloadId != null ? button('Klasörde göster', '', () => chrome.downloads.show(job.downloadId)) : null;
    box.append(...[el('div', { className: 'ok', textContent: '✓ İndirildi' }), note,
      el('div', { className: 'row' }, show, button('Kapat', 'link', () => command('dismiss', { id: job.id })))].filter(Boolean));
  } else if (job.state === 'error') {
    box.append(el('div', { className: 'warn', textContent: `İndirilemedi: ${job.error}` }),
      el('div', { className: 'row' }, button('Kapat', '', () => command('dismiss', { id: job.id }))));
  } else {
    const row = el('div', { className: 'row' });
    if (job.live && job.state === 'running') {
      const stop = button('Durdur ve kaydet', 'primary', () => { stop.disabled = true; command('stop', { id: job.id }); });
      row.append(stop);
    }
    row.append(button('İptal', '', () => command('cancel', { id: job.id })));
    box.append(...[el('progress'), el('div', { className: 'jobtext muted' }), note, row].filter(Boolean));
    paint(box, job);
  }
  return box;
}

// Doğrudan dosyalarda ilerleme tarayıcının indirme listesinden okunur.
setInterval(async () => {
  const jobs = Object.values(await chrome.storage.session.get(null)).filter((j) => j?.via === 'browser' && j.state === 'running' && j.downloadId != null);
  for (const job of jobs) {
    const [d] = await chrome.downloads.search({ id: job.downloadId });
    if (!d) continue;
    const before = live.get(job.id);
    const at = Date.now();
    live.set(job.id, {
      done: d.bytesReceived, bytes: d.bytesReceived, total: Math.max(d.totalBytes, 0), at,
      speed: before ? (d.bytesReceived - before.bytes) / Math.max(0.1, (at - before.at) / 1000) : 0
    });
    const box = list.querySelector(`[data-job="${job.id}"]`);
    if (box) paint(box, job);
  }
}, 500);

/* ---------- liste ---------- */

function copy(node, text) {
  navigator.clipboard.writeText(text).then(() => {
    const old = node.textContent;
    node.textContent = 'Kopyalandı';
    setTimeout(() => (node.textContent = old), 1200);
  });
}

function card(g, job) {
  const first = g.items[0];
  const meta = info.get(first.id) || {};
  let host = '';
  try { host = new URL(first.url).hostname; } catch { /* yok */ }
  const details = [meta.live ? 'Canlı yayın' : fmtTime(meta.duration), host].filter(Boolean).join(' · ');
  const tag = first.kind === 'file' ? fileExt(first).toUpperCase() : first.kind.toUpperCase();

  const body = [];
  if (meta.drm) {
    body.push(el('div', { className: 'warn', textContent: 'DRM korumalı, indirilemez.' }));
  } else {
    const qualities = qualitiesFor(g);
    const current = () => {
      const picked = chosen.get(g.key);
      return qualities.some((q) => q.value === picked) ? picked : qualities[0].value;
    };
    const busy = job && ['running', 'saving'].includes(job.state);
    const select = el('select', { disabled: busy || qualities.length < 2 });
    for (const q of qualities) select.append(el('option', { value: q.value, textContent: q.label }));
    select.value = current();
    select.onchange = () => { chosen.set(g.key, select.value); select.blur(); };
    const row = el('div', { className: 'row' }, el('label', { className: 'muted', textContent: 'Çözünürlük' }), select);
    if (!busy) {
      const go = button(meta.live ? 'Kaydet' : 'İndir', 'primary', () => { go.disabled = true; download(g, qualities, current()); });
      go.disabled = !!meta.loading;
      row.append(go);
    }
    body.push(row);
    if (job) body.push(jobView(job));

    const link = button('Linki kopyala', 'link', () => copy(link, current().startsWith('http') ? current() : first.url));
    const cmd = button('yt-dlp komutu', 'link', () => copy(cmd, ytdlpCommand(current().startsWith('http') ? current() : first.url, first.headers.referer)));
    body.push(el('div', { className: 'row links' }, link, cmd));
  }

  return el('div', { className: 'card' },
    el('div', { className: 'title', textContent: first.title || host, title: first.url }),
    el('div', { className: 'meta muted' }, el('span', { className: 'tag', textContent: tag }), details),
    ...body,
    meta.error ? el('div', { className: 'warn', textContent: `Liste okunamadı: ${meta.error}` }) : null);
}

let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const data = await chrome.storage.session.get(null);
  if (seq !== renderSeq) return;
  // açık bir çözünürlük menüsü varken listeyi yeniden çizme
  if (document.activeElement?.tagName === 'SELECT') return;

  const youtube = isYouTube(tab.url || '');
  const items = youtube ? [] : data[`tab:${tab.id}`] || [];
  const jobs = Object.entries(data).filter(([k]) => k.startsWith('job:')).map(([, v]) => v).sort((a, b) => b.created - a.created);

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
    return card(g, job);
  });

  if (data[`drm:${tab.id}`]) nodes.unshift(el('div', { className: 'card warn', textContent: 'Bu sayfada DRM korumalı bir oynatıcı var. Korumalı video indirilemez.' }));
  if (youtube) nodes.push(el('div', { className: 'empty muted', textContent: 'Bu eklenti YouTube’u desteklemiyor.' }));
  else if (!groups.length) {
    nodes.push(el('div', { className: 'empty muted', textContent: 'Henüz video yakalanmadı. Videoyu oynat; görünmezse sayfayı yenileyip tekrar oynat.' }));
  }
  // başka sekmeden veya önceki sayfadan başlatılan indirmeler
  const others = jobs.filter((j) => !shown.has(j.id));
  if (others.length) {
    nodes.push(el('div', { className: 'section muted', textContent: 'Diğer indirmeler' }),
      ...others.map((j) => el('div', { className: 'card' }, el('div', { className: 'title', textContent: j.name }), jobView(j))));
  }

  document.getElementById('count').textContent = groups.length ? `${groups.length} video` : '';
  list.replaceChildren(...nodes);
}

chrome.storage.session.onChanged.addListener((changes) => {
  let redraw = false;
  for (const [key, { oldValue, newValue }] of Object.entries(changes)) {
    if (key === `tab:${tab.id}` || key === `drm:${tab.id}`) redraw = true;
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
