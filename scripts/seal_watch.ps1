# Keep the daily almanac seal moving without administrator rights.
#
# The scheduled task (OneLoad-Almanac-DailySeal) fires at 22:00 local, the hour the owner is reliably
# at the keyboard (14:00 UTC, still the same UTC day). If the laptop is off then, Windows runs the task
# on the next wake (StartWhenAvailable), but only once; this watcher covers the rest: it starts at logon,
# checks whether today's UTC day is sealed, and if not, runs the same seal command everybody else
# runs. It sleeps between checks and never seals a day that is already sealed.
#
# Why this exists as well as the task: a task needs the machine awake at its trigger, and editing one
# can need elevation. The watcher needs neither — it runs whenever the machine is already on. The full
# schedule (22:00, 23:30 backup, boot and logon) ships in deploy/OneLoad-Almanac.task.xml.
#
# Works in both Windows PowerShell 5.1 and PowerShell 7, so the logon shortcut can name either one.
#
#   powershell -File scripts/seal_watch.ps1            # loop until the session ends
#   powershell -File scripts/seal_watch.ps1 -Once      # one check, exit (used by tests)
#   powershell -File scripts/seal_watch.ps1 -Interval 900
param(
  [switch]$Once,
  [int]$Interval = 1800
)
if ($args -contains "--once" -or $args -contains "-once") { $Once = $true }

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = Split-Path -Parent $here
$awp = Join-Path $repo "awp-workspace\awp"
$logDir = Join-Path $env:LOCALAPPDATA "OneLoad"
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir "almanac-watch.log"
$lock = Join-Path $logDir "almanac-watch.lock"

function Say($line) {
  $row = "{0}  {1}" -f (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ"), $line
  Add-Content -Path $log -Value $row -Encoding utf8
  if (-not $Once) { Write-Host $row }
}

# One watcher per machine: a second copy exits instead of racing the first.
if (Test-Path $lock) {
  $pidText = (Get-Content $lock -Raw).Trim()
  $alive = $false
  if ($pidText -match '^\d+$') {
    $alive = [bool](Get-Process -Id ([int]$pidText) -ErrorAction SilentlyContinue)
  }
  if ($alive) { Say "watch: another watcher is running (pid $pidText), exiting"; exit 0 }
}
Set-Content -Path $lock -Value $PID -Encoding ascii
try {
  # Resolve node in a fixed order: an explicit override, the winget install this repo was built
  # against, a system install, and only then whatever is first on PATH. A PATH that points at a
  # temporary toolchain must never be what a logon script depends on.
  $candidates = @()
  if ($env:ONELOAD_NODE) { $candidates += $env:ONELOAD_NODE }
  $candidates += (Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages\OpenJS.NodeJS.22_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v22.22.0-win-x64\node.exe")
  $candidates += "C:\Program Files\nodejs\node.exe"
  $node = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if (-not $node) {
    $onPath = (Get-Command node -ErrorAction SilentlyContinue).Source
    if ($onPath) { $node = $onPath }
  }
  if (-not $node) { Say "watch: node not found, exiting"; exit 1 }

  Say "watch: start (pid $PID, interval ${Interval}s, node $node)"
  $lastNote = ""
  while ($true) {
    $sealed = $false
    try {
      $json = & $node (Join-Path $awp "tools\chain_status.mjs") --json 2>$null
      $state = $json | ConvertFrom-Json
      $sealed = [bool]$state.todaySealed
    } catch {
      Say "watch: could not read chain status ($($_.Exception.Message)); will try the seal anyway"
    }
    # The scheduled task is the 22:00 run; this watcher exists purely so a day is never lost. A sealed
    # day's bytes do not depend on the hour it was written, so sealing as soon as the machine is awake
    # is strictly safer than waiting for the evening — earlier, never later.
    if ($sealed) {
      if ($lastNote -ne "sealed") { Say "watch: today is already sealed, nothing to do"; $lastNote = "sealed" }
    } else {
      Say "watch: today is not sealed, running the seal"
      $out = & $node (Join-Path $awp "tools\seal_daily.mjs") 2>&1
      $code = $LASTEXITCODE
      foreach ($line in ($out | Select-Object -Last 4)) { Say "seal: $line" }
      Say "watch: seal exited $code"
      $lastNote = "ran"
    }
    if ($Once) { break }
    Start-Sleep -Seconds $Interval
  }
} finally {
  Remove-Item -Path $lock -Force -ErrorAction SilentlyContinue
}