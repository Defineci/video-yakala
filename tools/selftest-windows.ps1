# Self-test of the Windows setup program and Install.bat on a real Windows machine (run by .github/workflows/release.yml).
# Writes selftest-windows.txt, which the workflow attaches to the release, and exits 1 when a check fails.
#
#   pwsh tools/selftest-windows.ps1 -Exe dist\Video-Yakala-Setup.exe -Zip dist\Video-Yakala.zip
param(
  [string]$Exe = 'dist\Video-Yakala-Setup.exe',
  [string]$Zip = 'dist\Video-Yakala.zip',
  [string]$Report = 'selftest-windows.txt'
)
$ErrorActionPreference = 'Continue'
$Exe = (Resolve-Path $Exe).Path
$Zip = (Resolve-Path $Zip).Path
$Home_ = Join-Path $env:LOCALAPPDATA 'VideoYakala'
$Task = 'VideoYakalaGuncelle'
$script:failed = 0
$script:total = 0

Set-Content -Path $Report -Value "Video Yakala setup self-test"
function Note([string]$text) { Add-Content -Path $Report -Value $text; Write-Host $text }
function Check([string]$name, [bool]$ok, [string]$detail = '') {
  $script:total++
  if (-not $ok) { $script:failed++ }
  $line = ('{0,-4} {1}' -f ($(if ($ok) { 'OK' } else { 'FAIL' })), $name)
  if ($detail) { $line += "  [$detail]" }
  Note $line
}
function Section([string]$title) { Note ''; Note "== $title" }
function Try-Run([scriptblock]$block) { try { & $block } catch { Check "step threw an exception" $false $_.Exception.Message } }
function Get-Task { Get-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue }
function Run-Exe([string]$path, [string[]]$arguments) {
  $output = & $path @arguments 2>&1 | Out-String
  return @{ Code = $LASTEXITCODE; Output = $output.Trim() }
}

Note ("Runner: " + [Environment]::OSVersion.VersionString + ", PowerShell " + $PSVersionTable.PSVersion + ", " + (Get-Date -Format o))
Note ("Setup program: $Exe (" + [math]::Round((Get-Item $Exe).Length / 1MB) + " MB)")
Note ("Zip: $Zip (" + [math]::Round((Get-Item $Zip).Length / 1MB) + " MB)")
$repoManifest = Get-Content -Raw 'manifest.json' | ConvertFrom-Json
Note ("Version under test: " + $repoManifest.version)

# start clean
if (Get-Task) { Unregister-ScheduledTask -TaskName $Task -Confirm:$false }
if (Test-Path $Home_) { Remove-Item -Recurse -Force $Home_ }

Section 'Program file'
Try-Run {
  $sig = Get-AuthenticodeSignature $Exe
  Note ("Signature status: " + $sig.Status + " (expected NotSigned: Node's own signature is removed before the program is added)")
  Check 'setup program is larger than 40 MB (contains the runtime and the extension)' ((Get-Item $Exe).Length -gt 40MB)
}

Section '1. Silent install of the setup program'
Try-Run {
  $env:VY_LANG = 'tr'
  $r = Run-Exe $Exe @('--silent')
  Remove-Item Env:\VY_LANG
  Note ("--- console output ---`n" + $r.Output + "`n--- end ---")
  Check 'exit code 0' ($r.Code -eq 0) ("exit " + $r.Code)
  Check 'output is Turkish when VY_LANG=tr' ($r.Output -match 'Kuruldu')
  $ext = Join-Path $Home_ 'extension'
  Check 'extension\manifest.json exists' (Test-Path (Join-Path $ext 'manifest.json'))
  $m = Get-Content -Raw (Join-Path $ext 'manifest.json') | ConvertFrom-Json
  Check 'manifest name is Video Yakala' ($m.name -eq 'Video Yakala') $m.name
  Check 'manifest version is not older than the tested build' ([version]$m.version -ge [version]$repoManifest.version) $m.version
  Check 'ffmpeg-core.wasm present and larger than 20 MB' ((Test-Path (Join-Path $ext 'vendor\core\ffmpeg-core.wasm')) -and ((Get-Item (Join-Path $ext 'vendor\core\ffmpeg-core.wasm')).Length -gt 20MB))
  foreach ($f in 'popup.html', 'options.html', 'background.js', 'engine.js', '_locales\en\messages.json', '_locales\ru\messages.json', 'icons\icon128.png') {
    Check "extension file $f" (Test-Path (Join-Path $ext $f))
  }
  Check 'VideoYakala.exe copied to the settings folder' (Test-Path (Join-Path $Home_ 'VideoYakala.exe'))
  Check 'guncelle.js in the settings folder' (Test-Path (Join-Path $Home_ 'guncelle.js'))
  Check 'config.json exists' (Test-Path (Join-Path $Home_ 'config.json'))
  if (Test-Path (Join-Path $Home_ 'config.json')) {
    $cfg = Get-Content -Raw (Join-Path $Home_ 'config.json') | ConvertFrom-Json
    Check 'config repo is Defineci/video-yakala' ($cfg.repo -eq 'Defineci/video-yakala') $cfg.repo
    Check 'config target is the extension folder' ($cfg.target -eq $ext) $cfg.target
  }
}

