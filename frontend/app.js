// Ubuntu Web Desktop — Main script (Milestones 1–4)

const THEME_STORAGE_KEY = "ubuntu-web-theme";

const rootElement = document.documentElement;
const clockElement = document.getElementById("top-bar-clock");
const workspaceElement = document.getElementById("workspace");
const windowLayer = document.getElementById("window-layer");
const desktopIconsContainer = document.getElementById("desktop-icons");
const desktopUserIcons = document.getElementById("desktop-user-icons");
const desktopCtxMenu = document.getElementById("desktop-context-menu");
const dockAppButtons = document.querySelectorAll(".dock-item[data-app]");

const systemMenuBtn = document.getElementById("system-menu-btn");
const quickSettingsMenu = document.getElementById("quick-settings");
const darkStyleBtn = document.getElementById("dark-style-btn");

const clockBtn = document.getElementById("clock-btn");
const calendarPopover = document.getElementById("calendar-popover");
const calWeekday = document.getElementById("cal-weekday");
const calFullDate = document.getElementById("cal-full-date");
const calMonthLabel = document.getElementById("cal-month-label");
const calDaysGrid = document.getElementById("cal-days-grid");
const calPrevBtn = document.getElementById("cal-prev-btn");
const calNextBtn = document.getElementById("cal-next-btn");
const dndToggleBtn = document.getElementById("dnd-toggle-btn");

const activitiesBtn = document.getElementById("activities-btn");
const activitiesOverview = document.getElementById("activities-overview");
const overviewSearchInput = document.getElementById("overview-search-input");
const overviewSearchResults = document.getElementById("overview-search-results");
const overviewWindowsGrid = document.getElementById("overview-windows-grid");
const overviewWsMain = document.getElementById("overview-ws-main");

const showAppsBtn = document.getElementById("show-apps-btn");
const appLauncher = document.getElementById("app-launcher");
const launcherButtons = document.querySelectorAll(".launcher-item[data-launch-app]");
const dockTrashBtn = document.getElementById("dock-trash-btn");
const dockTrashIcon = document.getElementById("dock-trash-icon");

/**
 * Formats the current date/time like Ubuntu's top bar: "Dec 21  18:12".
 */
function updateClock() {
  const now = new Date();
  const datePart = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(now);

  const timePart = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);

  clockElement.textContent = `${datePart}  ${timePart}`;
  clockElement.dateTime = now.toISOString();
}

function getCurrentTheme() {
  return rootElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

/**
 * Applies "light" or "dark" theme, syncs Quick Settings + open Settings app,
 * and saves the preference in localStorage.
 */
function applyTheme(theme) {
  const normalizedTheme = theme === "dark" ? "dark" : "light";
  const isDark = normalizedTheme === "dark";

  rootElement.setAttribute("data-theme", normalizedTheme);
  darkStyleBtn.setAttribute("aria-pressed", String(isDark));

  // Keep any open Settings appearance cards in sync
  document.querySelectorAll(".settings-theme-card[data-theme-option]").forEach((card) => {
    card.setAttribute("aria-pressed", String(card.dataset.themeOption === normalizedTheme));
  });

  try {
    localStorage.setItem(THEME_STORAGE_KEY, normalizedTheme);
  } catch {
    // Ignore storage errors (e.g. restricted browsing mode)
  }
}

/**
 * Loads the saved theme from localStorage (defaults to "light").
 */
function loadSavedTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    applyTheme(saved || "light");
  } catch {
    applyTheme("light");
  }
}

function setQuickSettingsOpen(isOpen) {
  quickSettingsMenu.hidden = !isOpen;
  systemMenuBtn.setAttribute("aria-expanded", String(isOpen));
}

function setCalendarOpen(isOpen) {
  calendarPopover.hidden = !isOpen;
  clockBtn.setAttribute("aria-expanded", String(isOpen));
  if (isOpen) renderCalendar();
}

