// Entry point of the Windows setup program (Video-Yakala-Setup.exe).
// tools/make-sea.js turns this file, the packed extension and guncelle.js into one executable with Node's
// single-executable feature, so the person installing needs neither Node.js nor a terminal.
//
//   Video-Yakala-Setup.exe            install, repair or uninstall (asks)
//   Video-Yakala-Setup.exe --silent   install without questions
//   VideoYakala.exe --update          what the hourly task runs
//
// Environment (tests only): VY_HOME, VY_REPO, VY_LANG, VY_NOSCHEDULE, VY_API, VY_RAW
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');
const sea = require('node:sea');

const REPO = process.env.VY_REPO || 'Defineci/video-yakala';
const HOME = process.env.VY_HOME || (process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'VideoYakala')
  : path.join(os.homedir(), '.video-yakala'));
const EXT = path.join(HOME, 'extension');
const PROGRAM = path.join(HOME, process.platform === 'win32' ? 'VideoYakala.exe' : 'VideoYakala');

const TEXT = {
  en: {
    title: 'Video Yakala setup',
    found: 'Video Yakala is already installed on this computer.',
    menu: '  1) Repair / update     2) Uninstall     3) Exit',
    choose: 'Choose 1, 2 or 3: ',
    copying: 'Copying the extension...',
    task: 'Setting up automatic updates...',
    done: 'Installed.',
    where: 'The extension is in this folder (the path is copied to your clipboard):',
    next: 'One last step - add it to your browser (only once):',
    s1: '  1. Open the extensions page: opera://extensions   (Chrome: chrome://extensions, Edge: edge://extensions)',
    s2: '  2. Turn on "Developer mode".',
    s3: '  3. Click "Load unpacked" and choose the folder above.',
    again: 'Already added it before? Open the extensions page and press the reload button on Video Yakala.',
    auto: 'From now on updates install themselves in the background: a tiny check every hour, low priority, no windows.',
    enter: 'Press Enter to close.',
    delExt: 'Also delete the extension files? Remove the extension from the browser first. [y/N]: ',
    removed: 'Video Yakala was removed.',
    failed: 'Something went wrong: '
  },
  tr: {
    title: 'Video Yakala kurulumu',
    found: 'Video Yakala bu bilgisayarda zaten kurulu.',
    menu: '  1) Onar / güncelle     2) Kaldır     3) Çık',
    choose: '1, 2 veya 3 yaz: ',
    copying: 'Eklenti kopyalanıyor...',
    task: 'Otomatik güncelleme kuruluyor...',
    done: 'Kuruldu.',
    where: 'Eklenti bu klasörde (yolu panoya kopyalandı):',
    next: 'Son adım - eklentiyi tarayıcına ekle (yalnızca bir kez):',
    s1: '  1. Eklentiler sayfasını aç: opera://extensions   (Chrome: chrome://extensions, Edge: edge://extensions)',
    s2: '  2. "Geliştirici modu"nu aç.',
    s3: '  3. "Paketlenmemiş öğe yükle"ye tıkla ve yukarıdaki klasörü seç.',
    again: 'Daha önce eklediysen eklentiler sayfasını aç ve Video Yakala üzerindeki yenile düğmesine bas.',
    auto: 'Bundan sonra güncellemeler arka planda kendiliğinden kurulur: saatte bir küçük bir denetim, düşük öncelik, pencere yok.',
    enter: 'Kapatmak için Enter\'a bas.',
    delExt: 'Eklenti dosyaları da silinsin mi? Önce eklentiyi tarayıcıdan kaldır. [e/H]: ',
    removed: 'Video Yakala kaldırıldı.',
    failed: 'Bir sorun çıktı: '
  },
  de: {
    title: 'Video Yakala Installation',
    found: 'Video Yakala ist auf diesem Computer bereits installiert.',
    menu: '  1) Reparieren / aktualisieren     2) Deinstallieren     3) Beenden',
    choose: '1, 2 oder 3 eingeben: ',
    copying: 'Erweiterung wird kopiert...',
    task: 'Automatische Updates werden eingerichtet...',
    done: 'Installiert.',
    where: 'Die Erweiterung liegt in diesem Ordner (der Pfad steht in der Zwischenablage):',
    next: 'Letzter Schritt - füge sie deinem Browser hinzu (nur einmal):',
    s1: '  1. Öffne die Erweiterungsseite: opera://extensions   (Chrome: chrome://extensions, Edge: edge://extensions)',
    s2: '  2. Aktiviere den "Entwicklermodus".',
    s3: '  3. Klicke auf "Entpackte Erweiterung laden" und wähle den Ordner oben.',
    again: 'Schon hinzugefügt? Öffne die Erweiterungsseite und klicke bei Video Yakala auf "Neu laden".',
    auto: 'Ab jetzt installieren sich Updates im Hintergrund selbst: eine kleine Prüfung pro Stunde, niedrige Priorität, keine Fenster.',
    enter: 'Zum Schließen Enter drücken.',
    delExt: 'Auch die Erweiterungsdateien löschen? Entferne die Erweiterung zuerst aus dem Browser. [j/N]: ',
    removed: 'Video Yakala wurde entfernt.',
    failed: 'Etwas ist schiefgelaufen: '
  },
  es: {
    title: 'Instalación de Video Yakala',
    found: 'Video Yakala ya está instalado en este equipo.',
    menu: '  1) Reparar / actualizar     2) Desinstalar     3) Salir',
    choose: 'Escribe 1, 2 o 3: ',
    copying: 'Copiando la extensión...',
    task: 'Configurando las actualizaciones automáticas...',
    done: 'Instalado.',
    where: 'La extensión está en esta carpeta (la ruta se copió al portapapeles):',
    next: 'Último paso: añádela a tu navegador (solo una vez):',
    s1: '  1. Abre la página de extensiones: opera://extensions   (Chrome: chrome://extensions, Edge: edge://extensions)',
    s2: '  2. Activa el "Modo de desarrollador".',
    s3: '  3. Pulsa "Cargar descomprimida" y elige la carpeta de arriba.',
    again: '¿Ya la habías añadido? Abre la página de extensiones y pulsa el botón de recargar de Video Yakala.',
    auto: 'A partir de ahora las actualizaciones se instalan solas en segundo plano: una comprobación mínima cada hora, prioridad baja, sin ventanas.',
    enter: 'Pulsa Intro para cerrar.',
    delExt: '¿Borrar también los archivos de la extensión? Quítala antes del navegador. [s/N]: ',
    removed: 'Video Yakala se ha eliminado.',
    failed: 'Algo salió mal: '
  },
  fr: {
    title: 'Installation de Video Yakala',
    found: 'Video Yakala est déjà installé sur cet ordinateur.',
    menu: '  1) Réparer / mettre à jour     2) Désinstaller     3) Quitter',
    choose: 'Tapez 1, 2 ou 3 : ',
    copying: "Copie de l'extension...",
    task: 'Configuration des mises à jour automatiques...',
    done: 'Installé.',
    where: "L'extension se trouve dans ce dossier (le chemin est copié dans le presse-papiers) :",
    next: 'Dernière étape - ajoutez-la à votre navigateur (une seule fois) :',
    s1: "  1. Ouvrez la page des extensions : opera://extensions   (Chrome : chrome://extensions, Edge : edge://extensions)",
    s2: '  2. Activez le « Mode développeur ».',
    s3: '  3. Cliquez sur « Charger l\'extension non empaquetée » et choisissez le dossier ci-dessus.',
    again: "Déjà ajoutée ? Ouvrez la page des extensions et cliquez sur le bouton de rechargement de Video Yakala.",
    auto: "Désormais les mises à jour s'installent toutes seules en arrière-plan : une petite vérification par heure, priorité basse, aucune fenêtre.",
    enter: 'Appuyez sur Entrée pour fermer.',
    delExt: "Supprimer aussi les fichiers de l'extension ? Retirez d'abord l'extension du navigateur. [o/N] : ",
    removed: 'Video Yakala a été supprimé.',
    failed: "Un problème est survenu : "
  },
  ru: {
    title: 'Установка Video Yakala',
    found: 'Video Yakala уже установлен на этом компьютере.',
    menu: '  1) Исправить / обновить     2) Удалить     3) Выход',
    choose: 'Введите 1, 2 или 3: ',
    copying: 'Копирование расширения...',
    task: 'Настройка автоматических обновлений...',
    done: 'Установлено.',
    where: 'Расширение находится в этой папке (путь скопирован в буфер обмена):',
    next: 'Последний шаг — добавьте его в браузер (один раз):',
    s1: '  1. Откройте страницу расширений: opera://extensions   (Chrome: chrome://extensions, Edge: edge://extensions)',
    s2: '  2. Включите «Режим разработчика».',
    s3: '  3. Нажмите «Загрузить распакованное расширение» и выберите папку выше.',
    again: 'Уже добавляли? Откройте страницу расширений и нажмите кнопку обновления у Video Yakala.',
    auto: 'Теперь обновления устанавливаются сами в фоне: короткая проверка раз в час, низкий приоритет, никаких окон.',
    enter: 'Нажмите Enter, чтобы закрыть.',
    delExt: 'Удалить и файлы расширения? Сначала удалите расширение из браузера. [д/Н]: ',
    removed: 'Video Yakala удалён.',
    failed: 'Что-то пошло не так: '
  }
};

