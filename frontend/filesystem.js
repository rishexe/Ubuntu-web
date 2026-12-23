// Ubuntu Web Desktop — Shared Virtual Filesystem (Milestone 4: M4.1–M4.7)
// Stores POSIX-style file & directory nodes in a flat Map mirrored to IndexedDB.
// Falls back gracefully to in-memory storage if IndexedDB is unavailable.

(function () {
  const DB_NAME = "ubuntu-web-fs";
  const DB_VERSION = 1;
  const STORE_NAME = "nodes";
  const HOME_PATH = "/home/ubuntu";
  const TRASH_DIR = `${HOME_PATH}/.local/share/Trash`;
  const TRASH_FILES_DIR = `${TRASH_DIR}/files`;
  const TRASH_INFO_DIR = `${TRASH_DIR}/info`;
  const PROTECTED_PATHS = new Set(["/", "/home", HOME_PATH, `${HOME_PATH}/.local`, `${HOME_PATH}/.local/share`, TRASH_DIR, TRASH_FILES_DIR, TRASH_INFO_DIR]);
  const textEncoder = new TextEncoder();
  let nextInodeGlobal = 100001;

  function allocateInode() {
    const id = nextInodeGlobal;
    nextInodeGlobal += 1;
    return id;
  }

  class FSError extends Error {
    constructor(code, message) {
      super(message);
      this.name = "FSError";
      this.code = code;
    }
  }

  function byteSize(text) {
    return textEncoder.encode(text || "").length;
  }

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  /**
   * Formats POSIX numeric permission bits (e.g. 0o755) like `ls -l`: drwxr-xr-x.
   */
  function formatPermissions(node) {
    const typeChar = node.type === "dir" ? "d" : "-";
    const mode = typeof node.mode === "number" ? node.mode : node.type === "dir" ? 0o755 : 0o644;
    const triplets = [
      (mode >> 6) & 7,
      (mode >> 3) & 7,
      mode & 7,
    ];
    const bits = triplets
      .map((n) => `${n & 4 ? "r" : "-"}${n & 2 ? "w" : "-"}${n & 1 ? "x" : "-"}`)
      .join("");
    return `${typeChar}${bits}`;
  }

  function defaultMode(type) {
    return type === "dir" ? 0o755 : 0o644;
  }

  /**
   * Resolves relative paths, `.`, `..`, `~`, and duplicate slashes.
   */
  function normalizePath(inputPath, cwd = HOME_PATH) {
    let raw = String(inputPath || "").trim();
    if (!raw || raw === "~") return HOME_PATH;
    if (raw.startsWith("~/")) {
      raw = `${HOME_PATH}/${raw.slice(2)}`;
    } else if (!raw.startsWith("/")) {
      raw = `${cwd}/${raw}`;
    }

    const parts = raw.split("/");
    const resolved = [];

    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (resolved.length > 0) resolved.pop();
      } else {
        resolved.push(part);
      }
    }

    return resolved.length === 0 ? "/" : `/${resolved.join("/")}`;
  }

  function dirname(absPath) {
    const clean = normalizePath(absPath, "/");
    if (clean === "/") return "/";
    const idx = clean.lastIndexOf("/");
    return idx <= 0 ? "/" : clean.slice(0, idx);
  }

  function basename(absPath) {
    const clean = normalizePath(absPath, "/");
    if (clean === "/") return "/";
    return clean.slice(clean.lastIndexOf("/") + 1);
  }

  function joinPath(base, name) {
    return normalizePath(`${base}/${name}`, "/");
  }

  function formatPromptPath(absPath) {
    if (absPath === HOME_PATH) return "~";
    if (absPath.startsWith(`${HOME_PATH}/`)) {
      return `~${absPath.slice(HOME_PATH.length)}`;
    }
    return absPath;
  }

  function validateName(name) {
    const trimmed = String(name || "").trim();
    if (!trimmed) {
      throw new FSError("EINVAL", "Name cannot be empty.");
    }
    if (trimmed === "." || trimmed === "..") {
      throw new FSError("EINVAL", `Invalid name '${trimmed}'.`);
    }
    if (trimmed.includes("/")) {
      throw new FSError("EINVAL", "Name cannot contain '/'.");
    }
    return trimmed;
  }

  function createSeedNodes() {
    const now = Date.now();
    const dir = (path) => ({
      path,
      parent: path === "/" ? null : dirname(path),
      name: basename(path),
      type: "dir",
      inode: allocateInode(),
      mode: 0o755,
      content: "",
      size: 0,
      createdAt: now,
      updatedAt: now,
    });

    const file = (path, content, mode = 0o644) => ({
      path,
      parent: dirname(path),
      name: basename(path),
      type: "file",
      inode: allocateInode(),
      mode,
      content,
      size: byteSize(content),
      createdAt: now,
      updatedAt: now,
    });

    return [
      dir("/"),
      dir("/home"),
      dir(HOME_PATH),
      dir(`${HOME_PATH}/Desktop`),
      dir(`${HOME_PATH}/Documents`),
      dir(`${HOME_PATH}/Downloads`),
      dir(`${HOME_PATH}/Pictures`),
      dir("/tmp"),
      dir(`${HOME_PATH}/.local`),
      dir(`${HOME_PATH}/.local/share`),
      dir(TRASH_DIR),
      dir(TRASH_FILES_DIR),
      dir(TRASH_INFO_DIR),
      dir("/proc"),
      dir("/proc/1"),
      dir("/proc/1024"),
      file(
        "/proc/version",
        "Linux version 6.8.0-45-generic (buildd@ubuntu-web) (gcc (Ubuntu 14.2.0) 14.2.0) #45-Ubuntu SMP\n",
        0o444
      ),
      file(
        "/proc/cpuinfo",
        "processor\t: 0\nvendor_id\t: UbuntuWeb\nmodel name\t: Virtual Browser CPU @ 3.20GHz\ncpu cores\t: 4\n",
        0o444
      ),
      file(
        "/proc/meminfo",
        "MemTotal:        8192000 kB\nMemFree:         5120000 kB\nMemAvailable:    6240000 kB\nSwapTotal:       2048000 kB\nSwapFree:        2048000 kB\n",
        0o444
      ),
      file("/proc/uptime", "1420.55 5482.12\n", 0o444),
      file("/proc/1/cmdline", "/sbin/init\n", 0o444),
      file("/proc/1024/cmdline", "/bin/bash\n", 0o444),
      file("/proc/1024/status", "Name:\tbash\nState:\tS (sleeping)\nPid:\t1024\nPPid:\t412\nUid:\t1000\t1000\t1000\t1000\n", 0o444),
      dir(`${HOME_PATH}/Documents/syscalls`),
      file(
        `${HOME_PATH}/Documents/syscalls/getpid_demo.c`,
        '#include <stdio.h>\n#include <unistd.h>\n\nint main(void) {\n    printf("PID: %d\\n", getpid());\n    printf("Parent PID: %d\\n", getppid());\n    return 0;\n}\n'
      ),
      file(
        `${HOME_PATH}/Documents/syscalls/file_io.c`,
        '#include <fcntl.h>\n#include <stdio.h>\n#include <string.h>\n#include <unistd.h>\n\nint main(void) {\n    int fd = open("demo.txt", O_CREAT | O_RDWR | O_TRUNC, 0644);\n    if (fd < 0) { perror("open"); return 1; }\n    const char *msg = "Hello POSIX syscalls!\\n";\n    write(fd, msg, strlen(msg));\n    lseek(fd, 0, SEEK_SET);\n    char buf[64] = {0};\n    ssize_t n = read(fd, buf, sizeof(buf) - 1);\n    printf("Read %zd bytes: %s", n, buf);\n    close(fd);\n    return 0;\n}\n'
      ),
      file(
        `${HOME_PATH}/Documents/syscalls/fork_wait.c`,
        '#include <stdio.h>\n#include <stdlib.h>\n#include <sys/wait.h>\n#include <unistd.h>\n\nint main(void) {\n    pid_t pid = fork();\n    if (pid < 0) { perror("fork"); return 1; }\n    if (pid == 0) {\n        printf("Child process (PID %d, PPID %d)\\n", getpid(), getppid());\n        exit(0);\n    } else {\n        int status = 0;\n        wait(&status);\n        printf("Parent waited for child %d (exit %d)\\n", pid, WEXITSTATUS(status));\n    }\n    return 0;\n}\n'
      ),
      file(
        `${HOME_PATH}/Documents/syscalls/signal_demo.c`,
        '#include <signal.h>\n#include <stdio.h>\n#include <unistd.h>\n\nvoid handle_alarm(int sig) {\n    printf("Caught signal %d (SIGALRM)\\n", sig);\n}\n\nint main(void) {\n    signal(SIGALRM, handle_alarm);\n    alarm(1);\n    pause();\n    return 0;\n}\n'
      ),
      file(
        `${HOME_PATH}/Desktop/welcome.txt`,
        "Welcome to Ubuntu Web Desktop!\n\nFiles created here or in Terminal share the same IndexedDB filesystem.\nTry running `ls Desktop` or `cat Desktop/welcome.txt` in Terminal.\n"
      ),
      file(
        `${HOME_PATH}/Documents/hello.c`,
        '#include <stdio.h>\n\nint main(void) {\n    printf("Hello, Ubuntu Web!\\n");\n    return 0;\n}\n'
      ),
      file(
        `${HOME_PATH}/Documents/linux-notes.md`,
        "# Linux Commands (M4 Shared FS)\n- pwd: print working directory\n- ls: list files\n- cd: change directory\n- mkdir: create folder\n- touch: create empty file\n- cat: read file contents\n- mv: rename or move\n- rm: remove file or folder\n"
      ),
      file(
        `${HOME_PATH}/Pictures/wallpaper-info.txt`,
        "Ubuntu 24.04 Noble Numbat — Light & Dark wallpapers loaded from frontend/assets/images/.\n"
      ),
      file(
        `${HOME_PATH}/greet.sh`,
        '#!/bin/bash\nNAME="Ubuntu Web"\necho "Hello from $NAME!"\n',
        0o755
      ),
    ];
  }

  /**
   * Opens IndexedDB and resolves to the DB handle (or null if unavailable).
   */
  function openDatabase() {
    return new Promise((resolve) => {
      if (typeof indexedDB === "undefined") {
        resolve(null);
        return;
      }

      let request;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch {
        resolve(null);
        return;
      }

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "path" });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }

  function loadAllRecords(db) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function persistChanges(db, { puts = [], deletes = [] }) {
    if (!db || (puts.length === 0 && deletes.length === 0)) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        puts.forEach((node) => store.put(node));
        deletes.forEach((path) => store.delete(path));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  /**
   * Creates the shared virtual filesystem API.
   */
  function createFilesystem() {
    /** @type {Map<string, object>} */
    const nodes = new Map();
    /** @type {Set<(event: object) => void>} */
    const listeners = new Set();
    let db = null;
    let storageMode = "memory";
    let initPromise = null;
    let umask = 0o022;

    function getNewMode(type) {
      const base = type === "dir" ? 0o777 : 0o666;
      return base & ~umask;
    }

    function ensureInode(node) {
      if (typeof node.inode === "number") {
        if (node.inode >= nextInodeGlobal) nextInodeGlobal = node.inode + 1;
        return node;
      }
      return { ...node, inode: allocateInode() };
    }

    function emitChange(event) {
      listeners.forEach((fn) => {
        try {
          fn(event);
        } catch {
          // Keep other subscribers running if one fails
        }
      });
    }

    function onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }

    async function init() {
      if (initPromise) return initPromise;

      initPromise = (async () => {
        db = await openDatabase();
        let records = [];

        if (db) {
          storageMode = "indexeddb";
          try {
            records = await loadAllRecords(db);
          } catch {
            storageMode = "memory";
            db = null;
          }
        }

        if (records.length > 0) {
          const backfilled = [];
          records.forEach((rawNode) => {
            const node = ensureInode(rawNode);
            if (node !== rawNode) backfilled.push(node);
            nodes.set(node.path, node);
          });
          // Backfill new virtual /proc, Trash, and Documents/syscalls starter files if missing
          createSeedNodes().forEach((seedNode) => {
            if (
              (seedNode.path.startsWith("/proc") ||
                seedNode.path.startsWith(`${HOME_PATH}/.local`) ||
                seedNode.path.startsWith(`${HOME_PATH}/Documents/syscalls`)) &&
              !nodes.has(seedNode.path)
            ) {
              nodes.set(seedNode.path, seedNode);
              backfilled.push(seedNode);
            }
          });
          if (backfilled.length > 0) {
            await persistChanges(db, { puts: backfilled });
          }
        } else {
          const seed = createSeedNodes();
          seed.forEach((node) => nodes.set(node.path, node));
          await persistChanges(db, { puts: seed });
        }

        emitChange({ type: "init" });
        return storageMode;
      })();

      return initPromise;
    }

    function getNode(absPath) {
      return nodes.get(absPath) || null;
    }

    function requireNode(path, cwd = HOME_PATH) {
      const abs = normalizePath(path, cwd);
      const node = getNode(abs);
      if (!node) {
        throw new FSError("ENOENT", `No such file or directory: ${path}`);
      }
      return node;
    }

    function requireParentDir(absPath) {
      const parentPath = dirname(absPath);
      const parent = getNode(parentPath);
      if (!parent) {
        throw new FSError("ENOENT", `Parent directory does not exist: ${parentPath}`);
      }
      if (parent.type !== "dir") {
        throw new FSError("ENOTDIR", `Not a directory: ${parentPath}`);
      }
      return parent;
    }

    function exists(path, cwd = HOME_PATH) {
      return nodes.has(normalizePath(path, cwd));
    }

    function stat(path, cwd = HOME_PATH) {
      const node = requireNode(path, cwd);
      return { ...node };
    }

    function listDir(path, cwd = HOME_PATH) {
      const dir = requireNode(path, cwd);
      if (dir.type !== "dir") {
        throw new FSError("ENOTDIR", `Not a directory: ${path}`);
      }

      const items = [];
      nodes.forEach((node) => {
        if (node.parent === dir.path) {
          items.push({ ...node });
        }
      });

      items.sort((a, b) => {
        if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      return items;
    }

    function readFile(path, cwd = HOME_PATH) {
      const abs = normalizePath(path, cwd);
      if (abs === "/dev/null") return "";
      const node = requireNode(abs, "/");
      if (node.type !== "file") {
        throw new FSError("EISDIR", `Is a directory: ${path}`);
      }
      return node.content;
    }

    async function writeFile(path, content, cwd = HOME_PATH) {
      const abs = normalizePath(path, cwd);
      if (abs === "/dev/null") {
        return {
          path: "/dev/null",
          parent: "/dev",
          name: "null",
          type: "file",
          inode: 0,
          mode: 0o666,
          content: "",
          size: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
      }
      if (abs === "/") {
        throw new FSError("EISDIR", "Cannot write to root directory.");
      }

      const text = String(content ?? "");
      const existing = getNode(abs);
      const now = Date.now();

      if (existing) {
        if (existing.type !== "file") {
          throw new FSError("EISDIR", `Is a directory: ${path}`);
        }
        const updated = {
          ...existing,
          content: text,
          size: byteSize(text),
          updatedAt: now,
        };
        nodes.set(abs, updated);
        await persistChanges(db, { puts: [updated] });
        emitChange({ type: "write", path: abs });
        return { ...updated };
      }

      requireParentDir(abs);
      const created = {
        path: abs,
        parent: dirname(abs),
        name: basename(abs),
        type: "file",
        inode: allocateInode(),
        mode: getNewMode("file"),
        content: text,
        size: byteSize(text),
        createdAt: now,
        updatedAt: now,
      };
      nodes.set(abs, created);
      await persistChanges(db, { puts: [created] });
      emitChange({ type: "create", path: abs });
      return { ...created };
    }

    async function touch(path, cwd = HOME_PATH) {
      const abs = normalizePath(path, cwd);
      const existing = getNode(abs);
      if (existing) {
        const updated = { ...existing, updatedAt: Date.now() };
        nodes.set(abs, updated);
        await persistChanges(db, { puts: [updated] });
        emitChange({ type: "touch", path: abs });
        return { ...updated };
      }
      return writeFile(abs, "", "/");
    }

    async function mkdir(path, { cwd = HOME_PATH, recursive = false } = {}) {
      const abs = normalizePath(path, cwd);
      const existing = getNode(abs);

      if (existing) {
        if (recursive && existing.type === "dir") return { ...existing };
        throw new FSError("EEXIST", `File or directory already exists: ${path}`);
      }

      const puts = [];
      const now = Date.now();

      if (recursive) {
        const parts = abs.split("/").filter(Boolean);
        let current = "";
        for (const part of parts) {
          current = `${current}/${part}`;
          const node = getNode(current);
          if (node) {
            if (node.type !== "dir") {
              throw new FSError("ENOTDIR", `Not a directory: ${current}`);
            }
            continue;
          }
          const created = {
            path: current,
            parent: dirname(current),
            name: part,
            type: "dir",
            inode: allocateInode(),
            mode: getNewMode("dir"),
            content: "",
            size: 0,
            createdAt: now,
            updatedAt: now,
          };
          nodes.set(current, created);
          puts.push(created);
        }
      } else {
        requireParentDir(abs);
        const created = {
          path: abs,
          parent: dirname(abs),
          name: basename(abs),
          type: "dir",
          inode: allocateInode(),
          mode: getNewMode("dir"),
          content: "",
          size: 0,
          createdAt: now,
          updatedAt: now,
        };
        nodes.set(abs, created);
        puts.push(created);
      }

      await persistChanges(db, { puts });
      emitChange({ type: "mkdir", path: abs });
      return { ...getNode(abs) };
    }

    async function remove(path, { cwd = HOME_PATH, recursive = false } = {}) {
      const node = requireNode(path, cwd);
      if (PROTECTED_PATHS.has(node.path)) {
        throw new FSError("EPERM", `Cannot remove protected directory: ${node.path}`);
      }

      const deletes = [];

      if (node.type === "dir") {
        const prefix = `${node.path}/`;
        const descendants = [];
        nodes.forEach((entry) => {
          if (entry.path.startsWith(prefix)) {
            descendants.push(entry.path);
          }
        });

        if (descendants.length > 0 && !recursive) {
          throw new FSError("ENOTEMPTY", `Directory not empty: ${path}`);
        }
        deletes.push(...descendants);
      }

      deletes.push(node.path);
      deletes.forEach((p) => nodes.delete(p));
      await persistChanges(db, { deletes });
      emitChange({ type: "remove", path: node.path });
    }

    async function move(srcPath, destPath, cwd = HOME_PATH) {
      const src = requireNode(srcPath, cwd);
      if (PROTECTED_PATHS.has(src.path)) {
        throw new FSError("EPERM", `Cannot move protected directory: ${src.path}`);
      }

      let targetAbs = normalizePath(destPath, cwd);
      const existingDest = getNode(targetAbs);

      // Moving into an existing directory keeps the original basename
      if (existingDest && existingDest.type === "dir") {
        targetAbs = joinPath(targetAbs, src.name);
      }

      if (targetAbs === src.path) {
        return { ...src };
      }

      if (src.type === "dir" && targetAbs.startsWith(`${src.path}/`)) {
        throw new FSError("EINVAL", "Cannot move a directory into itself.");
      }

      const targetCollision = getNode(targetAbs);
      if (targetCollision) {
        if (targetCollision.type === "dir") {
          throw new FSError("EISDIR", `Cannot overwrite directory: ${targetAbs}`);
        }
        if (src.type === "dir") {
          throw new FSError("ENOTDIR", `Cannot overwrite file with directory: ${targetAbs}`);
        }
      }

      requireParentDir(targetAbs);

      const puts = [];
      const deletes = [];
      const now = Date.now();

      if (src.type === "dir") {
        const prefix = `${src.path}/`;
        const toMove = [];
        nodes.forEach((entry) => {
          if (entry.path === src.path || entry.path.startsWith(prefix)) {
            toMove.push(entry);
          }
        });

        toMove.forEach((entry) => {
          const suffix = entry.path.slice(src.path.length);
          const nextPath = `${targetAbs}${suffix}`;
          const updated = {
            ...entry,
            path: nextPath,
            parent: dirname(nextPath),
            name: basename(nextPath),
            updatedAt: now,
          };
          deletes.push(entry.path);
          puts.push(updated);
        });
      } else {
        const updated = {
          ...src,
          path: targetAbs,
          parent: dirname(targetAbs),
          name: basename(targetAbs),
          updatedAt: now,
        };
        deletes.push(src.path);
        puts.push(updated);
      }

      deletes.forEach((p) => nodes.delete(p));
      puts.forEach((node) => nodes.set(node.path, node));
      await persistChanges(db, { puts, deletes });
      emitChange({ type: "move", from: src.path, to: targetAbs });
      return { ...getNode(targetAbs) };
    }

    async function rename(path, newName, cwd = HOME_PATH) {
      const cleanName = validateName(newName);
      const src = requireNode(path, cwd);
      const destPath = joinPath(dirname(src.path), cleanName);
      if (nodes.has(destPath) && destPath !== src.path) {
        throw new FSError("EEXIST", `'${cleanName}' already exists.`);
      }
      return move(src.path, destPath, "/");
    }

    async function copy(srcPath, destPath, { cwd = HOME_PATH, recursive = false } = {}) {
      const src = requireNode(srcPath, cwd);
      if (src.type === "dir" && !recursive) {
        throw new FSError("EISDIR", `-r not specified; omitting directory '${srcPath}'`);
      }

      let targetAbs = normalizePath(destPath, cwd);
      const existingDest = getNode(targetAbs);
      if (existingDest && existingDest.type === "dir") {
        targetAbs = joinPath(targetAbs, src.name);
      }

      if (targetAbs === src.path) {
        throw new FSError("EINVAL", `'${srcPath}' and '${destPath}' are the same file`);
      }

      if (src.type === "dir" && targetAbs.startsWith(`${src.path}/`)) {
        throw new FSError("EINVAL", `Cannot copy directory '${srcPath}' into itself`);
      }

      requireParentDir(targetAbs);

      const puts = [];
      const now = Date.now();

      if (src.type === "dir") {
        const prefix = `${src.path}/`;
        const entriesToCopy = [];
        nodes.forEach((entry) => {
          if (entry.path === src.path || entry.path.startsWith(prefix)) {
            entriesToCopy.push(entry);
          }
        });

        entriesToCopy.forEach((entry) => {
          const suffix = entry.path.slice(src.path.length);
          const nextPath = `${targetAbs}${suffix}`;
          const cloned = {
            ...entry,
            path: nextPath,
            parent: dirname(nextPath),
            name: basename(nextPath),
            inode: allocateInode(),
            createdAt: now,
            updatedAt: now,
          };
          nodes.set(nextPath, cloned);
          puts.push(cloned);
        });
      } else {
        const existingTarget = getNode(targetAbs);
        if (existingTarget && existingTarget.type === "dir") {
          throw new FSError("EISDIR", `Cannot overwrite directory: ${targetAbs}`);
        }
        const cloned = {
          ...src,
          path: targetAbs,
          parent: dirname(targetAbs),
          name: basename(targetAbs),
          inode: existingTarget ? existingTarget.inode : allocateInode(),
          createdAt: now,
          updatedAt: now,
        };
        nodes.set(targetAbs, cloned);
        puts.push(cloned);
      }

      await persistChanges(db, { puts });
      emitChange({ type: "copy", from: src.path, to: targetAbs });
      return { ...getNode(targetAbs) };
    }

    async function chmod(path, newMode, cwd = HOME_PATH) {
      const node = requireNode(path, cwd);
      const masked = newMode & 0o777;
      const updated = {
        ...node,
        mode: masked,
        updatedAt: Date.now(),
      };
      nodes.set(node.path, updated);
      await persistChanges(db, { puts: [updated] });
      emitChange({ type: "chmod", path: node.path, mode: masked });
      return { ...updated };
    }

    async function moveToTrash(srcPath, cwd = HOME_PATH) {
      const src = requireNode(srcPath, cwd);
      if (PROTECTED_PATHS.has(src.path)) {
        throw new FSError("EPERM", `Cannot move protected directory to Trash: ${src.path}`);
      }
      if (src.path.startsWith(`${TRASH_DIR}/`)) {
        throw new FSError("EINVAL", "Item is already in Trash.");
      }

      if (!exists(TRASH_FILES_DIR, "/")) await mkdir(TRASH_FILES_DIR, { cwd: "/", recursive: true });
      if (!exists(TRASH_INFO_DIR, "/")) await mkdir(TRASH_INFO_DIR, { cwd: "/", recursive: true });

      let trashName = src.name;
      let counter = 2;
      while (nodes.has(joinPath(TRASH_FILES_DIR, trashName))) {
        const dot = src.name.lastIndexOf(".");
        trashName =
          dot > 0
            ? `${src.name.slice(0, dot)}.${counter}${src.name.slice(dot)}`
            : `${src.name}.${counter}`;
        counter += 1;
      }

      const destPath = joinPath(TRASH_FILES_DIR, trashName);
      await move(src.path, destPath, "/");

      const infoContent = `[Trash Info]\nPath=${src.path}\nDeletionDate=${new Date().toISOString()}\n`;
      await writeFile(joinPath(TRASH_INFO_DIR, `${trashName}.trashinfo`), infoContent, "/");
      emitChange({ type: "trash", path: src.path, trashName });
      return trashName;
    }

    function listTrash() {
      if (!exists(TRASH_FILES_DIR, "/")) return [];
      const items = listDir(TRASH_FILES_DIR, "/");
      return items.map((node) => {
        const infoPath = joinPath(TRASH_INFO_DIR, `${node.name}.trashinfo`);
        let originalPath = joinPath(HOME_PATH, node.name);
        let deletedAt = node.updatedAt;
        if (exists(infoPath, "/")) {
          const infoText = readFile(infoPath, "/");
          const pMatch = infoText.match(/^Path=(.+)$/m);
          const dMatch = infoText.match(/^DeletionDate=(.+)$/m);
          if (pMatch) originalPath = pMatch[1].trim();
          if (dMatch) deletedAt = Date.parse(dMatch[1].trim()) || deletedAt;
        }
        return {
          trashName: node.name,
          originalPath,
          deletedAt,
          node,
        };
      });
    }

    function getTrashCount() {
      if (!exists(TRASH_FILES_DIR, "/")) return 0;
      return listDir(TRASH_FILES_DIR, "/").length;
    }

    async function restoreFromTrash(trashName) {
      const trashedPath = joinPath(TRASH_FILES_DIR, trashName);
      const infoPath = joinPath(TRASH_INFO_DIR, `${trashName}.trashinfo`);
      if (!exists(trashedPath, "/")) {
        throw new FSError("ENOENT", `Trash item not found: ${trashName}`);
      }

      let originalPath = joinPath(HOME_PATH, trashName);
      if (exists(infoPath, "/")) {
        const pMatch = readFile(infoPath, "/").match(/^Path=(.+)$/m);
        if (pMatch) originalPath = pMatch[1].trim();
      }

      const parent = dirname(originalPath);
      if (!exists(parent, "/")) {
        await mkdir(parent, { cwd: "/", recursive: true });
      }

      let targetPath = originalPath;
      if (exists(targetPath, "/")) {
        const base = basename(originalPath);
        const dot = base.lastIndexOf(".");
        let counter = 2;
        while (exists(targetPath, "/")) {
          const alt =
            dot > 0
              ? `${base.slice(0, dot)} (restored ${counter})${base.slice(dot)}`
              : `${base} (restored ${counter})`;
          targetPath = joinPath(parent, alt);
          counter += 1;
        }
      }

      await move(trashedPath, targetPath, "/");
      if (exists(infoPath, "/")) await remove(infoPath, { cwd: "/" });
      emitChange({ type: "restore", trashName, to: targetPath });
      return targetPath;
    }

    async function deleteFromTrash(trashName) {
      const trashedPath = joinPath(TRASH_FILES_DIR, trashName);
      const infoPath = joinPath(TRASH_INFO_DIR, `${trashName}.trashinfo`);
      if (exists(trashedPath, "/")) {
        const node = stat(trashedPath, "/");
        await remove(trashedPath, { cwd: "/", recursive: node.type === "dir" });
      }
      if (exists(infoPath, "/")) {
        await remove(infoPath, { cwd: "/" });
      }
      emitChange({ type: "trash-delete", trashName });
    }

    async function emptyTrash() {
      const items = listTrash();
      for (const item of items) {
        await deleteFromTrash(item.trashName);
      }
      emitChange({ type: "trash-empty" });
    }

    async function reset() {
      const allPaths = Array.from(nodes.keys());
      nodes.clear();
      const seed = createSeedNodes();
      seed.forEach((node) => nodes.set(node.path, node));
      await persistChanges(db, { puts: seed, deletes: allPaths });
      emitChange({ type: "reset" });
    }

    return {
      HOME_PATH,
      TRASH_DIR,
      TRASH_FILES_DIR,
      FSError,
      init,
      onChange,
      getStorageMode: () => storageMode,
      getUmask: () => umask,
      setUmask(nextMask) {
        umask = nextMask & 0o777;
      },
      exists,
      stat,
      listDir,
      readFile,
      writeFile,
      touch,
      mkdir,
      remove,
      move,
      copy,
      chmod,
      rename,
      moveToTrash,
      listTrash,
      getTrashCount,
      restoreFromTrash,
      deleteFromTrash,
      emptyTrash,
      reset,
      path: {
        normalize: normalizePath,
        dirname,
        basename,
        join: joinPath,
        formatPrompt: formatPromptPath,
      },
      formatSize,
      formatPermissions,
    };
  }

  window.UbuntuFS = {
    createFilesystem,
    FSError,
    HOME_PATH,
    formatSize,
    formatPermissions,
  };
})();
