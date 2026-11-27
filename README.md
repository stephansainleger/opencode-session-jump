# opencode-session-jump

A fuzzy picker over every persisted [OpenCode](https://opencode.ai) session.
Select one and `ocjump` either **jumps** to the tmux pane already displaying
it, or **opens** it in a dedicated new tmux session rooted at the session's
directory. Each row also carries the session's live state — `working`,
`waiting` (permission or question), `done`, `error` — published by a small
companion OpenCode plugin.

![ocjump picker, with the delete confirmation in the footer](docs/ocjump.gif)

*The real picker (opencode theme, 24-bit color) over fictional sessions, filtering
and arming a delete confirmation. Regenerate the demo with
`python3 tools/render-demo.py` (needs `asciinema` and `agg`).*

> **Platform:** Linux + tmux ≥ 3.2 only (it drives `tmux` and reads the
> OpenCode SQLite store directly). Tested against OpenCode **1.18.x** and
> **2.3.2**.

## Why

Sessions pile up quickly: dozens across many projects, some still working,
some blocked on a permission prompt, some long finished. OpenCode itself only
lists past sessions without telling which need you, and switching back to a
running one means hunting through tmux windows. `ocjump` answers one question
fast: **what is running, what is waiting, and where is it?**

## Requirements

- [OpenCode](https://opencode.ai) CLI (1.x and 2.x; tested against 1.18.x and
  2.3.2).
- `tmux` ≥ 3.2 (for `display-popup`).
- [`fzf`](https://github.com/junegunn/fzf) (the picker; mouse double-click accepts).
- `python3` ≥ 3.10 — **standard library only**, no dependencies.
- `node` is optional, only to run the companion plugin's tests.

## Install (standalone)

```sh
git clone <repo>          # into a directory of your choice
cd opencode-session-jump
./install.sh
```

`install.sh` is idempotent. It creates:

- `~/.local/bin/ocjump` — a shim running `python3 -m ocjump` from this checkout.
- `~/.config/opencode/plugins/oc-state/` — the live-state plugin directory
  (OpenCode resolves its server and TUI parts from that directory).

Add the tmux binding to `~/.tmux.conf`, then reload (`prefix` + `r`):

```tmux
bind j display-popup -E -w 80% -h 75% 'ocjump'
```

Any free prefix key works; `bind -n M-o ...` gives a prefix-less trigger.

Restart OpenCode if the pane options stay empty: plugins are read at startup and
reloaded when the plugin directory changes.

## Uninstall

```sh
./uninstall.sh
```

`uninstall.sh` removes exactly what the installer created: the
`~/.local/bin/ocjump` shim and the `oc-state` plugin symlink (a real directory
placed there by hand is left alone). Your `~/.config/ocjump/config.ini` and the
checkout itself are untouched. Then drop the `bind j …` line from
`~/.tmux.conf`, reload tmux (`prefix` + `r`) and restart OpenCode.

In short, the manual equivalent is just:

```sh
rm -f ~/.local/bin/ocjump ~/.config/opencode/plugins/oc-state
```

## Usage

```sh
ocjump                 # interactive picker (run inside tmux)
ocjump --list          # human-readable table
ocjump --list --json   # NDJSON, one object per line
ocjump --list -0       # NUL-separated fields for xargs/while-read
ocjump --preview ID    # render the preview for one session
ocjump --all           # include sub-agent sessions
ocjump --no-state      # skip tmux probing (offline / tests)
ocjump --open split    # action for a closed session: session | window | split
ocjump --sort attention     # order: recent (default) | attention
ocjump --command opencode   # executable used to open a session
ocjump --archived           # include archived sessions (marked "(arch)")
ocjump --max-sessions 50    # cap the rows read from the store
ocjump --status             # one-line segment for a tmux status bar
ocjump --status-colors never  # plain text segment (always | never)
```

Inside the picker: type to fuzzy-filter, `Enter` (or **double-click**)
accepts, `Esc` cancels. The preview pane shows a fixed metadata card and a
window ending at the newest message that contains at least the **last 4 direct
messages** — user prompts or assistant text addressed to you — regardless of
how many intermediate assistant steps sit between them. The header reports the
direct count and how many older messages were omitted.

By default the filter matches the **directory and title** only (not the state
label or age), and `--sort attention` hoists the sessions that need you —
`waiting` first, then `working` — above everything else.

**Actions** (keyboard, inside the picker):

| Key      | Action                                                                 |
| -------- | ---------------------------------------------------------------------- |
| `Enter`  | jump to the pane displaying the session, or open it                    |
| `ctrl-f` | **fork** the session into a new one (new tmux session)                 |
| `ctrl-d` | **delete** the selected session(s) — `ctrl-y` to confirm, runs `opencode session delete` |
| `ctrl-k` | **close** the selected session's tmux session(s) — `ctrl-y` to confirm |
| `ctrl-y` | confirm a pending `ctrl-d` / `ctrl-k`                                  |
| `Tab`    | mark several rows for `ctrl-d` / `ctrl-k`                              |
| `Esc`    | quit (also cancels a pending confirmation)                             |

Destructive actions (`ctrl-d`/`ctrl-k`) do not fire on the first press: the
picker paints a confirmation in its **footer** and waits for `ctrl-y` (`Esc`
cancels). The selection stays visible while you confirm — a refresh would clear
fzf's marks, so the arm step deliberately does not refresh. Pressing `ctrl-y`
runs the action and refreshes the list in place; a single long-lived `fzf`
serves the whole picker, so the popup is never blanked between actions. Deleting
never touches the database directly: it runs `opencode session delete`.

The same shortcuts are printed at the bottom of the picker, under the column
legend. Deleting several sessions runs the `opencode` processes in a small
thread pool (each `opencode` call has a ~1s startup), so the cost is a few
runtimes rather than one per session.

### Layout

The preview pane (right) opens with a six-line metadata card (title, id,
directory, agent, model, then a summary) that stays pinned while the content
scrolls. Each user turn and assistant block is preceded by a full-width rule
carrying the role and its age, so transitions are unambiguous. Consecutive
assistant messages are merged into one block: only their text addressed to the
user is shown, and a run without text collapses to one muted line such as
`⋯ 5 intermediate steps · bash×3, edit×2`; reasoning and tool details are
hidden. The window always reaches back to the fourth most recent direct
message, so intermediate steps can never crowd out the conversation. Long text
is clipped at a word boundary with an ellipsis. Colors follow the active
palette and honor `$NO_COLOR`.

Columns are `state · age · directory · title`. Label, age and directory are
padded to fixed widths so every title starts at the same column; the (short)
directory precedes the (often long) title so it always stays visible. A
directory too long for its column is trimmed from the left, keeping the
project name (`…/my-project`). The state glyph is colored (green = working,
yellow = waiting, blue = done, red = error, grey = unknown).

**Colors.** The default `opencode` theme uses OpenCode's own TUI palette
(primary `#fab283`, secondary `#5c9cf5`, accent `#9d7cd8`, success `#7fd88f`,
warning `#f5a742`, error `#e06c75`) in 24-bit color, and styles the fzf chrome:
a rounded border labelled `sessions`, and a **preview pane visually set apart**
by a blue left border and a `preview` label. Set `theme = ansi` in
`config.ini` for a safe base-16 fallback on terminals without truecolor.

Colors follow the [`NO_COLOR`][nc] convention: setting it disables all ANSI
output. The state glyph is the only colored *input* field — machine formats
(`--json`, `-0`) are never colored.

[nc]: https://no-color.org/

### Open action

When the selected session is **not** open in any pane, `ocjump` opens it
according to `--open` (or the config file):

| Action    | Effect                                                        |
| --------- | ------------------------------------------------------------- |
| `session` | *(default)* create a dedicated `oc-<slug>` tmux session and switch to it |
| `window`  | open a new window in the current tmux session                 |
| `split`   | open a pane split in the current tmux window                  |

The OpenCode executable is resolved to an **absolute path** before spawning,
because a tmux popup inherits the *server* PATH which frequently omits
`~/.opencode/bin`.

### States

| Label       | Meaning                                           |
| ----------- | ------------------------------------------------- |
| `working`   | a turn is in progress                             |
| `wait:perm` | blocked on a tool-permission prompt               |
| `wait:ask`  | blocked on a question that needs an answer        |
| `done`      | the last turn completed                           |
| `error`     | the last turn ended in an error                   |
| `unknown`   | no live pane / plugin not loaded (historical row) |

State is live: it is written to the tmux pane by `plugin/oc-state/` as the
session runs. Historical sessions that are not open in any pane show
`unknown`; `ocjump` deliberately does not guess a live state from the database.

### Output fields

`--json` (NDJSON) and `-0` (NUL-separated) expose the complete record. Fields
are ordered timestamp first, then the common keys:

| Field       | Type              | Meaning                                  |
| ----------- | ----------------- | ---------------------------------------- |
| `updated`   | UTC float (s)     | last session update                      |
| `session_id`| string            | `ses_…` identifier                       |
| `state`     | string            | live state (see above), empty if unbound |
| `state_at`  | UTC float or null | when the state last changed              |
| `pane_id`   | string            | tmux pane id (`%NN`), empty if unbound   |
| `title`     | string            | session title (raw, no archive marker)   |
| `directory` | string            | session working directory                |
| `archived`  | bool              | session is archived                      |

The `-0` records are the seven display fields separated by tabs:
`glyph, label, age, directory, title, session_id, pane_id` (never colored).
Archived rows keep the marker in that visible title field.

## Configuration

Optional, under `~/.config/ocjump/config.ini` (override the path with
`$OCJUMP_CONFIG`). CLI flags always win.

```ini
[ocjump]
open = session        ; session | window | split
command = opencode
session_prefix = oc-
theme = opencode      ; opencode | ansi
sort = recent         ; recent | attention
search = text         ; text (directory+title) | all
archived = false      ; include archived sessions
status_colors = always ; always | never (for --status)
# db = /path/to/opencode.db
```

| Key              | Default    | Meaning                                  |
| ---------------- | ---------- | ---------------------------------------- |
| `open`           | `session`  | action for a closed session              |
| `command`        | `opencode` | executable used to open a session        |
| `session_prefix` | `oc-`      | prefix for created tmux session names    |
| `theme`          | `opencode` | color palette (`opencode` or `ansi`)     |
| `sort`           | `recent`   | order (`recent` or `attention`)          |
| `search`         | `text`     | filter scope (`text` = dir+title, `all`) |
| `archived`       | `false`    | include archived sessions                |
| `status_colors`  | `always`   | tmux colors in `--status` (`always`/`never`) |
| `db`             | *(auto)*   | override the OpenCode store path         |

## Status line

`ocjump --status` prints one compact segment for your tmux bar:

```text
OC:49 ●7 ⏸1 ✓41
```

`OC` is the session total; `●` working, `⏸` waiting for a permission, `?`
waiting for an answer, `✓` done, `✗` error, `·` historical (no live pane).
Empty categories are omitted, so the segment stays short. Colors use the
palette's hex values as tmux styles; the `ansi` palette and
`--status-colors never` (or `$NO_COLOR`) print plain text. The command never
fails: an unreadable store prints `OC:?` and exits 0.

Add it to `status-right` (or `status-left`) yourself:

```tmux
set -g status-right '#(ocjump --status) | %H:%M'
```

The command reads the store read-only and probes tmux panes; it takes about
0.1 s even with hundreds of sessions. Keep `status-interval` reasonable
(5–15 s) and use `--max-sessions` if you want a hard cap.

## How it works

### Data source

Sessions are read **read-only** from the OpenCode SQLite store. The path is
resolved as: `--db` → `$OPENCODE_DB` → the conventional
`$XDG_DATA_HOME/opencode/opencode.db` (`opencode-<channel>.db` for non-stable
`$OPENCODE_CHANNEL`) when it exists → the `opencode db path` probe as a v1
fallback. OpenCode 2 has no `db` command, so the conventional path is used. The
connection uses `mode=ro` + `PRAGMA query_only=1`, and the schema is validated
up-front so an unsupported OpenCode version fails with a clear message.

On OpenCode 2 the picker reads the canonical `session_v2` table. The legacy
`session` table is used only when `session_v2` is absent (OpenCode 1), so
legacy-only rows — including ghosts left when OpenCode 2 deletes a session —
are not listed. Previews use `session_message` for v2 sessions and fall back to
`message` / `part` for legacy sessions.

### Session ↔ pane mapping

Each OpenCode TUI sets its pane title to `OC | <session title>`. `ocjump`
resolves the displayed session in three tiers, in order:

1. the plugin-published `@oc_session_id` pane option (authoritative), trusted
   only on a pane that still looks like a TUI (`OC | …` title) — an option left
   behind by a process that no longer displays the session cannot hijack a
   jump;
2. a (possibly truncated) title-prefix match restricted to sessions in the
   same working directory — accepted only when exactly one candidate exists;
3. otherwise the row is simply shown as unbound.

Ambiguity degrades to "unbound" rather than to a wrong jump.

### Live-state plugin

`plugin/oc-state/` is an OpenCode 2 plugin in two parts:

- `index.js` — the server part. It publishes nothing: OpenCode 2 runs every
  session in a shared server, whose environment belongs to the pane that daemon
  was started in, so a server part cannot know which TUI displays which
  session. It exists because the loader discovers a plugin through its server
  part, and the TUI only loads the `tui` part of the plugins its server loads.
- `tui.js` — the TUI part. It runs inside the TUI process, so it owns
  `$TMUX_PANE`, reads the displayed session from `ui.router.current()`, and
  writes three pane options:

  - `@oc_state` — one of `working`, `waiting-permission`, `waiting-question`,
    `done`, `error`;
  - `@oc_session_id` — the session this pane displays;
  - `@oc_state_at` — epoch milliseconds of the last transition.

  Events belonging to another session are ignored, so several TUIs attached to
  the same server never fight over one pane. The state starts from the session
  status and is refined by the event stream (`permission.asked`,
  `form.created`, `session.execution.failed`, …). Leaving the session view
  clears the options; the plugin is a no-op outside tmux.

The event vocabulary lives in `state.js`, the plugin's only coupling to
OpenCode, so an event-API change requires updating that table alone.

## Development

```sh
ruff check .                                   # lint (docstrings enforced)
PYTHONPATH=src python -m unittest discover -s tests -v
node --check plugin/oc-state/index.js
node --check plugin/oc-state/state.js
node --check plugin/oc-state/tui.js
```

The suite mixes unit tests with real integration tests: a throwaway tmux
server (isolated socket) exercises `list-panes` parsing, session creation and
pane focusing, and a fake `tmux` shim exercises the node plugin's writing
path. No running OpenCode instance is required.

### Demo assets

`docs/ocjump.gif` and `docs/ocjump.png` are generated from the real binary by
`tools/render-demo.py`, which builds a throwaway store full of fictional
sessions, tags fake OpenCode panes with every state, records the picker with
[`asciinema`](https://asciinema.org) inside an isolated tmux server, and renders
the cast with [`agg`](https://github.com/asciinema/agg). Both tools must be on
`PATH`:

```sh
pipx install asciinema          # or: sudo apt install asciinema
cargo install --git https://github.com/asciinema/agg
python3 tools/render-demo.py    # rewrites docs/ocjump.gif and docs/ocjump.png
```

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE).
