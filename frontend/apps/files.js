// Ubuntu Web Desktop — File Manager Interface (Milestone 4: M4.4, M4.5, M4.7)
// Connected to the shared IndexedDB-backed filesystem (window.UbuntuFS).

(function () {
  const SIDEBAR_ITEMS = [
    { label: "Home", path: "/home/ubuntu" },
    { label: "Desktop", path: "/home/ubuntu/Desktop" },
    { label: "Documents", path: "/home/ubuntu/Documents" },
    { label: "Downloads", path: "/home/ubuntu/Downloads" },
    { label: "Pictures", path: "/home/ubuntu/Pictures" },
    { label: "Syscalls Lab", path: "/home/ubuntu/Documents/syscalls" },
    { label: "File System (/)", path: "/" },
  ];

  function createItemIcon(type) {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 48 48");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("fm-entry-icon");

    if (type === "dir") {
      const back = document.createElementNS(svgNS, "path");
      back.setAttribute(
        "d",
        "M6 12a4 4 0 0 1 4-4h10l4 4h14a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V12z"
      );
      back.setAttribute("fill", "#e95420");
      const front = document.createElementNS(svgNS, "path");
      front.setAttribute(
        "d",
        "M6 18a4 4 0 0 1 4-4h28a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V18z"
      );
      front.setAttribute("fill", "#9b9ca3");
      svg.append(back, front);
    } else {
      const doc = document.createElementNS(svgNS, "path");
      doc.setAttribute(
        "d",
        "M12 6h16l10 10v24a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z"
      );
      doc.setAttribute("fill", "#e4e4e8");
      doc.setAttribute("stroke", "#9b9ca3");
      doc.setAttribute("stroke-width", "1.6");
      const fold = document.createElementNS(svgNS, "path");
      fold.setAttribute("d", "M28 6v8a2 2 0 0 0 2 2h8");
      fold.setAttribute("fill", "#c7c8ce");
      const l1 = document.createElementNS(svgNS, "path");
      l1.setAttribute("d", "M16 24h16M16 30h16M16 36h10");
      l1.setAttribute("stroke", "#6e6f76");
      l1.setAttribute("stroke-width", "2");
      l1.setAttribute("stroke-linecap", "round");
      svg.append(doc, fold, l1);
    }

    return svg;
  }

  /**
   * Builds the Files (Nautilus-style) app connected to the shared filesystem.
   * @param {{ fs: ReturnType<typeof window.UbuntuFS.createFilesystem> }} options
   */
  function createFilesApp({ fs }) {
    let currentPath = fs.HOME_PATH;
    const backStack = [];
    const forwardStack = [];
    let selectedName = null;
    let openFilePath = null;
    let viewMode = "grid"; // "grid" | "list"
    let showHidden = false;
    let searchQuery = "";
    let statusOverride = null; // { text: string, isError: boolean } | null

    const app = document.createElement("div");
    app.className = "files-app";

    // Sidebar
    const sidebar = document.createElement("aside");
    sidebar.className = "fm-sidebar";
    sidebar.setAttribute("aria-label", "File locations");

    const sidebarButtons = SIDEBAR_ITEMS.map((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fm-sidebar-item";
      btn.textContent = item.label;
      btn.dataset.path = item.path;
      btn.addEventListener("click", () => navigateTo(item.path));
      sidebar.appendChild(btn);
      return btn;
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
    backBtn.title = "Back";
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
    newFolderBtn.title = "Create folder";

    const newFileBtn = document.createElement("button");
    newFileBtn.type = "button";
    newFileBtn.className = "fm-tool-btn fm-action-btn";
    newFileBtn.textContent = "+ File";
    newFileBtn.title = "Create file";

    const renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.className = "fm-tool-btn fm-action-btn";
    renameBtn.textContent = "Rename";
    renameBtn.title = "Rename selected item";

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "fm-tool-btn fm-action-btn fm-danger-btn";
    deleteBtn.textContent = "Delete";
    deleteBtn.title = "Delete selected item";

    const infoBtn = document.createElement("button");
    infoBtn.type = "button";
    infoBtn.className = "fm-tool-btn fm-action-btn";
    infoBtn.textContent = "Info";
    infoBtn.title = "View properties & permissions";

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
      renameBtn,
      deleteBtn,
      infoBtn,
      hiddenBtn,
      viewToggleBtn
    );

    // Entries area + editable file preview pane
    const entriesWrap = document.createElement("div");
    entriesWrap.className = "fm-entries-wrap";

    const entries = document.createElement("div");
    entries.className = "fm-entries grid";

    const previewPane = document.createElement("div");
    previewPane.className = "fm-preview";
    previewPane.hidden = true;

    const previewHeader = document.createElement("div");
    previewHeader.className = "fm-preview-header";

    const previewTitle = document.createElement("strong");
    previewTitle.className = "fm-preview-title";

    const previewActions = document.createElement("div");
    previewActions.className = "fm-preview-actions";

    const saveFileBtn = document.createElement("button");
    saveFileBtn.type = "button";
    saveFileBtn.className = "fm-tool-btn fm-save-btn";
    saveFileBtn.textContent = "Save";

    const previewCloseBtn = document.createElement("button");
    previewCloseBtn.type = "button";
    previewCloseBtn.className = "fm-tool-btn";
    previewCloseBtn.textContent = "×";
    previewCloseBtn.setAttribute("aria-label", "Close preview");

    previewActions.append(saveFileBtn, previewCloseBtn);
    previewHeader.append(previewTitle, previewActions);

    const previewEditor = document.createElement("textarea");
    previewEditor.className = "fm-preview-editor";
    previewEditor.spellcheck = false;
    previewEditor.setAttribute("aria-label", "File contents");

    const propsBox = document.createElement("dl");
    propsBox.className = "fm-props";
    propsBox.hidden = true;

    previewPane.append(previewHeader, previewEditor, propsBox);
    entriesWrap.append(entries, previewPane);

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

    function openPreview(node) {
      openFilePath = node.path;
      previewTitle.textContent = node.name;
      previewEditor.hidden = false;
      saveFileBtn.hidden = false;
      propsBox.hidden = true;
      previewEditor.value = fs.readFile(node.path, "/");
      previewPane.hidden = false;
    }

    function openProperties(node) {
      openFilePath = null;
      previewTitle.textContent = `${node.name} — Properties`;
      previewEditor.hidden = true;
      saveFileBtn.hidden = true;
      propsBox.hidden = false;
      propsBox.textContent = "";

      const modeOctal = (node.mode ?? (node.type === "dir" ? 0o755 : 0o644)).toString(8).padStart(3, "0");
      const rows = [
        ["Name", node.name],
        ["Path", node.path],
        ["Type", node.type === "dir" ? "Directory" : "File"],
        ["Size", node.type === "dir" ? "4096 B" : fs.formatSize(node.size || 0)],
        ["Permissions", `${fs.formatPermissions(node)} (0${modeOctal})`],
        ["Inode", String(node.inode ?? 0)],
        ["Modified", new Date(node.updatedAt || Date.now()).toLocaleString()],
      ];

      rows.forEach(([k, v]) => {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        propsBox.append(dt, dd);
      });
      previewPane.hidden = false;
    }

    function closePreview() {
      openFilePath = null;
      previewPane.hidden = true;
    }

    previewCloseBtn.addEventListener("click", closePreview);

    saveFileBtn.addEventListener("click", async () => {
      if (!openFilePath) return;
      try {
        await fs.writeFile(openFilePath, previewEditor.value, "/");
        setStatus(`Saved ${fs.path.basename(openFilePath)}`);
      } catch (err) {
        setStatus(err.message || "Failed to save file.", true);
      }
    });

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
            node.type === "dir" ? "Folder" : `File · ${fs.formatSize(node.size)}`;
          statusBar.textContent = `${node.name} — ${meta} · ${getStorageLabel()}`;
          return;
        }
      }
      statusBar.textContent = `${visibleCount} item${visibleCount === 1 ? "" : "s"} · ${getStorageLabel()}`;
    }

    function renderBreadcrumbs() {
      breadcrumbs.textContent = "";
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

      backBtn.disabled = backStack.length === 0;
      forwardBtn.disabled = forwardStack.length === 0;
      renameBtn.disabled = !selectedName;
      deleteBtn.disabled = !selectedName;

      sidebarButtons.forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.path === currentPath);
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
        renameBtn.disabled = true;
        deleteBtn.disabled = true;
      }

      const query = searchQuery.trim().toLowerCase();
      const visible = items.filter(
        (item) =>
          (showHidden || !item.name.startsWith(".")) &&
          (!query || item.name.toLowerCase().includes(query))
      );

      hiddenBtn.classList.toggle("active-toggle", showHidden);
      infoBtn.disabled = !selectedName;

      if (visible.length === 0) {
        const empty = document.createElement("div");
        empty.className = "fm-empty";
        empty.textContent = query ? "No matching files." : "This folder is empty.";
        entries.appendChild(empty);
      } else {
        visible.forEach((node) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `fm-entry ${selectedName === node.name ? "selected" : ""}`.trim();

          const nameSpan = document.createElement("span");
          nameSpan.className = "fm-entry-name";
          nameSpan.textContent = node.name;

          btn.append(createItemIcon(node.type), nameSpan);

          if (viewMode === "list") {
            const meta = document.createElement("span");
            meta.className = "fm-entry-meta";
            meta.textContent =
              node.type === "dir" ? "Folder" : fs.formatSize(node.size);
            btn.appendChild(meta);
          }

          btn.addEventListener("click", (event) => {
            event.stopPropagation();
            clearStatusOverride();
            selectedName = node.name;
            render();
          });

          btn.addEventListener("dblclick", (event) => {
            event.stopPropagation();
            clearStatusOverride();
            if (node.type === "dir") {
              navigateTo(node.path);
            } else {
              openPreview(node);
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
      clearStatusOverride();
      closePreview();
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
      if (fs.exists(targetPath, "/")) {
        openProperties(fs.stat(targetPath, "/"));
      }
    });

    app.addEventListener("keydown", (event) => {
      if (event.ctrlKey && event.key.toLowerCase() === "h") {
        event.preventDefault();
        showHidden = !showHidden;
        render();
      }
    });

    newFolderBtn.addEventListener("click", async () => {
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
    });

    newFileBtn.addEventListener("click", async () => {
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
        openPreview(created);
        render();
      } catch (err) {
        setStatus(err.message || "Could not create file.", true);
      }
    });

    renameBtn.addEventListener("click", async () => {
      if (!selectedName) return;
      const requested = window.prompt(`Rename "${selectedName}" to:`, selectedName);
      if (requested === null || requested.trim() === selectedName) return;

      const oldPath = fs.path.join(currentPath, selectedName);
      try {
        const renamed = await fs.rename(oldPath, requested, "/");
        selectedName = renamed.name;
        if (openFilePath === oldPath) {
          openFilePath = renamed.path;
          previewTitle.textContent = renamed.name;
        }
        setStatus(`Renamed to "${renamed.name}".`);
        render();
      } catch (err) {
        setStatus(err.message || "Could not rename item.", true);
      }
    });

    deleteBtn.addEventListener("click", async () => {
      if (!selectedName) return;
      const targetPath = fs.path.join(currentPath, selectedName);
      try {
        const node = fs.stat(targetPath, "/");
        const isDir = node.type === "dir";
        const confirmed = window.confirm(
          isDir
            ? `Delete folder "${node.name}" and everything inside it?`
            : `Delete file "${node.name}"?`
        );
        if (!confirmed) return;

        await fs.remove(targetPath, { cwd: "/", recursive: isDir });
        if (openFilePath && (openFilePath === targetPath || openFilePath.startsWith(`${targetPath}/`))) {
          closePreview();
        }
        selectedName = null;
        setStatus(`Deleted "${node.name}".`);
        render();
      } catch (err) {
        setStatus(err.message || "Could not delete item.", true);
      }
    });

    entries.addEventListener("click", () => {
      selectedName = null;
      clearStatusOverride();
      render();
    });

    // Live sync whenever Terminal or another action updates the shared filesystem
    const unsubscribe = fs.onChange(() => {
      if (openFilePath && !fs.exists(openFilePath, "/")) {
        closePreview();
      }
      render();
    });

    // Cleanup listener when the Files window closes
    app._onWindowClose = unsubscribe;

    render();
    return app;
  }

  window.UbuntuApps = window.UbuntuApps || {};
  window.UbuntuApps.createFilesApp = createFilesApp;
})();
