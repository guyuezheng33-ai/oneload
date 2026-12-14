#!/usr/bin/env bash
# One command that reproduces the claims (Linux/macOS).
#
#   bash scripts/repro.sh          # the same five checks as judge_path.mjs, ~5-10 s
#   bash scripts/repro.sh --full   # also rebuilds the engine from data and reports NUMBERS.md drift
#
# Deliberately thin: the assertions live in one place (awp/tools/judge_path.mjs), so the bash,
# PowerShell and README paths cannot drift apart. Nothing is uploaded, nothing is installed.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Use the repo venv whether it was made on POSIX (.venv/bin) or on Windows (.venv/Scripts),
# because Git Bash on Windows is a legitimate place to run this.
PY="${QD_PYTHON:-}"
if [ -z "$PY" ]; then
  for candidate in "$ROOT/.venv/bin/python" "$ROOT/.venv/Scripts/python.exe"; do
    if [ -x "$candidate" ]; then PY="$candidate"; break; fi
  done
fi
if [ -z "$PY" ]; then
  if command -v python3 >/dev/null 2>&1; then PY=python3; else PY=python; fi
fi

echo "== five checks (judge_path: receipt, schema, node tests, bundles, chain + witnesses) =="
( cd "$ROOT" && node awp-workspace/awp/tools/judge_path.mjs )

echo "== protocol responses (8/8) =="
( cd "$ROOT/awp-workspace/quote_desk_v2" && "$PY" -B ../awp/spec/check_schema.py --responses )

echo "== cross-language parity (19/19 bands, 494/494 verdicts) =="
( cd "$ROOT/awp-workspace/quote_desk_v2" && node ../awp/tools/band_parity.mjs )
( cd "$ROOT/awp-workspace/quote_desk_v2" && node ../awp/tools/verdict_parity.mjs )

if [ "${1:-}" = "--full" ]; then
  echo "== engine rebuild from data =="
  ( cd "$ROOT/awp-workspace/quote_desk_v2" && "$PY" -B -c "from qd.pipeline import run_all; run_all()" )
  echo "== NUMBERS.md drift (only the generation-date line may differ) =="
  ( cd "$ROOT" && git diff --stat -- awp-workspace/quote_desk_v2/NUMBERS.md || true )
fi

echo "repro: all green"