Section '2. Scheduled task'
Try-Run {
  $t = Get-Task
  Check 'task VideoYakalaGuncelle exists' ($null -ne $t)
  if ($t) {
    $a = $t.Actions[0]
    Note ("Action: " + $a.Execute + " " + $a.Arguments)
    Check 'task starts wscript.exe (no console window)' ($a.Execute -match 'wscript\.exe$')
    Check 'task arguments run calistir.vbs hidden (//B)' (($a.Arguments -match '//B') -and ($a.Arguments -match 'calistir\.vbs'))
    $trigger = $t.Triggers[0]
    Note ("Trigger repetition interval: " + $trigger.Repetition.Interval + ", duration: " + $trigger.Repetition.Duration)
    Check 'repeats every hour' ($trigger.Repetition.Interval -eq 'PT1H')
    Check 'allowed on battery, starts when available' (($t.Settings.DisallowStartIfOnBatteries -eq $false) -and ($t.Settings.StartWhenAvailable -eq $true))
  }
  $vbs = Join-Path $Home_ 'calistir.vbs'
  Check 'calistir.vbs exists' (Test-Path $vbs)
  if (Test-Path $vbs) {
    $text = Get-Content -Raw $vbs
    Note ("calistir.vbs: " + $text.Trim())
    Check 'script uses window style 0 (hidden) and does not wait' ($text -match ', 0, False')
    Check 'script starts the installed program with --update' ($text -match 'VideoYakala\.exe"" --update')
  }
}

