// Ubuntu Web Desktop — Reusable Window Manager (Milestone 2: M2.1–M2.8)
// Handles opening, closing, minimizing, maximizing, restoring, dragging,
// resizing, focusing/stacking, and multi-window dock indicator sync.

(function () {
  const MIN_WIDTH = 320;
  const MIN_HEIGHT = 220;
  const CASCADE_STEP = 28;
  const BASE_Z_INDEX = 100;

  /**
   * Creates a reusable window manager mounted inside `windowLayer`.
   * @param {{
   *   windowLayer: HTMLElement,
   *   workspace: HTMLElement,
   *   apps: Record<string, {
   *     title: string,
   *     icon: string,
   *     width: number,
   *     height: number,
   *     contentClass?: string,
   *     createContent: () => HTMLElement
   *   }>,
   *   onStateChange?: (appId: string, state: { open: boolean, focused: boolean, minimized: boolean }) => void
   * }} options
   */
  function createWindowManager({ windowLayer, workspace, apps, onStateChange }) {
    /** @type {Map<string, {
     *   appId: string,
     *   element: HTMLElement,
     *   maximized: boolean,
     *   minimized: boolean,
     *   restoreBounds: { left: number, top: number, width: number, height: number } | null
     * }>} */
    const openWindows = new Map();
    let topZIndex = BASE_Z_INDEX;
    let focusedAppId = null;
    let cascadeCount = 0;

    // Translucent Ubuntu-style window snap preview overlay
    const snapPreview = document.createElement("div");
    snapPreview.className = "window-snap-preview";
    snapPreview.hidden = true;
    windowLayer.appendChild(snapPreview);

    function showSnapPreview(zone) {
      if (!zone) {
        snapPreview.hidden = true;
        return;
      }
      snapPreview.dataset.zone = zone;
      snapPreview.hidden = false;
    }

    function applySnapZone(win, zone) {
      const ws = getWorkspaceSize();
      if (zone === "top") {
        if (!win.maximized) toggleMaximize(win.appId);
        return;
      }
      if (win.maximized) toggleMaximize(win.appId);
      win.restoreBounds = readBounds(win.element);
      const halfW = Math.floor(ws.width / 2);
      if (zone === "left") {
        applyBounds(win.element, { left: 0, top: 0, width: halfW, height: ws.height });
      } else if (zone === "right") {
        applyBounds(win.element, { left: halfW, top: 0, width: ws.width - halfW, height: ws.height });
      }
    }

    function notifyState(appId) {
      if (!onStateChange) return;
      const win = openWindows.get(appId);
      onStateChange(appId, {
        open: Boolean(win),
        focused: Boolean(win && !win.minimized && focusedAppId === appId),
        minimized: Boolean(win && win.minimized),
      });
    }

    function notifyAllStates() {
      Object.keys(apps).forEach(notifyState);
    }

    function getWorkspaceSize() {
      const rect = workspace.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    }

    function clamp(value, min, max) {
      return Math.min(Math.max(value, min), Math.max(min, max));
    }

    function applyBounds(el, bounds) {
      el.style.left = `${Math.round(bounds.left)}px`;
      el.style.top = `${Math.round(bounds.top)}px`;
      el.style.width = `${Math.round(bounds.width)}px`;
      el.style.height = `${Math.round(bounds.height)}px`;
    }

    function readBounds(el) {
      return {
        left: parseFloat(el.style.left) || 0,
        top: parseFloat(el.style.top) || 0,
        width: el.offsetWidth,
        height: el.offsetHeight,
      };
    }

    /**
     * Brings a window to the top of the stacking order and updates focus styling.
     */
    function focusWindow(appId) {
      const target = openWindows.get(appId);
      if (!target || target.minimized) return;

      topZIndex += 1;
      target.element.style.zIndex = String(topZIndex);
      focusedAppId = appId;

      openWindows.forEach((win, id) => {
        win.element.classList.toggle("focused", id === appId);
      });

      notifyAllStates();
    }

    /**
     * Shifts focus to the highest remaining visible window (after close/minimize).
     */
    function focusTopVisibleWindow() {
      let bestId = null;
      let bestZ = -1;

      openWindows.forEach((win, id) => {
        if (win.minimized) return;
        const z = parseInt(win.element.style.zIndex, 10) || 0;
        if (z > bestZ) {
          bestZ = z;
          bestId = id;
        }
      });

      if (bestId) {
        focusWindow(bestId);
      } else {
        focusedAppId = null;
        openWindows.forEach((win) => win.element.classList.remove("focused"));
        notifyAllStates();
      }
    }

    /**
     * M2.2 — Closes and removes a window.
     */
    function closeWindow(appId) {
      const win = openWindows.get(appId);
      if (!win) return;

      if (win.destroyCleanup) {
        win.destroyCleanup();
      }
      win.element.remove();
      openWindows.delete(appId);

      if (focusedAppId === appId) {
        focusTopVisibleWindow();
      } else {
        notifyState(appId);
      }
    }

    /**
     * M2.3 — Minimizes a window (keeps it open in state + dock dot active).
     */
    function minimizeWindow(appId) {
      const win = openWindows.get(appId);
      if (!win || win.minimized) return;

      win.minimized = true;
      win.element.classList.add("minimized");
      win.element.classList.remove("focused");

      if (focusedAppId === appId) {
        focusTopVisibleWindow();
      } else {
        notifyState(appId);
      }
    }

    /**
     * M2.3 — Restores a minimized window and focuses it.
     */
    function restoreWindow(appId) {
      const win = openWindows.get(appId);
      if (!win) return;

      win.minimized = false;
      win.element.classList.remove("minimized");
      focusWindow(appId);
    }

    /**
     * M2.4 — Toggles between maximized and normal floating bounds.
     */
    function toggleMaximize(appId) {
      const win = openWindows.get(appId);
      if (!win) return;

      const maxBtn = win.element.querySelector(".win-btn-max");

      if (!win.maximized) {
        win.restoreBounds = readBounds(win.element);
        win.maximized = true;
        win.element.classList.add("maximized");
        if (maxBtn) {
          maxBtn.setAttribute("aria-label", "Restore window");
          maxBtn.title = "Restore";
        }
      } else {
        win.maximized = false;
        win.element.classList.remove("maximized");
        if (win.restoreBounds) {
          applyBounds(win.element, clampBoundsToWorkspace(win.restoreBounds));
        }
        if (maxBtn) {
          maxBtn.setAttribute("aria-label", "Maximize window");
          maxBtn.title = "Maximize";
        }
      }

      focusWindow(appId);
    }

    function clampBoundsToWorkspace(bounds) {
      const ws = getWorkspaceSize();
      const width = clamp(bounds.width, Math.min(MIN_WIDTH, ws.width), ws.width);
      const height = clamp(bounds.height, Math.min(MIN_HEIGHT, ws.height), ws.height);
      const left = clamp(bounds.left, 0, Math.max(0, ws.width - width));
      const top = clamp(bounds.top, 0, Math.max(0, ws.height - height));
      return { left, top, width, height };
    }

    /**
     * M2.5 — Attaches pointer dragging to a window's title bar.
     */
    function setupDrag(win, titleBar) {
      titleBar.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        if (event.target.closest(".win-controls")) return;

        focusWindow(win.appId);

        const ws = getWorkspaceSize();
        const wsRect = workspace.getBoundingClientRect();
        let startBounds = readBounds(win.element);

        // Remember cursor position in case we drag out of maximized state
        const startX = event.clientX;
        const startY = event.clientY;
        let offsetX = startX - wsRect.left - startBounds.left;
        let offsetY = startY - wsRect.top - startBounds.top;
        let unmaximizedDuringDrag = false;
        let activeSnapZone = null;

        titleBar.setPointerCapture(event.pointerId);
        win.element.classList.add("dragging");

        function onPointerMove(moveEvent) {
          if (win.maximized && !unmaximizedDuringDrag) {
            const dx = Math.abs(moveEvent.clientX - startX);
            const dy = Math.abs(moveEvent.clientY - startY);
            if (dx < 6 && dy < 6) return;

            // Snap window back to restore width, anchored proportionally under cursor
            const ratioX = clamp((startX - wsRect.left) / Math.max(1, ws.width), 0.1, 0.9);
            toggleMaximize(win.appId);
            startBounds = readBounds(win.element);
            offsetX = startBounds.width * ratioX;
            offsetY = Math.min(18, titleBar.offsetHeight / 2);
            unmaximizedDuringDrag = true;
          }

          if (win.maximized) return;

          const maxLeft = ws.width - 80;
          const minLeft = -(startBounds.width - 80);
          const maxTop = Math.max(0, ws.height - titleBar.offsetHeight);

          const nextLeft = clamp(moveEvent.clientX - wsRect.left - offsetX, minLeft, maxLeft);
          const nextTop = clamp(moveEvent.clientY - wsRect.top - offsetY, 0, maxTop);

          win.element.style.left = `${Math.round(nextLeft)}px`;
          win.element.style.top = `${Math.round(nextTop)}px`;

          // Detect Ubuntu-style edge snap zone (top = maximize, left/right = half)
          const relX = moveEvent.clientX - wsRect.left;
          const relY = moveEvent.clientY - wsRect.top;
          if (relY <= 10) activeSnapZone = "top";
          else if (relX <= 12) activeSnapZone = "left";
          else if (relX >= ws.width - 12) activeSnapZone = "right";
          else activeSnapZone = null;
          showSnapPreview(activeSnapZone);
        }

        function onPointerUp(upEvent) {
          if (titleBar.hasPointerCapture(upEvent.pointerId)) {
            titleBar.releasePointerCapture(upEvent.pointerId);
          }
          win.element.classList.remove("dragging");
          showSnapPreview(null);
          if (activeSnapZone) {
            applySnapZone(win, activeSnapZone);
            activeSnapZone = null;
          }
          titleBar.removeEventListener("pointermove", onPointerMove);
          titleBar.removeEventListener("pointerup", onPointerUp);
          titleBar.removeEventListener("pointercancel", onPointerUp);
        }

        titleBar.addEventListener("pointermove", onPointerMove);
        titleBar.addEventListener("pointerup", onPointerUp);
        titleBar.addEventListener("pointercancel", onPointerUp);
      });

      titleBar.addEventListener("dblclick", (event) => {
        if (event.target.closest(".win-controls")) return;
        toggleMaximize(win.appId);
      });
    }

    /**
     * M2.7 — Attaches 8-direction resize handles to a window.
     */
    function setupResizeHandles(win) {
      const directions = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

      directions.forEach((dir) => {
        const handle = document.createElement("div");
        handle.className = `resize-handle resize-${dir}`;
        handle.dataset.dir = dir;
        handle.setAttribute("aria-hidden", "true");

        handle.addEventListener("pointerdown", (event) => {
          if (event.button !== 0 || win.maximized) return;
          event.stopPropagation();
          focusWindow(win.appId);

          const ws = getWorkspaceSize();
          const startX = event.clientX;
          const startY = event.clientY;
          const start = readBounds(win.element);
          const minW = Math.min(MIN_WIDTH, ws.width);
          const minH = Math.min(MIN_HEIGHT, ws.height);

          handle.setPointerCapture(event.pointerId);
          win.element.classList.add("resizing");

          function onPointerMove(moveEvent) {
            const dx = moveEvent.clientX - startX;
            const dy = moveEvent.clientY - startY;

            let left = start.left;
            let top = start.top;
            let width = start.width;
            let height = start.height;

            if (dir.includes("e")) {
              width = clamp(start.width + dx, minW, ws.width - start.left);
            }
            if (dir.includes("s")) {
              height = clamp(start.height + dy, minH, ws.height - start.top);
            }
            if (dir.includes("w")) {
              const right = start.left + start.width;
              width = clamp(start.width - dx, minW, right);
              left = right - width;
            }
            if (dir.includes("n")) {
              const bottom = start.top + start.height;
              height = clamp(start.height - dy, minH, bottom);
              top = bottom - height;
            }

            applyBounds(win.element, { left, top, width, height });
          }

          function onPointerUp(upEvent) {
            if (handle.hasPointerCapture(upEvent.pointerId)) {
              handle.releasePointerCapture(upEvent.pointerId);
            }
            win.element.classList.remove("resizing");
            handle.removeEventListener("pointermove", onPointerMove);
            handle.removeEventListener("pointerup", onPointerUp);
            handle.removeEventListener("pointercancel", onPointerUp);
          }

          handle.addEventListener("pointermove", onPointerMove);
          handle.addEventListener("pointerup", onPointerUp);
          handle.addEventListener("pointercancel", onPointerUp);
        });

        win.element.appendChild(handle);
      });
    }

    function createControlButton(className, label, svgMarkup, onClick) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `win-btn ${className}`;
      btn.setAttribute("aria-label", label);
      btn.title = label.replace(" window", "");
      btn.innerHTML = svgMarkup;
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        onClick();
      });
      return btn;
    }

    /**
     * M2.1 — Builds the DOM for a new window from an app registry entry.
     */
    function createWindowElement(appId, config) {
      const el = document.createElement("section");
      el.className = "window";
      el.dataset.app = appId;
      el.setAttribute("role", "dialog");
      el.setAttribute("aria-label", config.title);

      // Header / Title bar
      const titleBar = document.createElement("div");
      titleBar.className = "window-titlebar";

      const titleGroup = document.createElement("div");
      titleGroup.className = "window-title-group";

      const titleIcon = document.createElement("img");
      titleIcon.className = "window-title-icon";
      titleIcon.src = config.icon;
      titleIcon.alt = "";

      const titleText = document.createElement("span");
      titleText.className = "window-title";
      titleText.textContent = config.title;

      titleGroup.append(titleIcon, titleText);

      const controls = document.createElement("div");
      controls.className = "win-controls";

      const minBtn = createControlButton(
        "win-btn-min",
        "Minimize window",
        `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6h7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
        () => minimizeWindow(appId)
      );

      const maxBtn = createControlButton(
        "win-btn-max",
        "Maximize window",
        `<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.6" y="2.6" width="6.8" height="6.8" rx="0.8" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>`,
        () => toggleMaximize(appId)
      );

      const closeBtn = createControlButton(
        "win-btn-close",
        "Close window",
        `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
        () => closeWindow(appId)
      );

      controls.append(minBtn, maxBtn, closeBtn);
      titleBar.append(titleGroup, controls);

      // Content area
      const body = document.createElement("div");
      body.className = `window-body ${config.contentClass || ""}`.trim();
      body.appendChild(config.createContent());

      el.append(titleBar, body);
      const destroyCleanup =
        typeof body.firstElementChild?._onWindowClose === "function"
          ? body.firstElementChild._onWindowClose
          : null;

      el.addEventListener("pointerdown", () => {
        focusWindow(appId);
      });

      return { el, titleBar, destroyCleanup };
    }

    /**
     * Computes a cascaded initial position inside the workspace so multiple
     * open windows don't stack invisibly on top of each other.
     */
    function computeInitialBounds(config) {
      const ws = getWorkspaceSize();
      const width = clamp(config.width, Math.min(MIN_WIDTH, ws.width), Math.max(MIN_WIDTH, ws.width - 24));
      const height = clamp(config.height, Math.min(MIN_HEIGHT, ws.height), Math.max(MIN_HEIGHT, ws.height - 24));

      const offset = (cascadeCount % 6) * CASCADE_STEP;
      cascadeCount += 1;

      const baseLeft = Math.max(24, (ws.width - width) / 2 - 40);
      const baseTop = Math.max(20, (ws.height - height) / 2 - 30);

      return clampBoundsToWorkspace({
        left: baseLeft + offset,
        top: baseTop + offset,
        width,
        height,
      });
    }

    /**
     * Opens an app window, or restores & focuses it if already open.
     * Pass `{ toggleIfFocused: true }` for Ubuntu-style dock icon clicking.
     */
    function openApp(appId, { toggleIfFocused = false } = {}) {
      const config = apps[appId];
      if (!config) return;

      const existing = openWindows.get(appId);
      if (existing) {
        if (existing.minimized) {
          restoreWindow(appId);
        } else if (toggleIfFocused && focusedAppId === appId) {
          minimizeWindow(appId);
        } else {
          focusWindow(appId);
        }
        return;
      }

      const { el, titleBar, destroyCleanup } = createWindowElement(appId, config);
      const win = {
        appId,
        element: el,
        maximized: false,
        minimized: false,
        restoreBounds: null,
        destroyCleanup,
      };

      const initialBounds = computeInitialBounds(config);
      applyBounds(el, initialBounds);
      windowLayer.appendChild(el);
      openWindows.set(appId, win);

      setupDrag(win, titleBar);
      setupResizeHandles(win);
      focusWindow(appId);
    }

    // Keep open windows inside the viewport when the browser window resizes
    window.addEventListener("resize", () => {
      openWindows.forEach((win) => {
        if (win.maximized) return;
        applyBounds(win.element, clampBoundsToWorkspace(readBounds(win.element)));
      });
    });

    return {
      openApp,
      /**
       * Opens (or focuses) a standalone dynamic window (e.g. a Text Editor window per file).
       */
      openDynamicWindow(winId, config) {
        const existing = openWindows.get(winId);
        if (existing) {
          if (existing.minimized) restoreWindow(winId);
          else focusWindow(winId);
          return existing;
        }

        const { el, titleBar, destroyCleanup } = createWindowElement(winId, config);
        const win = {
          appId: winId,
          element: el,
          maximized: false,
          minimized: false,
          restoreBounds: null,
          destroyCleanup,
        };

        const initialBounds = computeInitialBounds(config);
        applyBounds(el, initialBounds);
        windowLayer.appendChild(el);
        openWindows.set(winId, win);

        setupDrag(win, titleBar);
        setupResizeHandles(win);
        focusWindow(winId);
        return win;
      },
      setWindowTitle(winId, nextTitle) {
        const win = openWindows.get(winId);
        if (!win) return;
        const titleEl = win.element.querySelector(".window-title");
        if (titleEl) titleEl.textContent = nextTitle;
        win.element.setAttribute("aria-label", nextTitle);
      },
      closeWindow,
      minimizeWindow,
      restoreWindow,
      toggleMaximize,
      focusWindow,
      getOpenWindows() {
        const list = [];
        openWindows.forEach((win, id) => {
          const titleEl = win.element.querySelector(".window-title");
          const iconEl = win.element.querySelector(".window-title-icon");
          list.push({
            id,
            title: titleEl ? titleEl.textContent : id,
            icon: iconEl ? iconEl.getAttribute("src") : "",
            minimized: win.minimized,
            focused: focusedAppId === id && !win.minimized,
          });
        });
        return list;
      },
      restoreOrFocus(winId) {
        const win = openWindows.get(winId);
        if (!win) return;
        if (win.minimized) restoreWindow(winId);
        else focusWindow(winId);
      },
    };
  }

  window.UbuntuWindowManager = { createWindowManager };
})();
