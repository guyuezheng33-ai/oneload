# The thirty-second check, as one command.
#
#   pwsh scripts/health.ps1          # check and report
#   pwsh scripts/health.ps1 -Quiet   # exit code only, for a scheduler
#
# Exit 0 when every layer answers, 1 otherwise. Four layers, in the order a sceptic would try them:
#   1. the local chain still verifies and today's UTC day is sealed
#   2. the three supplier origins still agree with the desk's head
#   3. every sealed day still carries a third-party timestamp
#   4. all four published origins answer over the open internet
#
# A failed upload is not a lost day: seal_daily writes the entry locally first and republishes on the
# next successful run, so this check reruns the publish path only when a layer is actually missing.

param([switch]$Quiet)

$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$awp = Join-Path $repo "awp-workspace\awp"
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = "C:\Users\Admin\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.22_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v22.22.0-win-x64\node.exe" }

$fail = 0
function Line($ok, $text) {
  if (-not $Quiet) { "{0}  {1}" -f $(if ($ok) { "ok  " } else { "FAIL" }), $text }
  if (-not $ok) { $script:fail++ }
}

Push-Location $awp
try {
  $chain = (& $node tools\chain_status.mjs 2>&1 | Out-String)
  Line ($chain -match "no gaps") ($chain.Trim() -replace "`r?`n", " ")
  Line ($chain -match "today \(\d{4}-\d{2}-\d{2}\) is sealed") "today's UTC day is sealed"

  $wit = (& $node tools\witness.mjs --verify 2>&1 | Out-String)
  Line ($wit -match "every witness agrees") ("witness: " + (($wit -split "`n" | Where-Object { $_ -match "every witness" }) -join " ").Trim())

  $st = (& $node tools\verify_anchors.mjs 2>&1 | Out-String)
  Line ($st -match "verified by a third-party TSA") ("timestamps: " + (($st -split "`n" | Where-Object { $_ -match "TSA" }) -join " ").Trim())
} finally { Pop-Location }

$origins = @("desk", "greenbank", "southbay", "eastport")
foreach ($o in $origins) {
  $url = "https://guyue001aaa-oneload-$o.static.hf.space/"
  try {
    $r = Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 25
    Line ($r.StatusCode -eq 200) "$o 200"
  } catch { Line $false "$o unreachable" }
}

if (-not $Quiet) { if ($fail -eq 0) { "ALL LAYERS ANSWER" } else { "$fail layer(s) down" } }
exit ([int]($fail -gt 0))