import { fail } from './util.js';

const attrs = (s) => {
  const o = {};
  for (const m of s.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) o[m[1]] = m[2].replace(/^"|"$/g, '');
  return o;
};

export function parseM3u8(text, base) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines[0]?.startsWith('#EXTM3U')) throw fail('err_notHls');
  const abs = (u) => new URL(u, base).href;

  if (lines.some((l) => l.startsWith('#EXT-X-STREAM-INF'))) {
    const variants = [], audios = [];
    let pending = null, drm = false;
    for (const l of lines) {
      if (l.startsWith('#EXT-X-STREAM-INF:')) pending = attrs(l.slice(18));
      else if (l.startsWith('#EXT-X-MEDIA:')) {
        const a = attrs(l.slice(13));
        if (a.TYPE === 'AUDIO' && a.URI) audios.push({ group: a['GROUP-ID'], name: a.NAME, lang: a.LANGUAGE, isDefault: a.DEFAULT === 'YES', url: abs(a.URI) });
      } else if (l.startsWith('#EXT-X-SESSION-KEY:')) drm ||= isDrmKey(attrs(l.slice(19)));
      else if (!l.startsWith('#') && pending) {
        variants.push({
          url: abs(l),
          bandwidth: +pending.BANDWIDTH || 0,
          width: +(pending.RESOLUTION || '').split('x')[0] || 0,
          height: +(pending.RESOLUTION || '').split('x')[1] || 0,
          audioGroup: pending.AUDIO
        });
        pending = null;
      }
    }
    variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    return { master: true, variants, audios, drm };
  }

  const segments = [];
  let seq = 0, key = null, map = null, dur = 0, range = null, nextOffset = 0;
  let ended = false, target = 5, drm = false;
  const byterange = (v) => {
    const [len, off] = v.split('@').map(Number);
    const start = off ?? nextOffset;
    nextOffset = start + len;
    return [start, start + len - 1];
  };
  for (const l of lines) {
    if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = +l.split(':')[1];
    else if (l.startsWith('#EXT-X-TARGETDURATION:')) target = +l.split(':')[1];
    else if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8));
    else if (l.startsWith('#EXT-X-BYTERANGE:')) range = byterange(l.slice(17));
    else if (l.startsWith('#EXT-X-KEY:')) {
      const a = attrs(l.slice(11));
      if (a.METHOD === 'NONE') key = null;
      else if (isDrmKey(a)) drm = true;
      else key = { url: abs(a.URI), iv: a.IV || null };
    } else if (l.startsWith('#EXT-X-MAP:')) {
      const a = attrs(l.slice(11));
      map = { url: abs(a.URI), range: a.BYTERANGE ? byterange(a.BYTERANGE) : null, key };
      nextOffset = 0;
    } else if (l === '#EXT-X-ENDLIST') ended = true;
    else if (!l.startsWith('#')) {
      segments.push({ url: abs(l), range, key, map, dur, seq: seq++ });
      range = null;
    }
  }
  return { master: false, segments, live: !ended, target, drm, duration: segments.reduce((s, x) => s + x.dur, 0) };
}

// Only plain AES-128 is supported. SAMPLE-AES, FairPlay, Widevine and the like count as DRM.
function isDrmKey(a) {
  if (a.METHOD === 'NONE') return false;
  return a.METHOD !== 'AES-128' || (a.KEYFORMAT && a.KEYFORMAT !== 'identity');
}

export function pickAudio(master, variant) {
  const group = master.audios.filter((a) => a.group === variant.audioGroup && a.url !== variant.url);
  return group.find((a) => a.isDefault) || group[0] || null;
}
