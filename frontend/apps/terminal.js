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

  /**
   * Opens an authentic modal `vi`/`vim` editor inside the active terminal pane.
   */
  function openViEditor(pane, fs, cwd, opts, onExit) {
    let filePath = opts.path;
    let displayName = opts.displayName || (filePath ? fs.path.basename(filePath) : "[No Name]");
    let lines = opts.content === "" ? [""] : opts.content.replace(/\r/g, "").replace(/\n$/, "").split("\n");
    if (lines.length === 0) lines = [""];

    let row = 0;
    let col = 0;
    let mode = "normal"; // "normal" | "insert" | "command" | "search"
    let dirty = false;
    let showLineNums = false;
    let cmdBuffer = "";
    let statusMsg = opts.isNew
      ? `"${displayName}" [New]`
      : `"${displayName}" ${lines.length}L, ${opts.content.length}B`;
    let statusError = false;
    let pendingKey = "";
    let yankLine = null;
    let lastSearch = "";
    const undoStack = [];

    const overlay = document.createElement("div");
    overlay.className = "vi-editor";
    overlay.tabIndex = 0;
    overlay.setAttribute("role", "region");
    overlay.setAttribute("aria-label", `vi editor: ${displayName}`);

    const screen = document.createElement("div");
    screen.className = "vi-screen";

    const statusBar = document.createElement("div");
    statusBar.className = "vi-statusbar";
    const statusLeft = document.createElement("span");
    const statusRight = document.createElement("span");
    statusBar.append(statusLeft, statusRight);

    overlay.append(screen, statusBar);
    pane.appendChild(overlay);

    function snapshotUndo() {
      undoStack.push({ lines: lines.slice(), row, col });
      if (undoStack.length > 60) undoStack.shift();
    }

    function clampCursor() {
      row = Math.max(0, Math.min(row, lines.length - 1));
      const maxCol = mode === "insert" ? lines[row].length : Math.max(0, lines[row].length - 1);
      col = Math.max(0, Math.min(col, maxCol));
    }

    function setMsg(text, isErr = false) {
      statusMsg = text;
      statusError = isErr;
    }

    function render() {
      clampCursor();
      screen.textContent = "";

      const numWidth = String(lines.length).length;

      lines.forEach((lineText, r) => {
        const lineEl = document.createElement("div");
        lineEl.className = "vi-line";

        if (showLineNums) {
          const numEl = document.createElement("span");
          numEl.className = "vi-lnum";
          numEl.textContent = `${String(r + 1).padStart(numWidth)} `;
          lineEl.appendChild(numEl);
        }

        const contentEl = document.createElement("span");
        contentEl.className = "vi-line-text";

        if (r === row) {
          const before = lineText.slice(0, col);
          const ch = lineText[col] ?? " ";
          const after = lineText.slice(col + 1);

          if (before) contentEl.appendChild(document.createTextNode(before));

          const curSpan = document.createElement("span");
          curSpan.className = mode === "insert" ? "vi-cursor-insert" : "vi-cursor-normal";
          if (mode === "insert") {
            curSpan.textContent = "";
            contentEl.appendChild(curSpan);
            contentEl.appendChild(document.createTextNode(lineText.slice(col) || " "));
          } else {
            curSpan.textContent = ch;
            contentEl.appendChild(curSpan);
            if (after) contentEl.appendChild(document.createTextNode(after));
          }
        } else {
          contentEl.textContent = lineText || " ";
        }

        lineEl.appendChild(contentEl);
        screen.appendChild(lineEl);
      });

      // Classic vi `~` empty lines below EOF
      const fillerCount = Math.max(3, 14 - lines.length);
      for (let i = 0; i < fillerCount; i += 1) {
        const tilde = document.createElement("div");
        tilde.className = "vi-line vi-tilde";
        tilde.textContent = "~";
        screen.appendChild(tilde);
      }

      // Scroll active row into view
      const activeEl = screen.children[row];
      if (activeEl && typeof activeEl.scrollIntoView === "function") {
        activeEl.scrollIntoView({ block: "nearest" });
      }

      // Status bar
      statusLeft.className = statusError ? "vi-err" : "";
      if (mode === "command") {
        statusLeft.textContent = `:${cmdBuffer}`;
      } else if (mode === "search") {
        statusLeft.textContent = `/${cmdBuffer}`;
      } else if (mode === "insert") {
        statusLeft.textContent = "-- INSERT --";
      } else {
        statusLeft.textContent = statusMsg;
      }

      statusRight.textContent = `${row + 1},${col + 1}`;
    }

    async function saveBuffer(targetArg) {
      let savePath = filePath;
      let saveLabel = displayName;
      if (targetArg) {
        savePath = fs.path.normalize(targetArg, cwd);
        saveLabel = targetArg;
      }
      if (!savePath) {
        setMsg("E32: No file name", true);
        return false;
      }
      const text = `${lines.join("\n")}\n`;
      try {
        await fs.writeFile(savePath, text, "/");
        filePath = savePath;
        displayName = saveLabel;
        dirty = false;
        setMsg(`"${displayName}" ${lines.length}L, ${text.length}B written`);
        return true;
      } catch (err) {
        setMsg(`E212: Can't open file for writing: ${err.message}`, true);
        return false;
      }
    }

    function quitEditor() {
      overlay.remove();
      onExit();
    }

    function findNext(pattern) {
      if (!pattern) return;
      for (let offset = 1; offset <= lines.length; offset += 1) {
        const r = (row + offset) % lines.length;
        const idx = lines[r].indexOf(pattern, r === row ? col + 1 : 0);
        if (idx !== -1) {
          row = r;
          col = idx;
          setMsg(`/${pattern}`);
          return;
        }
      }
      setMsg(`E486: Pattern not found: ${pattern}`, true);
    }

    async function runExCommand(rawCmd) {
      const cmd = rawCmd.trim();
      if (!cmd) return;

      if (/^\d+$/.test(cmd)) {
        row = Math.max(0, Math.min(parseInt(cmd, 10) - 1, lines.length - 1));
        col = 0;
        return;
      }
      if (cmd === "set nu" || cmd === "set number") {
        showLineNums = true;
        setMsg("");
        return;
      }
      if (cmd === "set nonu" || cmd === "set nonumber") {
        showLineNums = false;
        setMsg("");
        return;
      }
      if (cmd === "q!") {
        quitEditor();
        return;
      }
      if (cmd === "q") {
        if (dirty) {
          setMsg("E37: No write since last change (add ! to override)", true);
        } else {
          quitEditor();
        }
        return;
      }
      if (cmd === "wq" || cmd === "x" || cmd === "wq!") {
        const ok = await saveBuffer();
        if (ok) quitEditor();
        return;
      }
      if (cmd === "w" || cmd.startsWith("w ")) {
        const arg = cmd.slice(1).trim();
        await saveBuffer(arg || undefined);
        return;
      }
      if (cmd.startsWith("wq ")) {
        const ok = await saveBuffer(cmd.slice(3).trim());
        if (ok) quitEditor();
        return;
      }

      setMsg(`E492: Not an editor command: ${cmd}`, true);
    }

    overlay.addEventListener("keydown", async (event) => {
      event.preventDefault();
      event.stopPropagation();

      const key = event.key;

      // Command or Search mode
      if (mode === "command" || mode === "search") {
        if (key === "Escape") {
          mode = "normal";
          cmdBuffer = "";
          setMsg("");
          render();
          return;
        }
        if (key === "Enter") {
          const prevMode = mode;
          const entered = cmdBuffer;
          mode = "normal";
          cmdBuffer = "";
          if (prevMode === "command") {
            await runExCommand(entered);
          } else {
            lastSearch = entered;
            findNext(entered);
          }
          render();
          return;
        }
        if (key === "Backspace") {
          if (cmdBuffer.length === 0) {
            mode = "normal";
            setMsg("");
          } else {
            cmdBuffer = cmdBuffer.slice(0, -1);
          }
          render();
          return;
        }
        if (key.length === 1 && !event.ctrlKey && !event.metaKey) {
          cmdBuffer += key;
          render();
        }
        return;
      }

      // Insert mode
      if (mode === "insert") {
        if (key === "Escape") {
          mode = "normal";
          col = Math.max(0, col - 1);
          setMsg("");
          render();
          return;
        }
        if (key === "ArrowLeft") { col = Math.max(0, col - 1); render(); return; }
        if (key === "ArrowRight") { col = Math.min(lines[row].length, col + 1); render(); return; }
        if (key === "ArrowUp") { row = Math.max(0, row - 1); render(); return; }
        if (key === "ArrowDown") { row = Math.min(lines.length - 1, row + 1); render(); return; }
        if (key === "Enter") {
          snapshotUndo();
          const left = lines[row].slice(0, col);
          const right = lines[row].slice(col);
          lines.splice(row, 1, left, right);
          row += 1;
          col = 0;
          dirty = true;
          render();
          return;
        }
        if (key === "Backspace") {
          snapshotUndo();
          if (col > 0) {
            lines[row] = lines[row].slice(0, col - 1) + lines[row].slice(col);
            col -= 1;
            dirty = true;
          } else if (row > 0) {
            const prevLen = lines[row - 1].length;
            lines[row - 1] += lines[row];
            lines.splice(row, 1);
            row -= 1;
            col = prevLen;
            dirty = true;
          }
          render();
          return;
        }
        if (key === "Tab") {
          snapshotUndo();
          lines[row] = `${lines[row].slice(0, col)}    ${lines[row].slice(col)}`;
          col += 4;
          dirty = true;
          render();
          return;
        }
        if (key.length === 1 && !event.ctrlKey && !event.metaKey) {
          snapshotUndo();
          lines[row] = lines[row].slice(0, col) + key + lines[row].slice(col);
          col += 1;
          dirty = true;
          render();
        }
        return;
      }

      // Normal mode
      if (pendingKey === "d" && key === "d") {
        snapshotUndo();
        yankLine = lines[row];
        if (lines.length === 1) lines[0] = "";
        else lines.splice(row, 1);
        pendingKey = "";
        dirty = true;
        setMsg("");
        render();
        return;
      }
      if (pendingKey === "y" && key === "y") {
        yankLine = lines[row];
        pendingKey = "";
        setMsg("1 line yanked");
        render();
        return;
      }
      if (pendingKey === "g" && key === "g") {
        row = 0;
        col = 0;
        pendingKey = "";
        render();
        return;
      }
      pendingKey = "";

      switch (key) {
        case "h":
        case "ArrowLeft":
          col -= 1;
          break;
        case "l":
        case "ArrowRight":
          col += 1;
          break;
        case "j":
        case "ArrowDown":
          row += 1;
          break;
        case "k":
        case "ArrowUp":
          row -= 1;
          break;
        case "0":
        case "Home":
          col = 0;
          break;
        case "$":
        case "End":
          col = Math.max(0, lines[row].length - 1);
          break;
        case "w": {
          const rest = lines[row].slice(col + 1);
          const m = rest.match(/\s+\S/);
          if (m) col += 1 + m.index + m[0].length - 1;
          else if (row < lines.length - 1) { row += 1; col = 0; }
          break;
        }
        case "b": {
          const prev = lines[row].slice(0, col);
          const idx = prev.trimEnd().lastIndexOf(" ");
          if (col === 0 && row > 0) { row -= 1; col = Math.max(0, lines[row].length - 1); }
          else col = idx === -1 ? 0 : idx + 1;
          break;
        }
        case "G":
          row = lines.length - 1;
          col = 0;
          break;
        case "g":
        case "d":
        case "y":
          pendingKey = key;
          break;
        case "i":
          mode = "insert";
          break;
        case "I":
          col = 0;
          mode = "insert";
          break;
        case "a":
          if (lines[row].length > 0) col += 1;
          mode = "insert";
          break;
        case "A":
          col = lines[row].length;
          mode = "insert";
          break;
        case "o":
          snapshotUndo();
          lines.splice(row + 1, 0, "");
          row += 1;
          col = 0;
          mode = "insert";
          dirty = true;
          break;
        case "O":
          snapshotUndo();
          lines.splice(row, 0, "");
          col = 0;
          mode = "insert";
          dirty = true;
          break;
        case "x":
          if (lines[row].length > 0) {
            snapshotUndo();
            lines[row] = lines[row].slice(0, col) + lines[row].slice(col + 1);
            dirty = true;
          }
          break;
        case "p":
          if (yankLine !== null) {
            snapshotUndo();
            lines.splice(row + 1, 0, yankLine);
            row += 1;
            col = 0;
            dirty = true;
          }
          break;
        case "P":
          if (yankLine !== null) {
            snapshotUndo();
            lines.splice(row, 0, yankLine);
            col = 0;
            dirty = true;
          }
          break;
        case "u": {
          const prev = undoStack.pop();
          if (prev) {
            lines = prev.lines;
            row = prev.row;
            col = prev.col;
            setMsg("undid last change");
          } else {
            setMsg("Already at oldest change");
          }
          break;
        }
        case "n":
          if (lastSearch) findNext(lastSearch);
          break;
        case ":":
          mode = "command";
          cmdBuffer = "";
          break;
        case "/":
          mode = "search";
          cmdBuffer = "";
          break;
        default:
          break;
      }

      render();
    });

    overlay.addEventListener("click", (event) => {
      event.stopPropagation();
      overlay.focus();
    });

    render();
    requestAnimationFrame(() => overlay.focus());
  }

  /**
   * Inline stdin collector for `cat > file.txt` and C/C++ binaries using scanf/cin.
   * Press Ctrl+D (or click Run / Save) to send EOF, Ctrl+C to cancel.
   */
  function openStdinCollector(pane, req, onDone) {
    const wrap = document.createElement("div");
    wrap.className = "term-stdin-box";

    const tip = document.createElement("div");
    tip.className = "term-stdin-tip";
    const actionLabel = req.kind === "exec" ? "Run" : "Save";
    tip.textContent =
      req.kind === "exec"
        ? `Program input for ${req.label} (type lines, then press Ctrl+D or click Run; Ctrl+C cancels):`
        : `Typing into ${req.label} (press Ctrl+D or click Save when done; Ctrl+C cancels):`;

    const textarea = document.createElement("textarea");
    textarea.className = "term-stdin-input";
    textarea.rows = 3;
    textarea.spellcheck = false;
    textarea.setAttribute("aria-label", tip.textContent);

    const actions = document.createElement("div");
    actions.className = "term-stdin-actions";

    const sendBtn = document.createElement("button");
    sendBtn.type = "button";
    sendBtn.className = "term-stdin-btn primary";
    sendBtn.textContent = `${actionLabel} (Ctrl+D)`;

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "term-stdin-btn";
    cancelBtn.textContent = "Cancel (Ctrl+C)";

    actions.append(sendBtn, cancelBtn);
    wrap.append(tip, textarea, actions);
    pane.appendChild(wrap);

    function finish(cancelled) {
      const text = textarea.value;
      const finalPayload = text && !text.endsWith("\n") ? `${text}\n` : text;
      if (!cancelled && text) {
        const echo = document.createElement("pre");
        echo.className = "term-line";
        echo.textContent = text;
        wrap.replaceWith(echo);
      } else {
        wrap.remove();
      }
      onDone(finalPayload, cancelled);
    }

    sendBtn.addEventListener("click", () => finish(false));
    cancelBtn.addEventListener("click", () => finish(true));

    textarea.addEventListener("keydown", (event) => {
      if (event.ctrlKey && event.key.toLowerCase() === "d") {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      } else if (event.ctrlKey && event.key.toLowerCase() === "c") {
        event.preventDefault();
        event.stopPropagation();
        finish(true);
      }
    });

    requestAnimationFrame(() => {
      textarea.focus();
      pane.scrollTop = pane.scrollHeight;
    });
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
        if (result.viOpen) {
          output.hidden = true;
          inputRow.hidden = true;
          openViEditor(pane, fs, shell.getCwd(), result.viOpen, () => {
            output.hidden = false;
            inputRow.hidden = false;
            refreshPrompt();
            input.disabled = false;
            input.focus();
            scrollToBottom();
          });
          return;
        }
        if (result.stdinCollect) {
          const req = result.stdinCollect;
          inputRow.hidden = true;
          openStdinCollector(pane, req, async (collected, cancelled) => {
            if (cancelled) {
              print("^C", "term-output-muted");
            } else if (req.kind === "file") {
              try {
                const prev =
                  req.mode === ">>" && fs.exists(req.path, "/")
                    ? fs.readFile(req.path, "/")
                    : "";
                await fs.writeFile(req.path, req.mode === ">>" ? prev + collected : collected, "/");
              } catch (err) {
                print(`bash: ${req.label}: ${err.message}`, "term-output-error");
              }
            } else if (req.kind === "exec") {
              print("Running...", "term-output-muted");
              try {
                const execRes = await window.UbuntuCompiler.compileAndExecute({
                  language: req.meta.language || "c",
                  source: req.meta.source,
                  filename: req.meta.sourceFile || "main.c",
                  flags: Array.isArray(req.meta.flags) ? req.meta.flags : [],
                  args: req.args || [],
                  stdin: collected,
                });
                if (!execRes.compiled) {
                  print(execRes.compileStderr || `${req.label}: failed to execute`, "term-output-error");
                } else {
                  if (execRes.stdout) print(execRes.stdout);
                  if (execRes.stderr) print(execRes.stderr, "term-output-error");
                  if (execRes.timedOut) print("Execution timed out.", "term-output-error");
                }
              } catch (err) {
                print(`${req.label}: ${err.message}`, "term-output-error");
              }
            }
            inputRow.hidden = false;
            refreshPrompt();
            input.disabled = false;
            input.focus();
            scrollToBottom();
          });
          return;
        }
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
        if (!inputRow.hidden) {
          refreshPrompt();
          input.disabled = false;
          input.focus();
          scrollToBottom();
        }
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
