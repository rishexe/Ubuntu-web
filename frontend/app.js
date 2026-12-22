// Ubuntu Web Desktop — Main script (Milestones 1 & 2)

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

/**
 * Applies "light" or "dark" theme, updates the Dark Style button state,
 * and saves the preference in localStorage.
 */
function applyTheme(theme) {
  const normalizedTheme = theme === "dark" ? "dark" : "light";
  const isDark = normalizedTheme === "dark";

  rootElement.setAttribute("data-theme", normalizedTheme);
  darkStyleBtn.setAttribute("aria-pressed", String(isDark));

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

/**
 * Toggles the top-right Quick Settings menu and handles outside clicks / Escape.
 */
function setupQuickSettings() {
  function setMenuOpen(isOpen) {
    quickSettingsMenu.hidden = !isOpen;
    systemMenuBtn.setAttribute("aria-expanded", String(isOpen));
  }

  systemMenuBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    setMenuOpen(quickSettingsMenu.hidden);
  });

  quickSettingsMenu.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  darkStyleBtn.addEventListener("click", () => {
    const currentTheme = rootElement.getAttribute("data-theme");
    applyTheme(currentTheme === "dark" ? "light" : "dark");
  });

  document.addEventListener("click", () => {
    setMenuOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setMenuOpen(false);
    }
  });
}

/**
 * Creates placeholder content for Milestone 2 windows (replaced in Milestone 3).
 */
function createPlaceholderContent(heading, subtitle) {
  const wrapper = document.createElement("div");
  wrapper.className = "win-placeholder";

  const title = document.createElement("h2");
  title.textContent = heading;

  const note = document.createElement("p");
  note.textContent = subtitle;

  wrapper.append(title, note);
  return wrapper;
}

/**
 * Registry of runnable desktop applications.
 */
const APPS = {
  terminal: {
    title: "ubuntu@ubuntu-web: ~",
    icon: "assets/icons/terminal.svg",
    width: 680,
    height: 430,
    contentClass: "window-body-terminal",
    createContent() {
      const box = document.createElement("div");
      box.className = "terminal-placeholder";
      const line = document.createElement("p");
      line.innerHTML = `<span class="term-prompt">ubuntu@ubuntu-web</span>:<span class="term-path">~</span>$ <span class="term-cursor" aria-hidden="true"></span>`;
      const hint = document.createElement("p");
      hint.className = "term-hint";
      hint.textContent = "Terminal interface arrives in Milestone 3.";
      box.append(line, hint);
      return box;
    },
  },
  files: {
    title: "Home",
    icon: "assets/icons/files.svg",
    width: 720,
    height: 460,
    createContent: () =>
      createPlaceholderContent(
        "Files",
        "File Manager interface arrives in Milestone 3."
      ),
  },
  settings: {
    title: "Settings",
    icon: "assets/icons/settings.svg",
    width: 660,
    height: 460,
    createContent: () =>
      createPlaceholderContent(
        "Settings",
        "Settings interface arrives in Milestone 3. Use the top-right menu for Dark Style."
      ),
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
 * Sets up the reusable window manager and connects dock + desktop triggers.
 */
function setupWindows() {
  const wm = window.UbuntuWindowManager.createWindowManager({
    windowLayer,
    workspace: workspaceElement,
    apps: APPS,
    onStateChange: updateDockIndicator,
  });

  dockAppButtons.forEach((button) => {
    button.addEventListener("click", () => {
      wm.openApp(button.dataset.app, { toggleIfFocused: true });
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
      if (appId) {
        wm.openApp(appId);
      }
    });
  });

  workspaceElement.addEventListener("click", () => {
    desktopIcons.forEach((icon) => icon.classList.remove("selected"));
  });
}

loadSavedTheme();
updateClock();
setInterval(updateClock, 1000);
setupQuickSettings();
setupWindows();
