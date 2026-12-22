#!/usr/bin/env node
// Video Yakala updater. No dependencies: Node 18 or newer is enough (or the bundled setup program).
//
//   node guncelle.js install "C:\path\to\video-yakala" owner/repo   once: saves the settings and creates the hourly task
//   node guncelle.js                                                applies the newest version from GitHub
//   node guncelle.js --force                                        rewrites the files even if the version is the same
//   node guncelle.js uninstall                                      removes the scheduled task and the settings
//
// The extension reloads itself when guncelleme.json changes.
// The names guncelle.js / guncelleme.json / VideoYakalaGuncelle are kept from the first versions on purpose:
// installs older than 1.3 look for exactly these names when they update themselves.

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const TASK = 'VideoYakalaGuncelle';
const HOME = process.env.VY_HOME || (process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'VideoYakala')
  : path.join(os.homedir(), '.video-yakala'));
const CONFIG = path.join(HOME, 'config.json');
const LOG = path.join(HOME, 'guncelle.log');
const SELF = typeof __filename === 'string' ? __filename : '';

let quiet = false; // the setup program prints its own, translated messages; the log file still gets everything
function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.join(' ')}`;
  if (!quiet) console.log(line);
  try {
    fs.mkdirSync(HOME, { recursive: true });
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 200 * 1024) fs.writeFileSync(LOG, '');
    fs.appendFileSync(LOG, line + '\n');
  } catch { /* keep going if the log cannot be written */ }
}

const readConfig = () => JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const writeConfig = (cfg) => { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, as, headers = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'video-yakala-updater', Accept: 'application/vnd.github+json', ...headers },
    signal: AbortSignal.timeout(30000)
  });
  if (res.status === 304) return { notModified: true };
  if (!res.ok) {
    const e = new Error(`${url} -> HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  const body = as === 'json' ? await res.json() : Buffer.from(await res.arrayBuffer());
  return as === 'json' ? { body, etag: res.headers.get('etag') } : body;
}

// Files written into the extension folder. vendor/ (the 31 MB ffmpeg) is not in the repo and stays where it is;
// tools/ and dist/ are for building the release and are not part of the extension.
function wanted(p) {
  const parts = p.split('/');
  if (p.startsWith('/') || parts.some((s) => s === '..' || s === '' || s.startsWith('.'))) return false;
  if (['vendor', 'tools', 'dist', 'node_modules'].includes(parts[0]) || p === 'guncelleme.json') return false;
  return /\.(js|json|html|css|png|svg)$/i.test(p);
}

const blobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

// Windows may refuse to write while the browser reads the file; try again a few times.
async function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let i = 0; ; i++) {
    try {
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, data);
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      if (i >= 8) throw e;
      await sleep(250);
    }
  }
}

async function update({ force = false } = {}) {
  const cfg = readConfig();
  const api = cfg.apiBase || 'https://api.github.com';
  const raw = cfg.rawBase || 'https://raw.githubusercontent.com';
  const target = path.resolve(cfg.target);

  // A conditional request: when nothing changed GitHub answers 304, which is tiny and not counted against the rate limit.
  const latest = await get(`${api}/repos/${cfg.repo}/commits/${cfg.branch}`, 'json',
    cfg.etag && cfg.lastSha && !force ? { 'If-None-Match': cfg.etag } : {});
  if (latest.notModified) { log('up to date', cfg.lastSha.slice(0, 7)); return false; }
  const sha = latest.body.sha;
  if (!/^[0-9a-f]{40}$/.test(sha || '')) throw new Error('GitHub did not return a valid version id');
  if (sha === cfg.lastSha && !force) {
    if (latest.etag && latest.etag !== cfg.etag) writeConfig({ ...cfg, etag: latest.etag });
    log('up to date', sha.slice(0, 7));
    return false;
  }

  const { body: tree } = await get(`${api}/repos/${cfg.repo}/git/trees/${sha}?recursive=1`, 'json');
  if (tree.truncated) throw new Error('The repository listing is too large and was cut off');
  const entries = tree.tree.filter((e) => e.type === 'blob' && wanted(e.path));
  if (!entries.some((e) => e.path === 'manifest.json')) throw new Error('manifest.json is missing in the repository');

  // Only files that differ from the ones on disk are downloaded (compared with Git's own hash).
  // Everything is downloaded and verified first; if one file is damaged nothing is touched.
  const local = (p) => { try { return fs.readFileSync(path.join(target, ...p.split('/'))); } catch { return null; } };
  const files = new Map();
  for (const e of entries) {
    const old = force ? null : local(e.path);
    if (old && blobSha(old) === e.sha) continue;
    const buf = await get(`${raw}/${cfg.repo}/${sha}/${e.path.split('/').map(encodeURIComponent).join('/')}`);
    if (blobSha(buf) !== e.sha) throw new Error(`${e.path} arrived damaged, will retry`);
    files.set(e.path, buf);
  }
  const manifest = JSON.parse((files.get('manifest.json') || local('manifest.json')).toString('utf8'));
  if (manifest.name !== 'Video Yakala') throw new Error('manifest.json does not belong to this extension');

  const current = fs.existsSync(path.join(target, 'manifest.json'))
    ? JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8')) : null;
  if (!current || current.name !== 'Video Yakala') throw new Error(`${target} does not look like a Video Yakala folder`);

  // the manifest and the notification file go last so the extension never sees a half-finished update
  for (const [p, buf] of files) if (p !== 'manifest.json') await write(path.join(target, ...p.split('/')), buf);
  if (files.has('manifest.json')) await write(path.join(target, 'manifest.json'), files.get('manifest.json'));
  // the extension reloads when this file changes, so it only changes when an extension file did
  const stamp = path.join(target, 'guncelleme.json');
  if (files.size || !fs.existsSync(stamp)) await write(stamp, sha + '\n');

  if (files.has('guncelle.js')) await write(path.join(HOME, 'guncelle.js'), files.get('guncelle.js'));
  if (!fs.existsSync(path.join(target, 'vendor', 'core', 'ffmpeg-core.wasm'))) {
    log('warning: vendor/core/ffmpeg-core.wasm is missing; merging to MP4 will not work. Install the full package once more.');
  }
  writeConfig({ ...cfg, lastSha: sha, etag: latest.etag || undefined });
  log(files.size
    ? `updated ${current.version} -> ${manifest.version} (${files.size} files, ${sha.slice(0, 7)})`
    : `up to date ${sha.slice(0, 7)} (no extension file changed)`);
  return files.size > 0;
}

