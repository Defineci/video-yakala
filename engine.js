// Download engine. It has no interface and keeps working after the popup closes.
import { getText, getBytes, request, delegateHeaders } from './lib/net.js';
import { parseM3u8, pickAudio } from './lib/hls.js';
import { parseMpd } from './lib/dash.js';
import { fail } from './lib/util.js';

const MUX_LIMIT = 1.8e9; // largest size the in-browser muxer handles safely

// Only the fallback tab (browsers without offscreen documents) shows this page. Offscreen documents have no
// chrome.storage, so the translation is applied only when storage exists.
if (chrome.storage?.local) import('./lib/i18n.js').then(async (i18n) => { await i18n.loadI18n(); i18n.applyI18n(); }).catch(() => {});

const send = (msg) => chrome.runtime.sendMessage(msg);
const sentRules = new Map();
delegateHeaders(async (url, headers) => {
  const host = new URL(url).hostname;
  const key = JSON.stringify(headers);
  if (sentRules.get(host) === key) return;
  await send({ type: 'headers', url, headers });
  sentRules.set(host, key);
});

const running = new Map();
window.addEventListener('beforeunload', (e) => { if (running.size) e.preventDefault(); });

const ready = (async () => {
  // remove temp files of jobs that were cut short earlier
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('jobs', { create: true });
  const names = [];
  for await (const name of dir.keys()) names.push(name);
  for (const name of names) await dir.removeEntry(name).catch(() => {});
  return dir;
})();

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.target !== 'engine') return;
  if (msg.type === 'ping') reply({ alive: true });
  if (msg.type === 'run') { run(msg.job); reply({ ok: true }); }
  if (msg.type === 'cancel') { running.get(msg.id)?.abort.abort(); reply({ ok: true }); }
  if (msg.type === 'stop') { running.get(msg.id)?.stop.abort(); reply({ ok: true }); }
  if (msg.type === 'pause') { setPaused(running.get(msg.id), true); reply({ ok: true }); }
  if (msg.type === 'resume') { setPaused(running.get(msg.id), false); reply({ ok: true }); }
});

/* ---------- pause, resume and speed limit ---------- */

function setPaused(ctx, paused) {
  if (!ctx || ctx.stats.live || ctx.paused === paused) return;
  ctx.paused = paused;
  if (!paused) wake(ctx);
  ctx.report?.();
}

const wake = (ctx) => { for (const resume of ctx.waiters.splice(0)) resume(); };

// Workers call this before starting more work: it waits while paused and throws once cancelled.
async function checkpoint(ctx) {
  while (ctx.paused && !ctx.abort.signal.aborted) await new Promise((resolve) => ctx.waiters.push(resolve));
  ctx.abort.signal.throwIfAborted();
}

const lane = { next: 0 }; // shared by all downloads so the limit is global
async function throttle(ctx, bytes) {
  const rate = (ctx.job.speedLimit || 0) * 1e6;
  if (!rate) return;
  const now = Date.now();
  lane.next = Math.max(lane.next, now) + bytes / rate * 1000;
  const wait = lane.next - now - 1000; // a one second burst is fine
  if (wait > 0) await sleep(ctx, wait);
}

/* ---------- one job ---------- */

async function run(job) {
  if (running.has(job.id)) return;
  const ctx = {
    job,
    abort: new AbortController(),
    stop: new AbortController(),
    stats: { bytes: 0, done: 0, total: 0, seconds: 0, live: false, unit: job.kind === 'file' ? 'bytes' : 'parts' },
    keys: new Map(),
    waiters: [],
    paused: false,
    active: 0,  // seconds spent downloading (pauses excluded)
    speed: 0
  };
  ctx.abort.signal.addEventListener('abort', () => wake(ctx));
  running.set(job.id, ctx);
  const update = (patch) => send({ type: 'job-update', id: job.id, patch }).catch(() => {});
  let lastTick = Date.now(), lastBytes = 0;
  const report = () => update({ ...ctx.stats, speed: ctx.speed, elapsed: ctx.active, paused: ctx.paused });
  ctx.report = report;
  const timer = setInterval(() => {
    const now = Date.now();
    const dt = Math.max(0.05, (now - lastTick) / 1000);
    lastTick = now;
    if (ctx.paused) ctx.speed = 0;
    else {
      ctx.active += dt;
      const instant = (ctx.stats.bytes - lastBytes) / dt;
      ctx.speed = ctx.speed ? ctx.speed * 0.6 + instant * 0.4 : instant;
    }
    lastBytes = ctx.stats.bytes;
    report();
  }, 400);
  ctx.phase = async (patch) => { clearInterval(timer); ctx.paused = false; ctx.speed = 0; await report(); await update(patch); };
  ctx.note = (note) => update({ note });
  try {
    ctx.dir = await ready;
    if (job.kind === 'file') {
      const file = await tempFile(ctx, 'f', (out) => streamTo(ctx, out, job.url));
      await ctx.phase({ state: 'saving', step: 'step_saving' });
      await save(ctx, file, `${job.name}.${job.ext}`);
    } else {
      await finish(ctx, job.kind === 'hls' ? await hls(ctx) : await dash(ctx));
    }
    clearInterval(timer);
    await update({ state: 'done', paused: false });
  } catch (e) {
    clearInterval(timer);
    if (!ctx.abort.signal.aborted) {
      console.error(e);
      ctx.abort.abort();
      await update({ state: 'error', paused: false, error: e.name === 'QuotaExceededError' ? 'err_quota' : e.message, errorParams: e.params });
    }
  } finally {
    clearInterval(timer);
    for (const n of ['v', 'a', 'f']) await ctx.dir?.removeEntry(`${job.id}-${n}`).catch(() => {});
    running.delete(job.id);
    if (!running.size) send({ type: 'engine-idle' }).catch(() => {});
  }
}