const code = String(process.env.VY_LANG || Intl.DateTimeFormat().resolvedOptions().locale || 'en').toLowerCase().split(/[-_]/)[0];
const T = TEXT[code] || TEXT.en;
const say = (...lines) => console.log(lines.join('\n'));

/* ---------- the updater ---------- */

// The updater source in the program is only the starting point: once the hourly update has written a newer
// guncelle.js into the settings folder, that copy is used, so the updater improves without a new setup program.
function loadUpdater() {
  const read = (source) => {
    const module_ = { exports: {} };
    const file = path.join(HOME, 'guncelle.js');
    new Function('module', 'exports', 'require', '__filename', '__dirname', 'process', source.replace(/^#!.*\r?\n/, ''))(module_, module_.exports, require, file, HOME, process);
    return module_.exports;
  };
  try { return read(fs.readFileSync(path.join(HOME, 'guncelle.js'), 'utf8')); }
  catch { return read(sea.getAsset('guncelle.js', 'utf8')); }
}

/* ---------- the packed extension ---------- */

// pack = gzip( repeat: u16 name length, name, u32 size, bytes )
function unpack(into) {
  const pack = zlib.gunzipSync(Buffer.from(sea.getRawAsset('pack')));
  let at = 0, count = 0;
  const entries = [];
  while (at < pack.length) {
    const nameLength = pack.readUInt16LE(at); at += 2;
    const name = pack.toString('utf8', at, at + nameLength); at += nameLength;
    const size = pack.readUInt32LE(at); at += 4;
    entries.push([name, pack.subarray(at, at + size)]);
    at += size;
  }
  // the manifest goes last so a browser reading the folder never sees a half-copied extension
  entries.sort((a, b) => (a[0] === 'manifest.json') - (b[0] === 'manifest.json'));
  for (const [name, data] of entries) {
    const parts = name.split('/');
    if (name.startsWith('/') || parts.some((p) => p === '..' || p === '' || /^[a-zA-Z]:/.test(p))) throw new Error(`unsafe path in package: ${name}`);
    const file = path.join(into, ...parts);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
    count++;
  }
  return count;
}

/* ---------- small helpers ---------- */

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.on('close', () => resolve('')); // input ended (piped or closed): treat as no answer
    rl.question(question, (answer) => { resolve(answer.trim()); rl.close(); });
  });
}

