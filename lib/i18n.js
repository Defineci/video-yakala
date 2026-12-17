// Small translation layer on top of Chrome's _locales files. The language follows the browser's
// interface language unless the user picks one in Settings. Messages look like "Done: {name}".
import { getSettings, onSettings } from './settings.js';

export const LANGS = { en: 'English', tr: 'Türkçe', de: 'Deutsch', es: 'Español', fr: 'Français', ru: 'Русский' };

const files = new Map();
let messages = {};
let fallback = {};
let current = 'en';
let loading = null;

const read = (code) => {
  if (!files.has(code)) {
    files.set(code, fetch(chrome.runtime.getURL(`_locales/${code}/messages.json`)).then((r) => r.json()).catch(() => ({})));
  }
  return files.get(code);
};

export function resolveLanguage(pref, ui) {
  if (pref && pref !== 'auto' && LANGS[pref]) return pref;
  let browser = ui;
  if (!browser) {
    try { browser = chrome.i18n.getUILanguage(); } catch { browser = navigator.language; }
  }
  const base = String(browser || 'en').toLowerCase().split(/[-_]/)[0];
  return LANGS[base] ? base : 'en';
}

// Call once before using t(). Service workers cannot use top-level await, so they call it inside handlers.
export function loadI18n() {
  loading = (async () => {
    current = resolveLanguage((await getSettings()).language);
    [fallback, messages] = await Promise.all([read('en'), read(current)]);
  })();
  return loading;
}

export const ready = () => loading || loadI18n();
export const language = () => current;

export function t(key, params) {
  const text = messages[key]?.message ?? fallback[key]?.message ?? key;
  return params ? text.replace(/\{(\w+)\}/g, (_, name) => params[name] ?? '') : text;
}

// Translates elements marked data-i18n / data-i18n-title / data-i18n-placeholder / data-i18n-aria.
export function applyI18n(root = document) {
  document.documentElement.lang = current;
  for (const node of root.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  for (const node of root.querySelectorAll('[data-i18n-title]')) node.title = t(node.dataset.i18nTitle);
  for (const node of root.querySelectorAll('[data-i18n-placeholder]')) node.placeholder = t(node.dataset.i18nPlaceholder);
  for (const node of root.querySelectorAll('[data-i18n-aria]')) node.setAttribute('aria-label', t(node.dataset.i18nAria));
}

// Reloads the messages and calls cb when the language setting changes while a page is open.
export function watchLanguage(cb) {
  onSettings(async (now, before) => {
    if (now.language === before.language) return;
    await loadI18n();
    cb();
  });
}
