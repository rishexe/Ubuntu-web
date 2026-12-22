# Ubuntu Web Desktop

An Ubuntu 24.04 (Noble Numbat)-inspired web desktop environment built in **vanilla HTML, CSS, and JavaScript** — designed as a lightweight, browser-based Linux learning playground with real filesystem persistence and live C/C++ compilation.

## Features

- **Desktop Environment (`M1`):** Top bar (workspace pill, live clock, Quick Settings menu with working Light/Dark Style toggle & `localStorage` persistence), Ubuntu 24.04 Light & Dark wallpapers, left dock with decorative + runnable app icons, Applications Launcher overlay, and responsive mobile layout.
- **Window Manager (`M2`):** Open, close, minimize/restore, maximize/restore (button or double-click title bar), smooth dragging (including dragging out of maximized state), click-to-focus `z-index` stacking, 8-edge resize handles, cascaded multi-window opening, and Ubuntu-style dock running indicators.
- **Applications (`M3`):**
  - **Terminal:** Multi-tab GNOME-style terminal (`+` new tab, close tab, colored `ls`/`grep`, Tab autocomplete, `↑`/`↓` history, `Ctrl+L`, `Ctrl+C`).
  - **Files:** Nautilus-style manager connected to the shared IndexedDB filesystem — grid/list view, search filter, hidden files toggle (`Ctrl+H`), **+ Folder**, **+ File**, **Rename**, **Delete**, **Properties/Permissions (`Info`)**, editable file preview with **Save**, and live two-way sync with Terminal.
  - **Settings:** Two-way synced Light/Dark Style picker, system/storage summary, **Reset Filesystem**, and keyboard shortcuts.
- **Shared Filesystem (`M4`):** POSIX-style flat node map persisted in **IndexedDB** (with automatic in-memory fallback), real numeric **inodes**, numeric permissions (`mode`), **`umask`**, `/proc` virtual files, `/dev/null`, and starter C System Call demos in `~/Documents/syscalls/`.
- **GNU-Compatible Pure JS Shell (`M5` Option C / `M6`):**
  - **Navigation:** `pwd`, `ls` (`-l`, `-a`, `-d`, `-t`, `-r`, `-R`, `-h`, `-i`, `-p`, `-F`, `-1`), `cd` (`~`, `-`, `.`, `..`), `mkdir` (`-p`), `rmdir`, `tree` (`-a`, `-L`).
  - **Files & metadata:** `touch`, `cat` (`-n`), `more`, `cp` (`-r`), `mv`, `rm` (`-r`, `-rf`, `-f`), `file`, `stat`, `chmod` (numeric & symbolic, enforced by `cd`/`ls`/`cat`/`./`), `umask` (`-S`).
  - **Discovery & globs:** `find` (`-name`, `-iname`, `-type`, `-empty`, `-size`, `-mtime`, `-delete`, `-exec`), `which`, `whereis`, `type` (`-a`), `command -v`, wildcards (`*`, `?`, `[abc]`).
  - **Text processing:** `grep` (BRE default, `-E`, `-i`, `-v`, `-n`, `-c`, `-r/-R`, `-l`, `-w`, `-o`, `--color=auto`), `sed` (`s///[gi]`, `d`, `p`, `-n`, `-i`, `-e`), `awk` (`-F`, `FS`, `BEGIN`, `END`, `NR`, `NF`, `$0..$N`, conditions, arithmetic), `cut`, `sort` (`-n`, `-r`, `-u`, `-f`), `uniq` (`-c`, `-d`, `-u`, `-i`), `wc` (`-l`, `-w`, `-c`, aligned + `total`), `head`, `tail`, `tr` (`-d`, `-s`, ranges), `tee` (`-a`).
  - **Pipes & redirection:** `|`, `<`, `>`, `>>`, `1>`, `1>>`, `2>`, `2>>`, `2>&1`, `/dev/null`, `<<EOF` heredoc, `;`, `&&`, `||`, `&`.
  - **Bash scripting:** variables, quoting (`'...'`, `"..."`), `$((...))` arithmetic, `echo` (`-n`, `-e`), `printf`, `read`, `test` / `[ ]` (`-e`, `-f`, `-d`, `-s`, `-r`, `-w`, `-x`, numeric & string ops), `if`/`elif`/`else`/`fi`, `case`/`esac`, `for..in`, C-style `for ((;;))`, `while`, `until`, `break`, `continue`, functions, indexed arrays (`arr=()`, `${#arr[@]}`, `${!arr[@]}`, slicing), `export`, `unset`, `env`, `alias`/`unalias`, `set -e`, `trap EXIT`, `exit`.
- **Online C/C++ Compiler (`M7`):** Separate module (`frontend/compiler.js`) calling **Compiler Explorer (Godbolt GCC 14.2)** — supports `gcc` / `g++`, `-o <name>` (defaults to `a.out`), flags (`-Wall`, `-std=...`, `-O2`), ANSI-stripped diagnostics, and running `./binary` with CLI args & piped/`<` stdin.

## Real vs Simulated (Transparency)

| Category | How It Runs |
|---|---|
| Filesystem CRUD, inodes, `chmod`, `umask`, pipes, redirection, text tools, Bash scripts | **Real** pure JS operating on shared IndexedDB storage |
| `gcc` / `g++` & running compiled `./binary` (incl. `~/Documents/syscalls/*.c`) | **Real GCC 14.2** via Compiler Explorer (Godbolt) public API (requires internet; single-file) |
| `ps`, `pstree`, `top`, `jobs`, `fg`, `bg`, `kill`, `pkill`, `who`, `w`, `free`, `ifconfig`, `uname`, `id`, `/proc`, `crontab`, `at`/`atq`/`atrm` | **Simulated** in-browser (`crontab` & `at` persist in `localStorage`) — no real Linux kernel |

## Project Structure

```text
ubuntu web/
├── frontend/
│   ├── index.html          # Desktop shell + script loading (file:/// compatible)
│   ├── styles.css          # Theme tokens, window chrome, apps, responsive layout
│   ├── filesystem.js       # Shared POSIX-style IndexedDB virtual filesystem
│   ├── compiler.js         # Godbolt GCC 14.2 C/C++ compiler integration
│   ├── shell.js            # Pluggable GNU-compatible pure JS shell engine
│   ├── windowManager.js    # Reusable drag/resize/stack/focus window manager
│   ├── app.js              # Desktop boot, clock, Quick Settings, launcher, theme sync
│   ├── apps/
│   │   ├── terminal.js     # Multi-tab terminal UI
│   │   ├── files.js        # File manager UI + editable preview + properties
│   │   └── settings.js     # Appearance, About, Reset FS, Shortcuts
│   └── assets/
│       ├── images/         # Light & Dark Noble Numbat wallpapers
│       └── icons/          # Ubuntu-style SVG icons
└── README.md
```

## Quick Start

Open `frontend/index.html` directly in any modern browser (no build step or backend required).

Try these in **Terminal**:
```bash
ls -la
tree -L 2
find . -name "*.c"
gcc Documents/syscalls/getpid_demo.c -o getpid_demo && ./getpid_demo
ps -ef | grep bash
echo "date" | at 14:30 tomorrow && atq
```
