## Home

Home is the newest unread posts, with every list key below. The strip under the header opens the other screens on keys no list uses: `P` Posts (two panes), `T` Starred, `F` Feeds, {{after-feeds}}`S` Search, `,` Settings, {{after-settings}}`?` Help, and `1`–`9` for saved searches. `Esc` from any screen comes back to Home with the cursor where you left it; `q` quits from Home.

## Keys

Everywhere: `j`/`k` or arrows move, `Enter` opens (`o` too, in post lists), `Esc` or `u` goes back (`u` is a letter inside a prompt), `Ctrl-d`/`Ctrl-u` move half a page. `q` quits from Home; `?` opens this help from Home or Settings.

- `/` in Posts and Feeds: quick filter. `-term` excludes, `"a phrase"` matches exactly, `feed:`, `title:`, `url:` and `category:` narrow a field, `is:unread`, `is:read` and `is:starred` match state. Enter keeps the filter, Esc clears it. Search understands the same operators, and `Tab` completes the one you are typing in both.
- Search is a place to read too: on its results `m`, `s`, `y` and `M` work as they do in Posts, and opening a result marks it read.
- In any text field: `←`/`→` move, `Ctrl-a`/`Ctrl-e` jump to the start or end, `Alt-b`/`Alt-f` move by word, `Ctrl-k` and `Ctrl-u` delete to the end or the start, `Ctrl-w` deletes the word before.
- `S` in Posts or on a search's results: save the filter or the search under a name. It appears on the Home strip with its unread count (`1` to `9`; `0` opens the whole list, where `K` and `J` reorder it); Settings → Saved searches removes it{{saved-more}}.
- `M` in Posts: mark every visible post read, after a confirmation.
- `h`/`l`: switch between the list and the article.
- `Ctrl-d`/`Ctrl-u`, `g`/`G`: half page down or up, top or bottom, in every list and article.
- `Space`/`b`, `PgDn`/`PgUp`: a page down or up, in lists and articles.
- `s`: star or unstar. `m`: mark read or unread. `r`: show or hide read posts.
- `y`: copy the post link to your clipboard. The "Open in browser" line under an article is a link in terminals that support them.
- `i`: view the post's images, with their alt text and captions; `n`/`p` or the arrow keys cycle; Esc, `i` or `q` closes. The footer shows `i` only when a post has images, with the count.
- `a`, `e`, `d` in Feeds: add, edit, delete a feed. `r` refreshes the feed under the cursor, or retries it if it is stalled or disabled.
- `i` in Feeds: import your feeds and starred posts from Feedbin, FreshRSS, Miniflux, The Old Reader or BazQux. What you type is used once and never stored. Stars whose feed you don't follow go to Imported stars.

{{saved-searches}}Settings holds mouse support, themes, the five-second auto-read, link rendering, how wide article text runs on a wide terminal (Text width: full, 100, 80 or 66 columns), what a post with no title shows (`(untitled)`, or the start of its text){{settings-more}} and your name. Settings → Owl designs the owl beside the menu{{owl-note}}: `j`/`k` pick ears, eyes, prop, colors or quip, `h`/`l` change it, `r` rolls a random owl, `Enter` saves. On the Quip row you type up to 12 characters and the arrows move. With the mouse on, the terminal hands clicks to Bubo, so hold ⌘ and Shift while clicking to let the terminal open a link (⌘ alone when the mouse is off); a plain click on a link copies it instead.

## Connecting from the terminal

Every command works locally as `bubo <command>` or over SSH as `{{connect}} <command>`. Over SSH your key is your account, so there is nothing to log in to.

The server checks every 15 seconds that your connection is still there and ends a session whose connection has gone. To have your own ssh notice a dead connection as fast, add `ServerAliveInterval 15` to the host's entry in `~/.ssh/config`.

```
{{connect}} list                      # your feeds
{{connect}} add https://example.com   # add a feed (finds the RSS link for you)
{{connect}} remove <url>              # unsubscribe
{{connect}} search "rust async"       # search your posts
{{connect}} stats                     # feeds, posts, unread, starred
{{connect}} posts                     # unread posts, each with an id (--all, --starred, --feed <name>, --limit N)
{{connect}} read <id>                 # one post as Markdown (--mark also marks it read)
{{connect}} mark <id> [<id> …]        # mark read (--unread to undo); star <id> works the same way (--off to undo)
{{connect}} agents                    # a guide for a program or an AI agent using Bubo; most commands take --json
{{connect}} whatsnew                  # what changed in recent releases (also Settings → What's new)
{{connect}} export > feeds.opml       # your feeds as OPML
{{connect}} import < feeds.opml       # add feeds from an OPML file; they are fetched right away
{{connect}} import https://example.com/blogroll.opml   # or from an OPML file that is already online
{{connect}} epub --today > today.epub # an EPUB digest
{{connect}} html --today > today.html # the same digest as one HTML page
{{connect}} epub --today | bubo crosspoint   # send it to a Crosspoint e-reader on your network
```

Bubo doesn't support password-protected feeds yet. A feed address with a username or password in it (`https://user:password@…`) is not added, and an import carries on without it and lists what it left out.

`epub` and `html` take the same selection flags: `--today`, `--since YYYY-MM-DD`, `--feed <name>`, `--starred`, `--unread`, `--post <id>`. Locally, `bubo update` fetches your feeds now; `bubo html --today` works the same way.
