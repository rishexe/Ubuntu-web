// Ubuntu Web Desktop — Terminal Interface (Milestone 6)
// Connects the terminal UI to the pluggable shell engine (window.UbuntuShell).
// Features: colored ls output, Tab autocomplete, Up/Down history, Ctrl+L, Ctrl+C.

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

  /**
   * Builds the Terminal DOM element wired to UbuntuFS + UbuntuShell.
   * @param {{
   *   fs: ReturnType<typeof window.UbuntuFS.createFilesystem>,
   *   shell?: ReturnType<typeof window.UbuntuShell.createShell>
   * }} options
   */
  function createTerminalApp({ fs, shell: providedShell }) {
    const history = [];
    let historyIndex = 0;

    const shell =
      providedShell ||
      window.UbuntuShell.createShell({
        fs,
        getHistory: () => history.slice(),
      });

    const container = document.createElement("div");
    container.className = "terminal-app";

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
    input.setAttribute("aria-label", "Terminal command input");

    inputRow.append(inputPrompt, input);
    container.append(output, inputRow);

    function refreshPrompt() {
      const next = createPromptSpan(fs.path.formatPrompt(shell.getCwd()));
      inputPrompt.replaceWith(next);
      inputPrompt = next;
    }

    function scrollToBottom() {
      container.scrollTop = container.scrollHeight;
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

    // Welcome banner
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

    // If cwd gets removed from Files, safely drop back to home directory
    const unsubscribe = fs.onChange(() => {
      if (!fs.exists(shell.getCwd(), "/")) {
        shell.setCwd(fs.HOME_PATH);
        refreshPrompt();
      }
    });

    container._onWindowClose = unsubscribe;

    container.addEventListener("click", () => {
      const selection = window.getSelection();
      if (selection && selection.toString().length > 0) return;
      input.focus();
    });

    requestAnimationFrame(() => input.focus());

    return container;
  }

  window.UbuntuApps = window.UbuntuApps || {};
  window.UbuntuApps.createTerminalApp = createTerminalApp;
})();