async function tempFile(ctx, name, fill) {
  const handle = await ctx.dir.getFileHandle(`${ctx.job.id}-${name}`, { create: true });
  const out = await handle.createWritable();
  try { await fill(out); } catch (e) { await out.abort().catch(() => {}); throw e; }
  await out.close();
  return handle.getFile();
}

const options = (ctx, extra) => ({ headers: ctx.job.headers, signal: ctx.abort.signal, ...extra });

// Downloads parts in parallel and writes them to the file in order.
async function inOrder(ctx, items, load, write) {
  const width = Math.max(1, ctx.job.connections || 5);
  const queue = [];
  let i = 0;
  while (i < items.length || queue.length) {
    while (i < items.length && queue.length < width) {
      await checkpoint(ctx);
      const item = items[i++];
      const p = load(item);
      p.catch(() => {});
      queue.push([item, p]);
    }
    const [item, p] = queue.shift();
    await write(item, await p);
  }
}

// Streams one big file to disk without holding it in memory. While paused the connection is closed;
// on resume the download continues from the same byte (or skips ahead when the server ignores Range).
async function streamTo(ctx, out, url) {
  let res = await request(url, options(ctx));
  const length = +res.headers.get('content-length') || 0;
  const encoded = !!res.headers.get('content-encoding');
  ctx.stats.total += length;
  let reader = res.body.getReader();
  let got = 0, skip = 0, retries = 0;
  const reopen = async () => {
    await reader.cancel().catch(() => {});
    await checkpoint(ctx);
    res = await request(url, options(ctx, { from: got }));
    skip = res.status === 206 ? 0 : got;
    reader = res.body.getReader();
  };
  for (;;) {
    if (ctx.paused) await reopen();
    let chunk;
    try { chunk = await reader.read(); }
    catch (e) {
      if (ctx.abort.signal.aborted || encoded || !length || ++retries > 3) throw e;
      await sleep(ctx, 800 * retries);
      await reopen();
      continue;
    }
    if (chunk.done) {
      if (length && got < length && !encoded) {
        if (++retries > 3) throw fail('err_interrupted');
        await reopen();
        continue;
      }
      break;
    }
    let data = chunk.value;
    if (skip) {
      const drop = Math.min(skip, data.length);
      skip -= drop;
      data = data.subarray(drop);
      if (!data.length) continue;
    }
    await out.write(data);
    got += data.length;
    ctx.stats.bytes += data.length;
    if (length) ctx.stats.done += data.length;
    await throttle(ctx, data.length);
  }
}

/* ---------- HLS ---------- */

function keyFor(ctx, url) {
  if (!ctx.keys.has(url)) {
    ctx.keys.set(url, getBytes(url, options(ctx)).then((raw) => crypto.subtle.importKey('raw', raw, 'AES-CBC', false, ['decrypt'])));
  }
  return ctx.keys.get(url);
}

async function part(ctx, p, seq) {
  let bytes = await getBytes(p.url, options(ctx, { range: p.range }));
  await throttle(ctx, bytes.length);
  if (p.key) {
    let iv = new Uint8Array(16);
    if (p.key.iv) {
      const hex = p.key.iv.replace(/^0x/i, '').padStart(32, '0');
      iv = Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16));
    } else new DataView(iv.buffer).setUint32(12, seq);
    bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, await keyFor(ctx, p.key.url), bytes));
  }
  return bytes;
}

