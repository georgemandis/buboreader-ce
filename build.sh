#!/usr/bin/env bash
set -euo pipefail

echo "==> Installing dependencies..."
(cd src && bun install)

echo "==> Building TUI binary..."
(cd src && NODE_ENV=production bun build --compile tui.tsx --outfile bubo)
(cd src && NODE_ENV=production bun build --compile complete-entry.ts --outfile bubo-complete)

echo "==> Building worker binary..."
(cd worker && NODE_ENV=production bun build --compile fetch-feeds.ts --outfile ../bubo-worker)

echo "==> Building SSH server..."
(cd server && go build -o bubo-server .)

echo ""
echo "Done! Built:"
echo "  src/bubo            TUI and CLI"
echo "  src/bubo-complete   answers Tab completion quickly"
echo "  bubo-worker         feed fetcher, for cron"
echo "  server/bubo-server  SSH server"
echo ""
echo "Read locally:"
echo "  ./src/bubo"
echo ""
echo "Serve over SSH:"
echo "  mkdir -p server/.ssh && cat ~/.ssh/id_ed25519.pub >> server/.ssh/authorized_keys"
echo "  cd server && BUBO_TUI_BINARY=../src/bubo ./bubo-server"
echo "  ssh -p 2222 localhost"
