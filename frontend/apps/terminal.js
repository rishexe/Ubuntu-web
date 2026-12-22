// Ubuntu Web Desktop — Terminal Interface with Multiple Tabs (M6–M8)
// Connects each tab to its own pluggable UbuntuShell sharing the same UbuntuFS.
// Features: multi-tabs, colored ls/grep output, Tab autocomplete, Up/Down history, Ctrl+L, Ctrl+C.

(function () {
  const MAX_HISTORY = 200;

  function createPromptSpan(cwdText) {
    const prompt = document.createElement("span");
    prompt.className = "term-prompt-wrap";

    const userHost = document.createElement("span");
    userHost.className = "term-prompt";
    userHost.textContent = "ubuntu@ubuntu-web";

    const colon = document.createTextNode(":");

    const path = document.createElement("span");
    path.className = "term-path";
    path.textContent = cwdText;

    const dollar = document.createTextNode("$ ");

    prompt.append(userHost, colon, path, dollar);
    return prompt;
  }

  function createTerminalSession(fs, tabLabel, onTitleChange) {
    const history = [];
    let historyIndex = 0;

    const shell = window.UbuntuShell.createShell({
      fs,
      getHistory: () => history.slice(),
    });

    const pane = document.createElement("div");
    pane.className = "terminal-pane";

    const output = document.createElement("div");
    output.className = "terminal-output";
    output.setAttribute("role", "log");
    output.setAttribute("aria-live", "polite");

    const inputRow = document.createElement("div");
    inputRow.className = "terminal-input-row";

    let inputPrompt = createPromptSpan(fs.path.formatPrompt(shell.getCwd()));
    const input = document.createElement("input");
    input.type = "text";
    input.className = "terminal-input";
    input.spellcheck = false;
    input.autocomplete = "off";
    input.autocapitalize = "off";
    input.setAttribute("aria-label", `${tabLabel} command input`);

    inputRow.append(inputPrompt, input);
    pane.append(output, inputRow);

    function refreshPrompt() {
      const promptPath = fs.path.formatPrompt(shell.getCwd());
      const next = createPromptSpan(promptPath);
      inputPrompt.replaceWith(next);
      inputPrompt = next;
      if (onTitleChange) onTitleChange(promptPath);
    }

    function scrollToBottom() {
      pane.scrollTop = pane.scrollHeight;
    }

    function print(text, className = "") {
      if (!text) return;
      const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text;
      const pre = document.createElement("pre");
      pre.className = `term-line ${className}`.trim();
      pre.textContent = trimmed;
      output.appendChild(pre);
      scrollToBottom();
    }

    function printRichLines(richLines) {
      richLines.forEach((segments) => {
        const line = document.createElement("pre");
        line.className = "term-line";
        if (segments.length === 0) {
          line.textContent = " ";
        } else {
          segments.forEach((seg) => {
            if (!seg.className) {
              line.appendChild(document.createTextNode(seg.text));
            } else {
              const span = document.createElement("span");
              span.className = seg.className;
              span.textContent = seg.text;
              line.appendChild(span);
            }
          });
        }
        output.appendChild(line);
      });
      scrollToBottom();
    }

    function printEcho(rawCommand, promptPath) {
      const row = document.createElement("div");
      row.className = "term-line term-echo";
      row.append(createPromptSpan(promptPath), document.createTextNode(rawCommand));
      output.appendChild(row);
    }

    function clear() {
      output.textContent = "";
    }

    print(
      `Welcome to Ubuntu Web Desktop 24.04 LTS (${
        fs.getStorageMode() === "indexeddb" ? "IndexedDB persistent FS" : "in-memory FS"
      })\nType 'help' for commands, 'man <cmd>' for usage, Tab to autocomplete.\n`,
      "term-output-muted"
    );

    async function submitCommand() {
      const raw = input.value;
      const promptPath = fs.path.formatPrompt(shell.getCwd());
      printEcho(raw, promptPath);

      if (raw.trim()) {
        if (history[history.length - 1] !== raw) {
          history.push(raw);
          if (history.length > MAX_HISTORY) history.shift();
        }
      }
      historyIndex = history.length;

      input.value = "";
      input.disabled = true;
      try {
        const result = await shell.execute(raw);
        if (result.clear) clear();
        if (result.richLines && result.richLines.length > 0) {
          printRichLines(result.richLines);
        } else if (result.stdout) {
          print(result.stdout);
        }
        if (result.stderr) {
          print(result.stderr, "term-output-error");
        }
      } catch (err) {
        print(err.message || "Unexpected shell error", "term-output-error");
      } finally {
        refreshPrompt();
        input.disabled = false;
        input.focus();
        scrollToBottom();
      }
    }

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submitCommand();
        return;
      }

      if (event.key === "Tab") {
        event.preventDefault();
        const { line, suggestions } = shell.autocomplete(input.value);
        input.value = line;
        if (suggestions.length > 1) {
          printEcho(line, fs.path.formatPrompt(shell.getCwd()));
          print(suggestions.join("  "), "term-output-info");
        }
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (history.length === 0) return;
        historyIndex = Math.max(0, historyIndex - 1);
        input.value = history[historyIndex] || "";
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (history.length === 0) return;
        historyIndex = Math.min(history.length, historyIndex + 1);
        input.value = historyIndex === history.length ? "" : history[historyIndex];
        return;
      }

      if (event.ctrlKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        clear();
        return;
      }

      if (event.ctrlKey && event.key.toLowerCase() === "c") {
        event.preventDefault();
        printEcho(`${input.value}^C`, fs.path.formatPrompt(shell.getCwd()));
        input.value = "";
        scrollToBottom();
      }
    });

    pane.addEventListener("click", () => {
      const selection = window.getSelection();
      if (selection && selection.toString().length > 0) return;
      input.focus();
    });

    return {
      pane,
      focus: () => input.focus(),
      syncCwd() {
        if (!fs.exists(shell.getCwd(), "/")) {
          shell.setCwd(fs.HOME_PATH);
          refreshPrompt();
        }
      },
    };
  }

  /**
   * Builds the multi-tab Terminal app DOM element.
   */
  function createTerminalApp({ fs }) {
    const container = document.createElement("div");
    container.className = "terminal-app";

    const tabBar = document.createElement("div");
    tabBar.className = "terminal-tabbar";

    const tabsList = document.createElement("div");
    tabsList.className = "terminal-tabs";

    const newTabBtn = document.createElement("button");
    newTabBtn.type = "button";
    newTabBtn.className = "terminal-new-tab";
    newTabBtn.textContent = "+";
    newTabBtn.title = "New terminal tab";
    newTabBtn.setAttribute("aria-label", "New terminal tab");

    tabBar.append(tabsList, newTabBtn);

    const panesWrap = document.createElement("div");
    panesWrap.className = "terminal-panes";

    container.append(tabBar, panesWrap);

    const tabs = [];
    let activeTabId = null;
    let nextTabId = 1;

    function activateTab(id) {
      activeTabId = id;
      tabs.forEach((tab) => {
        const isActive = tab.id === id;
        tab.button.classList.toggle("active", isActive);
        tab.session.pane.hidden = !isActive;
      });
      const current = tabs.find((t) => t.id === id);
      if (current) requestAnimationFrame(() => current.session.focus());
    }

    function closeTab(id) {
      if (tabs.length <= 1) return;
      const idx = tabs.findIndex((t) => t.id === id);
      if (idx === -1) return;
      const [removed] = tabs.splice(idx, 1);
      removed.button.remove();
      removed.session.pane.remove();
      if (activeTabId === id) {
        const fallback = tabs[Math.max(0, idx - 1)];
        if (fallback) activateTab(fallback.id);
      }
    }

    function addTab() {
      const id = nextTabId++;
      const labelEl = document.createElement("span");
      labelEl.className = "terminal-tab-label";
      labelEl.textContent = `ubuntu: ~`;

      const closeEl = document.createElement("span");
      closeEl.className = "terminal-tab-close";
      closeEl.textContent = "×";
      closeEl.title = "Close tab";
      closeEl.addEventListener("click", (event) => {
        event.stopPropagation();
        closeTab(id);
      });

      const tabBtn = document.createElement("button");
      tabBtn.type = "button";
      tabBtn.className = "terminal-tab";
      tabBtn.append(labelEl, closeEl);
      tabBtn.addEventListener("click", () => activateTab(id));

      const session = createTerminalSession(fs, `Terminal ${id}`, (promptPath) => {
        labelEl.textContent = `ubuntu: ${promptPath}`;
      });

      tabs.push({ id, button: tabBtn, session });
      tabsList.appendChild(tabBtn);
      panesWrap.appendChild(session.pane);
      activateTab(id);
    }

    newTabBtn.addEventListener("click", addTab);

    const unsubscribe = fs.onChange(() => {
      tabs.forEach((tab) => tab.session.syncCwd());
    });
    container._onWindowClose = unsubscribe;

    addTab();
    return container;
  }

  window.UbuntuApps = window.UbuntuApps || {};
  window.UbuntuApps.createTerminalApp = createTerminalApp;
})();
