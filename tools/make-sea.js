#!/usr/bin/env node
// Builds the Windows setup program with Node's single-executable feature:
//   dist/Video-Yakala-Setup.exe   (dist/Video-Yakala-Setup on Linux and macOS, for tests)
// It contains the Node runtime, tools/installer.js, guncelle.js and dist/extension.pack (run tools/build.js first).
// Run it on the operating system the program is meant for: the runtime that runs this script is copied.
// Needs Node 20.12+ and network access to the npm registry (postject, pinned below).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const win = process.platform === 'win32';
const q = (s) => `"${s}"`;
const sh = (command) => execSync(command, { stdio: 'inherit', cwd: ROOT });

// signtool.exe is part of the Windows SDK; it is not on the PATH on GitHub's runners
function findSigntool() {
  const base = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  try {
    for (const version of fs.readdirSync(base).sort().reverse()) {
      const candidate = path.join(base, version, 'x64', 'signtool.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* no Windows SDK */ }
  return 'signtool';
}

const pack = path.join(DIST, 'extension.pack');
if (!fs.existsSync(pack)) throw new Error('dist/extension.pack is missing; run tools/build.js first');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vy-sea-'));
try {
  const config = path.join(tmp, 'sea-config.json');
  const blob = path.join(tmp, 'sea-prep.blob');
  fs.writeFileSync(config, JSON.stringify({
    main: path.join(__dirname, 'installer.js'),
    output: blob,
    disableExperimentalSEAWarning: true,
    assets: { pack, 'guncelle.js': path.join(ROOT, 'guncelle.js') }
  }));
  sh(`${q(process.execPath)} --experimental-sea-config ${q(config)}`);

  const out = path.join(DIST, win ? 'Video-Yakala-Setup.exe' : 'Video-Yakala-Setup');
  fs.rmSync(out, { force: true });
  fs.copyFileSync(process.execPath, out);
  if (win) {
    // Node's own Authenticode signature would be invalid after the program is added, so it is removed first.
    try { execSync(`${q(findSigntool())} remove /s ${q(out)}`, { stdio: 'inherit' }); }
    catch { console.log('Note: could not remove the signature (node.exe was not signed or signtool.exe was not found).'); }
  }
  sh(`npx --yes postject@1.0.0-alpha.6 ${q(out)} NODE_SEA_BLOB ${q(blob)} --sentinel-fuse ${FUSE}`);
  if (!win) fs.chmodSync(out, 0o755);
  console.log(`Ready: ${out} (${(fs.statSync(out).size / 1e6).toFixed(0)} MB)`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