const pause = async (silent) => { if (!silent && process.stdin.isTTY) await ask(T.enter); };

// The text travels in an environment variable: no quoting, and non-English letters arrive intact (clip.exe garbles UTF-8).
function toClipboard(text) {
  if (process.platform !== 'win32') return;
  try {
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Set-Clipboard -Value $env:VY_CLIP'],
      { env: { ...process.env, VY_CLIP: text }, windowsHide: true, timeout: 20000 });
  } catch { /* the path is printed anyway */ }
}

const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

// A running program cannot delete itself. A small script run by wscript (no window) does it once we are gone.
// (Passing a command with quoted paths to cmd.exe does not work here: Node escapes the quotes in a way cmd cannot read.)
function removeLater() {
  const script = path.join(os.tmpdir(), `video-yakala-cleanup-${process.pid}.vbs`);
  // UTF-16 with a byte order mark, so that paths with non-English letters survive
  fs.writeFileSync(script, '\ufeff' + [
    'On Error Resume Next',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'For i = 1 To 600',
    '  WScript.Sleep 1000',
    `  If fso.FileExists("${path.join(HOME, 'config.json')}") Then Exit For`, // installed again in the meantime
    `  fso.DeleteFile "${PROGRAM}", True`,
    `  If Not fso.FileExists("${PROGRAM}") Then`,
    `    Set folder = fso.GetFolder("${HOME}")`,
    '    If folder.Files.Count = 0 And folder.SubFolders.Count = 0 Then folder.Delete',
    '    Exit For',
    '  End If',
    'Next',
    'fso.DeleteFile WScript.ScriptFullName, True',
    ''
  ].join('\r\n'), 'utf16le');
  spawn('wscript.exe', ['//B', '//Nologo', script], { detached: true, stdio: 'ignore', cwd: os.tmpdir() }).unref();
}

