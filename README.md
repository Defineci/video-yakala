# Video Yakala

**Find and download the videos on the page you are watching.** A free browser extension for Opera, Chrome, Edge, Brave and other Chromium browsers. It saves direct video files, HLS (`.m3u8`) and DASH (`.mpd`) streams as MP4, lets you pick the quality, shows live progress, and can update itself.

[![Latest release](https://img.shields.io/github/v/release/Defineci/video-yakala?label=latest%20release)](https://github.com/Defineci/video-yakala/releases/latest)

- **Finds videos by itself.** Open a page, press play, click the toolbar icon.
- **Quality menu** with the estimated file size of every option, and a preview picture, duration and type for each video.
- **Progress you can read:** downloaded / total size, speed, time left, and **Pause / Resume** (a paused download keeps its place).
- **Merges separate video and audio** into one MP4 on your computer (ffmpeg compiled to WebAssembly, nothing is uploaded).
- **Live streams:** record an HLS live stream and stop whenever you want.
- **Settings page:** language, theme, preferred quality, folder, file names, parallel connections, speed limit and more.
- **6 languages**, picked automatically from your browser: English, Türkçe, Deutsch, Español, Français, Русский.
- **Automatic updates** (optional, Windows): a tiny hourly check that runs hidden and at low priority.
- **Red dot when there is something new:** the extension looks for new versions itself and marks the settings button.
- **No tracking.** Everything runs on your computer. See [Privacy](#privacy).

> Use it only for videos you have the right to download. DRM-protected streams (Netflix, Disney+, …) and YouTube are not supported.

---

## Contents

1. [Install](#install)
2. [Use it](#use-it)
3. [Settings](#settings)
4. [Automatic updates](#automatic-updates)
5. [Uninstall](#uninstall)
6. [Troubleshooting](#troubleshooting)
7. [Privacy](#privacy)
8. [Limits](#limits)
9. [For developers](#for-developers)

---

## Install

Pick **one** of the three ways. Option A is the easiest on Windows.

### Option A - Windows setup program (recommended)

One double-click. You do not need Node.js, a terminal or PowerShell.

1. Download **[Video-Yakala-Setup.exe](https://github.com/Defineci/video-yakala/releases/latest/download/Video-Yakala-Setup.exe)**.
2. Double-click it.
   - Windows may show a blue **"Windows protected your PC"** window, because the program is new and not signed with a paid certificate. Click **More info**, then **Run anyway**. (The program is built from the files in this repository by [GitHub Actions](.github/workflows/release.yml); you can read every line of it.)
3. A window opens, copies the extension to `%LOCALAPPDATA%\VideoYakala\extension`, sets up automatic updates and opens that folder. The path is also copied to your clipboard.
4. Add the extension to your browser - see [Add it to your browser](#add-it-to-your-browser) below. You only do this once.

Run the program again later to **repair or update** (it asks), or choose **Uninstall** there.

For a silent install (for example from a script): `Video-Yakala-Setup.exe --silent`.

### Option B - Zip file (Windows, with Node.js for automatic updates)

1. Download **[Video-Yakala.zip](https://github.com/Defineci/video-yakala/releases/latest/download/Video-Yakala.zip)** and unpack it somewhere permanent, for example `C:\Tools\video-yakala`. Do **not** keep it in Downloads: if the folder is moved or deleted, the extension disappears.
2. Add it to your browser - see [Add it to your browser](#add-it-to-your-browser).
3. *(Optional, automatic updates)* Install [Node.js](https://nodejs.org) (the LTS version), then double-click **`Install.bat`** inside the unpacked folder.

### Option C - macOS, Linux or no automatic updates

1. Download and unpack **[Video-Yakala.zip](https://github.com/Defineci/video-yakala/releases/latest/download/Video-Yakala.zip)** somewhere permanent.
2. Add it to your browser - see below.
3. Updates: download the new zip from the [releases page](https://github.com/Defineci/video-yakala/releases) and unpack it over the old folder, then press the reload button on the extensions page. (On macOS and Linux you can also run `node guncelle.js install "<folder>" Defineci/video-yakala` once and schedule `node guncelle.js` yourself with cron or launchd.)

### Add it to your browser

Browsers do not allow outside programs to switch extensions on, so this one step is manual. It takes about 30 seconds and you do it once.

1. Open the extensions page:

   | Browser | Address |
   |---|---|
   | Opera | `opera://extensions` |
   | Chrome | `chrome://extensions` |
   | Edge | `edge://extensions` |
   | Brave | `brave://extensions` |

2. Turn on **Developer mode** (a switch at the top right in Chrome, Edge and Brave; at the top right or in the left sidebar in Opera). **Leave it on:** without it the browser may switch the extension off, for example at the next automatic update.
3. Click **Load unpacked**.
4. Choose the folder that contains **`manifest.json`**:
   - setup program: `%LOCALAPPDATA%\VideoYakala\extension` (paste the path from your clipboard into the folder box)
   - zip: the folder you unpacked

   If you get *"Manifest file is missing or unreadable"*, you picked the folder one level too high or too low.
5. The Video Yakala icon appears in the toolbar. If you cannot see it, open the puzzle-piece (extensions) menu and pin it.

Chrome (and some other browsers) may show a *"Disable developer mode extensions"* notice when it starts, because the extension is loaded unpacked. Dismiss it; the extension keeps working.

---

## Use it

1. Open a page with a video and press **play**. Many sites only load the video when it starts.
2. A green arrow appears on the toolbar icon when something was found. Click the icon.
3. For each video you see a card with a preview, the duration and the type (MP4, HLS, DASH, …).
4. Pick a **quality** in the menu (each option shows its estimated size), then press **Download**.
5. The card shows progress, speed and time left. **Pause** stops the download without losing it; **Resume** continues from the same byte. **Cancel** throws it away. You can close the popup, the download keeps running.
6. When it is done you get a notification. Click it (or **Show in folder**) to see the file in its folder.

| A video was found | Downloading |
|---|---|
| ![Popup with a found video](.github/screenshots/found.png) | ![Popup showing download progress](.github/screenshots/downloading.png) |

<sub>Screenshots show sample data.</sub>

**Live streams** show a *Live* tag and a **Record** button; press **Stop** to finish and save what was recorded.

The two small links at the bottom of a card copy the stream address, or a ready-made [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) command, if you prefer a command-line tool.

---

## Settings

Click the toolbar icon, then the gear (or open the extension's *Details → Extension options*).

<img src=".github/screenshots/settings.png" width="600" alt="Settings page">

| Section | Setting | What it does |
|---|---|---|
| General | Language | *Automatic* follows the browser's language. Or pick one of the six. Changes apply immediately. |
| General | Theme | Match system, light or dark. |
| Downloads | Preferred quality | Highest, lowest, or a cap such as 1080p. If that size does not exist, the closest lower one is preselected. |
| Downloads | Ask where to save | Show the save dialog for every file. |
| Downloads | Subfolder | Save into a folder inside the browser's download folder, e.g. `Videos/2026`. |
| Downloads | File name | Template with `{title}`, `{site}` and `{date}`, e.g. `{site} - {title}`. A live example is shown. |
| Downloads | Add the resolution | Append `(720p)` when a video has several qualities. |
| Network | Parallel connections | 1-8 segments at the same time (default 5). Fewer connections use less of your network. |
| Network | Speed limit | Cap in MB/s so a download never takes your whole connection, for example while you play or are on a call. |
| Detection | Smallest file to list | Direct files below this size (clicks, notification sounds) are ignored. |
| Detection | Toolbar badge | The arrow when a video is found and the progress while downloading. |
| Detection | Notifications | A message when a download finishes or fails. |
| About | Version, update status, *Check now* | Shows whether automatic updates are on. The button looks at GitHub right away. |
| About | Check for new versions automatically | Once an hour (on by default). A newer version, or one that has just been installed, puts a red dot on the settings button and a line at the top of this page. |
| About | Reset all settings | Back to the defaults. |

Settings are stored in your browser profile and are not sent anywhere.

---

## Automatic updates

Unpacked extensions never update themselves, so Video Yakala brings its own small updater. It is **optional** and **Windows only**. The setup program (Option A) and `Install.bat` (Option B) turn it on.

**What it does**

- A Windows scheduled task named `VideoYakalaGuncelle` runs **once an hour**.
- It asks GitHub whether `main` changed. If nothing changed (almost always) GitHub answers "not modified": a very small reply, and no file is touched.
- If there is a new version it downloads **only the changed small files** (the whole extension code is under 200 KB - and never the 30 MB video engine), checks every file against its Git hash, and only then replaces them. A damaged download changes nothing. The `manifest.json` is written last, so the extension never sees a half-finished update.
- The extension notices and reloads itself - **not while a download is running**; it waits until it is finished.

**Will it get in the way while I game, stream or take a call?**

- The check is a few kilobytes and a fraction of a second of work, once an hour.
- It runs at the **lowest CPU priority** (the idle class), so a game, a call or a render always wins.
- It runs **hidden**: Windows starts it through a tiny script with the window style "hidden", so no console or window flashes on screen.
- The extension reloading itself happens inside the browser and takes well under a second. Videos you are watching in a tab are not affected; a download in progress postpones the reload. After a reload the list of found videos starts empty again (refresh the page if you need it).
- If you are offline or GitHub is slow, it quietly tries again an hour later.

**Where things live** (all in `%LOCALAPPDATA%\VideoYakala`)

| File | Purpose |
|---|---|
| `extension\` | The extension (setup program installs only). |
| `VideoYakala.exe` | The program the task starts (setup program installs only). |
| `config.json` | Which repository, branch and folder to update. |
| `guncelle.log` | What the updater did. Open it to see the last checks. |

**Check or run it by hand**

- Windows: *Task Scheduler → Task Scheduler Library → `VideoYakalaGuncelle`*.
- Run it now: *right-click the task → Run*, or start `VideoYakala.exe --update` (setup program) / `node "%LOCALAPPDATA%\VideoYakala\guncelle.js"` (zip install). Add `--force` to the node command to rewrite all files.

**Turn it off:** run `Video-Yakala-Setup.exe` again and choose *Uninstall* (keep the extension files when it asks), or double-click `Uninstall.bat`. The extension itself stays installed in the browser and keeps working; it just stops updating.

The updater only ever writes files with the extensions `.js .json .html .css .png .svg` inside the extension folder, refuses paths with `..`, and refuses to run if the folder does not contain a Video Yakala `manifest.json`.

---

## Uninstall

1. **Updates and settings:** run `Video-Yakala-Setup.exe` and choose *Uninstall* (it asks whether to delete the extension files too), or double-click `Uninstall.bat`.
2. **The extension:** open the extensions page of your browser and click **Remove** on Video Yakala.
3. Delete the extension folder if you did not let the setup program do it.

---

## Troubleshooting

| Problem | What to do |
|---|---|
| The icon shows no arrow | Press **play** first; many sites load the video only then. Reload the page and try again. |
| *"Manifest file is missing or unreadable"* | You chose the wrong folder. Pick the one that directly contains `manifest.json`. |
| The extension is off after an update | Open the extensions page, make sure **Developer mode** is still on, then switch the extension on or press its reload button. |
| *"Disable developer mode extensions"* notice | Normal for unpacked extensions. Dismiss it. |
| A download says it failed | Open the popup again for the reason. Common ones: the site's link expired (reload the page and retry), the site blocks downloads, or the disk is full. |
| MP4 merging fails or never starts | The folder must contain `vendor\core\ffmpeg-core.wasm`. It is in the zip and the setup program; copy it from a fresh download if it is missing. |
| A video is listed but will not download | It may be DRM-protected. The card says so when it can tell. |
| YouTube shows nothing | Not supported on purpose. |
| Windows says the setup program is unsafe | See Option A, step 2. It is the standard warning for programs without a paid signing certificate. |
| Updates do not arrive | Open `%LOCALAPPDATA%\VideoYakala\guncelle.log`. "up to date" is normal; an `error:` line explains the problem. Make sure the task exists in Task Scheduler. |
| Still stuck | [Open an issue](https://github.com/Defineci/video-yakala/issues) with the website, what you clicked and the message you saw. |

---

## Privacy

- Video Yakala has no server, no account, no analytics and no ads.
- The extension talks only to the sites the videos come from (to read their qualities and previews, and to download them) and, to look for new versions, to `raw.githubusercontent.com` (once an hour; you can switch that off in the settings).
- The updater (if you turn it on) talks only to `api.github.com` and `raw.githubusercontent.com`.
- To work on every site the extension asks for permission to read web requests on all pages. It uses that only to notice video addresses in your own browser tab; the list lives in memory and disappears when you close the tab.
- Your settings stay in your browser profile.

---

## Limits

- **DRM** (Widevine, FairPlay, SAMPLE-AES) cannot be downloaded and is not attempted.
- **YouTube** is not supported.
- **Live DASH** streams are not supported (live HLS is).
- Merging video and audio into one MP4 is done in memory. Above roughly **1.8 GB** the downloaded tracks are saved as they are (video and audio as two files, or the raw stream file) instead of as one MP4.
- Some sites hand out links that expire quickly or check cookies in unusual ways; those may fail.
- Tested with local sample files and streams. Real sites differ, so tell us which ones fail.

---

## For developers

The extension is plain JavaScript (Manifest V3, no bundler, no dependencies at run time). The Windows setup program is a [Node single executable](https://nodejs.org/api/single-executable-applications.html).

```
manifest.json            extension manifest (version lives here)
background.js            service worker: detection, jobs, notifications, self-reload
engine.html / engine.js  hidden download engine (offscreen document): segments, pause/resume, merging
popup.*  options.*       the two user interfaces (shared styles in ui.css)
content.js               reports <video> elements, posters and DRM events
lib/                     settings, i18n, networking, HLS and DASH parsers, helpers
_locales/<lang>/         translations (en, tr, de, es, fr, ru)
guncelle.js              the updater (also used by Install.bat and the setup program)
Install.bat Uninstall.bat INSTALL.txt   the zip's helpers
tools/                   build.js, make-sea.js, installer.js, check-i18n.js, icons.json
.github/workflows/       release.yml - builds and publishes the zip and the setup program
```

**Build the release files** (Node 18+ with npm; `zip` and `tar` on the path):

```sh
node tools/build.js        # dist/Video-Yakala.zip and dist/extension.pack
node tools/make-sea.js     # dist/Video-Yakala-Setup(.exe) - run it on the OS you build for, Node 20.12+
```

`build.js` first runs `tools/check-i18n.js` (all six languages must have the same keys and placeholders), then downloads `@ffmpeg/ffmpeg` and `@ffmpeg/core` from npm, **verifies the pinned SHA-256 of every file**, adds the icons, and zips the result. The 31 MB video engine is deliberately not stored in this repository.

**Run from source:** clone the repository, run `node tools/build.js`, and load the unpacked `video-yakala` folder from the unzipped `dist/Video-Yakala.zip` (it contains the `vendor` and `icons` folders the repository does not).

**Release flow:** raise `version` in `manifest.json` and push to `main`. GitHub Actions builds the zip, publishes release `v<version>`, builds the Windows setup program on a real Windows runner, **tests it there** (install, scheduled task, update run, uninstall), and only then attaches it to the release. Running installs pick up the new code within the hour.

**Translations:** copy `_locales/en/messages.json` to `_locales/<code>/`, translate the `message` values, keep the `{placeholders}`, add the code to `lib/i18n.js` and `lib/settings.js`, and run `node tools/check-i18n.js`.

See [NOTES.md](NOTES.md) for design notes, naming details and what has and has not been verified.

### Third-party components

- [`@ffmpeg/ffmpeg`](https://www.npmjs.com/package/@ffmpeg/ffmpeg) 0.12.15 - MIT
- [`@ffmpeg/core`](https://www.npmjs.com/package/@ffmpeg/core) 0.12.10 - GPL-2.0-or-later (FFmpeg compiled to WebAssembly), included unmodified, fetched from npm at build time and checked against a pinned hash

### Responsible use

Download only what you are allowed to: your own videos, content with a licence that permits it, or where the law of your country allows a private copy. You are responsible for how you use the tool.
