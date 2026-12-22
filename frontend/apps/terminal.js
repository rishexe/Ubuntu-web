// Ubuntu Web Desktop — Terminal Interface (Milestones 3 & 4)
// Connects to the shared IndexedDB filesystem (window.UbuntuFS) for basic
// file commands so Terminal & Files stay live-synced.
// Final shell architecture (pipes, redirection, scripting, runtime) is decided in M5–M6.

(function () {
  const MAX_HISTORY = 100;

  /**
   * Minimal tokenizer supporting single/double quotes for filenames with spaces.
   */
  function tokenize(input) {
    const tokens = [];
    const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let match;
    while ((match = regex.exec(input)) !== null) {
      tokens.push(match[1] ?? match[2] ?? match[3]);
    }
    return tokens;
  }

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
   * Builds the Terminal DOM element connected to the shared filesystem.
   * @param {{
   *   fs: ReturnType<typeof window.UbuntuFS.createFilesystem>,
   *   onCommand?: (raw: string, helpers: object) => void
   * }} options
   */
  function createTerminalApp({ fs, onCommand }) {
    let cwd = fs.HOME_PATH;
    const history = [];
    let historyIndex = 0;

    const container = document.createElement("div");
    container.className = "terminal-app";

    const output = document.createElement("div");
    output.className = "terminal-output";
    output.setAttribute("role", "log");
    output.setAttribute("aria-live", "polite");

    const inputRow = document.createElement("div");
    inputRow.className = "terminal-input-row";

    let inputPrompt = createPromptSpan(fs.path.formatPrompt(cwd));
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
      const next = createPromptSpan(fs.path.formatPrompt(cwd));
      inputPrompt.replaceWith(next);
      inputPrompt = next;
    }

    function scrollToBottom() {
      container.scrollTop = container.scrollHeight;
    }

    function print(text, className = "") {
      const pre = document.createElement("pre");
      pre.className = `term-line ${className}`.trim();
      pre.textContent = text;
      output.appendChild(pre);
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

    const helpers = {
      print,
      clear,
      getCwd: () => cwd,
      setCwd(nextCwd) {
        cwd = nextCwd;
        refreshPrompt();
      },
    };

    async function runSharedFsCommand(rawCommand) {
      const tokens = tokenize(rawCommand);
      if (tokens.length === 0) return;

      const [cmd, ...args] = tokens;

      try {
        switch (cmd) {
          case "help":
            print(
              [
                "Ubuntu Web Terminal (Milestone 4 — shared IndexedDB filesystem)",
                "Available basic commands:",
                "  pwd              Print working directory",
                "  ls [path]        List files and folders",
                "  cd [path]        Change directory (supports ~, ., ..)",
                "  cat <file>       Display file contents",
                "  mkdir [-p] <dir> Create directory",
                "  touch <file>     Create empty file or update timestamp",
                "  rm [-r] <target> Remove file or directory",
                "  mv <src> <dest>  Move or rename file/directory",
                "  echo <text>      Print text",
                "  whoami           Print current user",
                "  date             Show current date/time",
                "  clear            Clear terminal (or Ctrl+L)",
                "",
                "Pipes, redirection, scripts & advanced commands arrive in Milestones 5–6.",
              ].join("\n"),
              "term-output-info"
            );
            break;

          case "clear":
            clear();
            break;

          case "whoami":
            print("ubuntu");
            break;

          case "date":
            print(new Date().toString());
            break;

          case "echo":
            print(args.join(" "));
            break;

          case "pwd":
            print(cwd);
            break;

          case "cd": {
            const target = args[0] || "~";
            const abs = fs.path.normalize(target, cwd);
            const node = fs.stat(abs, "/");
            if (node.type !== "dir") {
              print(`cd: ${target}: Not a directory`, "term-output-error");
              return;
            }
            cwd = node.path;
            refreshPrompt();
            break;
          }

          case "ls": {
            const target = args[0] || cwd;
            const items = fs.listDir(target, cwd);
            if (items.length === 0) return;
            const formatted = items
              .map((item) => (item.type === "dir" ? `${item.name}/` : item.name))
              .join("  ");
            print(formatted);
            break;
          }

          case "cat": {
            if (args.length === 0) {
              print("cat: missing file operand", "term-output-error");
              return;
            }
            const content = fs.readFile(args[0], cwd);
            if (content.length > 0) print(content);
            break;
          }

          case "mkdir": {
            const recursive = args.includes("-p");
            const targets = args.filter((arg) => arg !== "-p");
            if (targets.length === 0) {
              print("mkdir: missing operand", "term-output-error");
              return;
            }
            for (const target of targets) {
              await fs.mkdir(target, { cwd, recursive });
            }
            break;
          }

          case "touch": {
            if (args.length === 0) {
              print("touch: missing file operand", "term-output-error");
              return;
            }
            for (const target of args) {
              await fs.touch(target, cwd);
            }
            break;
          }

          case "rm": {
            const recursive = args.some((a) => a === "-r" || a === "-rf" || a === "-fr");
            const targets = args.filter((a) => !a.startsWith("-"));
            if (targets.length === 0) {
              print("rm: missing operand", "term-output-error");
              return;
            }
            for (const target of targets) {
              await fs.remove(target, { cwd, recursive });
            }
            break;
          }

          case "mv": {
            if (args.length < 2) {
              print("mv: missing destination file operand", "term-output-error");
              return;
            }
            await fs.move(args[0], args[1], cwd);
            break;
          }

          default:
            print(
              `${cmd}: command not implemented yet (full shell architecture arrives in M5–M6). Type 'help'.`,
              "term-output-error"
            );
        }
      } catch (err) {
        print(`${cmd}: ${err.message}`, "term-output-error");
      }
    }

    const commandHandler = onCommand || runSharedFsCommand;

    // Welcome banner
    print(
      `Welcome to Ubuntu Web Desktop (M4 shared filesystem: ${
        fs.getStorageMode() === "indexeddb" ? "IndexedDB" : "in-memory"
      })\nType 'help' for available commands. Changes sync live with Files.\n`,
      "term-output-muted"
    );

    async function submitCommand() {
      const raw = input.value;
      const promptPath = fs.path.formatPrompt(cwd);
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
        await commandHandler(raw, helpers);
      } finally {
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
      }
    });

    // If cwd gets removed from Files, safely drop back to home directory
    const unsubscribe = fs.onChange(() => {
      if (!fs.exists(cwd, "/")) {
        cwd = fs.HOME_PATH;
        refreshPrompt();
      }
    });

    app_cleanup(container, unsubscribe);

    container.addEventListener("click", () => {
      const selection = window.getSelection();
      if (selection && selection.toString().length > 0) return;
      input.focus();
    });

    requestAnimationFrame(() => input.focus());

    return container;
  }

  function app_cleanup(el, fn) {
    el._onWindowClose = fn;
  }

  window.UbuntuApps = window.UbuntuApps || {};
  window.UbuntuApps.createTerminalApp = createTerminalApp;
})();
