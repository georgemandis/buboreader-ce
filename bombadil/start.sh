#!/usr/bin/env bash
# Starts one reader for Bombadil (scripts/fuzz.sh): a fresh database with two
# feeds and a few posts (bombadil/seed.ts), so a run starts with something to read.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$(mktemp -d)"
bun "$ROOT/bombadil/seed.ts" "$DIR/fuzz.db"
cd "$DIR"
exec bun "$ROOT/src/tui.tsx" --user-id=local --db="$DIR/fuzz.db"