Section '3. The hourly task really runs the updater'
Try-Run {
  $log = Join-Path $Home_ 'guncelle.log'
  $before = if (Test-Path $log) { (Get-Item $log).Length } else { 0 }
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class WindowProbe {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr h, out int pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static List<string> Visible() {
    var list = new List<string>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var s = new StringBuilder(256);
      GetClassName(h, s, 256);
      string cls = s.ToString();
      if (cls == "ConsoleWindowClass" || cls == "CASCADIA_HOSTING_WINDOW_CLASS") { int pid; GetWindowThreadProcessId(h, out pid); list.Add(cls + ":" + pid); }
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
'@
  $baseline = @([WindowProbe]::Visible()).Count
  Start-ScheduledTask -TaskName $Task
  $grew = $false
  $direct = $false
  $maxWindows = $baseline
  for ($i = 0; $i -lt 240; $i++) {
    Start-Sleep -Milliseconds 500
    $now = @([WindowProbe]::Visible()).Count
    if ($now -gt $maxWindows) { $maxWindows = $now }
    if ((Test-Path $log) -and ((Get-Item $log).Length -gt $before)) { $grew = $true; break }
    # Windows starts this kind of task only while the user is logged on at a desktop; a build machine may have no such session
    if ($i -eq 40 -and (Get-ScheduledTaskInfo -TaskName $Task).LastTaskResult -in 267011, 2147946720) {
      Note 'SKIP task start: Windows did not start the task (no logged-on desktop session); running the same hidden script directly'
      $direct = $true
      Start-Process -FilePath 'wscript.exe' -ArgumentList '//B', '//Nologo', ('"' + (Join-Path $Home_ 'calistir.vbs') + '"')
    }
  }
  Check 'the scheduled command makes the updater write to guncelle.log' $grew
  if (Test-Path $log) { Note ("Last log lines:`n" + ((Get-Content $log -Tail 4) -join "`n")) }
  Note ("Visible console windows: before=$baseline, highest while the task ran=$maxWindows")
  Check 'no new console window appeared while the task ran' ($maxWindows -le $baseline)
  for ($i = 0; $i -lt 40 -and (Get-Task).State -eq 'Running'; $i++) { Start-Sleep -Milliseconds 500 }
  $info = Get-ScheduledTaskInfo -TaskName $Task
  if ($direct) { Note ("SKIP task result: the task itself was not started (result " + $info.LastTaskResult + ")") }
  else { Check 'task result is 0' ($info.LastTaskResult -eq 0) ("result " + $info.LastTaskResult) }
  # GitHub may refuse anonymous requests from a shared runner address (rate limit); the updater treats that as "try again later"
  $lastLine = if (Test-Path $log) { [string](Get-Content $log -Tail 1) } else { '' }
  $transient = $lastLine -match 'HTTP (403|429|5\d\d)|fetch failed|timeout|abort|damaged'
  Check 'log shows no hard error' ((-not ($lastLine -match 'error:')) -or $transient) $lastLine
  if ($transient -and ($lastLine -match 'error:')) { Note 'Note: GitHub refused or dropped the request (rate limit or network); that is handled as "try again later".' }

  # control: the same program started with a visible console should be seen by the probe (shows the probe works)
  $control = Start-Process -FilePath (Join-Path $Home_ 'VideoYakala.exe') -ArgumentList '--update' -PassThru -WindowStyle Normal
  $seen = 0
  for ($i = 0; $i -lt 40 -and -not $control.HasExited; $i++) { Start-Sleep -Milliseconds 100; $n = @([WindowProbe]::Visible()).Count; if ($n -gt $seen) { $seen = $n } }
  Note ("Control run with a visible window: highest visible console windows=$seen (the probe is only informative when this is above $baseline)")
}

Section '4. Priority of the updater'
Try-Run {
  $p = Start-Process -FilePath (Join-Path $Home_ 'VideoYakala.exe') -ArgumentList '--update' -PassThru -WindowStyle Hidden
  $classes = @()
  for ($i = 0; $i -lt 200 -and -not $p.HasExited; $i++) {
    try { $p.Refresh(); $classes += [string]$p.PriorityClass } catch { }
    Start-Sleep -Milliseconds 30
  }
  $last = if ($classes.Count) { $classes[-1] } else { 'not sampled' }
  Note ("Priority classes seen: " + (($classes | Select-Object -Unique) -join ', '))
  if ($classes.Count) { Check 'updater ends up at idle priority' ($last -eq 'Idle') $last } else { Note 'SKIP priority: the process finished before it could be sampled' }
}

Section '5. Repair run (setup program started again)'
Try-Run {
  $r = Run-Exe $Exe @('--silent')
  Check 'exit code 0' ($r.Code -eq 0) ("exit " + $r.Code)
  Check 'still exactly one task' (@(Get-ScheduledTask -TaskName $Task -ErrorAction SilentlyContinue).Count -eq 1)
  Check 'extension still there' (Test-Path (Join-Path $Home_ 'extension\manifest.json'))
}

Section '6. Uninstall with the downloaded setup program'
Try-Run {
  $r = Run-Exe $Exe @('--uninstall', '--silent')
  Check 'exit code 0' ($r.Code -eq 0) ("exit " + $r.Code)
  Check 'task removed' ($null -eq (Get-Task))
  Check 'settings folder removed' (-not (Test-Path $Home_))
}

Section '7. Uninstall with the installed copy (a program deleting itself)'
Try-Run {
  $r = Run-Exe $Exe @('--silent')
  Check 'reinstall exit code 0' ($r.Code -eq 0) ("exit " + $r.Code)
  $installed = Join-Path $Home_ 'VideoYakala.exe'
  $r = Run-Exe $installed @('--uninstall', '--silent')
  Check 'exit code 0' ($r.Code -eq 0) ("exit " + $r.Code)
  Check 'task removed' ($null -eq (Get-Task))
  $gone = $false
  for ($i = 0; $i -lt 40; $i++) { if (-not (Test-Path $Home_)) { $gone = $true; break }; Start-Sleep -Milliseconds 500 }
  Check 'installed program and settings folder removed a moment later' $gone
}

Section '8. Zip package with Install.bat / Uninstall.bat'
Try-Run {
  $dir = Join-Path $env:RUNNER_TEMP 'vy-zip'
  if (Test-Path $dir) { Remove-Item -Recurse -Force $dir }
  Expand-Archive -Path $Zip -DestinationPath $dir
  $folder = Join-Path $dir 'video-yakala'
  Check 'zip contains video-yakala\manifest.json' (Test-Path (Join-Path $folder 'manifest.json'))
  foreach ($f in 'Install.bat', 'Uninstall.bat', 'INSTALL.txt', 'vendor\core\ffmpeg-core.wasm', 'icons\icon48.png') { Check "zip contains $f" (Test-Path (Join-Path $folder $f)) }
  Check 'zip contains no leftover developer notes' (-not (Test-Path (Join-Path $folder 'NOTES.md')) -and -not (Test-Path (Join-Path $folder 'NOTLAR.md')))
  Push-Location $folder
  $out = cmd.exe /c 'Install.bat < NUL' 2>&1 | Out-String
  Note ("--- Install.bat output ---`n" + $out.Trim() + "`n--- end ---")
  Check 'Install.bat created the task' ($null -ne (Get-Task))
  if (Test-Path (Join-Path $Home_ 'config.json')) {
    $cfg = Get-Content -Raw (Join-Path $Home_ 'config.json') | ConvertFrom-Json
    Check 'config target is the unpacked folder' ((Resolve-Path $cfg.target).Path -eq (Resolve-Path $folder).Path) $cfg.target
  } else { Check 'config.json written by Install.bat' $false }
  $out = cmd.exe /c 'Uninstall.bat < NUL' 2>&1 | Out-String
  Pop-Location
  Note ("--- Uninstall.bat output ---`n" + $out.Trim() + "`n--- end ---")
  Check 'Uninstall.bat removed the task' ($null -eq (Get-Task))
  Check 'Uninstall.bat left the extension folder alone' (Test-Path (Join-Path $folder 'manifest.json'))
}

Section '9. A user folder with non-English letters'
Try-Run {
  # a Windows user name such as this ends up in every path; both hidden scripts must still read it
  $name = 'vy ' + [char]0x015E + [char]0x00FC + 'kr' + [char]0x00FC + ' ' + [char]0x011F + [char]0x0131
  $env:VY_HOME = Join-Path $env:RUNNER_TEMP $name
  try {
    Note ("Folder: " + $env:VY_HOME)
    $r = Run-Exe $Exe @('--silent')
    Check 'exit code 0' ($r.Code -eq 0) ("exit " + $r.Code)
    $clip = [string](Get-Clipboard -Raw -ErrorAction SilentlyContinue)
    if ($clip) { Check 'the path copied to the clipboard is intact' ($clip.Trim() -eq (Join-Path $env:VY_HOME 'extension')) $clip.Trim() }
    else { Note 'SKIP clipboard: nothing could be read from it on this machine' }
    $log = Join-Path $env:VY_HOME 'guncelle.log'
    $before = if (Test-Path $log) { (Get-Item $log).Length } else { 0 }
    Start-Process -FilePath 'wscript.exe' -ArgumentList '//B', '//Nologo', ('"' + (Join-Path $env:VY_HOME 'calistir.vbs') + '"')
    $grew = $false
    for ($i = 0; $i -lt 120 -and -not $grew; $i++) { Start-Sleep -Milliseconds 500; $grew = (Test-Path $log) -and ((Get-Item $log).Length -gt $before) }
    Check 'the hidden script starts the updater from that folder' $grew
    for ($i = 0; $i -lt 120 -and (Get-Process -Name 'VideoYakala' -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
    $r = Run-Exe (Join-Path $env:VY_HOME 'VideoYakala.exe') @('--uninstall', '--silent')
    Check 'exit code 0' ($r.Code -eq 0) ("exit " + $r.Code)
    Check 'task removed' ($null -eq (Get-Task))
    $gone = $false
    for ($i = 0; $i -lt 40 -and -not $gone; $i++) { Start-Sleep -Milliseconds 500; $gone = -not (Test-Path $env:VY_HOME) }
    Check 'installed program and settings folder removed a moment later' $gone
  } finally { Remove-Item Env:\VY_HOME }
}

Note ''
Note ("RESULT: " + ($script:total - $script:failed) + " of " + $script:total + " checks passed, " + $script:failed + " failed")
if ($script:failed -gt 0) { exit 1 }
