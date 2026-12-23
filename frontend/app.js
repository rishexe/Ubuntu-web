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

const qsScreenshotBtn = document.getElementById("qs-screenshot-btn");
const screenshotOverlay = document.getElementById("screenshot-overlay");
const ssSelectionBox = document.getElementById("ss-selection-box");
const ssCloseBtn = document.getElementById("ss-close-btn");
const ssShutterBtn = document.getElementById("ss-shutter-btn");
const ssModeBtns = document.querySelectorAll(".ss-mode-btn[data-ss-mode]");
const desktopToast = document.getElementById("desktop-toast");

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
  if (screenshotOverlay) screenshotOverlay.hidden = true;
  if (desktopCtxMenu) desktopCtxMenu.hidden = true;
}

/**
 * Ubuntu 24.04 Screenshot tool: interactive Selection/Screen/Window overlay
 * that renders a PNG snapshot of the desktop & saves it to ~/Pictures/.
 */
function setupScreenshotTool() {
  if (!qsScreenshotBtn || !screenshotOverlay) return;

  let mode = "selection";
  let sel = { x: 220, y: 120, w: 420, h: 260 };

  function applySelectionBox() {
    if (mode === "screen") {
      ssSelectionBox.style.left = "0px";
      ssSelectionBox.style.top = "0px";
      ssSelectionBox.style.width = "100%";
      ssSelectionBox.style.height = "100%";
      ssSelectionBox.classList.add("is-full");
      return;
    }
    ssSelectionBox.classList.remove("is-full");
    ssSelectionBox.style.left = `${sel.x}px`;
    ssSelectionBox.style.top = `${sel.y}px`;
    ssSelectionBox.style.width = `${sel.w}px`;
    ssSelectionBox.style.height = `${sel.h}px`;
  }

  function setMode(nextMode) {
    mode = nextMode;
    ssModeBtns.forEach((b) => b.classList.toggle("active", b.dataset.ssMode === mode));
    if (mode === "window" && windowManager) {
      const wins = windowManager.getOpenWindows().filter((w) => !w.minimized);
      const targetWin = wins.find((w) => w.focused) || wins[0];
      if (targetWin) {
        const el = document.querySelector(`.window[data-app="${targetWin.id}"]`);
        if (el) {
          const r = el.getBoundingClientRect();
          sel = { x: r.left, y: r.top, w: r.width, h: r.height };
        }
      }
    }
    applySelectionBox();
  }

  function openTool() {
    closeAllOverlays();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(440, Math.round(vw * 0.45));
    const h = Math.min(280, Math.round(vh * 0.42));
    sel = { x: Math.round((vw - w) / 2), y: Math.round((vh - h) / 2 - 40), w, h };
    setMode("selection");
    screenshotOverlay.hidden = false;
  }

  qsScreenshotBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    openTool();
  });

  ssCloseBtn.addEventListener("click", () => {
    screenshotOverlay.hidden = true;
  });

  screenshotOverlay.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  ssModeBtns.forEach((btn) => {
    btn.addEventListener("click", () => setMode(btn.dataset.ssMode));
  });

  // Drag / resize selection rectangle with the 4 corner circles
  ssSelectionBox.addEventListener("pointerdown", (event) => {
    if (mode === "screen") return;
    const handle = event.target.dataset ? event.target.dataset.handle : null;
    const startX = event.clientX;
    const startY = event.clientY;
    const start = { ...sel };
    ssSelectionBox.setPointerCapture(event.pointerId);

    function onMove(me) {
      const dx = me.clientX - startX;
      const dy = me.clientY - startY;
      if (!handle) {
        sel.x = Math.max(0, Math.min(window.innerWidth - start.w, start.x + dx));
        sel.y = Math.max(0, Math.min(window.innerHeight - start.h, start.y + dy));
      } else {
        let { x, y, w, h } = start;
        if (handle.includes("e")) w = Math.max(80, Math.min(window.innerWidth - x, start.w + dx));
        if (handle.includes("s")) h = Math.max(60, Math.min(window.innerHeight - y, start.h + dy));
        if (handle.includes("w")) {
          const right = start.x + start.w;
          w = Math.max(80, Math.min(right, start.w - dx));
          x = right - w;
        }
        if (handle.includes("n")) {
          const bottom = start.y + start.h;
          h = Math.max(60, Math.min(bottom, start.h - dy));
          y = bottom - h;
        }
        sel = { x, y, w, h };
      }
      applySelectionBox();
    }

    function onUp(ue) {
      if (ssSelectionBox.hasPointerCapture(ue.pointerId)) {
        ssSelectionBox.releasePointerCapture(ue.pointerId);
      }
      ssSelectionBox.removeEventListener("pointermove", onMove);
      ssSelectionBox.removeEventListener("pointerup", onUp);
    }

    ssSelectionBox.addEventListener("pointermove", onMove);
    ssSelectionBox.addEventListener("pointerup", onUp);
  });

  // Capture desktop snapshot via HTML5 canvas & save into ~/Pictures/
  function captureDesktopCanvas(cropRect) {
    return new Promise((resolve) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const full = document.createElement("canvas");
      full.width = vw;
      full.height = vh;
      const ctx = full.getContext("2d");

      const finishDraw = () => {
        // Draw top bar
        ctx.fillStyle = "#0c0c0d";
        ctx.fillRect(0, 0, vw, 28);
        ctx.fillStyle = "#f5f5f5";
        ctx.font = "500 13px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(clockElement ? clockElement.textContent : "", vw / 2, 19);

        // Draw left dock
        ctx.fillStyle = "rgba(24, 24, 26, 0.88)";
        ctx.fillRect(0, 28, 64, vh - 28);

        // Draw visible windows (ordered by z-index)
        const winEls = Array.from(document.querySelectorAll(".window:not(.minimized)"))
          .sort((a, b) => (parseInt(a.style.zIndex, 10) || 0) - (parseInt(b.style.zIndex, 10) || 0));

        winEls.forEach((winEl) => {
          const r = winEl.getBoundingClientRect();
          const isTerm = winEl.dataset.app === "terminal";
          const isDark = getCurrentTheme() === "dark";
          ctx.fillStyle = isTerm ? "#300a24" : isDark ? "#242426" : "#fafafa";
          ctx.fillRect(r.left, r.top, r.width, r.height);

          ctx.fillStyle = isDark ? "#323236" : "#ebebee";
          ctx.fillRect(r.left, r.top, r.width, 38);

          const titleText = winEl.querySelector(".window-title")?.textContent || winEl.dataset.app;
          ctx.fillStyle = isDark ? "#f2f2f5" : "#222226";
          ctx.font = "600 13px sans-serif";
          ctx.textAlign = "left";
          ctx.fillText(titleText, r.left + 14, r.top + 24);

          ctx.strokeStyle = isDark ? "rgba(255,255,255,0.18)" : "rgba(0,0,0,0.18)";
          ctx.strokeRect(r.left, r.top, r.width, r.height);

          // Sample visible text lines inside Terminal or Text Editor
          if (isTerm) {
            ctx.fillStyle = "#eeeeec";
            ctx.font = "13px monospace";
            const activePane = winEl.querySelector(".terminal-pane:not([hidden])");
            if (activePane) {
              const lines = Array.from(activePane.querySelectorAll(".term-line"))
                .slice(-16)
                .map((l) => l.textContent || "");
              lines.forEach((ln, idx) => {
                ctx.fillText(ln.slice(0, Math.floor((r.width - 28) / 8)), r.left + 14, r.top + 60 + idx * 19);
              });
            }
          } else {
            const ta = winEl.querySelector("textarea");
            if (ta) {
              ctx.fillStyle = isDark ? "#f2f2f5" : "#222226";
              ctx.font = "12.5px monospace";
              ta.value.split("\n").slice(0, 18).forEach((ln, idx) => {
                ctx.fillText(ln.slice(0, Math.floor((r.width - 28) / 8)), r.left + 14, r.top + 96 + idx * 18);
              });
            }
          }
        });

        // Crop to requested region
        const out = document.createElement("canvas");
        out.width = Math.max(1, Math.round(cropRect.w));
        out.height = Math.max(1, Math.round(cropRect.h));
        out.getContext("2d").drawImage(
          full,
          cropRect.x,
          cropRect.y,
          cropRect.w,
          cropRect.h,
          0,
          0,
          out.width,
          out.height
        );
        resolve(out.toDataURL("image/png"));
      };

      // Draw background gradient + active wallpaper image if loadable
      const isDark = getCurrentTheme() === "dark";
      const grad = ctx.createRadialGradient(vw * 0.88, vh * 0.92, 40, vw * 0.5, vh * 0.5, vw * 0.8);
      if (isDark) {
        grad.addColorStop(0, "#2c2c2e");
        grad.addColorStop(1, "#111112");
      } else {
        grad.addColorStop(0, "#a83c2b");
        grad.addColorStop(0.55, "#5e2750");
        grad.addColorStop(1, "#2c001e");
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, vw, vh);

      const wpImg = new Image();
      wpImg.onload = () => {
        ctx.drawImage(wpImg, 0, 0, vw, vh);
        finishDraw();
      };
      wpImg.onerror = finishDraw;
      wpImg.src = isDark
        ? "assets/images/wallpaper-dark.jpg"
        : "assets/images/wallpaper-light.jpg";
    });
  }

  ssShutterBtn.addEventListener("click", async () => {
    const crop =
      mode === "screen"
        ? { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight }
        : { ...sel };

    screenshotOverlay.hidden = true;
    const dataUrl = await captureDesktopCanvas(crop);

    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    const targetPath = `${fs.HOME_PATH}/Pictures/Screenshot from ${stamp}.png`;

    try {
      await fs.writeFile(targetPath, dataUrl, "/");
      showDesktopToast(`Screenshot saved to Pictures: Screenshot from ${stamp}.png`);
    } catch (err) {
      showDesktopToast(`Screenshot failed: ${err.message}`);
    }
  });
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
let toastTimer = null;
function showDesktopToast(text) {
  if (!desktopToast) return;
  if (toastTimer) clearTimeout(toastTimer);
  desktopToast.textContent = text;
  desktopToast.hidden = false;
  toastTimer = setTimeout(() => {
    desktopToast.hidden = true;
  }, 3600);
}

function openImageViewer(filePath) {
  if (!windowManager) return;
  const winId = `image:${filePath}`;
  const baseName = fs.path.basename(filePath);
  windowManager.openDynamicWindow(winId, {
    title: `${baseName} — Image Viewer`,
    icon: "assets/icons/yaru/folder-pics.png",
    width: 720,
    height: 480,
    createContent: () =>
      window.UbuntuApps.createImageViewerApp({
        fs,
        filePath,
      }),
  });
}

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
        onOpenImage: openImageViewer,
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
  setupScreenshotTool();
  await fs.init();
  setupDesktopApps();
}

bootDesktop();
