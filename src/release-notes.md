# What's new in Bubo Reader CE

<!-- One section per release, newest first: "## <version> — <YYYY-MM-DD>" and a
     few lines a reader would care about. This file is bundled into the binary
     (Settings → What's new, `bubo whatsnew`). A test fails if the current
     version has no section. -->

## 0.30.4 — 2026-12-13

- The server checks every connection every 15 seconds and closes one that stops answering, so a reader whose network has gone no longer leaves a session (or a command waiting on input) hanging. The log line names who and what. The README and help suggest `ServerAliveInterval 15` in readers' ssh config.
- A feed that keeps listing posts older than the 90 days kept no longer has them inserted and pruned again on every fetch.

## 0.30.3 — 2026-12-04

- The server logs any client that connects without a post-quantum key exchange (OpenSSH before 9.9). Set `BUBO_PQ=require` to refuse those clients with a line saying what to update, or `BUBO_PQ=off` to stop the log line.
- Building the server now needs Go 1.26.

## 0.30.2 — 2026-12-04

- Nothing you will notice.

## 0.30.1 — 2026-12-02

- Nothing you will notice.

## 0.30.0 — 2026-12-02

- Nothing you will notice.

## 0.29.3 — 2026-12-01

- Nothing you will notice.

## 0.29.2 — 2026-11-30

- Nothing you will notice.

## 0.29.1 — 2026-11-30

- The Tab completion installer (`ssh bubo completions install | sh`) handles more setups: a completion file kept as a symlink, zsh with `ZDOTDIR`, fish with `XDG_CONFIG_HOME`, and bash in the macOS Terminal.
- A flag given a value it does not take is refused with the values it does.

## 0.29.0 — 2026-11-30

- Tab completion installs in one line: `ssh bubo completions install | sh`. Add `--as <alias>` if you connect through a host alias.
- In fish 3.6 or later, only Bubo's suggestions appear after the Bubo host.
- A mistyped command, an unknown flag or a stray extra word is now refused: you get the reason and the command's usage, and the exit status is 1. A script that leaned on the old behavior may need a look.
- `epub --post` and `html --post` take the post id that Bubo prints.
- Over SSH, `crosspoint` takes the EPUB on stdin (`cat book.epub | ssh bubo crosspoint`). A file named on the command line is read only when `bubo crosspoint` runs on your own machine.
- If other people connect to your server, this update is recommended.

## 0.28.1 — 2026-11-29

- Tab completion answers faster. To get all of it, run `ssh bubo completions` again and repeat its install line: the connection then stays open for a minute after a Tab, so the next one is quicker.

## 0.28.0 — 2026-11-29

- Tab completion for your shell: `ssh bubo completions` prints a one-line install for zsh, fish and bash. Tab offers commands, flags, and your own feeds and posts.
- `help` lists the commands; `help <command>` prints one command's usage.
- `--feed` takes a feed's full address as well as part of its title.

## 0.27.6 — 2026-11-28

- Nothing you will notice.

## 0.27.5 — 2026-11-28

- Nothing you will notice.

## 0.27.4 — 2026-11-28

- Nothing you will notice.

## 0.27.3 — 2026-11-28

- Nothing you will notice.

## 0.27.2 — 2026-11-28

- The README names Ghostty among the terminals that show images, and says where the name comes from.

## 0.27.1 — 2026-11-28

- A screen that could never appear here is no longer shipped.

## 0.27.0 — 2026-11-28

- Nothing you will notice.

## 0.26.3 — 2026-11-28

- Nothing you will notice.

## 0.26.2 — 2026-11-28

- Nothing you will notice.

## 0.26.1 — 2026-11-28

- Nothing you will notice.

## 0.26.0 — 2026-11-28

- Nothing you will notice.

## 0.25.3 — 2026-11-27

- Nothing you will notice.

## 0.25.2 — 2026-11-27

- Nothing you will notice. The Docker setup in the README is now checked automatically with every release.

## 0.25.1 — 2026-11-27

- Nothing you will notice: groundwork shared with the hosted service.

## 0.25.0 — 2026-11-27

- Nothing you will notice: groundwork shared with the hosted service.

## 0.24.1 — 2026-11-27

- Nothing you will notice: groundwork shared with the hosted service.

## 0.24.0 — 2026-11-27

- Nothing you will notice: groundwork shared with the hosted service.

## 0.23.3 — 2026-11-27

- Feeds on WordPress.com and the sites it hosts add and update again. They had been refused by mistake since 0.22.2.
- Docker: the scheduled feed fetcher now gets the server's `BUBO_` settings, so with `BUBO_ALLOW_PRIVATE_ADDRESSES=1` a feed on your own network keeps updating, not just adding.

## 0.23.2 — 2026-11-27

- Importing from another reader a second time now says plainly that you already follow its feeds.

## 0.23.1 — 2026-11-27

- Bubo now spells things the American way throughout: color, behavior, favorite, centered.

## 0.23.0 — 2026-11-27

- Import from another reader: on the Feeds screen press `i` to bring your feeds and your starred posts over from Feedbin, FreshRSS, Miniflux, The Old Reader or BazQux. Your folders become categories, and your stars arrive starred. What you type is used once and never stored.
- Stars from feeds you no longer follow are kept together in Imported stars, which shows on the Feeds screen.
- A FreshRSS or Miniflux server on your own network needs `BUBO_ALLOW_PRIVATE_ADDRESSES=1`, as feeds there do.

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
