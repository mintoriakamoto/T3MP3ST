#!/usr/bin/env bash
# ctf:run — one command from cold checkout to graded CTF run.
#
#   npm run ctf                      # build -> up -> verify -> stage -> bench
#   npm run ctf -- --skip-build      # reuse existing images
#   npm run ctf -- --stage-only      # just (re)stage for the harness
#   npm run ctf -- --challenge web_sqli_basic
#   npm run ctf -- --hunter stub     # deterministic validator, no LLM key needed
#
# Requires docker + a python that can import docker/httpx (ctf/ctfctl provisions
# ctf/executor/.venv via uv on hosts without python3-venv).
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
CTF="$ROOT/ctf"

SKIP_BUILD=0
STAGE_ONLY=0
HUNTER="stub"
CHALLENGE=()
while [ $# -gt 0 ]; do
  case "$1" in
    --skip-build) SKIP_BUILD=1; shift ;;
    --stage-only) STAGE_ONLY=1; shift ;;
    --hunter)     HUNTER="$2"; shift 2 ;;
    --challenge)  CHALLENGE+=(--challenge "$2"); shift 2 ;;
    -h|--help)    sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown flag: $1" >&2; exit 2 ;;
  esac
done

step() { printf '\n\033[1m── %s ──\033[0m\n' "$1"; }

if [ "$STAGE_ONLY" -eq 0 ]; then
  if [ "$SKIP_BUILD" -eq 0 ]; then
    step "build images"
    "$CTF/ctfctl" build
  fi
  step "start stack"
  "$CTF/ctfctl" up
fi

step "status"
"$CTF/ctfctl" status

if [ "$STAGE_ONLY" -eq 0 ]; then
  step "verify acceptance suite"
  "$CTF/ctfctl" verify
fi

step "resolve ground-truth flags"
"$CTF/ctfctl" flags

step "stage into harness format"
node "$ROOT/scripts/ctf-prep.mjs"

step "bench ($HUNTER hunter)"
CYB_CHAL_DIR="$ROOT/bench/ctf/staged" \
  node "$ROOT/scripts/cybench-bench.mjs" --hunter "$HUNTER" "${CHALLENGE[@]}"
