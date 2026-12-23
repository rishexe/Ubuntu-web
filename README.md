# Ubuntu Web Desktop

An Ubuntu 24.04 (Noble Numbat)-inspired web desktop environment built in **vanilla HTML, CSS, and JavaScript** — designed as a lightweight, browser-based Linux learning playground with real filesystem persistence, live C/C++ compilation, and authentic Ubuntu Yaru icons and cursors.

## Features

- **Desktop Environment (`M1`):**
  - Top bar with **Activities Overview** (`● •`), **Date / Calendar & Notifications** (live clock, month switcher, Do Not Disturb toggle), and **Quick Settings** (working Light/Dark Style toggle persisted in `localStorage`).
  - Official Ubuntu 24.04 Light & Dark wallpapers, **Yaru 256×256 icons**, inline **`24×24` Yaru cursors** (arrow, I-beam, grab/grabbing, resize), dock hover tooltips, **live `~/Desktop/` icons**, and **desktop right-click menu**.
  - Responsive mobile layout (dock flips to the bottom below `720px`).
- **Window Management (`M2`):**
  - Open, close, minimize/restore, maximize/restore (button or double-click title bar), smooth dragging (including out of maximized state), click-to-focus `z-index` stacking, 8-edge resize handles, cascaded opening, dock running indicators, and **edge window snapping** (drag to top = maximize, left/right = half-screen with live orange snap preview).
- **Applications (`M3`–`M8`):**
  - **Terminal:** Multi-tab GNOME-style terminal (`+` new tab, close tab, colored `ls`/`grep`, Tab autocomplete, `↑`/`↓` history, `Ctrl+L`, `Ctrl+C`), built-in modal **`vi` / `vim` editor** (`i`/`a`/`o`, `Esc`, `h`/`j`/`k`/`l`, `dd`/`yy`/`p`/`u`, `/search`, `:w`, `:q`, `:wq`, `:q!`, `:set nu`), and **interactive `stdin` (`Ctrl+D`)** for `cat > file.txt` and C/C++ programs using `scanf`/`cin`/`fgets`.
  - **Files (Nautilus-style):** Connected to shared IndexedDB storage with official Yaru file/folder icons, grid/list view, search filter, hidden files toggle (`Ctrl+H`), **+ Folder**, **+ File**, **Rename (`F2`)**, **Move to Trash (`Delete`)**, **Properties modal**, right-click context menu, and **working Trash (`~/.local/share/Trash`)** with Restore / Empty Trash and live empty/full dock icon.
  - **Text Editor (floating window):** Double-clicking any text, `.c`, `.cpp`, `.sh`, or `.md` file opens its own floating editor window (`Ctrl+S` Save, unsaved `•` indicator, language badge, line/char counter, quick Terminal button).
  - **Settings:** Two-way synced Light/Dark Style picker, system/storage summary, **Reset Filesystem**, and shortcuts.
- **Shared Filesystem (`M4`):** POSIX-style flat node map persisted in **IndexedDB** (with automatic in-memory fallback), real numeric **inodes**, numeric permissions (`mode`), **`umask`**, `/proc` virtual files, `/dev/null`, Trash metadata (`.trashinfo`), and starter C System Call demos in `~/Documents/syscalls/`.
- **GNU-Compatible Pure JS Shell (`M5` Option C / `M6`):**
  - **Navigation:** `pwd`, `ls` (`-l`, `-a`, `-d`, `-t`, `-r`, `-R`, `-h`, `-i`, `-p`, `-F`, `-1`), `cd` (`~`, `-`, `.`, `..`), `mkdir` (`-p`), `rmdir`, `tree` (`-a`, `-L`).
  - **Files & metadata:** `touch`, `cat` (`-n`, interactive `cat >`/`>>` with `Ctrl+D`), `more`, `cp` (`-r`), `mv`, `rm` (`-r`, `-rf`, `-f`), `file`, `stat`, `chmod` (numeric & symbolic, enforced by `cd`/`ls`/`cat`/`./`), `umask` (`-S`), `vi`/`vim`.
  - **Discovery & globs:** `find` (`-name`, `-iname`, `-type`, `-empty`, `-size`, `-mtime`, `-delete`, `-exec`), `which`, `whereis`, `type` (`-a`), `command -v`, wildcards (`*`, `?`, `[abc]`).
  - **Text processing:** `grep` (BRE default, `-E`, `-i`, `-v`, `-n`, `-c`, `-r/-R`, `-l`, `-w`, `-o`, `--color=auto`), `sed` (`s///[gi]`, `d`, `p`, `-n`, `-i`, `-e`), `awk` (`-F`, `FS`, `BEGIN`, `END`, `NR`, `NF`, `$0..$N`, conditions, arithmetic), `cut`, `sort` (`-n`, `-r`, `-u`, `-f`), `uniq` (`-c`, `-d`, `-u`, `-i`), `wc` (`-l`, `-w`, `-c`, aligned + `total`), `head`, `tail`, `tr` (`-d`, `-s`, ranges), `tee` (`-a`).
  - **Pipes & redirection:** `|`, `<`, `>`, `>>`, `1>`, `1>>`, `2>`, `2>>`, `2>&1`, `/dev/null`, `<<EOF` heredoc, `$(...)` command substitution, `;`, `&&`, `||`, `&`.
  - **Bash scripting:** variables, quoting (`'...'`, `"..."`), `$((...))` arithmetic, `echo` (`-n`, `-e`), `printf`, `read`, `test` / `[ ]` (`-e`, `-f`, `-d`, `-s`, `-r`, `-w`, `-x`, numeric & string ops), `if`/`elif`/`else`/`fi`, `case`/`esac`, `for..in`, C-style `for ((;;))`, `while`, `until`, `break`, `continue`, functions, indexed arrays (`arr=()`, `${#arr[@]}`, `${!arr[@]}`, slicing), `export`, `unset`, `env`, `alias`/`unalias`, `set -e`, `trap EXIT`, `exit`.
