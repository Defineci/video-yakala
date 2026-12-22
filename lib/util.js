export const isYouTube = (u) => {
  try { return /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|googlevideo\.com)$/.test(new URL(u).hostname); }
  catch { return false; }
};

// Errors carry a translation key (shown in the user's language) plus optional values for it.
export const fail = (key, params) => Object.assign(new Error(key), { params });

export function safeName(s) {
  const t = (s || 'video').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '');
  return t.slice(0, 120) || 'video';
}

export function fmtSize(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i < 2 ? 0 : 1)} ${u[i]}`;
}

export function fmtTime(sec) {
  if (!sec || !isFinite(sec)) return '';
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : m) + ':' + String(s).padStart(2, '0');
}

// Portrait videos use the usual name too: the short side counts (1080x1920 -> 1080p).
export const resolution = (v) => (v?.width && v?.height ? Math.min(v.width, v.height) : v?.height || 0);

export const extFromUrl = (u) => {
  try { return (new URL(u).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase(); }
  catch { return ''; }
};

// File name from the user's template. Unknown {tokens} are left out.
export function fileName(template, { title, site, date }) {
  const filled = String(template || '{title}').replace(/\{(\w+)\}/g, (_, k) => ({ title, site, date })[k] ?? '');
  return safeName(filled.trim() || title);
}

// Windows has no single quotes, so double quotes are used; dangerous characters are percent-encoded.
export function ytdlpCommand(url, referer) {
  const q = (s) => '"' + s.replace(/["`$\\!]/g, (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')) + '"';
  return `yt-dlp ${referer ? `--referer ${q(referer)} ` : ''}${q(url)}`;
}
