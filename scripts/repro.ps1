# One command that reproduces the claims (Windows / PowerShell 7).
#
#   pwsh scripts/repro.ps1          # the same five checks as judge_path.mjs, ~5-10 s
#   pwsh scripts/repro.ps1 -Full    # also rebuilds the engine from data and reports NUMBERS.md drift
#
# Deliberately thin: the assertions live in one place (awp-workspace/awp/tools/judge_path.mjs), so
# this script and scripts/repro.sh cannot drift apart. Nothing is uploaded, nothing is installed.
param(
    [switch]$Full
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$python = if ($env:QD_PYTHON) { $env:QD_PYTHON } else { Join-Path $root ".venv\Scripts\python.exe" }
if (-not (Test-Path $python)) { $python = "python" }

function Step($name, $block) {
    Write-Host "`n== $name ==" -ForegroundColor Cyan
    & $block
    if ($LASTEXITCODE -ne 0) { throw "$name failed (exit $LASTEXITCODE)" }
}

Step "five checks (judge_path: receipt, schema, node tests, bundles, chain + witnesses)" {
    Push-Location $root
    try { node "awp-workspace\awp\tools\judge_path.mjs" } finally { Pop-Location }
}

Step "protocol responses (8/8)" {
    Push-Location (Join-Path $root "awp-workspace\quote_desk_v2")
    try { & $python -B "..\awp\spec\check_schema.py" --responses } finally { Pop-Location }
}

Step "cross-language parity (19/19 bands, 494/494 verdicts)" {
    Push-Location (Join-Path $root "awp-workspace\quote_desk_v2")
    try {
        node "..\awp\tools\band_parity.mjs"
        if ($LASTEXITCODE -ne 0) { throw "band parity failed" }
        node "..\awp\tools\verdict_parity.mjs"
    } finally { Pop-Location }
}

if ($Full) {
    Step "engine rebuild from data" {
        Push-Location (Join-Path $root "awp-workspace\quote_desk_v2")
        try { & $python -B -c "from qd.pipeline import run_all; run_all()" } finally { Pop-Location }
    }
    Write-Host "`n== NUMBERS.md drift (only the generation-date line may differ) ==" -ForegroundColor Cyan
    Push-Location $root
    try { git diff --stat -- "awp-workspace/quote_desk_v2/NUMBERS.md" } finally { Pop-Location }
}

Write-Host "`nrepro: all green" -ForegroundColor Green