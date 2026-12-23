// Ubuntu Web Desktop — File Manager (GNOME Files / Nautilus style)
// Exact Ubuntu 24.04 Yaru icons, double-click opens files in floating Text Editor
// windows, right-click context menu, keyboard shortcuts, and centered Properties dialog.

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

  /**
   * Returns the official Ubuntu Yaru icon path for a file or folder node.
   */
  function getNodeIconPath(node) {
    if (node.type === "dir") {
      if (node.path === "/home/ubuntu") return `${YARU_DIR}/home.png`;
      if (node.path === "/home/ubuntu/Desktop") return `${YARU_DIR}/folder-desk.png`;
      if (node.path === "/home/ubuntu/Documents") return `${YARU_DIR}/folder-docs.png`;
      if (node.path === "/home/ubuntu/Downloads") return `${YARU_DIR}/folder-dl.png`;
      if (node.path === "/home/ubuntu/Pictures") return `${YARU_DIR}/folder-pics.png`;
      return `${YARU_DIR}/folder.png`;
    }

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
   * @param {{
   *   fs: ReturnType<typeof window.UbuntuFS.createFilesystem>,
   *   onOpenFile?: (filePath: string) => void,
   *   onOpenTerminal?: (dirPath: string) => void
   * }} options
   */
  function createFilesApp({ fs, onOpenFile, onOpenTerminal }) {
    let currentPath = fs.HOME_PATH;
    const backStack = [];
    const forwardStack = [];
    let selectedName = null;
    let viewMode = "grid"; // "grid" | "list"
    let showHidden = false;
    let searchQuery = "";
    let statusOverride = null;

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

    const infoBtn = document.createElement("button");
    infoBtn.type = "button";
    infoBtn.className = "fm-tool-btn fm-action-btn";
    infoBtn.textContent = "Properties";
    infoBtn.title = "Properties & permissions";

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

    // Entries area (full width — files open in real floating Text Editor windows!)
    const entriesWrap = document.createElement("div");
    entriesWrap.className = "fm-entries-wrap";

    const entries = document.createElement("div");
    entries.className = "fm-entries grid";

    // Right-click context menu (Ubuntu Nautilus style)
    const contextMenu = document.createElement("div");
    contextMenu.className = "fm-context-menu";
    contextMenu.hidden = true;

    // Centered Properties modal dialog
    const propsOverlay = document.createElement("div");
    propsOverlay.className = "fm-props-overlay";
    propsOverlay.hidden = true;

    const propsCard = document.createElement("div");
    propsCard.className = "fm-props-card";
    propsOverlay.appendChild(propsCard);

    entriesWrap.append(entries, contextMenu, propsOverlay);

    // Status bar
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

    function hideContextMenu() {
      contextMenu.hidden = true;
      contextMenu.textContent = "";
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
        btn.textContent = item.label;
        btn.addEventListener("click", (event) => {
          event.stopPropagation();
          hideContextMenu();
          item.action();
        });
        contextMenu.appendChild(btn);
      });

      const wrapRect = entriesWrap.getBoundingClientRect();
      contextMenu.hidden = false;
      const menuW = 190;
      const menuH = Math.max(120, items.length * 32);
      const x = Math.min(Math.max(4, clientX - wrapRect.left), Math.max(4, wrapRect.width - menuW));
      const y = Math.min(Math.max(4, clientY - wrapRect.top), Math.max(4, wrapRect.height - menuH));
      contextMenu.style.left = `${x}px`;
      contextMenu.style.top = `${y}px`;
    }

    function closeProperties() {
      propsOverlay.hidden = true;
      propsCard.textContent = "";
    }

    function openProperties(node) {
      propsCard.textContent = "";

      const header = document.createElement("div");
      header.className = "fm-props-header";
      const icon = createIconImg(getNodeIconPath(node), "fm-props-icon");
      const titleBox = document.createElement("div");
      const title = document.createElement("h3");
      title.textContent = node.name;
      const subtitle = document.createElement("span");
      subtitle.textContent = node.type === "dir" ? "Folder" : "Document / File";
      titleBox.append(title, subtitle);
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "fm-tool-btn";
      closeBtn.textContent = "×";
      closeBtn.setAttribute("aria-label", "Close properties");
      closeBtn.addEventListener("click", closeProperties);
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

      propsCard.append(header, dl);
      propsOverlay.hidden = false;
    }

    propsOverlay.addEventListener("click", (event) => {
      if (event.target === propsOverlay) closeProperties();
    });

    function openNode(node) {
      if (node.type === "dir") {
        navigateTo(node.path);
        return;
      }

      const isBinary =
        typeof node.content === "string" && node.content.startsWith("#!ubuntu-web-bin\n");
      if (isBinary) {
        setStatus(`Compiled executable "${node.name}" — run ./${node.name} in Terminal.`);
        if (onOpenTerminal) onOpenTerminal(fs.path.dirname(node.path));
        return;
      }

      if (onOpenFile) {
        onOpenFile(node.path);
      }
    }

    async function createNewFolder() {
      const requested = window.prompt("New folder name:", "New Folder");
      if (requested === null) return;
      try {
        const clean = requested.trim();
        const created = await fs.mkdir(fs.path.join(currentPath, clean), { cwd: "/" });
        selectedName = created.name;
        setStatus(`Created folder "${created.name}".`);
        render();
      } catch (err) {
        setStatus(err.message || "Could not create folder.", true);
      }
    }

    async function createNewFile() {
      const requested = window.prompt("New file name (e.g. main.c, notes.txt):", "untitled.txt");
      if (requested === null) return;
      try {
        const clean = requested.trim();
        if (!clean || clean.includes("/")) {
          throw new fs.FSError("EINVAL", "Enter a valid file name without '/'.");
        }
        const targetPath = fs.path.join(currentPath, clean);
        if (fs.exists(targetPath, "/")) {
          throw new fs.FSError("EEXIST", `'${clean}' already exists.`);
        }
        const created = await fs.writeFile(targetPath, "", "/");
        selectedName = created.name;
        setStatus(`Created file "${created.name}".`);
        render();
        if (onOpenFile) onOpenFile(created.path);
      } catch (err) {
        setStatus(err.message || "Could not create file.", true);
      }
    }

    async function renameSelected() {
      if (!selectedName) return;
      const requested = window.prompt(`Rename "${selectedName}" to:`, selectedName);
      if (requested === null || requested.trim() === selectedName) return;
      const oldPath = fs.path.join(currentPath, selectedName);
      try {
        const renamed = await fs.rename(oldPath, requested, "/");
        selectedName = renamed.name;
        setStatus(`Renamed to "${renamed.name}".`);
        render();
      } catch (err) {
        setStatus(err.message || "Could not rename item.", true);
      }
    }

    function isTrashView() {
      return currentPath === fs.TRASH_FILES_DIR;
    }

    async function deleteSelected() {
      if (!selectedName) return;
      const targetPath = fs.path.join(currentPath, selectedName);
      try {
        if (isTrashView()) {
          const confirmed = window.confirm(
            `Permanently delete "${selectedName}"? This cannot be undone.`
          );
          if (!confirmed) return;
          await fs.deleteFromTrash(selectedName);
          setStatus(`Permanently deleted "${selectedName}".`);
        } else {
          await fs.moveToTrash(targetPath, "/");
          setStatus(`Moved "${selectedName}" to Trash.`);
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
        setStatus(`Restored "${selectedName}" to ${fs.path.formatPrompt(restoredTo)}.`);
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
          statusBar.textContent = `"${node.name}" selected (${meta}) · Double-click to open · ${getStorageLabel()}`;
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
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `fm-entry ${selectedName === node.name ? "selected" : ""}`.trim();

          const icon = createIconImg(getNodeIconPath(node), "fm-entry-icon");
          const nameSpan = document.createElement("span");
          nameSpan.className = "fm-entry-name";
          nameSpan.textContent = node.name;

          btn.append(icon, nameSpan);

          if (viewMode === "list") {
            const meta = document.createElement("span");
            meta.className = "fm-entry-meta";
            meta.textContent =
              node.type === "dir" ? "Folder" : fs.formatSize(node.size || 0);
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
            if (inTrash) {
              openProperties(node);
            } else {
              openNode(node);
            }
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
                { label: "Properties", action: () => openProperties(node) },
              ]);
            } else {
              showContextMenu(event.clientX, event.clientY, [
                { label: node.type === "dir" ? "Open" : "Open with Text Editor", action: () => openNode(node) },
                "sep",
                { label: "Rename…", action: renameSelected },
                { label: "Move to Trash", danger: true, action: deleteSelected },
                "sep",
                { label: "Properties", action: () => openProperties(node) },
              ]);
            }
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

    newFolderBtn.addEventListener("click", createNewFolder);
    newFileBtn.addEventListener("click", createNewFile);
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
          { label: "Empty Trash", danger: true, action: emptyAllTrash },
        ]);
        return;
      }
      showContextMenu(event.clientX, event.clientY, [
        { label: "New Folder…", action: createNewFolder },
        { label: "New Document…", action: createNewFile },
        "sep",
        {
          label: "Open in Terminal",
          action: () => {
            if (onOpenTerminal) onOpenTerminal(currentPath);
          },
        },
        {
          label: showHidden ? "Hide Hidden Files" : "Show Hidden Files",
          action: () => {
            showHidden = !showHidden;
            render();
          },
        },
      ]);
    });

    app.addEventListener("keydown", (event) => {
      if (event.target === searchInput) return;
      if (event.ctrlKey && event.key.toLowerCase() === "h") {
        event.preventDefault();
        showHidden = !showHidden;
        render();
      } else if (event.key === "Enter" && selectedName) {
        const p = fs.path.join(currentPath, selectedName);
        if (fs.exists(p, "/")) openNode(fs.stat(p, "/"));
      } else if (event.key === "Backspace" && backStack.length > 0) {
        event.preventDefault();
        forwardStack.push(currentPath);
        navigateTo(backStack.pop(), false);
      } else if (event.key === "F2" && selectedName) {
        event.preventDefault();
        renameSelected();
      } else if (event.key === "Delete" && selectedName) {
        event.preventDefault();
        deleteSelected();
      } else if (event.key === "Escape") {
        hideContextMenu();
        closeProperties();
      }
    });

    const unsubscribe = fs.onChange(() => render());
    app._onWindowClose = unsubscribe;
    app._filesApi = { navigateTo };

    render();
    return app;
  }

  window.UbuntuApps = window.UbuntuApps || {};
  window.UbuntuApps.createFilesApp = createFilesApp;
})();
