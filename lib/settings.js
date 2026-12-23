// User settings, kept in chrome.storage.local under one key. Every page and the service worker read them from here.

export const DEFAULTS = {
  language: 'auto',     // auto | en | tr | de | es | fr | ru
  theme: 'auto',        // auto | light | dark
  quality: 'highest',   // highest | lowest | a height cap such as 1080
  saveAs: false,        // ask where to save every file
  subfolder: '',        // folder inside the browser's download folder
  template: '{title}',  // file name template: {title} {site} {date}
  addRes: true,         // add "(720p)" to the name when several qualities exist
  connections: 5,       // parallel segment downloads
  speedLimit: 0,        // MB/s, 0 = unlimited
  minSize: 0.1,         // MB, smaller direct files are ignored
  badge: true,          // progress and detection badge on the toolbar icon
  notify: true,         // notification when a download finishes or fails
  updateCheck: true     // look for new versions on GitHub now and then
};

export const QUALITY_CAPS = ['2160', '1440', '1080', '720', '480', '360'];
const clamp = (n, lo, hi, fallback) => (Number.isFinite(+n) ? Math.min(hi, Math.max(lo, +n)) : fallback);

export function sanitize(raw = {}) {
  const s = { ...DEFAULTS, ...raw };
  if (!['auto', 'en', 'tr', 'de', 'es', 'fr', 'ru'].includes(s.language)) s.language = 'auto';
  if (!['auto', 'light', 'dark'].includes(s.theme)) s.theme = 'auto';
  if (!['highest', 'lowest', ...QUALITY_CAPS].includes(String(s.quality))) s.quality = 'highest';
  s.quality = String(s.quality);
  s.saveAs = !!s.saveAs;
  s.addRes = !!s.addRes;
  s.badge = !!s.badge;
  s.notify = !!s.notify;
  s.updateCheck = !!s.updateCheck;
  s.subfolder = folderName(s.subfolder);
  s.template = String(s.template || '').trim().slice(0, 120) || DEFAULTS.template;
  s.connections = Math.round(clamp(s.connections, 1, 8, DEFAULTS.connections));
  s.speedLimit = clamp(s.speedLimit, 0, 1000, 0);
  s.minSize = clamp(s.minSize, 0, 1000, DEFAULTS.minSize);
  return s;
}

// "My videos/2026" -> safe relative path with forward slashes; anything odd is dropped.
export function folderName(value) {
  return String(value || '')
    .split(/[\\/]+/)
    .map((part) => part.replace(/[:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, ''))
    .filter(Boolean)
    .slice(0, 4)
    .join('/')
    .slice(0, 120);
}

export async function getSettings() {
  const { settings, saveAs } = await chrome.storage.local.get(['settings', 'saveAs']);
  const merged = { ...settings };
  // versions before 1.3 stored only this one flag
  if (merged.saveAs === undefined && saveAs !== undefined) merged.saveAs = !!saveAs;
  return sanitize(merged);
}

export async function setSettings(patch) {
  const next = sanitize({ ...(await getSettings()), ...patch });
  await chrome.storage.local.set({ settings: next });
  return next;
}

export async function resetSettings() {
  await chrome.storage.local.remove(['settings', 'saveAs']);
  return sanitize();
}

// cb(newSettings, oldSettings) whenever any page changes a setting
export function onSettings(cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    cb(sanitize(changes.settings.newValue), sanitize(changes.settings.oldValue));
  });
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === 'light' || theme === 'dark' ? theme : 'auto';
}

// Picks the preselected entry of a quality list: [{ res }] in any order. Returns an index.
export function pickQuality(list, quality) {
  const known = list.map((q, i) => ({ i, res: q.res || 0 })).filter((q) => q.res);
  if (!known.length) return 0;
  if (quality === 'lowest') return known.reduce((a, b) => (b.res < a.res ? b : a)).i;
  if (quality === 'highest') return known.reduce((a, b) => (b.res > a.res ? b : a)).i;
  const cap = +quality;
  const fits = known.filter((q) => q.res <= cap);
  return (fits.length ? fits.reduce((a, b) => (b.res > a.res ? b : a)) : known.reduce((a, b) => (b.res < a.res ? b : a))).i;
}