function ps(script) {
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { stdio: 'pipe' });
}

// The task starts a tiny script through wscript with the window style "hidden", so nothing ever flashes on screen.
function schedule(command) {
  const vbs = path.join(HOME, 'calistir.vbs');
  // UTF-16 with a byte order mark: without it wscript garbles user names with non-English letters
  fs.writeFileSync(vbs, `\ufeffCreateObject("WScript.Shell").Run "${command.replace(/"/g, '""')}", 0, False\r\n`, 'utf16le');
  const q = (s) => s.replace(/'/g, "''");
  ps(`
$a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument '//B //Nologo "${q(vbs)}"'
$t = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 3650)
$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName '${TASK}' -Action $a -Trigger $t -Settings $s -Force | Out-Null`);
}

// opts.exe: path of the setup program that runs the updater (used instead of node when there is no Node.js)
// opts.quiet: no progress text on the console (the setup program has its own)
async function install(args, opts = {}) {
  quiet = !!opts.quiet;
  const [target, repo, branch = 'main'] = args;
  if (!target || !/^[\w.-]+\/[\w.-]+$/.test(repo || '')) {
    console.log('Usage: node guncelle.js install "C:\\path\\to\\video-yakala" owner/repo');
    process.exit(1);
  }
  const dir = path.resolve(target);
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath) || JSON.parse(fs.readFileSync(manifestPath, 'utf8')).name !== 'Video Yakala') {
    console.log(`Error: ${dir} has no Video Yakala manifest.json. Give the folder the extension is loaded from.`);
    process.exit(1);
  }
  const extra = ['VY_API', 'VY_RAW'].some((k) => process.env[k]) ? { apiBase: process.env.VY_API, rawBase: process.env.VY_RAW } : {};
  writeConfig({ repo, branch, target: dir, ...extra });
  const installed = path.join(HOME, 'guncelle.js');
  if (SELF && path.resolve(SELF) !== path.resolve(installed)) fs.copyFileSync(SELF, installed);
  try { await update({ force: true }); }
  catch (e) { log('first update did not work:', e.message); console.log('If the repository is not ready yet this is fine; the hourly task tries again by itself.'); }
  const command = opts.exe ? `"${opts.exe}" --update` : `"${process.execPath}" "${installed}"`;
  if (process.env.VY_NOSCHEDULE) log('hourly task skipped (VY_NOSCHEDULE)');
  else if (process.platform === 'win32') {
    try { schedule(command); log('hourly task created'); }
    catch (e) { console.log('Could not create the scheduled task:', (e.stderr || e.message).toString().trim()); process.exit(1); }
  } else console.log('Scheduled tasks are only created on Windows; schedule the script yourself.');
  if (!quiet) console.log(`Setup complete. Settings folder: ${HOME}`);
}

// Removes the task and the settings. Files that are in use (the running setup program) are returned.
function uninstall({ keep = [], quiet: silent = false } = {}) {
  if (process.platform === 'win32') { try { ps(`Unregister-ScheduledTask -TaskName '${TASK}' -Confirm:$false`); } catch { /* there was none */ } }
  // without this file the extension's settings page shows that automatic updates are off
  try { fs.rmSync(path.join(readConfig().target, 'guncelleme.json'), { force: true }); } catch { /* never installed */ }
  const left = [];
  if (fs.existsSync(HOME)) {
    for (const name of fs.readdirSync(HOME)) {
      const full = path.join(HOME, name);
      if (keep.includes(name)) continue;
      try { fs.rmSync(full, { recursive: true, force: true }); } catch { left.push(full); }
    }
    try { fs.rmdirSync(HOME); } catch { /* not empty: something is kept or in use */ }
  }
  if (!silent) console.log('The update task and the settings were removed. The extension folder was not touched.');
  return left;
}

// Below normal priority so a game or a call is never slowed down by the hourly check.
function runUpdate(cmd) {
  try { os.setPriority(os.constants.priority.PRIORITY_LOW); } catch { /* not allowed: fine */ }
  return (async () => {
    if (!fs.existsSync(CONFIG)) { console.log('No settings found. First run: node guncelle.js install "<folder>" owner/repo'); process.exit(1); }
    for (let i = 1; ; i++) {
      try { await update({ force: cmd === '--force' }); return; }
      catch (e) {
        // GitHub rate limit or a short network problem: leave it for the next hour, quietly
        const transient = [403, 429, 500, 502, 503, 504].includes(e.status) || /fetch failed|timeout|abort|damaged/i.test(e.message);
        if (i >= 3 || !transient) { log('error:', e.message); process.exit(transient ? 0 : 1); }
        await sleep(3000 * i);
      }
    }
  })();
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'install' || cmd === 'kur') return install(rest);
  if (cmd === 'uninstall' || cmd === 'sil') { uninstall(); return; }
  return runUpdate(cmd);
}

module.exports = { update, install, uninstall, runUpdate, log, HOME, CONFIG, TASK };
if (require.main === module) main();
