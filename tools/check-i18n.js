#!/usr/bin/env node
// Checks the translations: every language has the same keys and placeholders as English,
// every key used in the code exists, and no key is left unused. Run by tools/build.js.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LOCALES = path.join(ROOT, '_locales');
const SOURCE_EXT = /\.(js|html)$/;
const SKIP = new Set(['tools', 'dist', 'node_modules', 'vendor', '_locales']);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (SOURCE_EXT.test(entry.name)) out.push(full);
  }
  return out;
}

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const problems = [];

const langs = fs.readdirSync(LOCALES);
const tables = Object.fromEntries(langs.map((l) => [l, JSON.parse(fs.readFileSync(path.join(LOCALES, l, 'messages.json'), 'utf8'))]));
const en = tables.en;
if (!en) throw new Error('_locales/en is missing');

for (const lang of langs) {
  const table = tables[lang];
  for (const key of Object.keys(en)) {
    if (!table[key]) { problems.push(`${lang}: missing "${key}"`); continue; }
    if (!table[key].message?.trim()) problems.push(`${lang}: "${key}" is empty`);
    else if (placeholders(table[key].message) !== placeholders(en[key].message)) problems.push(`${lang}: "${key}" has different {placeholders} than English`);
  }
  for (const key of Object.keys(table)) if (!en[key]) problems.push(`${lang}: "${key}" does not exist in English`);
}

// keys used by the code: t('key'), data-i18n="key", fail('key'), and keys stored as data ('err_quota')
const source = walk(ROOT).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const used = new Set();
for (const m of source.matchAll(/data-i18n(?:-title|-placeholder|-aria)?="(\w+)"/g)) used.add(m[1]);
for (const m of source.matchAll(/\b(?:t|fail)\(\s*'(\w+)'/g)) used.add(m[1]);
for (const m of source.matchAll(/['"`]((?:err|note|step|popup|opt|notify|engine)_\w+)['"`]/g)) used.add(m[1]);
used.add('extDescription'); // used by manifest.json
for (const key of used) if (!en[key]) problems.push(`code uses "${key}" but English has no such message`);
for (const key of Object.keys(en)) if (!used.has(key)) problems.push(`"${key}" is never used`);

if (problems.length) {
  console.error(problems.map((p) => `  - ${p}`).join('\n'));
  console.error(`\ni18n check failed (${problems.length} problems)`);
  process.exit(1);
}
console.log(`i18n ok: ${Object.keys(en).length} messages x ${langs.length} languages (${langs.join(', ')})`);
