import { DEFAULTS, getSettings, setSettings, resetSettings, onSettings, applyTheme, folderName } from './lib/settings.js';
import { loadI18n, applyI18n, watchLanguage, t } from './lib/i18n.js';
import { fileName } from './lib/util.js';
import { REPO_URL, RELEASES_URL, ISSUES_URL } from './lib/const.js';
import { autoCheck, checkLatest, markSeen, newer, onUpdateState, updateState } from './lib/update.js';

let cfg = await getSettings();
await loadI18n();
applyTheme(cfg.theme);
applyI18n();
document.title = `Video Yakala · ${t('opt_title')}`;
document.body.classList.remove('loading');

const $ = (id) => document.getElementById(id);
const fields = [...document.querySelectorAll('[data-setting]')];

function show(settings) {
  for (const input of fields) {
    const value = settings[input.dataset.setting];
    if (input.type === 'checkbox') input.checked = !!value;
    else input.value = String(value);
  }
  updateExample(settings);
}

function updateExample(settings) {
  const pick = (id) => $(id);
  const template = pick('template').value || settings.template;
  const folder = folderName(pick('subfolder').value);
  let name = fileName(template, { title: 'My video', site: 'example.com', date: new Date().toISOString().slice(0, 10) });
  if (pick('addRes').checked) name += ' (720p)';
  $('example').textContent = `${folder ? folder + '/' : ''}${name}.mp4`;
}

let savedTimer;
function flash() {
  const badge = $('saved');
  badge.classList.add('on');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => badge.classList.remove('on'), 1400);
}

for (const input of fields) {
  input.addEventListener('input', () => updateExample(cfg));
  input.addEventListener('change', async () => {
    const key = input.dataset.setting;
    const value = input.type === 'checkbox' ? input.checked : typeof DEFAULTS[key] === 'number' ? +input.value : input.value;
    cfg = await setSettings({ [key]: value });
    show(cfg);   // shows the cleaned-up value (for example a folder name without forbidden characters)
    flash();
  });
}

onSettings((now) => { cfg = now; applyTheme(now.theme); show(now); });
watchLanguage(() => { applyI18n(); document.title = `Video Yakala · ${t('opt_title')}`; describeUpdater(); showBanner(); });

$('reset').onclick = async () => {
  if (!confirm(t('opt_resetConfirm'))) return;
  cfg = await resetSettings();
  applyTheme(cfg.theme);
  show(cfg);
  flash();
};

/* ---------- version and updates ---------- */

const version = chrome.runtime.getManifest().version;
$('version').textContent = version;
$('repo').href = REPO_URL;
$('releases').href = RELEASES_URL;
$('issues').href = ISSUES_URL;

let updaterOn = false;
let build = '';

async function describeUpdater() {
  try {
    const res = await fetch(chrome.runtime.getURL('guncelleme.json'), { cache: 'no-store' });
    updaterOn = res.ok;
    build = res.ok ? (await res.text()).trim().slice(0, 7) : '';
  } catch { updaterOn = false; }
  $('autoState').textContent = updaterOn ? t('opt_autoOn', { build }) : t('opt_autoOff');
}
await describeUpdater();

// The line at the top with the red dot: a newer version exists, or one has arrived since the last visit.
let justInstalled = '';
async function showBanner() {
  const { available, installed } = await updateState();
  if (installed) {
    justInstalled = installed; // stays on screen for this visit; the dot on the gear goes away
    await markSeen();
  }
  $('banner').hidden = !(available || justInstalled);
  const link = $('bannerLink');
  if (available) {
    $('bannerText').textContent = t(updaterOn ? 'opt_newAuto' : 'opt_newManual', { version: available });
    link.textContent = t('opt_download');
    link.href = RELEASES_URL;
    link.hidden = updaterOn;
  } else if (justInstalled) {
    $('bannerText').textContent = t('opt_updated', { version: justInstalled });
    link.textContent = t('opt_whatsNew');
    link.href = `${REPO_URL}/commits/main`;
    link.hidden = false;
  }
}
onUpdateState(showBanner);
await showBanner();
autoCheck(10 * 60e3);

$('check').onclick = async () => {
  const state = $('updateState');
  state.removeAttribute('data-i18n');
  state.textContent = t('opt_checking');
  try {
    const latest = await checkLatest();
    state.textContent = newer(latest, version)
      ? t(updaterOn ? 'opt_newAuto' : 'opt_newManual', { version: latest })
      : t('opt_upToDate');
  } catch {
    state.textContent = t('opt_checkFailed');
  }
};

show(cfg);