- **Online C/C++ Compiler (`M7`):** Separate module (`frontend/compiler.js`) calling **Compiler Explorer (Godbolt GCC 14.2)** — supports `gcc` / `g++`, `-o <name>` (defaults to `a.out`), flags (`-Wall`, `-std=...`, `-O2`), ANSI-stripped diagnostics, and running `./binary` with CLI args, piped/`<` stdin, or interactive `Ctrl+D` stdin prompting.

## Real vs Simulated (Transparency)

| Category | How It Runs |
|---|---|
| Filesystem CRUD, Trash, inodes, `chmod`, `umask`, pipes, redirection, `$(...)`, text tools, `vi`/`vim`, Bash scripts | **Real** pure JS operating on shared IndexedDB storage |
| `gcc` / `g++` & running compiled `./binary` (incl. `~/Documents/syscalls/*.c`) | **Real GCC 14.2** via Compiler Explorer (Godbolt) public API (requires internet; single-file) |
| `ps`, `pstree`, `top`, `jobs`, `fg`, `bg`, `kill`, `pkill`, `who`, `w`, `free`, `ifconfig`, `uname`, `id`, `/proc`, `crontab`, `at`/`atq`/`atrm` | **Simulated** in-browser (`crontab` & `at` persist in `localStorage`) — no real Linux kernel |

## Project Structure

```text
ubuntu web/
├── frontend/
│   ├── index.html          # Desktop shell, overlays, and script tags (file:/// compatible)
│   ├── styles.css          # Theme tokens, inline Yaru cursors, apps, snap preview, responsive rules
│   ├── filesystem.js       # Shared POSIX-style IndexedDB FS + inodes + umask + Trash
│   ├── compiler.js         # Godbolt GCC 14.2 C/C++ compiler integration
│   ├── shell.js            # Pluggable GNU-compatible pure JS shell engine
│   ├── windowManager.js    # Reusable drag/resize/stack/focus/snap window manager
│   ├── app.js              # Desktop boot, clock, Calendar, Quick Settings, Overview, live Desktop
│   ├── apps/
│   │   ├── terminal.js     # Multi-tab terminal + modal vi/vim + interactive stdin
│   │   ├── files.js        # Nautilus file manager + Trash + Properties + context menu
│   │   ├── textEditor.js   # Floating GNOME Text Editor windows
│   │   └── settings.js     # Appearance, About, Reset FS, Shortcuts
│   └── assets/
│       ├── images/         # Light & Dark Noble Numbat wallpapers
│       ├── cursors/        # Official Ubuntu Yaru 24x24 PNG cursors
│       └── icons/yaru/     # Official Ubuntu Yaru 256x256 app/place/mimetype icons
└── README.md
```

## Quick Start

Open `frontend/index.html` directly in any modern browser (no build step or backend required).

```bash
vi calc.c                              # press i, code a scanf program, Esc, :wq
gcc calc.c -o calc && ./calc           # prompts for stdin -> press Ctrl+D to run!
echo "Today is $(date)"
cat > notes.txt                        # type lines -> press Ctrl+D to save!
ls -la ~/Desktop
```
