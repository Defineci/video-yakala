# Video Yakala - working notes

For whoever (human or AI assistant) continues this project. Last updated 2026-12-23, version 1.4.0.
The repository is English-only.

## State

A Manifest V3 extension (Opera / Chrome / Edge) in the spirit of Video DownloadHelper. It is installed unpacked, which is why it brings
its own updater. The main target is Opera on Windows.

Two requirements shape the design: the updater must never get in the way of a game or a call (hourly, hidden, low priority), and
installation must be a double-click, never a terminal or PowerShell session.

Can: direct files, HLS (incl. AES-128), DASH (not live), quality choice with size estimates, merging separate audio and video with
ffmpeg.wasm, live HLS recording, progress with speed / time left, pause and resume, notifications, a settings page, six UI languages.

Cannot: YouTube, DRM (Widevine / FairPlay / SAMPLE-AES), live DASH, merging files above about 1.8 GB (saved unmerged).

## Layout

| Path | Role |
|---|---|
| `manifest.json` | Permissions and version. `name` must stay literally `Video Yakala`: the updater checks it. |
| `background.js` | Service worker: request detection, `tab:<id>` item lists and `job:<id>` records in `chrome.storage.session`, badge, notifications, engine lifecycle, self-reload |
| `engine.html/js` | Download engine in an offscreen document (a pinned tab as fallback). Parallel segments, global speed limit, pause/resume, OPFS temp files, ffmpeg merge, save |
| `popup.*`, `options.*`, `ui.css` | The interfaces. Texts come from `_locales` via `lib/i18n.js` |
| `content.js` | Reports `<video>` elements, posters / `og:image`, DRM (`encrypted`) events |
| `lib/settings.js` | Settings schema, defaults, `sanitize`, change events |
| `lib/update.js`, `update-dot.js` | Looks for a newer version on GitHub (hourly, can be switched off), remembers it in `storage.local` under `updateState`; red dot on the popup's gear and a line on the settings page |
| `lib/i18n.js` | Own layer over `_locales/<lang>/messages.json`: language `auto` or forced, `{placeholders}`, live switching. Service workers cannot use top-level `await`, so they call `await loadI18n()` inside handlers. Offscreen documents have no `chrome.storage`; `engine.js` translates only its fallback tab |
| `lib/net.js`, `hls.js`, `dash.js`, `util.js`, `const.js` | Requests with retry and Referer/Origin rules, parsers, helpers, repository constants |
| `guncelle.js` | Updater and `install` / `uninstall` commands (also a module: `require('./guncelle.js')`) |
| `Install.bat`, `Uninstall.bat`, `INSTALL.txt` | Zip helpers, ASCII only. Stored with LF in the repository (the push tools cannot carry CR); `build.js` converts them to CRLF for the zip and the setup program |
| `tools/build.js` | Builds `dist/Video-Yakala.zip` and `dist/extension.pack` |
| `tools/make-sea.js`, `tools/installer.js` | Build and entry point of `Video-Yakala-Setup.exe` (Node single executable) |
| `tools/check-i18n.js` | Key / placeholder parity of all languages, unused and missing keys; runs inside `build.js` |
| `tools/icons.json` | The three PNG icons as base64 (binary files cannot be pushed through the text-only tools) |
| `vendor/`, `icons/` | **Not in the repository.** Added by `build.js` (ffmpeg from npm with pinned SHA-256, icons from `icons.json`) |

Errors, notes and steps stored in jobs are **translation keys** (`err_*`, `note_*`, `step_*`) plus `errorParams`; the popup translates
them when drawing. Unknown strings are shown as they are.

## Legacy names that must stay

Installs older than 1.3 update themselves through these names, so they are kept even though they are Turkish:

- `guncelle.js` (updater file name, in the repo and in `%LOCALAPPDATA%\VideoYakala`)
- `guncelleme.json` (stamp the updater writes and the extension polls to reload itself)
- Scheduled task `VideoYakalaGuncelle`, folder `%LOCALAPPDATA%\VideoYakala`, `config.json`, `guncelle.log`
- The old updater writes every `.js .json .html .css .png .svg` file of the repository into the extension folder (including `tools/`).
  Do not add other file types the extension needs without checking this.

## Update system

1. `guncelle.js install <folder> owner/repo` (or the setup program) stores `config.json`, creates the hourly task and runs the first update.
2. Each run: conditional request (`If-None-Match`) for the newest commit of the branch. `304` means nothing to do.
   Otherwise: commit tree, download of the wanted files **that differ from the ones on disk** (all of them with `--force`) from the
   **commit-pinned** raw URL, git blob SHA-1 check of every download, `manifest.name` check, target-folder check.
   If anything is wrong nothing is written.
3. Files are written first, `manifest.json` then `guncelleme.json` last. The stamp changes only when an extension file did, so a
   documentation commit does not reload the extension. `vendor/`, `tools/`, `dist/`, dot-paths and `..` are never written.
   `uninstall` removes the stamp, so the settings page then shows that automatic updates are off.
4. The extension checks `guncelleme.json` every minute (`chrome.alarms`); when the stamp changes and no download is running it calls
   `chrome.runtime.reload()`.