function setActivitiesOpen(isOpen) {
  activitiesOverview.hidden = !isOpen;
  activitiesBtn.setAttribute("aria-expanded", String(isOpen));
  const dots = activitiesBtn.querySelectorAll(".workspace-dot");
  if (dots[0]) dots[0].classList.toggle("active", !isOpen);
  if (isOpen) {
    renderActivitiesOverview();
    overviewSearchInput.value = "";
    overviewSearchResults.hidden = true;
    requestAnimationFrame(() => overviewSearchInput.focus());
  }
}

function setLauncherOpen(isOpen) {
  appLauncher.hidden = !isOpen;
  showAppsBtn.setAttribute("aria-expanded", String(isOpen));
}

function closeAllOverlays() {
  setQuickSettingsOpen(false);
  setCalendarOpen(false);
  setActivitiesOpen(false);
  setLauncherOpen(false);
  if (desktopCtxMenu) desktopCtxMenu.hidden = true;
}

// Calendar state & renderer (matching Ubuntu 24.04 Date/Notifications popover)
const calViewDate = new Date();
calViewDate.setDate(1);

function renderCalendar() {
  const today = new Date();
  calWeekday.textContent = today.toLocaleDateString("en-US", { weekday: "long" });
  calFullDate.textContent = today.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).replace(",", "");
  calMonthLabel.textContent = calViewDate.toLocaleDateString("en-US", { month: "long" });

  calDaysGrid.textContent = "";
  const year = calViewDate.getFullYear();
  const month = calViewDate.getMonth();
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrev = new Date(year, month, 0).getDate();

  for (let i = 0; i < 42; i += 1) {
    const cell = document.createElement("span");
    cell.className = "cal-day";
    let dayNum;
    let cellMonth = month;
    let cellYear = year;

    if (i < firstDow) {
      dayNum = daysInPrev - firstDow + i + 1;
      cell.classList.add("other-month");
      cellMonth = month - 1;
    } else if (i >= firstDow + daysInMonth) {
      dayNum = i - (firstDow + daysInMonth) + 1;
      cell.classList.add("other-month");
      cellMonth = month + 1;
    } else {
      dayNum = i - firstDow + 1;
    }

    const dObj = new Date(cellYear, cellMonth, dayNum);
    if (
      dObj.getFullYear() === today.getFullYear() &&
      dObj.getMonth() === today.getMonth() &&
      dObj.getDate() === today.getDate()
    ) {
      cell.classList.add("today");
    }

    cell.textContent = String(dayNum).padStart(2, "0");
    calDaysGrid.appendChild(cell);
  }
}

function setupCalendarAndNotifications() {
  clockBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    const openNext = calendarPopover.hidden;
    closeAllOverlays();
    setCalendarOpen(openNext);
  });

  calendarPopover.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  calPrevBtn.addEventListener("click", () => {
    calViewDate.setMonth(calViewDate.getMonth() - 1);
    renderCalendar();
  });

  calNextBtn.addEventListener("click", () => {
    calViewDate.setMonth(calViewDate.getMonth() + 1);
    renderCalendar();
  });

  dndToggleBtn.addEventListener("click", () => {
    const next = dndToggleBtn.getAttribute("aria-checked") !== "true";
    dndToggleBtn.setAttribute("aria-checked", String(next));
  });
}

// Activities Overview renderer (shows live open windows + app search)
const SEARCHABLE_APPS = [
  { id: "terminal", name: "Terminal", icon: "assets/icons/yaru/terminal.png" },
  { id: "files", name: "Files", icon: "assets/icons/yaru/files.png" },
  { id: "settings", name: "Settings", icon: "assets/icons/yaru/settings.png" },
];

function renderActivitiesOverview() {
  overviewWindowsGrid.textContent = "";
  const windows = windowManager ? windowManager.getOpenWindows() : [];

  if (windows.length === 0) {
    const note = document.createElement("div");
    note.className = "overview-empty-note";
    note.textContent = "No open windows — search above or pick an app from the dock";
    overviewWindowsGrid.appendChild(note);
    return;
  }

  windows.forEach((win) => {
    const tile = document.createElement("button");
    tile.type = "button";
    const isTerm = win.id === "terminal";
    tile.className = `overview-win-tile ${isTerm ? "is-terminal" : ""}`.trim();

    const header = document.createElement("div");
    header.className = "overview-win-header";
    header.textContent = win.title;

    const preview = document.createElement("div");
    preview.className = "overview-win-preview";
    preview.textContent = isTerm ? "ubuntu@ubuntu-web:~$" : win.title;

    const badge = document.createElement("img");
    badge.className = "overview-win-badge";
    badge.src = win.icon || "assets/icons/yaru/files.png";
    badge.alt = "";

    tile.append(header, preview, badge);
    tile.addEventListener("click", (event) => {
      event.stopPropagation();
      setActivitiesOpen(false);
      windowManager.restoreOrFocus(win.id);
    });
    overviewWindowsGrid.appendChild(tile);
  });
}

