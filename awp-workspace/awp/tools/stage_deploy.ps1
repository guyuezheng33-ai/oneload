# stage_deploy.ps1 — Windows entry point for the static-bundle packager.
# The authoritative, cross-platform builder is tools/prepare_deploy.mjs
# (zero dependencies; reads deploy/public, writes deploy/dist, never touches source).
#
# Usage:
#   pwsh -File tools/stage_deploy.ps1
#   pwsh -File tools/stage_deploy.ps1 -Origins deploy/origins.json
#   pwsh -File tools/stage_deploy.ps1 -Origins deploy/origins.json -Out deploy/dist
#
# Note: -Out deploy/public is refused by prepare_deploy.mjs (it never writes the
# source bundles). The default output is deploy/dist.
param(
  [string]$Origins = "",
  [string]$Out = ""
)
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$awp = (Resolve-Path (Join-Path $here "..")).Path
$nodeArgs = @("tools/prepare_deploy.mjs")
if ($Origins) { $nodeArgs += @("--origins", $Origins) }
if ($Out) { $nodeArgs += @("--out", $Out) }
Push-Location $awp
try {
  & node @nodeArgs
  if ($LASTEXITCODE -ne 0) { throw "prepare_deploy.mjs exited with code $LASTEXITCODE" }
}
finally { Pop-Location }