async function loadPlaylist(ctx, url) {
  const res = await getText(url, options(ctx));
  const pl = parseM3u8(res.text, res.url);
  if (pl.drm) throw fail('err_drm');
  return pl;
}

const sleep = (ctx, ms) => new Promise((resolve) => {
  const done = () => { clearTimeout(t); ctx.stop.signal.removeEventListener('abort', done); ctx.abort.signal.removeEventListener('abort', done); resolve(); };
  const t = setTimeout(done, ms);
  ctx.stop.signal.addEventListener('abort', done);
  ctx.abort.signal.addEventListener('abort', done);
});

async function hlsTrack(ctx, url, first, name, countsTime) {
  let ext = 'ts';
  const file = await tempFile(ctx, name, async (out) => {
    let pl = first, lastSeq = -1, lastMap = '', lastNew = Date.now(), failures = 0, wrote = false;
    const write = async (seg, bytes) => {
      await out.write(bytes);
      lastSeq = seg.seq;
      ctx.stats.bytes += bytes.length;
      ctx.stats.done++;
      if (countsTime) ctx.stats.seconds += seg.dur;
    };
    const load = (seg) => part(ctx, seg, seg.seq);
    for (;;) {
      const fresh = pl ? pl.segments.filter((s) => s.seq > lastSeq) : [];
      // group consecutive parts that share the same init segment
      for (let i = 0; i < fresh.length;) {
        const map = fresh[i].map;
        const mapId = map ? `${map.url}|${map.range}` : '';
        let j = i;
        while (j < fresh.length && (fresh[j].map ? `${fresh[j].map.url}|${fresh[j].map.range}` : '') === mapId) j++;
        if (mapId && mapId !== lastMap) {
          await out.write(await part(ctx, map, fresh[i].seq));
          lastMap = mapId;
          ext = 'mp4';
        }
        await inOrder(ctx, fresh.slice(i, j), load, write);
        wrote = true;
        i = j;
        if (ctx.stop.signal.aborted) return;
      }
      if (fresh.length) lastNew = Date.now();
      if (pl && !pl.live) break;
      if (ctx.stop.signal.aborted || Date.now() - lastNew > 60000) break;
      await sleep(ctx, Math.max(1000, (pl?.target || 4) * 500));
      if (ctx.abort.signal.aborted) throw fail('err_cancelled');
      if (ctx.stop.signal.aborted) break;
      try { pl = await loadPlaylist(ctx, url); failures = 0; }
      catch (e) {
        if (ctx.abort.signal.aborted || ++failures > 4) break;
        pl = null;
      }
    }
    if (!wrote) throw fail('err_noPart');
  });
  if (ext === 'ts') {
    const head = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    if (String.fromCharCode(...head) === 'ID3' || (head[0] === 0xff && (head[1] & 0xf0) === 0xf0)) ext = 'aac';
  }
  return { file, ext };
}

async function hls(ctx) {
  const { job, stats } = ctx;
  let pl = await loadPlaylist(ctx, job.url);
  let videoUrl = job.url, audioUrl = null, audioPl = null;
  if (pl.master) {
    const variant = pl.variants[job.quality] || pl.variants[0];
    const audio = pickAudio(pl, variant);
    videoUrl = variant.url;
    audioUrl = audio?.url || null;
    pl = await loadPlaylist(ctx, videoUrl);
    if (audioUrl) audioPl = await loadPlaylist(ctx, audioUrl);
  }
  if (!pl.segments?.length) throw fail('err_noSegments');
  stats.live = pl.live;
  stats.total = pl.live ? 0 : pl.segments.length + (audioPl?.segments.length || 0);
  const tracks = await Promise.all([
    hlsTrack(ctx, videoUrl, pl, 'v', true),
    audioPl ? hlsTrack(ctx, audioUrl, audioPl, 'a', false) : null
  ]);
  return { video: tracks[0], audio: tracks[1], webm: false };
}

/* ---------- DASH ---------- */