function setupActivitiesOverview() {
  activitiesBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    const openNext = activitiesOverview.hidden;
    closeAllOverlays();
    setActivitiesOpen(openNext);
  });

  activitiesOverview.addEventListener("click", (event) => {
    if (event.target === activitiesOverview || event.target === overviewWsMain) {
      setActivitiesOpen(false);
    }
    event.stopPropagation();
  });

  overviewSearchInput.addEventListener("input", () => {
    const q = overviewSearchInput.value.trim().toLowerCase();
    overviewSearchResults.textContent = "";
    if (!q) {
      overviewSearchResults.hidden = true;
      return;
    }
    const matches = SEARCHABLE_APPS.filter((a) => a.name.toLowerCase().includes(q));
    if (matches.length === 0) {
      overviewSearchResults.hidden = true;
      return;
    }
    matches.forEach((app) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "overview-result-btn";
      const img = document.createElement("img");
      img.src = app.icon;
      img.alt = "";
      const label = document.createElement("span");
      label.textContent = app.name;
      btn.append(img, label);
      btn.addEventListener("click", () => {
        setActivitiesOpen(false);
        if (windowManager) windowManager.openApp(app.id);
      });
      overviewSearchResults.appendChild(btn);
    });
    overviewSearchResults.hidden = false;
  });

  overviewSearchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const first = overviewSearchResults.querySelector(".overview-result-btn");
      if (first) first.click();
    }
  });
}

/**
 * Toggles the top-right Quick Settings menu and handles outside clicks / Escape.
 */
function setupQuickSettings() {
  systemMenuBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    const openNext = quickSettingsMenu.hidden;
    closeAllOverlays();
    setQuickSettingsOpen(openNext);
  });

  quickSettingsMenu.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  darkStyleBtn.addEventListener("click", () => {
    applyTheme(getCurrentTheme() === "dark" ? "light" : "dark");
  });
}

const fs = window.UbuntuFS.createFilesystem();
let windowManager = null;
let filesController = null;

function updateTrashDockIcon() {
  if (!dockTrashIcon || !dockTrashBtn) return;
  const count = fs.getTrashCount();
  const isFull = count > 0;
  dockTrashIcon.src = isFull
    ? "assets/icons/yaru/trash-full.png"
    : "assets/icons/yaru/trash.png";
  dockTrashBtn.dataset.tooltip = isFull ? `Trash (${count})` : "Trash";
  dockTrashBtn.setAttribute("aria-label", isFull ? `Trash (${count} items)` : "Trash");
}

function openTrashInFiles() {
  if (!windowManager) return;
  windowManager.openApp("files");
  if (filesController && typeof filesController.navigateTo === "function") {
    filesController.navigateTo(fs.TRASH_FILES_DIR);
  }
}

/**
 * Opens any file in its own floating Ubuntu Text Editor window (Nautilus behavior).
 */
function openFileInEditor(filePath) {
  if (!windowManager) return;
  const winId = `editor:${filePath}`;
  const baseName = fs.path.basename(filePath);

  windowManager.openDynamicWindow(winId, {
    title: `${baseName} — Text Editor`,
    icon: "assets/icons/yaru/text-editor.png",
    width: 680,
    height: 460,
    createContent: () =>
      window.UbuntuApps.createTextEditorApp({
        fs,
        filePath,
        onDirtyChange(isDirty) {
          windowManager.setWindowTitle(
            winId,
            `${isDirty ? "• " : ""}${baseName} — Text Editor`
          );
        },
        onOpenTerminal: () => windowManager.openApp("terminal"),
      }),
  });
}

