# What's new in Bubo Reader CE

<!-- One section per release, newest first: "## <version> — <YYYY-MM-DD>" and a
     few lines a reader would care about. This file is bundled into the binary
     (Settings → What's new, `bubo whatsnew`). A test fails if the current
     version has no section. -->

## 0.22.2 — 2026-11-27

- **Check this if your feeds are on your own network.** The server now fetches feeds, OPML files and images only from public internet addresses, never `localhost` or a private network, so a reader cannot point it at machines only it can reach. To read feeds from your own network, start the server with `BUBO_ALLOW_PRIVATE_ADDRESSES=1`.
- The reader draws properly when the server's environment has `CI` set (it used to show a blank screen).

## 0.22.1 — 2026-11-27

- Over SSH, `import <address>` no longer waits for input it doesn't need, and neither does `crosspoint` given a file.
- A terminal that reports no size gets an 80×24 reader instead of none.
- Article text: a wrapped line no longer starts one space in.
- A smaller install: a package only the hosted edition needs is gone.

## 0.22.0 — 2026-11-27

- The first release of Bubo Reader CE, the open-source, self-hosted Bubo Reader.
- Everything about reading: feeds, the reader and the full-screen reader, stars, full-text search and saved searches, images, Text width, themes and the owl, EPUB and HTML digests, OPML import (from a file or an address) and export.
- The command line, including commands for scripts and AI agents (`posts`, `read`, `mark`, `star`, `--json`) and a guide written for them (`agents`).
- Access is the server's `authorized_keys` file: each key is its own reader. There are no accounts, plans or limits.