async function dash(ctx) {
  const { job, stats } = ctx;
  const res = await getText(job.url, options(ctx));
  const m = parseMpd(res.text, res.url);
  if (m.drm) throw fail('err_drm');
  if (m.live) throw fail('err_liveDash');
  if (m.periods > 1) ctx.note('note_multiPeriod');
  const video = m.video[job.quality] || m.video[0];
  const audio = m.audio[0];
  const reps = [video, audio].filter(Boolean);
  if (!reps.length) throw fail('err_noStream');
  stats.total = reps.reduce((n, r) => n + (r.segments[0]?.whole ? 0 : r.segments.length), 0);
  stats.unit = reps.every((r) => r.segments[0]?.whole) ? 'bytes' : 'parts';

  const track = async (rep, name) => {
    if (!rep) return null;
    if (!rep.segments.length) throw fail('err_dashUnsupported');
    const file = await tempFile(ctx, name, async (out) => {
      if (rep.segments[0].whole) return streamTo(ctx, out, rep.segments[0].url);
      await inOrder(ctx, rep.segments,
        async (s) => {
          const bytes = await getBytes(s.url, options(ctx, { range: s.range }));
          await throttle(ctx, bytes.length);
          return bytes;
        },
        async (_, bytes) => {
          await out.write(bytes);
          stats.bytes += bytes.length;
          stats.done++;
        });
    });
    return { file, ext: rep.webm ? 'webm' : 'mp4' };
  };
  const [v, a] = await Promise.all([track(video, 'v'), track(audio, 'a')]);
  return { video: v || a, audio: v ? a : null, webm: reps.every((r) => r.webm) };
}

/* ---------- merging and saving ---------- */

// One merge at a time so memory does not run out.
const mux = (ctx, tracks) => navigator.locks.request('mux', () => muxNow(ctx, tracks));

async function muxNow(ctx, { video, audio, webm }) {
  const { FFmpeg } = await import('./vendor/ffmpeg/index.js');
  const ff = new FFmpeg();
  const log = [];
  ff.on('log', ({ message }) => { log.push(message); if (log.length > 40) log.shift(); });
  const stop = () => ff.terminate();
  ctx.abort.signal.addEventListener('abort', stop);
  try {
    ctx.abort.signal.throwIfAborted();
    await ff.load({
      coreURL: chrome.runtime.getURL('vendor/core/ffmpeg-core.js'),
      wasmURL: chrome.runtime.getURL('vendor/core/ffmpeg-core.wasm')
    });
    await ff.createDir('/in');
    const blobs = [{ name: 'video', data: video.file }];
    if (audio) blobs.push({ name: 'audio', data: audio.file });
    await ff.mount('WORKERFS', { blobs }, '/in');
    const ext = webm ? 'webm' : 'mp4';
    const args = ['-i', '/in/video'];
    if (audio) args.push('-i', '/in/audio', '-map', '0:v:0', '-map', '1:a:0');
    else args.push('-map', '0:v:0?', '-map', '0:a:0?');
    args.push('-c', 'copy', `out.${ext}`);
    const code = await ff.exec(args);
    if (code !== 0) throw new Error(`ffmpeg ${code}: ${log.slice(-4).join(' ')}`);
    const data = await ff.readFile(`out.${ext}`);
    if (!data.length) throw fail('err_emptyOutput');
    return { blob: new Blob([data], { type: `video/${ext}` }), ext };
  } finally {
    ctx.abort.signal.removeEventListener('abort', stop);
    ff.terminate();
  }
}

async function save(ctx, blob, filename) {
  ctx.abort.signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  try {
    const res = await send({ type: 'save', url, filename, saveAs: ctx.job.saveAs });
    if (res.error) throw new Error(res.error);
    await send({ type: 'job-update', id: ctx.job.id, patch: { downloadId: res.downloadId } });
    for (;;) {
      const { state } = await send({ type: 'download-state', downloadId: res.downloadId });
      if (state === 'complete') return;
      if (state !== 'in_progress') throw fail('err_saveFailed');
      await new Promise((r) => setTimeout(r, 500));
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function finish(ctx, tracks) {
  const { name } = ctx.job;
  const size = tracks.video.file.size + (tracks.audio?.file.size || 0);
  await ctx.phase({ state: 'saving', step: 'step_merging' });
  let result = null;
  if (size < MUX_LIMIT) {
    try { result = await mux(ctx, tracks); }
    catch (e) { console.warn(e); }
  }
  ctx.abort.signal.throwIfAborted();
  if (result) return save(ctx, result.blob, `${name}.${result.ext}`);
  await ctx.note(tracks.audio ? 'note_separateTracks' : 'note_rawFile');
  await save(ctx, tracks.video.file, `${name}.${tracks.video.ext}`);
  if (tracks.audio) await save(ctx, tracks.audio.file, `${name} (audio).${tracks.audio.ext === 'mp4' ? 'm4a' : tracks.audio.ext}`);
}