/**
 * Registry of runnable desktop applications (official Ubuntu 24.04 Yaru icons).
 */
const APPS = {
  terminal: {
    title: "ubuntu@ubuntu-web: ~",
    icon: "assets/icons/yaru/terminal.png",
    width: 700,
    height: 450,
    contentClass: "window-body-terminal",
    createContent: () => window.UbuntuApps.createTerminalApp({ fs }),
  },
  files: {
    title: "Files",
    icon: "assets/icons/yaru/files.png",
    width: 840,
    height: 520,
    createContent: () => {
      const el = window.UbuntuApps.createFilesApp({
        fs,
        onOpenFile: openFileInEditor,
        onOpenTerminal: () => windowManager && windowManager.openApp("terminal"),
      });
      filesController = el._filesApi || null;
      return el;
    },
  },
  settings: {
    title: "Settings",
    icon: "assets/icons/yaru/settings.png",
    width: 680,
    height: 460,
    createContent: () =>
      window.UbuntuApps.createSettingsApp({
        getTheme: getCurrentTheme,
        setTheme: applyTheme,
        fs,
      }),
  },
};

/**
 * Syncs the Ubuntu-style orange dot indicator on the left edge of dock icons.
 */
function updateDockIndicator(appId, state) {
  const button = document.querySelector(`.dock-item[data-app="${appId}"]`);
  if (!button) return;

  button.classList.toggle("running", state.open);
  button.classList.toggle("focused", state.focused);
  button.classList.toggle("minimized", state.minimized);
}

/**
 * Sets up the reusable window manager, dock, desktop icons, and app launcher.
 */
function setupDesktopApps() {
  const wm = window.UbuntuWindowManager.createWindowManager({
    windowLayer,
    workspace: workspaceElement,
    apps: APPS,
    onStateChange: updateDockIndicator,
  });
  windowManager = wm;

  dockAppButtons.forEach((button) => {
    button.addEventListener("click", () => {
      closeAllOverlays();
      wm.openApp(button.dataset.app, { toggleIfFocused: true });
    });
  });

  if (dockTrashBtn) {
    dockTrashBtn.addEventListener("click", () => {
      closeAllOverlays();
      openTrashInFiles();
    });
  }

function getDesktopIconSrc(node) {
  if (node.type === "dir") return "assets/icons/yaru/folder.png";
  const name = node.name.toLowerCase();
  if (typeof node.content === "string" && node.content.startsWith("#!ubuntu-web-bin\n")) {
    return "assets/icons/yaru/file-exec.png";
  }
  if (name.endsWith(".c") || name.endsWith(".h")) return "assets/icons/yaru/file-c.png";
  if (name.endsWith(".cpp") || name.endsWith(".cc") || name.endsWith(".hpp")) {
    return "assets/icons/yaru/file-cpp.png";
  }
  if (name.endsWith(".sh") || ((node.mode ?? 0o644) & 0o111) !== 0) {
    return "assets/icons/yaru/file-sh.png";
  }
  return "assets/icons/yaru/file-text.png";
}

function clearDesktopSelection() {
  desktopIconsContainer.querySelectorAll(".desktop-icon").forEach((el) => {
    el.classList.remove("selected");
  });
}

function bindDesktopIconEvents(btn, node) {
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    if (desktopCtxMenu) desktopCtxMenu.hidden = true;
    clearDesktopSelection();
    btn.classList.add("selected");
  });

  btn.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    if (!node) {
      if (windowManager) windowManager.openApp("files");
      return;
    }
    if (node.type === "dir") {
      if (windowManager) windowManager.openApp("files");
      if (filesController) filesController.navigateTo(node.path);
    } else if (typeof node.content === "string" && node.content.startsWith("#!ubuntu-web-bin\n")) {
      if (windowManager) windowManager.openApp("terminal");
    } else {
      openFileInEditor(node.path);
    }
  });
}

