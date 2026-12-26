// Notices new versions: looks at GitHub now and then and remembers what it saw, so the popup and the settings
// page can show a red dot. Installing stays the job of the updater (guncelle.js) or of the user.
import { RAW_MANIFEST_URL } from './const.js';
import { getSettings } from './settings.js';

const KEY = 'updateState'; // in chrome.storage.local: { latest, checked, installed }
const HOUR = 3600e3;

const version = () => chrome.runtime.getManifest().version;

export function newer(a, b) {
  const x = String(a || '').split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

const load = async () => (await chrome.storage.local.get(KEY))[KEY] || {};
const save = async (patch) => chrome.storage.local.set({ [KEY]: { ...(await load()), ...patch } });

// available: a newer version that is on GitHub; installed: one that arrived since the settings were last opened
export async function updateState() {
  const state = await load();
  return {
    available: newer(state.latest, version()) ? state.latest : '',
    installed: state.installed === version() ? state.installed : ''
  };
}

// Asks GitHub which version is in the main branch.
export async function checkLatest() {
  await save({ checked: Date.now() });
  const res = await fetch(RAW_MANIFEST_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(String(res.status));
  const latest = String((await res.json()).version);
  await save({ latest });
  return latest;
}

// The automatic check: only when switched on in the settings, and not more often than maxAge.
export async function autoCheck(maxAge = HOUR) {
  if (!(await getSettings()).updateCheck) return;
  if (Date.now() - ((await load()).checked || 0) < maxAge) return;
  await checkLatest().catch(() => {}); // offline or GitHub unreachable: the next round tries again
}

// for chrome.runtime.onInstalled
export function noteInstalled({ reason, previousVersion }) {
  if (reason === 'update' && previousVersion && previousVersion !== version()) save({ installed: version() });
}

export const markSeen = () => save({ installed: '' });

export function onUpdateState(cb) {
  chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes[KEY]) cb(); });
}
