# Bubo Reader CE

An RSS, Atom and JSON Feed reader for the terminal, which you run yourself. Use it on one machine, or put it on a small server and read your feeds over SSH from anywhere you have a terminal.

```
ssh -p 2222 bubo.example.com
```

This is Bubo Reader's Community Edition: open source under the MIT license, for people who would rather host it themselves. It is meant for one person or a household. You list the SSH keys that may connect, each key gets its own reading list, and there are no accounts, plans or limits to look after.

**How it relates to the hosted Bubo Reader.** CE is cut from the same code as the hosted service, with the parts that only make sense for a shared service taken out: invites, a community "Popular" view, published feeds, payments. It usually lags the hosted version a little, on purpose: new things go to the hosted service first, and come to CE once they have proved sturdy. If you would rather not run a server, or you want those community features and updates that simply arrive, the hosted instance is at [buboreader.com](https://buboreader.com).

## How it works

```
ssh -p 2222 your-server
       |
       v
+----------------+         +-----------------+
|  Go SSH server |  spawns |  Bun/Ink TUI    |
|  (Wish)        |-------->|  (per session)  |
|                |   PTY   |                 |
+----------------+         +-----------------+
        |                           |
  authorized_keys             SQLite database
  (who may connect)        (feeds, posts, state)
```

The server checks each connection's public key against an OpenSSH `authorized_keys` file, then starts a TUI for that key. The key's fingerprint is the reader, so two keys in the file are two separate reading lists. A worker run from cron fetches every subscribed feed every 30 minutes.

Run locally, `bubo` is the same TUI and CLI without the SSH layer.

## Features

- Articles rendered as styled text, with links, code blocks and images (in Ghostty, Kitty, iTerm2 and Sixel terminals, or as Unicode half-blocks anywhere else)
- Stars, read tracking, and a `/` filter language with saved searches on the Home screen
- Full-text search across everything you have fetched
- OPML import and export, and a direct import of feeds and starred posts from Feedbin, FreshRSS, Miniflux, The Old Reader and BazQux (Feeds → `i`)
- EPUB and single-page HTML digests, to read later or send to an e-reader
- Feed health: a feed that keeps failing is fetched less often and tells you why, and a host that sends 429s is backed off
- Themes, mouse support, clickable links and an owl you can design
- A CLI that works locally or piped over SSH

## Run it locally

Requires [Bun](https://bun.sh/) 1.0 or later.

```bash
git clone https://github.com/georgemandis/buboreader-ce
cd buboreader-ce/src
bun install
NODE_ENV=production bun build --compile tui.tsx --outfile bubo
./bubo
```

Put `bubo` somewhere on your `PATH` to run it from anywhere. The database lives at `~/.bubo/bubo.db` unless you pass `--db <path>`. Locally, feeds are fetched when you ask (`bubo update`, or Settings → Update feeds now); to fetch on a schedule, run the worker from cron as described below.

## Run it as an SSH server

### With Docker

```bash
git clone https://github.com/georgemandis/buboreader-ce
cd buboreader-ce
mkdir -p ssh
cat ~/.ssh/id_ed25519.pub >> ssh/authorized_keys
docker compose up -d
ssh -p 2222 localhost
```

`docker-compose.yml` mounts two folders next to it:

- `./data` holds the SQLite databases (`bubo.db`, and `ops.db` for fetch history).
- `./ssh` holds `authorized_keys` and the server's host key, which is generated on first start.

The container runs the server and a cron job that fetches feeds every 30 minutes. `docker compose logs -f` shows both.

### Without Docker

Requires [Go](https://go.dev/) 1.26 or later and Bun 1.0 or later.

```bash
./build.sh
mkdir -p server/.ssh
cat ~/.ssh/id_ed25519.pub >> server/.ssh/authorized_keys
cd server && ./bubo-server
```

Then add the worker to cron so feeds stay fresh:

```
*/30 * * * * /path/to/bubo-worker --db=/path/to/server/data/bubo.db
```

### Who can connect

Only keys listed in the `authorized_keys` file get in. The file uses the usual OpenSSH format, one key per line, and lines starting with `#` are comments. The server reads it again on every connection, so adding or removing a key takes effect without a restart. A missing or empty file lets nobody in, and the startup log says how many keys it found.

Every key is its own reader, with its own feeds, read state and settings. To share one reading list between your laptop and your desktop, use the same key on both.

To run an open server that accepts any key, set `BUBO_ALLOW_ANY_KEY=1`. Each new key then gets a fresh, empty reading list.

### Configuration

| Variable | Default | What it does |
|---|---|---|
| `BUBO_AUTHORIZED_KEYS` | `.ssh/authorized_keys` | The keys allowed to connect |
| `BUBO_ALLOW_ANY_KEY` | off | `1` lets any key connect |
| `BUBO_DB_PATH` | `data/bubo.db` | The SQLite database; `ops.db` sits next to it |
| `BUBO_TUI_BINARY` | `../src/bubo` | The compiled TUI the server starts for each session |
| `BUBO_COMPLETE_BINARY` | `bubo-complete` beside the TUI binary | The small binary that answers Tab completion. If it is missing the TUI binary answers, a little slower |
| `BUBO_HOST_KEY` | unset | The server's ed25519 host key in PEM form. When unset, the key is read from (or created at) `.ssh/id_ed25519` |
| `BUBO_MAX_SESSIONS` | from RAM | How many interactive sessions run at once. Each one is a Bun process of about 150 MB, so the default is worked out from the machine's memory |
| `BUBO_PQ` | `warn` | What happens to an SSH client that does not take the post-quantum key exchange (`mlkem768x25519-sha256`; OpenSSH 9.9 and later do). `warn`: it is let in and the server's log says so. `require`: it is refused with a line saying what to update. `off`: nothing |
| `BUBO_METRICS_ADDR` | unset | An address such as `127.0.0.1:9100` to serve Prometheus metrics at `/metrics` |
| `BUBO_ALLOW_PRIVATE_ADDRESSES` | off | `1` lets the server fetch feeds, OPML files and images from private network addresses (your home network, `localhost`). Off, it fetches only public addresses, which is what an open or shared server wants |
| `BUBO_CONNECT` | `ssh bubo` | How readers reach this server, for example `ssh -p 2222 bubo.example.com`. The help, the agent guide and the restart notice show it |

The server listens on port 2222. Keep the host key somewhere safe: if it changes, every client will warn that the server's identity has changed.

### Restarting without cutting people off

`bubo-server drain --seconds 60 --version 1.2.0` warns every open session that the server is about to restart, refuses new reader sessions (one-off commands such as `ssh bubo stats` still work), and lets each reader's TUI save its place and exit at the deadline. `bubo-server undrain` cancels it. With Docker, run it as `docker compose exec bubo bubo-server drain`. Stopping the server without a drain still works; readers just lose the article they had open.

## The CLI

Every command works locally as `bubo <command>` or over SSH. The help and the agent guide write commands as `ssh bubo <command>`; give your SSH config an alias and that is literally true:

```
# ~/.ssh/config
Host bubo
  HostName bubo.example.com
  Port 2222
  ServerAliveInterval 15
```

`ServerAliveInterval 15` makes your ssh notice a dead connection as quickly as the server does: it checks each connection every 15 seconds and closes one that stops answering.

Or set `BUBO_CONNECT` on the server to however your readers connect.

```bash
bubo add https://example.com --category blogs  # finds the feed link for you
bubo remove <url>
bubo list
bubo update                                    # fetch your feeds now
bubo search "rust async"
bubo stats                                     # feeds, posts, unread, starred
bubo posts                                     # unread posts, each with an id (--all, --starred, --feed, --limit; --json)
bubo read <id>                                 # one post as Markdown (--mark marks it read)
bubo mark <id> [<id> …]                        # mark read (--unread undoes); star works the same way
bubo agents                                    # a guide written for a program or an AI agent
bubo whatsnew                                  # what changed in recent releases
bubo export > feeds.opml
bubo import < feeds.opml
bubo import https://example.com/blogroll.opml  # from an OPML file that is already online

ssh bubo export > feeds.opml
cat feeds.opml | ssh bubo import
```

Over SSH a flag value with a space arrives as separate words, so quote it twice, `ssh bubo posts --feed '"Daring Fireball"'`, or use the feed's address.

Bubo doesn't support password-protected feeds yet: a feed address with a username or password in it is not added, and an import carries on without it.

### Digests

`epub` writes an EPUB to stdout and `html` writes one self-contained HTML page. Both take the same selection flags: `--today`, `--since YYYY-MM-DD`, `--feed <name>`, `--starred`, `--unread` and `--post <id>`.

```bash
ssh bubo epub --today > today.epub
ssh bubo html --starred > starred.html
```

### Tab completion

Press Tab after `ssh bubo ` and your shell offers Bubo's commands, their flags, and your own feeds and posts. Tab inserts the exact handle (a feed's address, a post's id) and shows the name beside it. Install it with one line, then open a new terminal:

```bash
ssh bubo completions install | sh
```

It picks zsh, fish or bash from `$SHELL`; name one to choose it yourself: `ssh bubo completions install zsh`. It writes the script to the same file as the lines below and, for zsh and bash, adds the `source` line to `~/.zshrc` or `~/.bashrc` once. If the connection drops partway, it writes nothing.

Or by hand, the line for your shell:

```bash
# fish
ssh bubo completions fish > ~/.config/fish/conf.d/bubo.fish
# zsh
ssh bubo completions zsh > ~/.bubo-completion.zsh && echo 'source ~/.bubo-completion.zsh' >> ~/.zshrc
# bash
ssh bubo completions bash > ~/.bubo-completion.bash && echo 'source ~/.bubo-completion.bash' >> ~/.bashrc
```

When Bubo's commands change, the script says so in a new terminal and prints the line that refreshes it, such as `ssh bubo completions install zsh | sh`. Running the installer again is always safe.

If you reach the server through a different alias in `~/.ssh/config`, add `--as <alias>`: `ssh bubo completions install --as myalias | sh`.
If the connect line has a port (`-p`) and your `~/.ssh/config` sets that port for the host, add the host itself with `--as <host>` so Tab recognizes it without `-p`.

When Tab asks the server, the script keeps that connection open for a minute (a socket in `~/.ssh/` named `bubo-…`, one per host and set of options; only when `~/.ssh` exists), so the next Tab does not connect again. Nothing to set up.

Two limits. In bash, typing part of a feed's title before Tab does not find it; Tab on an empty value lists every feed. In fish before 3.6, fish's own ssh suggestions appear alongside Bubo's. `ssh bubo help [command]` prints a command's usage. `--feed` takes part of a title, or the feed's full address for an exact match.

## Reading

The same reference is inside the reader: press `?` on Home or in Settings.

Home shows the newest unread posts. The strip under the header opens the other screens: `P` Posts (two panes), `T` Starred, `F` Feeds, `S` Search, `,` Settings, `?` Help, and `1` to `9` for saved searches (`0` opens them all). `Esc` from any screen returns to Home with the cursor where you left it. The footer always lists the keys that work right now.

| Key | Action |
|-----|--------|
| `j`/`k` or arrows | Move |
| `Enter` | Open |
| `h`/`l` | Switch between the list and the article |
| `Esc` or `u` | Back (on a filtered list, clears the filter first) |
| `Ctrl-d`/`Ctrl-u`, `g`/`G` | Half a page down or up, top or bottom |
| `Space`/`b`, `PgDn`/`PgUp` | A page down or up |
| `/` | Filter posts or feeds (see below) |
| `S` | Save the current filter or search; it appears on the Home strip with its unread count |
| `M` | Mark every visible post read, after a confirmation |
| `s` | Star or unstar |
| `m` | Mark read or unread |
| `r` | Show or hide read posts; in Feeds, refresh or retry the feed under the cursor |
| `y` | Copy the post link to your local clipboard (OSC 52) |
| `i` | View the post's images; `n`/`p` cycle |
| `a`, `e`, `d` | Add, edit or delete a feed (in Feeds) |
| `n`/`p` | Next or previous post in the focus reader |
| `q` | Quit (from Home) |

### Filter language

The `/` filter follows the Gmail and GitHub search conventions. Terms are combined with AND and match as case-insensitive substrings.

| Example | Meaning |
|---------|---------|
| `agents` | the title or feed contains "agents" |
| `-agents` | ...does not contain "agents" |
| `"star wars"` | the whole phrase; `-"star wars"` excludes it |
| `feed:kottke` | only the feed title (`title:` for the post title; `url:` and `category:` on the Feeds screen) |
| `is:unread`, `is:read`, `is:starred` | by post state |
| `feed:daring -apple is:unread` | combined |

### Settings

Settings are stored per reader.

- **Reading layout**: two panes (the list beside the article) or focus (one article at full width). Narrow terminals always use focus.
- **Auto-read after 5 s**: a post you stay on for five seconds is marked read.
- **Links**: print URLs inline, or make the text a clickable terminal hyperlink.
- **Mouse support**: click to select and scroll to move. Hold Shift (or Option) to select text while it is on.
- **Saved searches**: open, reorder or remove the searches you saved with `S`.
- **Theme**: Bubo, Mono, Amber, Ocean, Forest and Rose. Themes use your terminal's own ANSI colors.
- **Owl**: design the owl beside the menu.
- **Untitled posts**: show `(untitled)`, or the first words of the post.
- **Text width**: on a wide terminal, cap how far article text runs (full, 100, 80 or 66 columns).
- **Update feeds now**, **Stats** and **About**.

## Feed health

A feed that keeps failing stops being fetched every half hour, and the Feeds screen says why.

| State | When | Fetched |
|---|---|---|
| live | normal | every 30 minutes |
| stalled | every attempt for 72 hours failed (24 hours for a 404, a 410, or a response that is not a feed) | once a day |
| disabled | stalled for 30 days with every attempt failing | never, until you retry it |

Any successful fetch puts a feed back to live. A 429 never counts toward stalling; instead every feed on that host backs off, using `Retry-After` when the host sends it. On the Feeds screen, `r` refreshes a healthy feed (at most once a minute) or retries a stalled or disabled one. Fetch history is kept in `ops.db`, next to `bubo.db`; deleting it loses the history and nothing else.

## Development

```bash
cd src && bun test
cd server && go test ./...
```

## The name

Bubo is the robot owl from Clash of the Titans (1981). I chose it because it's a cute character I remember from childhood, a robot owl feels like a good mascot for a feed reader, and Bubo is a cute, memorable name.

## License

MIT. See [LICENSE](LICENSE).