function renderDesktopUserIcons() {
  if (!desktopUserIcons) return;
  desktopUserIcons.textContent = "";
  const desktopDir = `${fs.HOME_PATH}/Desktop`;
  if (!fs.exists(desktopDir, "/")) return;

  const items = fs.listDir(desktopDir, "/").filter((n) => !n.name.startsWith("."));
  items.forEach((node) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "desktop-icon";
    btn.dataset.path = node.path;

    const img = document.createElement("img");
    img.src = getDesktopIconSrc(node);
    img.alt = "";

    const label = document.createElement("span");
    label.textContent = node.name;

    btn.append(img, label);
    bindDesktopIconEvents(btn, node);
    desktopUserIcons.appendChild(btn);
  });
}

function showDesktopContextMenu(clientX, clientY) {
  if (!desktopCtxMenu) return;
  const items = [
    {
      label: "New Folder…",
      action: async () => {
        const name = window.prompt("New folder name:", "New Folder");
        if (!name || !name.trim()) return;
        try {
          await fs.mkdir(`${fs.HOME_PATH}/Desktop/${name.trim()}`, { cwd: "/" });
        } catch (err) {
          window.alert(err.message);
        }
      },
    },
    {
      label: "New Document…",
      action: async () => {
        const name = window.prompt("New file name:", "notes.txt");
        if (!name || !name.trim()) return;
        const target = `${fs.HOME_PATH}/Desktop/${name.trim()}`;
        try {
          await fs.writeFile(target, "", "/");
          openFileInEditor(target);
        } catch (err) {
          window.alert(err.message);
        }
      },
    },
    "sep",
    {
      label: "Open in Terminal",
      action: () => windowManager && windowManager.openApp("terminal"),
    },
    {
      label: "Settings",
      action: () => windowManager && windowManager.openApp("settings"),
    },
  ];

  desktopCtxMenu.textContent = "";
  items.forEach((item) => {
    if (item === "sep") {
      const hr = document.createElement("hr");
      hr.className = "fm-ctx-sep";
      desktopCtxMenu.appendChild(hr);
      return;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "fm-ctx-item";
    btn.textContent = item.label;
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      desktopCtxMenu.hidden = true;
      item.action();
    });
    desktopCtxMenu.appendChild(btn);
  });

  const wsRect = workspaceElement.getBoundingClientRect();
  desktopCtxMenu.hidden = false;
  const x = Math.min(Math.max(4, clientX - wsRect.left), Math.max(4, wsRect.width - 196));
  const y = Math.min(Math.max(4, clientY - wsRect.top), Math.max(4, wsRect.height - 160));
  desktopCtxMenu.style.left = `${x}px`;
  desktopCtxMenu.style.top = `${y}px`;
}

  showAppsBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    const openNext = appLauncher.hidden;
    closeAllOverlays();
    setLauncherOpen(openNext);
  });

  appLauncher.addEventListener("click", (event) => {
    if (event.target === appLauncher) {
      setLauncherOpen(false);
    }
  });

  launcherButtons.forEach((button) => {
    button.addEventListener("click", () => {
      setLauncherOpen(false);
      wm.openApp(button.dataset.launchApp);
    });
  });

  const homeBtn = document.querySelector(".desktop-home-icon");
  if (homeBtn) bindDesktopIconEvents(homeBtn, null);

  fs.onChange(() => {
    updateTrashDockIcon();
    renderDesktopUserIcons();
  });
  updateTrashDockIcon();
  renderDesktopUserIcons();

  workspaceElement.addEventListener("click", () => {
    clearDesktopSelection();
    if (desktopCtxMenu) desktopCtxMenu.hidden = true;
  });

  workspaceElement.addEventListener("contextmenu", (event) => {
    if (event.target.closest(".window")) return;
    event.preventDefault();
    closeAllOverlays();
    showDesktopContextMenu(event.clientX, event.clientY);
  });

  document.addEventListener("click", () => {
    closeAllOverlays();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeAllOverlays();
    }
  });
}

async function bootDesktop() {
  loadSavedTheme();
  updateClock();
  setInterval(updateClock, 1000);
  setupQuickSettings();
  setupCalendarAndNotifications();
  setupActivitiesOverview();
  await fs.init();
  setupDesktopApps();
}

bootDesktop();
