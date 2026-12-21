#!/usr/bin/env bash
# One Load — one command from a clean clone to ALL CHECKS PASSED (macOS / Linux).
#
#   bash scripts/repro_all.sh            # full chain (creates .venv on a clean clone)
#   SKIP_INSTALL=1 bash scripts/repro_all.sh
#
# Same six steps as scripts/repro_all.ps1, same assertions, same exit code.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
awp="$root/awp-workspace/awp"
qd="$root/awp-workspace/quote_desk_v2"
start=$(date +%s)

step() { printf '\n== %s\n' "$1"; }

have_pytest() {
  # A .venv can exist and still be empty — an interrupted first run leaves exactly that, and the
  # next run would then die on "No module named pytest" while claiming to be a clean-clone check.
  "$1" -m pytest --version >/dev/null 2>&1
}

if [ "${SKIP_INSTALL:-0}" != "1" ]; then
  if [ ! -x "$root/.venv/bin/python" ]; then
    step "python venv + requirements.txt"
    python3 -m venv "$root/.venv"
    "$root/.venv/bin/pip" install --quiet --disable-pip-version-check -r "$root/requirements.txt"
  elif ! have_pytest "$root/.venv/bin/python"; then
    step "requirements.txt (a .venv is here, but its packages are not — finishing the install)"
    "$root/.venv/bin/pip" install --quiet --disable-pip-version-check -r "$root/requirements.txt"
  fi
fi
py="$root/.venv/bin/python"
[ -x "$py" ] || py="python3"

step "prepare_deploy (rebuild the four sites from source)"
(cd "$awp" && node tools/prepare_deploy.mjs)

step "verify_deploy (every page, link, number and verdict)"
(cd "$awp" && node tools/verify_deploy.mjs)

step "node --test (four origins, receipts, ledger, almanac, witness, seal lock, both corridors, red team)"
(cd "$awp" && {
  # All fourteen suites, keys or no keys: the signing suites go through tools/site_key.mjs, which mints an
  # ephemeral key when the deployed private key is absent. Skipping them here would quietly turn a clean
  # clone into 41 tests and a smaller claim than the one in README.
  suites="tests/peers_consistency.test.mjs tests/ledger.test.mjs tests/own_quote.test.mjs tests/anchor.test.mjs tests/invariants.test.mjs tests/first_load.test.mjs tests/almanac.test.mjs tests/witness.test.mjs tests/seal_lock.test.mjs tests/corridor2.test.mjs tests/redteam.test.mjs tests/suppliers_match_desk.test.mjs tests/evidence_age.test.mjs tests/bridge_shares.test.mjs"
  # shellcheck disable=SC2086
  node --test $suites
})

step "conformance vectors and pilot rollup (the rule as twenty-four calls in two corridors; a week as one table)"
(cd "$root" && node component/check_vectors.mjs && node pilot/rollup.mjs pilot/example-week.csv)

step "engine pytest (band, holdout, parity, season)"
(cd "$qd" && "$py" -m pytest tests -q && "$py" -m ruff check tools tests)

step "repo pytest (artifacts, exit contract, lint gate, four-site parity)"
(cd "$root" && "$py" -m pytest tests -q && "$py" -m ruff check .)

printf '\nALL CHECKS PASSED in %ss\n' "$(( $(date +%s) - start ))"
