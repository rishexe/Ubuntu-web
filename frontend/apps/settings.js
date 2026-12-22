// Ubuntu Web Desktop — Settings Interface (Milestone 3: M3.4)
// Syncs Light / Dark Style directly with the global desktop theme.

(function () {
  const NAV_ITEMS = [
    { id: "appearance", label: "Appearance" },
    { id: "about", label: "About" },
    { id: "shortcuts", label: "Shortcuts" },
  ];

  function createThemeCard(label, mode, getTheme, onSelect) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "settings-theme-card";
    card.dataset.themeOption = mode;

    const preview = document.createElement("div");
    preview.className = `theme-preview theme-preview-${mode}`;

    const miniWin = document.createElement("div");
    miniWin.className = "theme-preview-window";
    preview.appendChild(miniWin);

    const caption = document.createElement("span");
    caption.textContent = label;

    card.append(preview, caption);
    card.addEventListener("click", () => onSelect(mode));

    card.setAttribute("aria-pressed", String(getTheme() === mode));
    return card;
  }

  /**
   * Builds the Settings DOM element for mounting inside a window body.
   * @param {{ getTheme: () => string, setTheme: (theme: string) => void }} options
   */
  function createSettingsApp({ getTheme, setTheme, fs }) {
    let activeTab = "appearance";

    const app = document.createElement("div");
    app.className = "settings-app";

    const sidebar = document.createElement("aside");
    sidebar.className = "settings-sidebar";
    sidebar.setAttribute("aria-label", "Settings categories");

    const panel = document.createElement("div");
    panel.className = "settings-panel";

    const navButtons = NAV_ITEMS.map((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "settings-nav-item";
      btn.textContent = item.label;
      btn.dataset.tab = item.id;
      btn.addEventListener("click", () => {
        activeTab = item.id;
        render();
      });
      sidebar.appendChild(btn);
      return btn;
    });

    function renderAppearance() {
      const heading = document.createElement("h2");
      heading.textContent = "Appearance";

      const sectionTitle = document.createElement("h3");
      sectionTitle.className = "settings-section-title";
      sectionTitle.textContent = "Style";

      const desc = document.createElement("p");
      desc.className = "settings-desc";
      desc.textContent =
        "Switch between Light and Dark Style. Synced with the top-right Quick Settings menu.";

      const cardRow = document.createElement("div");
      cardRow.className = "settings-theme-grid";

      function handleThemePick(mode) {
        setTheme(mode);
        render();
      }

      cardRow.append(
        createThemeCard("Light", "light", getTheme, handleThemePick),
        createThemeCard("Dark", "dark", getTheme, handleThemePick)
      );

      panel.append(heading, sectionTitle, desc, cardRow);
    }

    function renderAbout() {
      const heading = document.createElement("h2");
      heading.textContent = "About";

      const list = document.createElement("dl");
      list.className = "settings-info-list";

      const storageLabel =
        fs && fs.getStorageMode() === "indexeddb"
          ? "IndexedDB (persistent)"
          : "In-memory fallback";

      const rows = [
        ["OS Name", "Ubuntu Web Desktop"],
        ["Base Look", "Ubuntu 24.04 LTS (Noble Numbat)"],
        ["Stack", "Vanilla HTML, CSS, JavaScript"],
        ["Filesystem", storageLabel],
        ["Terminal", "Pure JS shell (M5 Option C — pluggable)"],
        ["Compiler", "GCC 14.2 via Godbolt API (M7)"],
      ];

      rows.forEach(([key, val]) => {
        const dt = document.createElement("dt");
        dt.textContent = key;
        const dd = document.createElement("dd");
        dd.textContent = val;
        list.append(dt, dd);
      });

      panel.append(heading, list);

      if (fs) {
        const resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "settings-reset-btn";
        resetBtn.textContent = "Reset Filesystem to Defaults";
        resetBtn.addEventListener("click", async () => {
          const ok = window.confirm(
            "Reset all files and folders back to the default Ubuntu Web starter files?"
          );
          if (!ok) return;
          await fs.reset();
          resetBtn.textContent = "Filesystem Reset ✓";
          setTimeout(() => {
            resetBtn.textContent = "Reset Filesystem to Defaults";
          }, 1800);
        });
        panel.appendChild(resetBtn);
      }
    }

    function renderShortcuts() {
      const heading = document.createElement("h2");
      heading.textContent = "Keyboard & Mouse Shortcuts";

      const list = document.createElement("dl");
      list.className = "settings-info-list";

      const rows = [
        ["Double-click title bar", "Maximize / restore window"],
        ["Drag maximized title bar", "Snap window back to floating mode"],
        ["Escape", "Close Quick Settings / App Launcher"],
        ["Up / Down (Terminal)", "Browse command history"],
        ["Ctrl + L (Terminal)", "Clear terminal output"],
      ];

      rows.forEach(([key, val]) => {
        const dt = document.createElement("dt");
        dt.textContent = key;
        const dd = document.createElement("dd");
        dd.textContent = val;
        list.append(dt, dd);
      });

      panel.append(heading, list);
    }

    function render() {
      navButtons.forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.tab === activeTab);
      });

      panel.textContent = "";
      if (activeTab === "appearance") renderAppearance();
      else if (activeTab === "about") renderAbout();
      else renderShortcuts();
    }

    app.append(sidebar, panel);
    render();
    return app;
  }

  window.UbuntuApps = window.UbuntuApps || {};
  window.UbuntuApps.createSettingsApp = createSettingsApp;
})();
