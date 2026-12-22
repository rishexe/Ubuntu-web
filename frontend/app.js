// Ubuntu Web Desktop — Main script (Milestones 1–4)

const THEME_STORAGE_KEY = "ubuntu-web-theme";

const rootElement = document.documentElement;
const clockElement = document.getElementById("top-bar-clock");
const workspaceElement = document.getElementById("workspace");
const windowLayer = document.getElementById("window-layer");
const desktopIcons = document.querySelectorAll(".desktop-icon");
const dockAppButtons = document.querySelectorAll(".dock-item[data-app]");

const systemMenuBtn = document.getElementById("system-menu-btn");
const quickSettingsMenu = document.getElementById("quick-settings");
const darkStyleBtn = document.getElementById("dark-style-btn");

const showAppsBtn = document.getElementById("show-apps-btn");
const appLauncher = document.getElementById("app-launcher");
const launcherButtons = document.querySelectorAll(".launcher-item[data-launch-app]");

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

function setLauncherOpen(isOpen) {
  appLauncher.hidden = !isOpen;
  showAppsBtn.setAttribute("aria-expanded", String(isOpen));
}

/**
 * Toggles the top-right Quick Settings menu and handles outside clicks / Escape.
 */
function setupQuickSettings() {
  systemMenuBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    setLauncherOpen(false);
    setQuickSettingsOpen(quickSettingsMenu.hidden);
  });

  quickSettingsMenu.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  darkStyleBtn.addEventListener("click", () => {
    applyTheme(getCurrentTheme() === "dark" ? "light" : "dark");
  });
}

const fs = window.UbuntuFS.createFilesystem();

/**
 * Registry of runnable desktop applications (connected to shared FS).
 */
const APPS = {
  terminal: {
    title: "ubuntu@ubuntu-web: ~",
    icon: "assets/icons/terminal.svg",
    width: 680,
    height: 430,
    contentClass: "window-body-terminal",
    createContent: () => window.UbuntuApps.createTerminalApp({ fs }),
  },
  files: {
    title: "Files",
    icon: "assets/icons/files.svg",
    width: 820,
    height: 500,
    createContent: () => window.UbuntuApps.createFilesApp({ fs }),
  },
  settings: {
    title: "Settings",
    icon: "assets/icons/settings.svg",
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

  dockAppButtons.forEach((button) => {
    button.addEventListener("click", () => {
      setLauncherOpen(false);
      wm.openApp(button.dataset.app, { toggleIfFocused: true });
    });
  });

  showAppsBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    setQuickSettingsOpen(false);
    setLauncherOpen(appLauncher.hidden);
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

  desktopIcons.forEach((icon) => {
    icon.addEventListener("click", (event) => {
      event.stopPropagation();
      desktopIcons.forEach((other) => other.classList.remove("selected"));
      icon.classList.add("selected");
    });

    icon.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      const appId = icon.dataset.app;
      if (appId) wm.openApp(appId);
    });
  });

  workspaceElement.addEventListener("click", () => {
    desktopIcons.forEach((icon) => icon.classList.remove("selected"));
  });

  document.addEventListener("click", () => {
    setQuickSettingsOpen(false);
    setLauncherOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setQuickSettingsOpen(false);
      setLauncherOpen(false);
    }
  });
}

async function bootDesktop() {
  loadSavedTheme();
  updateClock();
  setInterval(updateClock, 1000);
  setupQuickSettings();
  await fs.init();
  setupDesktopApps();
}

bootDesktop();