/* ---------- install / uninstall ---------- */

async function install(silent) {
  const upgrade = fs.existsSync(path.join(EXT, 'manifest.json'));
  say('', T.copying);
  unpack(EXT);

  fs.mkdirSync(HOME, { recursive: true });
  // the hourly task runs this program from a fixed place, so the downloaded copy can be deleted afterwards
  if (!samePath(process.execPath, PROGRAM)) fs.copyFileSync(process.execPath, PROGRAM);
  fs.writeFileSync(path.join(HOME, 'guncelle.js'), sea.getAsset('guncelle.js', 'utf8'));

  say(T.task);
  await loadUpdater().install([EXT, REPO], { exe: PROGRAM, quiet: true });

  toClipboard(EXT);
  say('', T.done, '', T.where, `  ${EXT}`, '');
  if (upgrade) say(T.again);
  else say(T.next, T.s1, T.s2, T.s3);
  say('', T.auto, '');
  if (!silent && process.platform === 'win32') spawn('explorer.exe', [EXT], { detached: true, stdio: 'ignore' }).unref();
}

async function uninstall(silent) {
  let deleteFiles = silent;
  if (!silent) deleteFiles = /^(y|j|s|o|e|д)/i.test(await ask(T.delExt));
  const left = loadUpdater().uninstall({ keep: deleteFiles ? [] : ['extension'], quiet: true });
  if (process.platform === 'win32' && (left.length || samePath(process.execPath, PROGRAM))) removeLater();
  say('', T.removed, '');
}

async function main() {
  const args = process.argv.slice(2);
  const silent = args.includes('--silent');
  if (args[0] === '--update') return loadUpdater().runUpdate(); // the hourly task: nothing else may run first
  if (process.platform === 'win32') spawnSync('cmd.exe', ['/c', 'chcp 65001 >nul'], { stdio: 'inherit' }); // readable non-English text

  say('', `== ${T.title} ==`);
  if (args.includes('--uninstall')) { await uninstall(silent); return; }

  const installed = fs.existsSync(path.join(HOME, 'config.json')) && fs.existsSync(path.join(EXT, 'manifest.json'));
  if (installed && !silent) {
    say(T.found, T.menu);
    const choice = await ask(T.choose);
    if (choice === '2') { await uninstall(false); await pause(false); return; }
    if (choice !== '1') return;
  }
  await install(silent);
  await pause(silent);
}

main().catch(async (e) => {
  console.error(`\n${T.failed}${e && e.message || e}`);
  await pause(process.argv.includes('--silent'));
  process.exit(1);
});