5. The process runs at idle priority (`os.setPriority`), is started hidden (`wscript //B` + `calistir.vbs` with window style 0)
   and treats network problems and rate limits (403/429/5xx) as "try again next hour" with exit code 0.

Releasing: raise `version` in `manifest.json` and push to `main`; every push to `main` that is not only documentation runs
`.github/workflows/release.yml`. Running installs have the new code within an hour. A change to `vendor/` or the setup program
needs a new download from the releases page.

## Release workflow

`release.yml` has two jobs.

1. **package** (Ubuntu): `node tools/build.js`, creates release `v<version>` (or re-uploads the zip when the tag exists).
2. **setup-exe** (Windows): builds `Video-Yakala-Setup.exe` with `tools/make-sea.js`, then **tests it on the runner**:
   silent install, files present, scheduled task registered with `wscript.exe` and a hidden-window script, `--update` run,
   starting the task and watching the log grow, repair run, uninstall (from the downloaded copy and from the installed copy, which
   deletes itself), the zip's batch files, and a settings folder with non-English letters. The report is attached to the release as
   `selftest-windows.txt` (always, also on failure).
   The `.exe` is attached **only if the self-test passes**.

The `.exe` is not code-signed, so Windows SmartScreen shows "Windows protected your PC" (More info -> Run anyway). `make-sea.js`
removes Node's own signature before injecting the program (an invalid leftover signature would look worse).

## Pitfalls learned the hard way

- **Never retype base64 or long generated text** in a chat tool call: one wrong character corrupts it silently. Binary assets live in
  `tools/icons.json`; after every push download the raw file and compare it with the local one. The build refuses wrong hashes.
- The GitHub tools available in some sessions push text only, in small calls (large calls get cut off). Verify every push with the raw URL.
- `spawn('cmd.exe', ['/c', 'del "path"'])` does not work on Windows: Node escapes the quotes with backslashes, which cmd cannot read.
  The self-delete therefore runs a small `wscript` script.
- `wscript` reads a script without a byte order mark in the system's ANSI code page. Write `.vbs` files as UTF-16LE with a BOM,
  or paths under user names with non-English letters break.
- Windows checkouts convert line endings unless told not to; `.gitattributes` keeps LF so files match Git's hashes.
- Chromium switches an unpacked extension off when it reloads while Developer mode is off (disable reason
  `unsupportedDeveloperExtension`). Real users have it on; a test profile must enable it
  (`chrome.developerPrivate.updateProfileConfiguration` on `chrome://extensions`) before testing self-reload.
- Test browsers started with `--disable-extensions-except` need a warm-up (service worker alive for ~1.5 s) before the first navigation,
  otherwise the first page's video is missed. It is a test-harness effect, not an extension bug.
- Direct files found through `<video src>` (DOM) and through `webRequest` are the same item; the minimum-size filter is applied when the
  response size is known and removes the DOM-found item again.
- A button handler in the popup must not use the job object it was drawn with: jobs are repainted in place, so read the latest one
  (`latest` map in `popup.js`). Using the stale object sent `pause` twice and "Resume" never worked.

## Verified and not verified

Verified (headless Chromium + Playwright against a local server, 15 regression cases and 35 feature cases): all download types above,
Referer-protected files, close and reopen of the popup, cancel, DRM refusal, offscreen fallback, language per UI language and automatic
detection, settings effects (quality, folder, template, connections, speed limit, minimum size, badge, notifications),
pause/resume on both paths (browser download and engine) with a byte-identical result and a `Range` request on resume,
thumbnails, options page, updater against a mock GitHub server (install, 304, update, damaged file, foreign manifest, wrong folder,
`--force`, path traversal, vendor kept, low priority, uninstall), setup program built and run on Linux (silent, menu, repair, uninstall).
Upgrade rehearsal from the 1.2.0 files with the 1.2.0 updater: it installs 1.3.0, replaces itself, and the extension loaded in
headless Chromium reloads into 1.3.0 about a minute later.

Not verified outside the CI self-test: Opera itself, real websites, `chrome.runtime.reload()` behaviour in Opera
(if the extension stays off after an update there, switch it on in `opera://extensions` and note it here), that no window flashes
during the hourly task on a real desktop (the probe of the self-test saw none on the runner, but nobody looked at a screen),
SmartScreen behaviour of the unsigned `.exe`.

## Ideas

- **VBScript is going away:** Microsoft plans to disable it by default with the 2027 Windows 11 feature update
  ([FAQ](https://techcommunity.microsoft.com/blog/windows-itpro-blog/vbscript-deprecation-frequently-asked-questions/4581478)).
  The hidden hourly task and the self-delete use it through `wscript`, so another way to start hidden is needed before then
  (for example a copy of the setup program marked as a windowless program, tested with the window probe of the self-test).
- Ask the owner which sites fail (site, whether the arrow appeared, the message) and fix those.
- A `LICENSE` file (none chosen yet: MIT would be the usual choice, but `@ffmpeg/core` is GPL-2.0-or-later and is only downloaded, not modified).
- Code signing for the `.exe` (a paid certificate or a free open-source signing programme) would remove the SmartScreen warning.
