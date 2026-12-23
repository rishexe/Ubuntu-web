// Ubuntu Web Desktop — GNOME Text Editor Window (opens when double-clicking files in Files)
// Connected directly to the shared IndexedDB filesystem (window.UbuntuFS).

(function () {
  function detectBadge(filename) {
    const lower = filename.toLowerCase();
    if (lower.endsWith(".c") || lower.endsWith(".h")) return "C";
    if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".hpp")) return "C++";
    if (lower.endsWith(".sh")) return "Bash";
    if (lower.endsWith(".md")) return "Markdown";
    if (lower.endsWith(".js")) return "JavaScript";
    if (lower.endsWith(".json")) return "JSON";
    return "Plain Text";
  }

  /**
   * Creates a GNOME Text Editor view for a specific file path.
   * @param {{
   *   fs: ReturnType<typeof window.UbuntuFS.createFilesystem>,
   *   filePath: string,
   *   onDirtyChange?: (dirty: boolean) => void,
   *   onOpenTerminal?: (dirPath: string) => void
   * }} options
   */
  function createTextEditorApp({ fs, filePath, onDirtyChange, onOpenTerminal }) {
    const fileName = fs.path.basename(filePath);
    const parentDir = fs.path.dirname(filePath);
    let savedContent = "";
    try {
      savedContent = fs.readFile(filePath, "/");
    } catch {
      savedContent = "";
    }
    let dirty = false;

    const app = document.createElement("div");
    app.className = "text-editor-app";

    // Header toolbar
    const toolbar = document.createElement("div");
    toolbar.className = "te-toolbar";

    const pathLabel = document.createElement("span");
    pathLabel.className = "te-path";
    pathLabel.textContent = fs.path.formatPrompt(filePath);
    pathLabel.title = filePath;

    const actions = document.createElement("div");
    actions.className = "te-actions";

    const badge = document.createElement("span");
    badge.className = "te-badge";
    badge.textContent = detectBadge(fileName);

    const openTermBtn = document.createElement("button");
    openTermBtn.type = "button";
    openTermBtn.className = "fm-tool-btn fm-action-btn";
    openTermBtn.textContent = "Terminal";
    openTermBtn.title = "Open Terminal";
    openTermBtn.addEventListener("click", () => {
      if (onOpenTerminal) onOpenTerminal(parentDir);
    });

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "fm-tool-btn fm-save-btn";
    saveBtn.textContent = "Save";
    saveBtn.title = "Save (Ctrl+S)";

    actions.append(badge, openTermBtn, saveBtn);
    toolbar.append(pathLabel, actions);

    // Editor textarea
    const textarea = document.createElement("textarea");
    textarea.className = "te-textarea";
    textarea.value = savedContent;
    textarea.spellcheck = false;
    textarea.setAttribute("aria-label", `Editing ${fileName}`);

    // Bottom status bar
    const statusBar = document.createElement("div");
    statusBar.className = "te-statusbar";

    const statusLeft = document.createElement("span");
    const statusRight = document.createElement("span");
    statusBar.append(statusLeft, statusRight);

    app.append(toolbar, textarea, statusBar);

    function setDirty(nextDirty) {
      if (dirty === nextDirty) return;
      dirty = nextDirty;
      if (onDirtyChange) onDirtyChange(dirty);
    }

    function updateStatus(message, isError = false) {
      const lines = textarea.value.split("\n").length;
      const chars = textarea.value.length;
      statusLeft.textContent = message || (dirty ? "Unsaved changes (Ctrl+S to save)" : "Saved");
      statusLeft.classList.toggle("error", isError);
      statusRight.textContent = `Lines: ${lines}  ·  Chars: ${chars}  ·  UTF-8`;
    }

    async function saveFile() {
      try {
        await fs.writeFile(filePath, textarea.value, "/");
        savedContent = textarea.value;
        setDirty(false);
        updateStatus(`Saved ${fileName}`);
      } catch (err) {
        updateStatus(err.message || "Failed to save file.", true);
      }
    }

    textarea.addEventListener("input", () => {
      setDirty(textarea.value !== savedContent);
      updateStatus();
    });

    textarea.addEventListener("keydown", (event) => {
      if (event.ctrlKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveFile();
        return;
      }
      // Insert 4 spaces on Tab inside code/script files
      if (event.key === "Tab") {
        event.preventDefault();
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        textarea.value = `${textarea.value.slice(0, start)}    ${textarea.value.slice(end)}`;
        textarea.selectionStart = textarea.selectionEnd = start + 4;
        setDirty(textarea.value !== savedContent);
        updateStatus();
      }
    });

    saveBtn.addEventListener("click", saveFile);

    updateStatus();
    requestAnimationFrame(() => textarea.focus());

    return app;
  }

  window.UbuntuApps = window.UbuntuApps || {};
  window.UbuntuApps.createTextEditorApp = createTextEditorApp;
})();
