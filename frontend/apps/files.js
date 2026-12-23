// Ubuntu Web Desktop — File Manager (GNOME Files / Nautilus style)
// Exact Ubuntu 24.04 Yaru icons, New Folder/File/Rename modal, full right-click menu
// (Cut/Copy/Move to/Copy to/Rename/Paste Into Folder/Move to Trash/Open in Terminal/Properties),
// Trash Undo toast banner, keyboard shortcuts, and floating Text Editor / Image Viewer launch.

(function () {
  const YARU_DIR = "assets/icons/yaru";

  const SIDEBAR_ITEMS = [
    { label: "Home", path: "/home/ubuntu", icon: `${YARU_DIR}/home.png` },
    { label: "Desktop", path: "/home/ubuntu/Desktop", icon: `${YARU_DIR}/folder-desk.png` },
    { label: "Documents", path: "/home/ubuntu/Documents", icon: `${YARU_DIR}/folder-docs.png` },
    { label: "Downloads", path: "/home/ubuntu/Downloads", icon: `${YARU_DIR}/folder-dl.png` },
    { label: "Pictures", path: "/home/ubuntu/Pictures", icon: `${YARU_DIR}/folder-pics.png` },
    { label: "Trash", path: "/home/ubuntu/.local/share/Trash/files", icon: `${YARU_DIR}/trash.png`, isTrash: true },
    { label: "Syscalls Lab", path: "/home/ubuntu/Documents/syscalls", icon: `${YARU_DIR}/folder.png` },
    { label: "Other Locations (/)", path: "/", icon: `${YARU_DIR}/folder.png` },
  ];

  // Shared file clipboard across Files operations (Cut / Copy / Paste)
  let clipboard = null; // { mode: "cut" | "copy", path: string, name: string, type: "file" | "dir" }

  function isImageNode(node) {
    if (!node || node.type !== "file") return false;
    const lower = node.name.toLowerCase();
    return (
      (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".webp")) &&
      typeof node.content === "string" &&
      node.content.startsWith("data:image/")
    );
  }

  function getNodeIconPath(node) {
    if (node.type === "dir") {
      if (node.path === "/home/ubuntu") return `${YARU_DIR}/home.png`;
      if (node.path === "/home/ubuntu/Desktop") return `${YARU_DIR}/folder-desk.png`;
      if (node.path === "/home/ubuntu/Documents") return `${YARU_DIR}/folder-docs.png`;
      if (node.path === "/home/ubuntu/Downloads") return `${YARU_DIR}/folder-dl.png`;
      if (node.path === "/home/ubuntu/Pictures") return `${YARU_DIR}/folder-pics.png`;
      return `${YARU_DIR}/folder.png`;
    }

    if (isImageNode(node)) return node.content;

    const name = node.name.toLowerCase();
    const isBinary =
      typeof node.content === "string" && node.content.startsWith("#!ubuntu-web-bin\n");

    if (isBinary) return `${YARU_DIR}/file-exec.png`;
    if (name.endsWith(".c") || name.endsWith(".h")) return `${YARU_DIR}/file-c.png`;
    if (name.endsWith(".cpp") || name.endsWith(".cc") || name.endsWith(".cxx") || name.endsWith(".hpp")) {
      return `${YARU_DIR}/file-cpp.png`;
    }
    if (name.endsWith(".sh") || ((node.mode ?? 0o644) & 0o111) !== 0) {
      return `${YARU_DIR}/file-sh.png`;
    }
    return `${YARU_DIR}/file-text.png`;
  }

  function createIconImg(src, className = "fm-entry-icon") {
    const img = document.createElement("img");
    img.src = src;
    img.alt = "";
    img.className = className;
    img.draggable = false;
    return img;
  }

  /**
   * Builds the Nautilus-style Files app connected to the shared IndexedDB filesystem.
   */
  function createFilesApp({ fs, onOpenFile, onOpenImage, onOpenTerminal }) {
    let currentPath = fs.HOME_PATH;
    const backStack = [];
    const forwardStack = [];
    let selectedName = null;
    let viewMode = "grid";
    let showHidden = false;
    let searchQuery = "";
    let statusOverride = null;
    let undoTimer = null;

    const app = document.createElement("div");
    app.className = "files-app";
    app.tabIndex = -1;

    // Sidebar
    const sidebar = document.createElement("aside");
    sidebar.className = "fm-sidebar";
    sidebar.setAttribute("aria-label", "File locations");

    const sidebarButtons = SIDEBAR_ITEMS.map((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fm-sidebar-item";
      btn.dataset.path = item.path;
      const icon = createIconImg(item.icon, "fm-sidebar-icon");
      const label = document.createElement("span");
      label.textContent = item.label;
      btn.append(icon, label);
      btn.addEventListener("click", () => navigateTo(item.path));
      sidebar.appendChild(btn);
      return { btn, item, icon };
    });

    // Main panel
    const main = document.createElement("div");
    main.className = "fm-main";

    // Toolbar
    const toolbar = document.createElement("div");
    toolbar.className = "fm-toolbar";

    const navBtns = document.createElement("div");
    navBtns.className = "fm-nav-group";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "fm-tool-btn";
    backBtn.textContent = "‹";
    backBtn.title = "Back (Backspace)";
    backBtn.setAttribute("aria-label", "Back");

    const forwardBtn = document.createElement("button");
    forwardBtn.type = "button";
    forwardBtn.className = "fm-tool-btn";
    forwardBtn.textContent = "›";
    forwardBtn.title = "Forward";
    forwardBtn.setAttribute("aria-label", "Forward");

    navBtns.append(backBtn, forwardBtn);

    const breadcrumbs = document.createElement("div");
    breadcrumbs.className = "fm-breadcrumbs";
    breadcrumbs.setAttribute("aria-label", "Current path");

    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.className = "fm-search";
    searchInput.placeholder = "Filter...";
    searchInput.setAttribute("aria-label", "Filter files");

    const newFolderBtn = document.createElement("button");
    newFolderBtn.type = "button";
    newFolderBtn.className = "fm-tool-btn fm-action-btn";
    newFolderBtn.textContent = "+ Folder";
    newFolderBtn.title = "New folder";

    const newFileBtn = document.createElement("button");
    newFileBtn.type = "button";
    newFileBtn.className = "fm-tool-btn fm-action-btn";
    newFileBtn.textContent = "+ File";
    newFileBtn.title = "New document";

    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "fm-tool-btn fm-action-btn fm-save-btn";
    restoreBtn.textContent = "Restore";
    restoreBtn.hidden = true;

    const emptyTrashBtn = document.createElement("button");
    emptyTrashBtn.type = "button";
    emptyTrashBtn.className = "fm-tool-btn fm-action-btn fm-danger-btn";
    emptyTrashBtn.textContent = "Empty Trash";
    emptyTrashBtn.hidden = true;

    const infoBtn = document.createElement("button");
    infoBtn.type = "button";
    infoBtn.className = "fm-tool-btn fm-action-btn";
    infoBtn.textContent = "Properties";
    infoBtn.title = "Properties & permissions (Alt+Enter)";

    const hiddenBtn = document.createElement("button");
    hiddenBtn.type = "button";
    hiddenBtn.className = "fm-tool-btn fm-action-btn";
    hiddenBtn.textContent = "Hidden";
    hiddenBtn.title = "Toggle hidden files (Ctrl+H)";

    const viewToggleBtn = document.createElement("button");
    viewToggleBtn.type = "button";
    viewToggleBtn.className = "fm-tool-btn fm-action-btn";
    viewToggleBtn.textContent = "List";
    viewToggleBtn.title = "Toggle Grid / List view";

    toolbar.append(
      navBtns,
      breadcrumbs,
      searchInput,
      newFolderBtn,
      newFileBtn,
      restoreBtn,
      emptyTrashBtn,
      infoBtn,
      hiddenBtn,
      viewToggleBtn
    );

    // Entries area + overlays
    const entriesWrap = document.createElement("div");
    entriesWrap.className = "fm-entries-wrap";

    const entries = document.createElement("div");
    entries.className = "fm-entries grid";

    const contextMenu = document.createElement("div");
    contextMenu.className = "fm-context-menu";
    contextMenu.hidden = true;

    const modalOverlay = document.createElement("div");
    modalOverlay.className = "fm-props-overlay";
    modalOverlay.hidden = true;

    const modalCard = document.createElement("div");
    modalCard.className = "fm-modal-card";
    modalOverlay.appendChild(modalCard);

    // Ubuntu 24.04 Trash Undo toast pill inside folder view
    const undoToast = document.createElement("div");
    undoToast.className = "fm-undo-toast";
    undoToast.hidden = true;

    entriesWrap.append(entries, contextMenu, modalOverlay, undoToast);

    const statusBar = document.createElement("div");
    statusBar.className = "fm-statusbar";

    main.append(toolbar, entriesWrap, statusBar);
    app.append(sidebar, main);

    function setStatus(text, isError = false) {
      statusOverride = { text, isError };
      statusBar.textContent = text;
      statusBar.classList.toggle("error", isError);
    }

    function clearStatusOverride() {
      statusOverride = null;
      statusBar.classList.remove("error");
    }

    function hideUndoToast() {
      if (undoTimer) {
        clearTimeout(undoTimer);
        undoTimer = null;
      }
      undoToast.hidden = true;
      undoToast.textContent = "";
    }

    function showTrashUndoToast(itemName, trashName) {
      hideUndoToast();
      const msg = document.createElement("span");
      msg.textContent = `“${itemName}” moved to trash`;

      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "fm-undo-btn";
      undoBtn.textContent = "Undo";
      undoBtn.addEventListener("click", async () => {
        hideUndoToast();
        try {
          const restored = await fs.restoreFromTrash(trashName);
          setStatus(`Restored “${itemName}” to ${fs.path.formatPrompt(restored)}.`);
          render();
        } catch (err) {
          setStatus(err.message || "Could not restore item.", true);
        }
      });

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "fm-undo-close";
      closeBtn.textContent = "×";
      closeBtn.setAttribute("aria-label", "Dismiss");
      closeBtn.addEventListener("click", hideUndoToast);

      undoToast.append(msg, undoBtn, closeBtn);
      undoToast.hidden = false;

      undoTimer = setTimeout(hideUndoToast, 7000);
    }

    function hideContextMenu() {
      contextMenu.hidden = true;
      contextMenu.textContent = "";
    }

    function closeModal() {
      modalOverlay.hidden = true;
      modalCard.textContent = "";
    }

    modalOverlay.addEventListener("click", (event) => {
      if (event.target === modalOverlay) closeModal();
    });

    /**
     * Exact Ubuntu 24.04 Nautilus modal dialog (`Cancel` | `Title` | orange `Action`).
     */
    function openNameDialog({ title, label, actionLabel, initialValue = "", placeholder = "", onSubmit }) {
      modalCard.className = "fm-dialog-card";
      modalCard.textContent = "";

      const header = document.createElement("div");
      header.className = "fm-dialog-header";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "fm-dialog-cancel";
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", closeModal);

      const titleEl = document.createElement("strong");
      titleEl.className = "fm-dialog-title";
      titleEl.textContent = title;

      const submitBtn = document.createElement("button");
      submitBtn.type = "button";
      submitBtn.className = "fm-dialog-submit";
      submitBtn.textContent = actionLabel;

      header.append(cancelBtn, titleEl, submitBtn);

      const body = document.createElement("div");
      body.className = "fm-dialog-body";

      const fieldLabel = document.createElement("label");
      fieldLabel.className = "fm-dialog-label";
      fieldLabel.textContent = label;

      const input = document.createElement("input");
      input.type = "text";
      input.className = "fm-dialog-input";
      input.value = initialValue;
      input.placeholder = placeholder;
      input.autocomplete = "off";
      input.spellcheck = false;

      const errLine = document.createElement("div");
      errLine.className = "fm-dialog-error";
      errLine.hidden = true;

      body.append(fieldLabel, input, errLine);
      modalCard.append(header, body);
      modalOverlay.hidden = false;

      function syncValid() {
        const val = input.value.trim();
        submitBtn.disabled = !val;
        errLine.hidden = true;
      }

      async function handleConfirm() {
        const val = input.value.trim();
        if (!val) return;
        try {
          await onSubmit(val);
          closeModal();
        } catch (err) {
          errLine.textContent = err.message || "Operation failed.";
          errLine.hidden = false;
          input.focus();
        }
      }

      input.addEventListener("input", syncValid);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          handleConfirm();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeModal();
        }
      });
      submitBtn.addEventListener("click", handleConfirm);

      syncValid();
      requestAnimationFrame(() => {
        input.focus();
        if (initialValue) {
          const dot = initialValue.lastIndexOf(".");
          input.setSelectionRange(0, dot > 0 ? dot : initialValue.length);
        }
      });
    }

    /**
     * Destination folder picker for `Move to…` and `Copy to…`.
     */
    function openDestinationPicker({ title, actionLabel, onPick }) {
      modalCard.className = "fm-dialog-card";
      modalCard.textContent = "";

      const folders = [
        { label: "Home", path: "/home/ubuntu", icon: `${YARU_DIR}/home.png` },
        { label: "Desktop", path: "/home/ubuntu/Desktop", icon: `${YARU_DIR}/folder-desk.png` },
        { label: "Documents", path: "/home/ubuntu/Documents", icon: `${YARU_DIR}/folder-docs.png` },
        { label: "Downloads", path: "/home/ubuntu/Downloads", icon: `${YARU_DIR}/folder-dl.png` },
        { label: "Pictures", path: "/home/ubuntu/Pictures", icon: `${YARU_DIR}/folder-pics.png` },
        { label: "Syscalls Lab", path: "/home/ubuntu/Documents/syscalls", icon: `${YARU_DIR}/folder.png` },
      ];

      let chosen = currentPath;

      const header = document.createElement("div");
      header.className = "fm-dialog-header";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "fm-dialog-cancel";
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", closeModal);

      const titleEl = document.createElement("strong");
      titleEl.className = "fm-dialog-title";
      titleEl.textContent = title;

      const submitBtn = document.createElement("button");
      submitBtn.type = "button";
      submitBtn.className = "fm-dialog-submit";
      submitBtn.textContent = actionLabel;
      submitBtn.addEventListener("click", async () => {
        try {
          await onPick(chosen);
          closeModal();
        } catch (err) {
          setStatus(err.message || "Operation failed.", true);
          closeModal();
        }
      });

      header.append(cancelBtn, titleEl, submitBtn);

      const body = document.createElement("div");
      body.className = "fm-dialog-body";

      const list = document.createElement("div");
      list.className = "fm-picker-list";

      const btns = folders.map((f) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `fm-picker-item ${f.path === chosen ? "selected" : ""}`.trim();
        b.append(createIconImg(f.icon, "fm-sidebar-icon"));
        const span = document.createElement("span");
        span.textContent = `${f.label} (${fs.path.formatPrompt(f.path)})`;
        b.appendChild(span);
        b.addEventListener("click", () => {
          chosen = f.path;
          btns.forEach((other) => other.classList.remove("selected"));
          b.classList.add("selected");
        });
        list.appendChild(b);
        return b;
      });

      body.appendChild(list);
      modalCard.append(header, body);
      modalOverlay.hidden = false;
    }

    function openProperties(node) {
      modalCard.className = "fm-props-card";
      modalCard.textContent = "";

      const header = document.createElement("div");
      header.className = "fm-props-header";
      const icon = createIconImg(getNodeIconPath(node), "fm-props-icon");
      const titleBox = document.createElement("div");
      const title = document.createElement("h3");
      title.textContent = node.name;
      const subtitle = document.createElement("span");
      subtitle.textContent = node.type === "dir" ? "Folder" : isImageNode(node) ? "Image" : "Document / File";
      titleBox.append(title, subtitle);
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "fm-tool-btn";
      closeBtn.textContent = "×";
      closeBtn.setAttribute("aria-label", "Close properties");
      closeBtn.addEventListener("click", closeModal);
      header.append(icon, titleBox, closeBtn);

      const modeOctal = (node.mode ?? (node.type === "dir" ? 0o755 : 0o644))
        .toString(8)
        .padStart(3, "0");

      const dl = document.createElement("dl");
      dl.className = "fm-props-grid";
      const rows = [
        ["Location", fs.path.dirname(node.path)],
        ["Full Path", node.path],
        ["Size", node.type === "dir" ? "4096 bytes" : fs.formatSize(node.size || 0)],
        ["Permissions", `${fs.formatPermissions(node)} (0${modeOctal})`],
        ["Inode", String(node.inode ?? 0)],
        ["Modified", new Date(node.updatedAt || Date.now()).toLocaleString()],
      ];
      rows.forEach(([k, v]) => {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        dl.append(dt, dd);
      });

      modalCard.append(header, dl);
      modalOverlay.hidden = false;
    }

    function showContextMenu(clientX, clientY, items) {
      contextMenu.textContent = "";
      items.forEach((item) => {
        if (item === "sep") {
          const hr = document.createElement("hr");
          hr.className = "fm-ctx-sep";
          contextMenu.appendChild(hr);
          return;
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `fm-ctx-item ${item.danger ? "danger" : ""}`.trim();
        btn.disabled = Boolean(item.disabled);

        const labelSpan = document.createElement("span");
        labelSpan.textContent = item.label;
        btn.appendChild(labelSpan);

        if (item.shortcut) {
          const hint = document.createElement("span");
          hint.className = "fm-ctx-shortcut";
          hint.textContent = item.shortcut;
          btn.appendChild(hint);
        }

        if (!item.disabled) {
          btn.addEventListener("click", (event) => {
            event.stopPropagation();
            hideContextMenu();
            item.action();
          });
        }
        contextMenu.appendChild(btn);
      });

      const wrapRect = entriesWrap.getBoundingClientRect();
      contextMenu.hidden = false;
      const menuW = 240;
      const menuH = Math.min(wrapRect.height - 8, items.length * 30 + 18);
      const x = Math.min(Math.max(4, clientX - wrapRect.left), Math.max(4, wrapRect.width - menuW));
      const y = Math.min(Math.max(4, clientY - wrapRect.top), Math.max(4, wrapRect.height - menuH));
      contextMenu.style.left = `${x}px`;
      contextMenu.style.top = `${y}px`;
    }

    function isTrashView() {
      return currentPath === fs.TRASH_FILES_DIR;
    }

    function openNode(node) {
      if (node.type === "dir") {
        navigateTo(node.path);
        return;
      }
      if (isImageNode(node)) {
        if (onOpenImage) onOpenImage(node.path);
        return;
      }
      const isBinary =
        typeof node.content === "string" && node.content.startsWith("#!ubuntu-web-bin\n");
      if (isBinary) {
        setStatus(`Compiled executable “${node.name}” — run ./${node.name} in Terminal.`);
        if (onOpenTerminal) onOpenTerminal(fs.path.dirname(node.path));
        return;
      }
      if (onOpenFile) onOpenFile(node.path);
    }

    function promptNewFolder() {
      openNameDialog({
        title: "New Folder",
        label: "Folder Name",
        actionLabel: "Create",
        onSubmit: async (name) => {
          const created = await fs.mkdir(fs.path.join(currentPath, name), { cwd: "/" });
          selectedName = created.name;
          setStatus(`Created folder “${created.name}”.`);
          render();
        },
      });
    }

    function promptNewFile() {
      openNameDialog({
        title: "New File",
        label: "File Name",
        actionLabel: "Create",
        placeholder: "e.g. main.c, notes.txt",
        onSubmit: async (name) => {
          if (name.includes("/")) {
            throw new fs.FSError("EINVAL", "File name cannot contain '/'.");
          }
          const targetPath = fs.path.join(currentPath, name);
          if (fs.exists(targetPath, "/")) {
            throw new fs.FSError("EEXIST", `‘${name}’ already exists.`);
          }
          const created = await fs.writeFile(targetPath, "", "/");
          selectedName = created.name;
          setStatus(`Created file “${created.name}”.`);
          render();
          if (onOpenFile) onOpenFile(created.path);
        },
      });
    }

    function promptRename(node) {
      openNameDialog({
        title: "Rename",
        label: node.type === "dir" ? "Folder Name" : "File Name",
        actionLabel: "Rename",
        initialValue: node.name,
        onSubmit: async (nextName) => {
          const renamed = await fs.rename(node.path, nextName, "/");
          selectedName = renamed.name;
          setStatus(`Renamed to “${renamed.name}”.`);
          render();
        },
      });
    }

    async function pasteInto(targetDir) {
      if (!clipboard) return;
      try {
        if (!fs.exists(clipboard.path, "/")) {
          clipboard = null;
          setStatus("Clipboard item no longer exists.", true);
          return;
        }
        if (clipboard.mode === "cut") {
          await fs.move(clipboard.path, targetDir, "/");
          setStatus(`Moved “${clipboard.name}” to ${fs.path.formatPrompt(targetDir)}.`);
          clipboard = null;
        } else {
          let destPath = fs.path.join(targetDir, clipboard.name);
          if (fs.exists(destPath, "/")) {
            const dot = clipboard.name.lastIndexOf(".");
            let c = 2;
            while (fs.exists(destPath, "/")) {
              const alt =
                dot > 0
                  ? `${clipboard.name.slice(0, dot)} (copy ${c})${clipboard.name.slice(dot)}`
                  : `${clipboard.name} (copy ${c})`;
              destPath = fs.path.join(targetDir, alt);
              c += 1;
            }
          }
          await fs.copy(clipboard.path, destPath, { cwd: "/", recursive: clipboard.type === "dir" });
          setStatus(`Copied “${clipboard.name}” to ${fs.path.formatPrompt(targetDir)}.`);
        }
        render();
      } catch (err) {
        setStatus(err.message || "Paste failed.", true);
      }
    }

    async function deleteSelected() {
      if (!selectedName) return;
      const targetPath = fs.path.join(currentPath, selectedName);
      try {
        if (isTrashView()) {
          const confirmed = window.confirm(
            `Permanently delete “${selectedName}”? This cannot be undone.`
          );
          if (!confirmed) return;
          await fs.deleteFromTrash(selectedName);
          setStatus(`Permanently deleted “${selectedName}”.`);
        } else {
          const itemName = selectedName;
          const trashName = await fs.moveToTrash(targetPath, "/");
          showTrashUndoToast(itemName, trashName);
        }
        selectedName = null;
        render();
      } catch (err) {
        setStatus(err.message || "Could not delete item.", true);
      }
    }

    async function restoreSelected() {
      if (!selectedName || !isTrashView()) return;
      try {
        const restoredTo = await fs.restoreFromTrash(selectedName);
        setStatus(`Restored “${selectedName}” to ${fs.path.formatPrompt(restoredTo)}.`);
        selectedName = null;
        render();
      } catch (err) {
        setStatus(err.message || "Could not restore item.", true);
      }
    }

    async function emptyAllTrash() {
      const count = fs.getTrashCount();
      if (count === 0) return;
      const ok = window.confirm(`Permanently delete all ${count} item${count === 1 ? "" : "s"} in Trash?`);
      if (!ok) return;
      await fs.emptyTrash();
      selectedName = null;
      setStatus("Trash emptied.");
      render();
    }

    function getStorageLabel() {
      return fs.getStorageMode() === "indexeddb" ? "IndexedDB" : "In-memory";
    }

    function updateStatus(visibleCount) {
      if (statusOverride) {
        statusBar.textContent = statusOverride.text;
        statusBar.classList.toggle("error", statusOverride.isError);
        return;
      }
      statusBar.classList.remove("error");
      if (selectedName) {
        const targetPath = fs.path.join(currentPath, selectedName);
        if (fs.exists(targetPath, "/")) {
          const node = fs.stat(targetPath, "/");
          const meta =
            node.type === "dir" ? "Folder" : `File · ${fs.formatSize(node.size || 0)}`;
          statusBar.textContent = `“${node.name}” selected (${meta}) · ${getStorageLabel()}`;
          return;
        }
      }
      statusBar.textContent = `${visibleCount} item${visibleCount === 1 ? "" : "s"} · ${getStorageLabel()}`;
    }

    function renderBreadcrumbs() {
      breadcrumbs.textContent = "";
      if (isTrashView()) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "fm-crumb active";
        btn.textContent = "Trash";
        breadcrumbs.appendChild(btn);
        return;
      }
      const segments = [];
      const paths = [];

      if (currentPath === fs.HOME_PATH || currentPath.startsWith(`${fs.HOME_PATH}/`)) {
        segments.push("Home");
        paths.push(fs.HOME_PATH);
        const suffix = currentPath.slice(fs.HOME_PATH.length).split("/").filter(Boolean);
        let running = fs.HOME_PATH;
        for (const seg of suffix) {
          running = fs.path.join(running, seg);
          segments.push(seg);
          paths.push(running);
        }
      } else {
        segments.push("/");
        paths.push("/");
        const parts = currentPath.split("/").filter(Boolean);
        let running = "";
        for (const seg of parts) {
          running = `${running}/${seg}`;
          segments.push(seg);
          paths.push(running);
        }
      }

      segments.forEach((label, idx) => {
        if (idx > 0 && !(idx === 1 && segments[0] === "/")) {
          const sep = document.createElement("span");
          sep.className = "fm-crumb-sep";
          sep.textContent = "/";
          breadcrumbs.appendChild(sep);
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `fm-crumb ${idx === segments.length - 1 ? "active" : ""}`.trim();
        btn.textContent = label;
        const targetPath = paths[idx];
        btn.addEventListener("click", () => navigateTo(targetPath));
        breadcrumbs.appendChild(btn);
      });
    }

    function render() {
      if (!fs.exists(currentPath, "/")) {
        currentPath = fs.HOME_PATH;
        selectedName = null;
      }

      const inTrash = isTrashView();
      const trashCount = fs.getTrashCount();

      backBtn.disabled = backStack.length === 0;
      forwardBtn.disabled = forwardStack.length === 0;
      infoBtn.disabled = !selectedName;
      hiddenBtn.classList.toggle("active-toggle", showHidden);
      newFolderBtn.hidden = inTrash;
      newFileBtn.hidden = inTrash;
      restoreBtn.hidden = !inTrash;
      restoreBtn.disabled = !selectedName;
      emptyTrashBtn.hidden = !inTrash;
      emptyTrashBtn.disabled = trashCount === 0;

      sidebarButtons.forEach(({ btn, item, icon }) => {
        btn.classList.toggle("active", item.path === currentPath);
        if (item.isTrash) {
          icon.src = trashCount > 0 ? `${YARU_DIR}/trash-full.png` : `${YARU_DIR}/trash.png`;
        }
      });

      renderBreadcrumbs();
      entries.className = `fm-entries ${viewMode}`;
      viewToggleBtn.textContent = viewMode === "grid" ? "List" : "Grid";
      entries.textContent = "";

      let items = [];
      try {
        items = fs.listDir(currentPath, "/");
      } catch (err) {
        setStatus(err.message || "Could not read directory.", true);
        return;
      }

      if (selectedName && !items.some((item) => item.name === selectedName)) {
        selectedName = null;
        infoBtn.disabled = true;
      }

      const query = searchQuery.trim().toLowerCase();
      const visible = items.filter(
        (item) =>
          (showHidden || !item.name.startsWith(".")) &&
          (!query || item.name.toLowerCase().includes(query))
      );

      if (visible.length === 0) {
        const empty = document.createElement("div");
        empty.className = "fm-empty";
        empty.textContent = inTrash
          ? "Trash is empty."
          : query
          ? "No matching files."
          : "Folder is empty.";
        entries.appendChild(empty);
      } else {
        visible.forEach((node) => {
          const isCut = clipboard && clipboard.mode === "cut" && clipboard.path === node.path;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `fm-entry ${selectedName === node.name ? "selected" : ""} ${isCut ? "cut-pending" : ""}`.trim();

          const icon = createIconImg(getNodeIconPath(node), isImageNode(node) ? "fm-entry-icon fm-thumb" : "fm-entry-icon");
          const nameSpan = document.createElement("span");
          nameSpan.className = "fm-entry-name";
          nameSpan.textContent = node.name;

          btn.append(icon, nameSpan);

          if (viewMode === "list") {
            const meta = document.createElement("span");
            meta.className = "fm-entry-meta";
            meta.textContent = node.type === "dir" ? "Folder" : fs.formatSize(node.size || 0);
            btn.appendChild(meta);
          }

          btn.addEventListener("click", (event) => {
            event.stopPropagation();
            hideContextMenu();
            clearStatusOverride();
            selectedName = node.name;
            render();
          });

          btn.addEventListener("dblclick", (event) => {
            event.stopPropagation();
            hideContextMenu();
            clearStatusOverride();
            if (inTrash) openProperties(node);
            else openNode(node);
          });

          btn.addEventListener("contextmenu", (event) => {
            event.preventDefault();
            event.stopPropagation();
            selectedName = node.name;
            render();

            if (inTrash) {
              showContextMenu(event.clientX, event.clientY, [
                { label: "Restore from Trash", action: restoreSelected },
                { label: "Delete Permanently", danger: true, action: deleteSelected },
                "sep",
                { label: "Properties", shortcut: "Alt+Return", action: () => openProperties(node) },
              ]);
              return;
            }

            const menuItems = [
              { label: "Open", shortcut: "›", action: () => openNode(node) },
              "sep",
              {
                label: "Cut",
                shortcut: "Ctrl+X",
                action: () => {
                  clipboard = { mode: "cut", path: node.path, name: node.name, type: node.type };
                  setStatus(`Cut “${node.name}” — press Ctrl+V or Paste to move.`);
                  render();
                },
              },
              {
                label: "Copy",
                shortcut: "Ctrl+C",
                action: () => {
                  clipboard = { mode: "copy", path: node.path, name: node.name, type: node.type };
                  setStatus(`Copied “${node.name}”.`);
                },
              },
              {
                label: "Move to…",
                action: () =>
                  openDestinationPicker({
                    title: `Move “${node.name}”`,
                    actionLabel: "Move",
                    onPick: async (dest) => {
                      await fs.move(node.path, dest, "/");
                      setStatus(`Moved “${node.name}” to ${fs.path.formatPrompt(dest)}.`);
                      render();
                    },
                  }),
              },
              {
                label: "Copy to…",
                action: () =>
                  openDestinationPicker({
                    title: `Copy “${node.name}”`,
                    actionLabel: "Copy",
                    onPick: async (dest) => {
                      await fs.copy(node.path, dest, { cwd: "/", recursive: node.type === "dir" });
                      setStatus(`Copied “${node.name}” to ${fs.path.formatPrompt(dest)}.`);
                      render();
                    },
                  }),
              },
              "sep",
              { label: "Rename…", shortcut: "F2", action: () => promptRename(node) },
              {
                label: "Paste Into Folder",
                disabled: !(clipboard && node.type === "dir"),
                action: () => pasteInto(node.path),
              },
              { label: "Move to Trash", shortcut: "Delete", danger: true, action: deleteSelected },
              "sep",
              {
                label: "Open in Terminal",
                action: () => {
                  if (onOpenTerminal) onOpenTerminal(node.type === "dir" ? node.path : currentPath);
                },
              },
              "sep",
              { label: "Properties", shortcut: "Alt+Return", action: () => openProperties(node) },
            ];

            showContextMenu(event.clientX, event.clientY, menuItems);
          });

          entries.appendChild(btn);
        });
      }

      updateStatus(visible.length);
    }

    function navigateTo(nextPath, pushHistory = true) {
      if (nextPath === currentPath) return;
      if (!fs.exists(nextPath, "/")) {
        setStatus(`Folder not found: ${nextPath}`, true);
        return;
      }
      if (pushHistory) {
        backStack.push(currentPath);
        forwardStack.length = 0;
      }
      currentPath = nextPath;
      selectedName = null;
      hideContextMenu();
      clearStatusOverride();
      render();
    }

    backBtn.addEventListener("click", () => {
      if (backStack.length === 0) return;
      forwardStack.push(currentPath);
      navigateTo(backStack.pop(), false);
    });

    forwardBtn.addEventListener("click", () => {
      if (forwardStack.length === 0) return;
      backStack.push(currentPath);
      navigateTo(forwardStack.pop(), false);
    });

    searchInput.addEventListener("input", () => {
      searchQuery = searchInput.value;
      clearStatusOverride();
      render();
    });

    viewToggleBtn.addEventListener("click", () => {
      viewMode = viewMode === "grid" ? "list" : "grid";
      render();
    });

    hiddenBtn.addEventListener("click", () => {
      showHidden = !showHidden;
      render();
    });

    infoBtn.addEventListener("click", () => {
      if (!selectedName) return;
      const targetPath = fs.path.join(currentPath, selectedName);
      if (fs.exists(targetPath, "/")) openProperties(fs.stat(targetPath, "/"));
    });

    newFolderBtn.addEventListener("click", promptNewFolder);
    newFileBtn.addEventListener("click", promptNewFile);
    restoreBtn.addEventListener("click", restoreSelected);
    emptyTrashBtn.addEventListener("click", emptyAllTrash);

    entries.addEventListener("click", () => {
      hideContextMenu();
      selectedName = null;
      clearStatusOverride();
      render();
    });

    entries.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (isTrashView()) {
        showContextMenu(event.clientX, event.clientY, [
          { label: "Empty Trash", danger: true, disabled: fs.getTrashCount() === 0, action: emptyAllTrash },
        ]);
        return;
      }
      showContextMenu(event.clientX, event.clientY, [
        { label: "New Folder…", action: promptNewFolder },
        { label: "New File…", action: promptNewFile },
        "sep",
        { label: "Paste", shortcut: "Ctrl+V", disabled: !clipboard, action: () => pasteInto(currentPath) },
        "sep",
        {
          label: "Open in Terminal",
          action: () => {
            if (onOpenTerminal) onOpenTerminal(currentPath);
          },
        },
        {
          label: showHidden ? "Hide Hidden Files" : "Show Hidden Files",
          shortcut: "Ctrl+H",
          action: () => {
            showHidden = !showHidden;
            render();
          },
        },
      ]);
    });

    app.addEventListener("keydown", (event) => {
      if (event.target === searchInput || !modalOverlay.hidden) return;
      const key = event.key.toLowerCase();

      if (event.ctrlKey && key === "h") {
        event.preventDefault();
        showHidden = !showHidden;
        render();
      } else if (event.ctrlKey && key === "x" && selectedName && !isTrashView()) {
        event.preventDefault();
        const node = fs.stat(fs.path.join(currentPath, selectedName), "/");
        clipboard = { mode: "cut", path: node.path, name: node.name, type: node.type };
        setStatus(`Cut “${node.name}”.`);
        render();
      } else if (event.ctrlKey && key === "c" && selectedName && !isTrashView()) {
        event.preventDefault();
        const node = fs.stat(fs.path.join(currentPath, selectedName), "/");
        clipboard = { mode: "copy", path: node.path, name: node.name, type: node.type };
        setStatus(`Copied “${node.name}”.`);
      } else if (event.ctrlKey && key === "v" && clipboard && !isTrashView()) {
        event.preventDefault();
        pasteInto(currentPath);
      } else if (event.altKey && event.key === "Enter" && selectedName) {
        event.preventDefault();
        const p = fs.path.join(currentPath, selectedName);
        if (fs.exists(p, "/")) openProperties(fs.stat(p, "/"));
      } else if (event.key === "Enter" && selectedName) {
        const p = fs.path.join(currentPath, selectedName);
        if (fs.exists(p, "/")) openNode(fs.stat(p, "/"));
      } else if (event.key === "Backspace" && backStack.length > 0) {
        event.preventDefault();
        forwardStack.push(currentPath);
        navigateTo(backStack.pop(), false);
      } else if (event.key === "F2" && selectedName && !isTrashView()) {
        event.preventDefault();
        const node = fs.stat(fs.path.join(currentPath, selectedName), "/");
        promptRename(node);
      } else if (event.key === "Delete" && selectedName) {
        event.preventDefault();
        deleteSelected();
      } else if (event.key === "Escape") {
        hideContextMenu();
        closeModal();
      }
    });

    const unsubscribe = fs.onChange(() => render());
    app._onWindowClose = () => {
      hideUndoToast();
      unsubscribe();
    };
    app._filesApi = { navigateTo };

    render();
    return app;
  }

  window.UbuntuApps = window.UbuntuApps || {};
  window.UbuntuApps.createFilesApp = createFilesApp;
})();
