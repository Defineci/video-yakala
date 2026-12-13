#!/usr/bin/env node
// Video-Yakala.zip paketini üretir: depodaki dosyalar + npm'deki ffmpeg.wasm + simgeler.
// Kullanım: node tools/build.js        Çıktı: dist/Video-Yakala.zip
// Gerekenler: Node 18+, npm, tar ve zip komutları (GitHub Actions ubuntu-latest'te hazır).
//
// ffmpeg dosyalarının sha256 değerleri sabittir: paket, denenmiş dosyalarla birebir aynı değilse üretim durur.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const FOLDER = 'video-yakala';

const NPM = [
  {
    spec: '@ffmpeg/ffmpeg@0.12.15',
    files: {
      'dist/esm/classes.js': ['vendor/ffmpeg/classes.js', '7a829c898bdbc3a8806652a5502d9101178ce4e988a2c50b3abc1306ce4fc919'],
      'dist/esm/const.js': ['vendor/ffmpeg/const.js', '9e3bc9dd84781c81daf459e2c46eeec815edac35089832681d9a9a0f383060d0'],
      'dist/esm/errors.js': ['vendor/ffmpeg/errors.js', '619310d7ef5fe5fefa0a31927db862b7c291713cfef4d71753fa8aafd18f4db6'],
      'dist/esm/index.js': ['vendor/ffmpeg/index.js', 'cad19572420f7ead17272082d9582ebaed7f2856e19875542f83daf8d25d3b5d'],
      'dist/esm/types.js': ['vendor/ffmpeg/types.js', '72f80e6fd44fcd18b55c9a0deb3bc70b9bb37480cf969045ca4521f5a11300f5'],
      'dist/esm/utils.js': ['vendor/ffmpeg/utils.js', '8c2e0e16445f8d3a0acbb812f2c60541a92c88ed0bf9ffe96c52e7fb6c8b1d72'],
      'dist/esm/worker.js': ['vendor/ffmpeg/worker.js', 'feff0ac937ea225e997e1fae997a74f8b8d572423a526da59eb56624b1f3cde7']
    }
  },
  {
    spec: '@ffmpeg/core@0.12.10',
    files: {
      'dist/esm/ffmpeg-core.js': ['vendor/core/ffmpeg-core.js', '67a48f11645f85439f3fde4f2119042c16b374b910206b7a7a24f342e28dcae3'],
      'dist/esm/ffmpeg-core.wasm': ['vendor/core/ffmpeg-core.wasm', '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7']
    }
  }
];

const ICONS = {
  'icon16.png': '1d534f5c1476af468c1ac91299ac4ebccaf57510f48a8248593b995e9907a802',
  'icon48.png': 'ed128c0355cb3453353680d74a6e35d128f1459bd9bb94a3ae01308d32ff0678',
  'icon128.png': '496e157661f8606f77f19e7b0365aedc2ac5634e138c8bb0f743d92d66014fd8'
};

// pakete girmeyenler: geliştirici dosyaları ve üretim çıktısı
const SKIP_DIRS = new Set(['tools', 'dist', 'node_modules']);
const SKIP_FILES = new Set(['README.md', 'NOTLAR.md']);

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();

function copyRepo(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const src = path.join(from, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) copyRepo(src, path.join(to, entry.name));
    } else if (!SKIP_FILES.has(entry.name)) {
      fs.copyFileSync(src, path.join(to, entry.name));
    }
  }
}

function put(stage, rel, data, expected) {
  if (sha256(data) !== expected) throw new Error(`${rel}: sha256 beklenenden farklı, paket üretilmedi`);
  const file = path.join(stage, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vy-build-'));
  const stage = path.join(tmp, FOLDER);
  try {
    copyRepo(ROOT, stage);

    for (const pkg of NPM) {
      const tgz = run('npm', ['pack', pkg.spec, '--silent'], tmp).split('\n').pop();
      const dir = path.join(tmp, `x-${tgz}`);
      fs.mkdirSync(dir);
      run('tar', ['-xzf', path.join(tmp, tgz), '-C', dir]);
      for (const [from, [to, sha]] of Object.entries(pkg.files)) {
        put(stage, to, fs.readFileSync(path.join(dir, 'package', ...from.split('/'))), sha);
      }
    }

    const icons = JSON.parse(fs.readFileSync(path.join(__dirname, 'icons.json'), 'utf8'));
    for (const [name, sha] of Object.entries(ICONS)) put(stage, `icons/${name}`, Buffer.from(icons[name], 'base64'), sha);

    // manifest'in başvurduğu her dosya pakette olmalı
    const manifest = JSON.parse(fs.readFileSync(path.join(stage, 'manifest.json'), 'utf8'));
    const needed = [
      manifest.background.service_worker, manifest.action.default_popup,
      ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon),
      ...manifest.content_scripts.flatMap((c) => c.js),
      'engine.html', 'guncelle.js', 'Kur.bat', 'Kaldir.bat', 'OKUBENI.txt'
    ];
    const missing = needed.filter((f) => !fs.existsSync(path.join(stage, f)));
    if (missing.length) throw new Error(`Pakette eksik dosya: ${missing.join(', ')}`);

    fs.mkdirSync(DIST, { recursive: true });
    const out = path.join(DIST, 'Video-Yakala.zip');
    fs.rmSync(out, { force: true });
    run('zip', ['-qr', '-X', out, FOLDER], tmp);
    console.log(`Hazır: ${out} (${(fs.statSync(out).size / 1e6).toFixed(1)} MB), sürüm ${manifest.version}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main();
