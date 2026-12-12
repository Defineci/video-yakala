#!/usr/bin/env node
// Video Yakala güncelleyici. Bağımlılığı yok; Node 18 veya üstü yeter.
//
//   node guncelle.js kur "C:\yol\video-yakala" kullanici/video-yakala   bir kez: ayarı ve saatlik görevi kurar
//   node guncelle.js                                                    GitHub'daki yeni sürümü uygular
//   node guncelle.js --force                                            sürüm aynı olsa da yeniden yazar
//   node guncelle.js sil                                                zamanlanmış görevi ve ayarı kaldırır
//
// Eklentinin kendisi klasörde guncelleme.json değiştiğini görünce yenilenir.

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

function log(...parts) {
  const line = `${new Date().toISOString()} ${parts.join(' ')}`;
  console.log(line);
  try {
    fs.mkdirSync(HOME, { recursive: true });
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 200 * 1024) fs.writeFileSync(LOG, '');
    fs.appendFileSync(LOG, line + '\n');
  } catch { /* günlük yazılamazsa devam */ }
}

const readConfig = () => JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const writeConfig = (cfg) => { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, as) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'video-yakala-guncelle', Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(30000)
  });
  if (!res.ok) {
    const e = new Error(`${url} -> HTTP ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return as === 'json' ? res.json() : Buffer.from(await res.arrayBuffer());
}

// Eklentiye yazılacak dosyalar. vendor/ (31 MB'lık ffmpeg) depoda yoktur, yerinde kalır.
function wanted(p) {
  const parts = p.split('/');
  if (p.startsWith('/') || parts.some((s) => s === '..' || s === '' || s.startsWith('.'))) return false;
  if (parts[0] === 'vendor' || p === 'guncelleme.json') return false;
  return /\.(js|json|html|css|png|svg)$/i.test(p);
}

const blobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

// Chrome dosyayı o an okuyorsa Windows yazmayı reddedebilir; kısa aralıklarla tekrar dene.
async function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let i = 0; ; i++) {
    try {
      const tmp = `${file}.yeni`;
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

  const commit = await get(`${api}/repos/${cfg.repo}/commits/${cfg.branch}`, 'json');
  const sha = commit.sha;
  if (!/^[0-9a-f]{40}$/.test(sha || '')) throw new Error('GitHub geçerli bir sürüm numarası vermedi');
  if (sha === cfg.lastSha && !force) { log('güncel', sha.slice(0, 7)); return false; }

  const tree = await get(`${api}/repos/${cfg.repo}/git/trees/${sha}?recursive=1`, 'json');
  if (tree.truncated) throw new Error('Depo listesi çok büyük, kesildi');
  const entries = tree.tree.filter((e) => e.type === 'blob' && wanted(e.path));
  if (!entries.some((e) => e.path === 'manifest.json')) throw new Error('Depoda manifest.json yok');

  // önce hepsini indirip doğrula; biri bozuksa hiçbir şeye dokunma
  const files = new Map();
  for (const e of entries) {
    const buf = await get(`${raw}/${cfg.repo}/${sha}/${e.path.split('/').map(encodeURIComponent).join('/')}`);
    if (blobSha(buf) !== e.sha) throw new Error(`${e.path} bozuk indi, tekrar denenecek`);
    files.set(e.path, buf);
  }
  const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
  if (manifest.name !== 'Video Yakala') throw new Error('manifest.json bu eklentiye ait değil');

  const current = fs.existsSync(path.join(target, 'manifest.json'))
    ? JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8')) : null;
  if (!current || current.name !== 'Video Yakala') throw new Error(`${target} Video Yakala klasörü gibi görünmüyor`);

  // manifest ve bildirim dosyası en son yazılır; eklenti yarım güncellemeyi görmesin
  for (const [p, buf] of files) if (p !== 'manifest.json') await write(path.join(target, ...p.split('/')), buf);
  await write(path.join(target, 'manifest.json'), files.get('manifest.json'));
  await write(path.join(target, 'guncelleme.json'), sha + '\n');

  if (files.has('guncelle.js')) await write(path.join(HOME, 'guncelle.js'), files.get('guncelle.js'));
  if (!fs.existsSync(path.join(target, 'vendor', 'core', 'ffmpeg-core.wasm'))) {
    log('uyarı: vendor/core/ffmpeg-core.wasm yok; MP4 birleştirme çalışmaz. Tam zip dosyasını bir kez yeniden kur.');
  }
  writeConfig({ ...cfg, lastSha: sha });
  log(`güncellendi ${current.version} -> ${manifest.version} (${files.size} dosya, ${sha.slice(0, 7)})`);
  return true;
}

function ps(script) {
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { stdio: 'pipe' });
}

function schedule() {
  const vbs = path.join(HOME, 'calistir.vbs');
  fs.writeFileSync(vbs, `CreateObject("WScript.Shell").Run """${process.execPath}"" ""${path.join(HOME, 'guncelle.js')}""", 0, False\r\n`);
  const q = (s) => s.replace(/'/g, "''");
  ps(`
$a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument '//B //Nologo "${q(vbs)}"'
$t = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 3650)
$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName '${TASK}' -Action $a -Trigger $t -Settings $s -Force | Out-Null`);
}

async function kur(args) {
  const [target, repo, branch = 'main'] = args;
  if (!target || !/^[\w.-]+\/[\w.-]+$/.test(repo || '')) {
    console.log('Kullanım: node guncelle.js kur "C:\\yol\\video-yakala" kullanici/video-yakala');
    process.exit(1);
  }
  const dir = path.resolve(target);
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath) || JSON.parse(fs.readFileSync(manifestPath, 'utf8')).name !== 'Video Yakala') {
    console.log(`Hata: ${dir} içinde Video Yakala'nın manifest.json dosyası yok. Eklentiyi yüklediğin klasörü ver.`);
    process.exit(1);
  }
  const extra = ['VY_API', 'VY_RAW'].some((k) => process.env[k]) ? { apiBase: process.env.VY_API, rawBase: process.env.VY_RAW } : {};
  writeConfig({ repo, branch, target: dir, ...extra });
  const installed = path.join(HOME, 'guncelle.js');
  if (path.resolve(__filename) !== path.resolve(installed)) fs.copyFileSync(__filename, installed);
  try { await update({ force: true }); }
  catch (e) { log('ilk güncelleme olmadı:', e.message); console.log('Depo henüz hazır değilse sorun değil; hazır olunca saatlik görev kendisi dener.'); }
  if (process.platform === 'win32') {
    try { schedule(); log('saatlik görev kuruldu'); }
    catch (e) { console.log('Zamanlanmış görev kurulamadı:', (e.stderr || e.message).toString().trim()); process.exit(1); }
  } else console.log('Windows dışında görev kurulmaz; betiği kendin zamanla.');
  console.log(`Kurulum tamam. Ayar klasörü: ${HOME}`);
}

function sil() {
  if (process.platform === 'win32') { try { ps(`Unregister-ScheduledTask -TaskName '${TASK}' -Confirm:$false`); } catch { /* yoktu */ } }
  fs.rmSync(HOME, { recursive: true, force: true });
  console.log('Güncelleme görevi ve ayarı kaldırıldı. Eklenti klasörüne dokunulmadı.');
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'kur') return kur(rest);
  if (cmd === 'sil') return sil();
  if (!fs.existsSync(CONFIG)) { console.log('Ayar yok. Önce: node guncelle.js kur "<klasör>" kullanici/video-yakala'); process.exit(1); }
  for (let i = 1; ; i++) {
    try { await update({ force: cmd === '--force' }); return; }
    catch (e) {
      // GitHub hız sınırı veya geçici ağ hatası: sessizce bir sonraki saate bırak
      const transient = [403, 429, 500, 502, 503, 504].includes(e.status) || /fetch failed|timeout|abort|bozuk/i.test(e.message);
      if (i >= 3 || !transient) { log('hata:', e.message); process.exit(transient ? 0 : 1); }
      await sleep(3000 * i);
    }
  }
}

main();
