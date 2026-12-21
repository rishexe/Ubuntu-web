// Ubuntu Web Desktop — Main script (Milestone 1)

const THEME_STORAGE_KEY = "ubuntu-web-theme";

const rootElement = document.documentElement;
const clockElement = document.getElementById("top-bar-clock");
const workspaceElement = document.getElementById("workspace");
const desktopIcons = document.querySelectorAll(".desktop-icon");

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
 * Handles simple desktop icon selection (single click selects, empty area clears).
 */
function setupDesktopIconSelection() {
  desktopIcons.forEach((icon) => {
    icon.addEventListener("click", (event) => {
      event.stopPropagation();
      desktopIcons.forEach((other) => other.classList.remove("selected"));
      icon.classList.add("selected");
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
setupDesktopIconSelection();
