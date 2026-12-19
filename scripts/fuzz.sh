#!/usr/bin/env bash
# Fuzz the TUI with Bombadil (bombadil/README.md): many short runs, each one
# a fresh app started by bombadil/start.sh, checking bombadil/spec.ts's properties.
# This script is the same in every Bubo app; start.sh and spec.ts are the app's own.
#
#   scripts/fuzz.sh                    # 5 minutes, 2 runs at a time
#   scripts/fuzz.sh 30m 4              # 30 minutes, 4 at a time
#   BOMBADIL_ARGS=--swarm scripts/fuzz.sh
#
# Traces go to fuzz-out/ (git ignores it). Exit code: 0 clean, 2 a property
# was violated, 1 anything else. Bombadil is downloaded to .bombadil/ the first
# time unless one is on PATH.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LIMIT="${1:-5m}"
PARALLEL="${2:-2}"
VERSION="0.9.0"

BOMBADIL="$(command -v bombadil || true)"
if [ -z "$BOMBADIL" ]; then
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64) ASSET=bombadil-aarch64-darwin ;;
    Linux-x86_64) ASSET=bombadil-x86_64-linux ;;
    Linux-aarch64) ASSET=bombadil-aarch64-linux ;;
    *) echo "No Bombadil build for $(uname -s) $(uname -m)." >&2; exit 1 ;;
  esac
  BOMBADIL="$ROOT/.bombadil/$VERSION/bombadil"
  if [ ! -x "$BOMBADIL" ]; then
    mkdir -p "$(dirname "$BOMBADIL")"
    curl -fsSL -o "$BOMBADIL" "https://github.com/antithesishq/bombadil/releases/download/v$VERSION/$ASSET"
    chmod +x "$BOMBADIL"
  fi
fi

mkdir -p "$ROOT/fuzz-out"

exec "$BOMBADIL" terminal fuzz \
  --specification "$ROOT/bombadil/spec.ts" \
  --time-limit-fuzz "$LIMIT" --time-limit-run 30s --parallelism "$PARALLEL" \
  --output-path "$ROOT/fuzz-out/run.bin" --output-path-overwrite \
  --columns 100 --rows 30 ${BOMBADIL_ARGS:-} \
  -- "$ROOT/bombadil/start.sh"
