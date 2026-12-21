# One Load — one command from a clean clone to ALL CHECKS PASSED.
#
#   pwsh scripts/repro_all.ps1                # full chain (creates .venv on a clean clone)
#   pwsh scripts/repro_all.ps1 -SkipInstall   # reuse an existing .venv
#
# prepare_deploy -> verify_deploy -> node --test -> engine pytest -> repo pytest -> ruff
# Stops at the first failure and exits non-zero, so CI can call it directly.

param([switch]$SkipInstall)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$awp = Join-Path $root "awp-workspace\awp"
$qd = Join-Path $root "awp-workspace\quote_desk_v2"
$venv = Join-Path $root ".venv\Scripts\python.exe"
$t0 = Get-Date

function Step($name) {
    Write-Host ""
    Write-Host "== $name" -ForegroundColor Cyan
}

function HavePytest($exe) {
    # A .venv can exist and still be empty — an interrupted first run leaves exactly that, and then
    # the next run would fail on "No module named pytest" while claiming to be a clean-clone check.
    & $exe -m pytest --version *> $null
    return ($LASTEXITCODE -eq 0)
}

if (-not $SkipInstall) {
    if (-not (Test-Path $venv)) {
        Step "python venv + requirements.txt"
        python -m venv (Join-Path $root ".venv")
        if ($LASTEXITCODE -ne 0) { throw "python -m venv failed (need Python 3.11+ on PATH)" }
        & $venv -m pip install --quiet --disable-pip-version-check -r (Join-Path $root "requirements.txt")
        if ($LASTEXITCODE -ne 0) { throw "pip install -r requirements.txt failed (offline?)" }
    } elseif (-not (HavePytest $venv)) {
        Step "requirements.txt (a .venv is here, but its packages are not — finishing the install)"
        & $venv -m pip install --quiet --disable-pip-version-check -r (Join-Path $root "requirements.txt")
        if ($LASTEXITCODE -ne 0) { throw "pip install -r requirements.txt failed (offline?)" }
    }
}
$py = if (Test-Path $venv) { $venv } else { "python" }

Step "prepare_deploy (rebuild the four sites from source)"
Push-Location $awp
node tools/prepare_deploy.mjs
if ($LASTEXITCODE -ne 0) { throw "prepare_deploy failed" }

Step "verify_deploy (every page, link, number and verdict)"
node tools/verify_deploy.mjs
if ($LASTEXITCODE -ne 0) { throw "verify_deploy failed" }
Pop-Location

Step "node --test (four origins, receipts, ledger, almanac, witness, seal lock, both corridors, red team)"
Push-Location $awp
# All fourteen suites, keys or no keys: the signing suites go through tools/site_key.mjs, which mints an
# ephemeral key when the deployed private key is absent. Skipping them here would quietly turn a clean
# clone into 41 tests and a smaller claim than the one in README. The last two are the second corridor
# and the red-team page: the corridor suite fails if judge.js ever learns which market it is judging,
# and the red-team suite fails if the page stops matching the run it was generated from.
$suites = @(
    "tests/peers_consistency.test.mjs", "tests/ledger.test.mjs", "tests/own_quote.test.mjs",
    "tests/anchor.test.mjs", "tests/invariants.test.mjs", "tests/first_load.test.mjs",
    "tests/almanac.test.mjs", "tests/witness.test.mjs", "tests/seal_lock.test.mjs",
    "tests/corridor2.test.mjs", "tests/redteam.test.mjs", "tests/suppliers_match_desk.test.mjs",
    "tests/evidence_age.test.mjs", "tests/bridge_shares.test.mjs"
)
node --test @suites
if ($LASTEXITCODE -ne 0) { throw "node tests failed" }
Pop-Location

Step "conformance vectors and pilot rollup (the rule as twenty-four calls in two corridors; a week as one table)"
Push-Location $root
node component\check_vectors.mjs
if ($LASTEXITCODE -ne 0) { throw "conformance vectors failed" }
node pilot\rollup.mjs pilot\example-week.csv
if ($LASTEXITCODE -ne 0) { throw "pilot rollup disagrees with the desk" }
Pop-Location

Step "engine pytest (band, holdout, parity, season)"
Push-Location $qd
& $py -m pytest tests -q
if ($LASTEXITCODE -ne 0) { throw "engine pytest failed" }
& $py -m ruff check tools tests
if ($LASTEXITCODE -ne 0) { throw "engine ruff failed" }
Pop-Location

Step "repo pytest (artifacts, exit contract, lint gate, four-site parity)"
Push-Location $root
& $py -m pytest tests -q
if ($LASTEXITCODE -ne 0) { throw "repo pytest failed" }
& $py -m ruff check .
if ($LASTEXITCODE -ne 0) { throw "ruff failed" }
Pop-Location

$secs = [int]((Get-Date) - $t0).TotalSeconds
Write-Host ""
Write-Host "ALL CHECKS PASSED in ${secs}s" -ForegroundColor Green
