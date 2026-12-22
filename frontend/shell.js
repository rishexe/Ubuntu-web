// Ubuntu Web Desktop — Pure JS Linux-like Shell Engine (Milestone 6)
// Architecture (M5 Decision: Option C): Runs cleanly in pure JS on top of
// window.UbuntuFS with a pluggable interface so a WASM runtime can be mounted later.
//
// Supported shell features:
//   - Quotes ('...', "..."), backslash escapes, comments (#)
//   - Environment variables ($VAR, ${VAR}, $?, VAR=value, export, unset, env)
//   - Globs (* and ?)
//   - Pipes (|), redirection (>, >>, <), chaining (;, &&, ||)
//   - Basic Bash scripts (if/else/fi, for/in/do/done, while/do/done, exit)
//   - Simulated process info (ps, kill) — clearly labeled as simulated.

(function () {
  const MAX_SCRIPT_ITERATIONS = 500;
  const MAX_SCRIPT_DEPTH = 10;

  // --------------------------------------------------------------------------
  // Lexer / Tokenizer (preserves operators & quoting rules)
  // --------------------------------------------------------------------------
  function lex(input) {
    const tokens = [];
    let i = 0;
    const len = input.length;

    function pushWord(parts) {
      tokens.push({ type: "word", parts });
    }

    while (i < len) {
      const ch = input[i];

      if (ch === " " || ch === "\t" || ch === "\r") {
        i += 1;
        continue;
      }

      if (ch === "\n") {
        tokens.push({ type: "op", value: ";" });
        i += 1;
        continue;
      }

      // Comment starts at unquoted word boundary
      if (ch === "#") {
        while (i < len && input[i] !== "\n") i += 1;
        continue;
      }

      // Multi-char operators
      const two = input.slice(i, i + 2);
      if (two === "&&" || two === "||" || two === ">>") {
        tokens.push({ type: "op", value: two });
        i += 2;
        continue;
      }

      if (ch === "|" || ch === ";" || ch === ">" || ch === "<") {
        tokens.push({ type: "op", value: ch });
        i += 1;
        continue;
      }

      // Read a composite word preserving quote contexts for expansion/globbing
      const parts = [];
      let currentText = "";
      let currentMode = "unquoted";

      function flush(mode) {
        if (currentText.length > 0) {
          parts.push({ mode, text: currentText });
          currentText = "";
        }
      }

      while (i < len) {
        const c = input[i];
        if (c === " " || c === "\t" || c === "\r" || c === "\n") break;
        if (c === "|" || c === ";" || c === ">" || c === "<") break;
        if (c === "&" && input[i + 1] === "&") break;

        if (c === "'") {
          flush(currentMode);
          i += 1;
          let literal = "";
          while (i < len && input[i] !== "'") {
            literal += input[i];
            i += 1;
          }
          if (i < len) i += 1; // closing quote
          parts.push({ mode: "single", text: literal });
          continue;
        }

        if (c === '"') {
          flush(currentMode);
          i += 1;
          let str = "";
          while (i < len && input[i] !== '"') {
            if (input[i] === "\\" && i + 1 < len) {
              const next = input[i + 1];
              if (next === '"' || next === "\\" || next === "$" || next === "`") {
                str += next;
                i += 2;
                continue;
              }
            }
            str += input[i];
            i += 1;
          }
          if (i < len) i += 1; // closing quote
          parts.push({ mode: "double", text: str });
          continue;
        }

        if (c === "\\" && i + 1 < len) {
          flush(currentMode);
          parts.push({ mode: "single", text: input[i + 1] });
          i += 2;
          continue;
        }

        currentMode = "unquoted";
        currentText += c;
        i += 1;
      }

      flush(currentMode);
      if (parts.length === 0) parts.push({ mode: "single", text: "" });
      pushWord(parts);
    }

    return tokens;
  }

  function expandVars(text, getVar) {
    return text.replace(/\$\{([A-Za-z_?][A-Za-z0-9_]*)\}|\$([A-Za-z_?][A-Za-z0-9_]*)/g, (_, braced, plain) => {
      const name = braced || plain;
      return getVar(name) ?? "";
    });
  }

  function expandWordParts(parts, getVar, fs, cwd) {
    let value = "";
    let hasUnquotedGlob = false;

    for (const part of parts) {
      if (part.mode === "single") {
        value += part.text;
      } else if (part.mode === "double") {
        value += expandVars(part.text, getVar);
      } else {
        const expanded = expandVars(part.text, getVar);
        if (expanded.includes("*") || expanded.includes("?")) {
          hasUnquotedGlob = true;
        }
        value += expanded;
      }
    }

    if (!hasUnquotedGlob) return [value];
    return expandGlob(value, fs, cwd);
  }

  function expandGlob(pattern, fs, cwd) {
    const slashIdx = pattern.lastIndexOf("/");
    const dirPart = slashIdx === -1 ? "" : pattern.slice(0, slashIdx) || "/";
    const namePattern = slashIdx === -1 ? pattern : pattern.slice(slashIdx + 1);

    if (!namePattern.includes("*") && !namePattern.includes("?")) {
      return [pattern];
    }

    let entries = [];
    try {
      entries = fs.listDir(dirPart || cwd, cwd);
    } catch {
      return [pattern];
    }

    const regexStr =
      "^" +
      namePattern
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*")
        .replace(/\?/g, ".") +
      "$";
    const regex = new RegExp(regexStr);

    const matches = entries
      .filter((entry) => {
        if (entry.name.startsWith(".") && !namePattern.startsWith(".")) return false;
        return regex.test(entry.name);
      })
      .map((entry) => {
        if (!dirPart) return entry.name;
        return dirPart.endsWith("/") ? `${dirPart}${entry.name}` : `${dirPart}/${entry.name}`;
      });

    return matches.length > 0 ? matches : [pattern];
  }

  /**
   * Parses tokens into chained lists: [{ op: null|"&&"|"||", pipeline: [cmd, ...] }]
   */
  function parse(tokens) {
    const lists = [];
    let currentOp = null;
    let pipeline = [];
    let currentCmd = { words: [], redirects: [] };

    function finishCmd() {
      if (currentCmd.words.length > 0 || currentCmd.redirects.length > 0) {
        pipeline.push(currentCmd);
      }
      currentCmd = { words: [], redirects: [] };
    }

    function finishPipeline() {
      finishCmd();
      if (pipeline.length > 0) {
        lists.push({ op: currentOp, pipeline });
      }
      pipeline = [];
    }

    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.type === "op") {
        if (tok.value === "|") {
          finishCmd();
        } else if (tok.value === ";" || tok.value === "&&" || tok.value === "||") {
          finishPipeline();
          currentOp = tok.value === ";" ? null : tok.value;
        } else if (tok.value === ">" || tok.value === ">>" || tok.value === "<") {
          const next = tokens[i + 1];
          if (!next || next.type !== "word") {
            throw new Error(`syntax error near unexpected token '${tok.value}'`);
          }
          currentCmd.redirects.push({ type: tok.value, targetParts: next.parts });
          i += 1;
        }
      } else {
        currentCmd.words.push(tok.parts);
      }
    }

    finishPipeline();
    return lists;
  }

  // --------------------------------------------------------------------------
  // Helpers for text commands & chmod
  // --------------------------------------------------------------------------
  function parseFlags(args, valueFlags = new Set()) {
    const flags = new Set();
    const values = {};
    const positionals = [];
    let stopFlags = false;

    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (stopFlags) {
        positionals.push(arg);
        continue;
      }
      if (arg === "--") {
        stopFlags = true;
        continue;
      }
      if (arg.startsWith("-") && arg.length > 1) {
        // Support -n5 or -n 5
        const first = arg[1];
        if (valueFlags.has(first)) {
          if (arg.length > 2) {
            values[first] = arg.slice(2);
          } else if (i + 1 < args.length) {
            values[first] = args[i + 1];
            i += 1;
          }
          flags.add(first);
          continue;
        }
        // Support combined short flags like -la, -rf, -in
        if (/^-[a-zA-Z0-9]+$/.test(arg)) {
          for (let j = 1; j < arg.length; j += 1) {
            const f = arg[j];
            flags.add(f);
            if (valueFlags.has(f) && j === arg.length - 1 && i + 1 < args.length) {
              values[f] = args[i + 1];
              i += 1;
            }
          }
          continue;
        }
      }
      positionals.push(arg);
    }

    return { flags, values, positionals };
  }

  /**
   * Formats file size like GNU `ls -lh` (no space, K/M/G suffixes).
   */
  function formatGnuSize(bytes) {
    if (bytes < 1024) return String(bytes);
    const units = ["K", "M", "G", "T"];
    let val = bytes / 1024;
    let idx = 0;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx += 1;
    }
    return `${val < 10 ? val.toFixed(1) : Math.ceil(val)}${units[idx]}`;
  }

  /**
   * Converts GNU Basic Regular Expression (BRE) to JS RegExp source.
   */
  function breToJsRegex(pattern) {
    let out = "";
    for (let i = 0; i < pattern.length; i += 1) {
      const ch = pattern[i];
      if (ch === "\\" && i + 1 < pattern.length) {
        const next = pattern[i + 1];
        if ("+?{}()|".includes(next)) {
          out += next;
        } else {
          out += `\\${next}`;
        }
        i += 1;
      } else if ("+?{}()|".includes(ch)) {
        out += `\\${ch}`;
      } else {
        out += ch;
      }
    }
    return out;
  }

  /**
   * GNU `ls` default sort (case-insensitive, ignores leading dot for dotfiles).
   */
  function gnuLsCompare(a, b) {
    const na = a.name.replace(/^\.+/, "").toLowerCase();
    const nb = b.name.replace(/^\.+/, "").toLowerCase();
    if (na !== nb) return na.localeCompare(nb);
    return a.name.localeCompare(b.name);
  }

  function decodeEscapeSequences(text) {
    return text
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\r/g, "\r")
      .replace(/\\\\/g, "\\");
  }

  function splitLinesKeepContent(text) {
    if (text === "") return [];
    const lines = text.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    return lines;
  }

  function expandCharSet(spec) {
    let result = "";
    for (let i = 0; i < spec.length; i += 1) {
      if (spec[i + 1] === "-" && i + 2 < spec.length) {
        const start = spec.charCodeAt(i);
        const end = spec.charCodeAt(i + 2);
        const step = start <= end ? 1 : -1;
        for (let c = start; step > 0 ? c <= end : c >= end; c += step) {
          result += String.fromCharCode(c);
        }
        i += 2;
      } else {
        result += spec[i];
      }
    }
    return result;
  }

  function parseIndexList(listSpec) {
    const indices = new Set();
    for (const part of listSpec.split(",")) {
      const m = part.match(/^(\d+)(?:-(\d+))?$/);
      if (!m) continue;
      const start = parseInt(m[1], 10);
      const end = m[2] ? parseInt(m[2], 10) : start;
      for (let idx = start; idx <= end; idx += 1) {
        if (idx >= 1) indices.add(idx - 1);
      }
    }
    return indices;
  }

  function applyChmodSpec(currentMode, spec) {
    if (/^[0-7]{3,4}$/.test(spec)) {
      return parseInt(spec.slice(-3), 8);
    }

    let mode = currentMode;
    const clauses = spec.split(",");
    for (const clause of clauses) {
      const m = clause.match(/^([ugoa]*)([+-=])([rwx]+)$/);
      if (!m) {
        throw new Error(`invalid mode: '${spec}'`);
      }
      const who = m[1] || "a";
      const op = m[2];
      const perms = m[3];

      let bitMask = 0;
      if (perms.includes("r")) bitMask |= 4;
      if (perms.includes("w")) bitMask |= 2;
      if (perms.includes("x")) bitMask |= 1;

      const shifts = [];
      if (who.includes("a") || who.includes("u")) shifts.push(6);
      if (who.includes("a") || who.includes("g")) shifts.push(3);
      if (who.includes("a") || who.includes("o")) shifts.push(0);

      for (const shift of shifts) {
        const mask = bitMask << shift;
        const groupClear = ~(7 << shift);
        if (op === "+") mode |= mask;
        else if (op === "-") mode &= ~mask;
        else if (op === "=") mode = (mode & groupClear) | mask;
      }
    }
    return mode & 0o777;
  }

  function detectFileType(node) {
    if (node.type === "dir") return "directory";
    if (!node.content || node.size === 0) return "empty";
    const name = node.name.toLowerCase();
    const content = node.content;

    if (content.startsWith("#!ubuntu-web-bin\n")) {
      return "ELF 64-bit LSB pie executable, x86-64 (Ubuntu Web compiled binary)";
    }
    if (content.startsWith("#!/bin/bash") || content.startsWith("#!/bin/sh") || name.endsWith(".sh")) {
      return "Bourne-Again shell script, ASCII text executable";
    }
    if (name.endsWith(".c") || name.endsWith(".h")) return "C source, ASCII text";
    if (name.endsWith(".cpp") || name.endsWith(".cc") || name.endsWith(".hpp")) {
      return "C++ source, ASCII text";
    }
    if (name.endsWith(".js")) return "JavaScript source, ASCII text";
    if (name.endsWith(".json")) return "JSON text data";
    if (name.endsWith(".md")) return "Markdown document, UTF-8 text";
    if (name.endsWith(".html")) return "HTML document, ASCII text";
    if (name.endsWith(".css")) return "CSS stylesheet, ASCII text";
    return "ASCII text";
  }

  function evalTestCondition(args, fs, cwd) {
    const tokens = args.filter((a) => a !== "[" && a !== "]");
    if (tokens.length === 0) return false;

    if (tokens[0] === "!" && tokens.length > 1) {
      return !evalTestCondition(tokens.slice(1), fs, cwd);
    }

    if (tokens.length === 2) {
      const [op, val] = tokens;
      if (op === "-z") return val.length === 0;
      if (op === "-n") return val.length > 0;
      if (op === "-e") return fs.exists(val, cwd);
      if (op === "-f") return fs.exists(val, cwd) && fs.stat(val, cwd).type === "file";
      if (op === "-d") return fs.exists(val, cwd) && fs.stat(val, cwd).type === "dir";
      if (op === "-x") {
        if (!fs.exists(val, cwd)) return false;
        const n = fs.stat(val, cwd);
        return (n.mode & 0o111) !== 0;
      }
      return Boolean(val);
    }

    if (tokens.length === 3) {
      const [left, op, right] = tokens;
      if (op === "=" || op === "==") return left === right;
      if (op === "!=") return left !== right;
      const a = Number(left);
      const b = Number(right);
      if (op === "-eq") return a === b;
      if (op === "-ne") return a !== b;
      if (op === "-lt") return a < b;
      if (op === "-le") return a <= b;
      if (op === "-gt") return a > b;
      if (op === "-ge") return a >= b;
    }

    return Boolean(tokens[0]);
  }

  // --------------------------------------------------------------------------
  // Command Help Reference
  // --------------------------------------------------------------------------
  const COMMAND_HELP = {
    pwd: "pwd — Print current working directory.",
    ls: "ls [-laFRhp1r] [path...] — List directory contents (GNU format).",
    cd: "cd [dir|~|-] — Change directory.",
    tree: "tree [-a] [-L depth] [dir] — Display directory tree.",
    mkdir: "mkdir [-p] <dir...> — Create directories.",
    rmdir: "rmdir <dir...> — Remove empty directories.",
    touch: "touch <file...> — Create empty file or update timestamp.",
    rm: "rm [-r|-rf|-f] <target...> — Remove files or directories.",
    cp: "cp [-r] <src> <dest> — Copy files or directories.",
    mv: "mv <src> <dest> — Move or rename files/directories.",
    cat: "cat [-n] [file...] — Concatenate and print files (or stdin).",
    file: "file <path...> — Determine file type.",
    echo: "echo [-n] [-e] [text...] — Display text.",
    grep: "grep [-Einvclwr] <pattern> [file...] — Filter matching lines (BRE default, -E for extended).",
    sort: "sort [-rnuf] [file...] — Sort lines of text.",
    wc: "wc [-lwc] [file...] — Count lines, words, and bytes (GNU aligned + total).",
    head: "head [-n count] [file...] — Output first lines (default 10).",
    tail: "tail [-n count] [file...] — Output last lines (default 10).",
    cut: "cut -d <delim> -f <list> | -c <list> [file...] — Cut fields or chars.",
    tr: "tr [-d] <set1> [set2] — Translate or delete characters from stdin.",
    chmod: "chmod <mode> <path...> — Change permissions (e.g. 755, +x, u-w).",
    whoami: "whoami — Print current user name.",
    uname: "uname [-asnrm] — Print system info (simulated Ubuntu 24.04 metadata).",
    date: "date — Print current browser date/time.",
    id: "id — Print user/group IDs (simulated ubuntu uid=1000).",
    ps: "ps — List session processes (SIMULATED — no real Linux kernel).",
    kill: "kill <pid> — Stop a simulated session job (SIMULATED).",
    export: "export VAR=value — Set environment variable.",
    unset: "unset VAR — Remove environment variable.",
    env: "env — Print environment variables.",
    alias: "alias [name='value'] — Define or list command aliases.",
    unalias: "unalias <name> — Remove a command alias.",
    history: "history — Show command history for this session.",
    bash: "bash <script.sh> [args...] — Run basic Bash script (if/for/while/vars).",
    gcc: "gcc [flags] <file.c> [-o out] — Compile C via Godbolt GCC 14.2 API (creates ./a.out or -o file).",
    "g++": "g++ [flags] <file.cpp> [-o out] — Compile C++ via Godbolt GCC 14.2 API (creates ./a.out or -o file).",
    clear: "clear — Clear terminal screen (or press Ctrl+L).",
    man: "man <command> — Show concise help for a command.",
    help: "help [command] — List available commands.",
  };

  // --------------------------------------------------------------------------
  // Shell Factory
  // --------------------------------------------------------------------------
  function createShell({ fs, getHistory = () => [] }) {
    let cwd = fs.HOME_PATH;
    let prevCwd = fs.HOME_PATH;
    let lastExitCode = 0;

    const env = {
      HOME: fs.HOME_PATH,
      USER: "ubuntu",
      LOGNAME: "ubuntu",
      HOSTNAME: "ubuntu-web",
      SHELL: "/bin/bash",
      PATH: "/usr/local/bin:/usr/bin:/bin",
      PWD: cwd,
      OLDPWD: prevCwd,
      TERM: "xterm-256color",
    };

    const aliases = {
      ll: "ls -la",
      la: "ls -a",
    };

    // Simulated session process table (exact GNU `ps` stdout; simulation documented in help/man)
    let simProcesses = [
      { pid: 1024, tty: "pts/0", time: "00:00:00", cmd: "bash" },
    ];

    function getVar(name, localVars = {}) {
      if (name === "?") return String(lastExitCode);
      if (Object.prototype.hasOwnProperty.call(localVars, name)) return localVars[name];
      if (Object.prototype.hasOwnProperty.call(env, name)) return env[name];
      return "";
    }

    function setCwd(nextCwd) {
      prevCwd = cwd;
      cwd = nextCwd;
      env.OLDPWD = prevCwd;
      env.PWD = cwd;
    }

    function readInputs(files, stdin) {
      if (files.length === 0) return { content: stdin, error: null };
      let combined = "";
      for (const f of files) {
        try {
          combined += fs.readFile(f, cwd);
        } catch (err) {
          return { content: combined, error: `${f}: ${err.message}` };
        }
      }
      return { content: combined, error: null };
    }

    /**
     * Executes one command node and returns { stdout, stderr, exitCode, clear, richLines }.
     */
    async function executeCommand(rawArgs, stdin, localVars = {}, depth = 0) {
      // Handle leading VAR=value assignments
      let idx = 0;
      const tempVars = { ...localVars };
      while (idx < rawArgs.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawArgs[idx])) {
        const eq = rawArgs[idx].indexOf("=");
        const key = rawArgs[idx].slice(0, eq);
        const val = rawArgs[idx].slice(eq + 1);
        tempVars[key] = val;
        idx += 1;
      }

      // Standalone assignment updates shell env
      if (idx === rawArgs.length) {
        Object.keys(tempVars).forEach((k) => {
          if (!Object.prototype.hasOwnProperty.call(localVars, k) || tempVars[k] !== localVars[k]) {
            env[k] = tempVars[k];
          }
        });
        return { stdout: "", stderr: "", exitCode: 0 };
      }

      let cmd = rawArgs[idx];
      let args = rawArgs.slice(idx + 1);

      // Expand single-level alias
      if (aliases[cmd]) {
        const aliasParts = lex(aliases[cmd]);
        if (aliasParts.length > 0) {
          const expanded = aliasParts
            .filter((t) => t.type === "word")
            .map((t) => t.parts.map((p) => p.text).join(""));
          cmd = expanded[0];
          args = [...expanded.slice(1), ...args];
        }
      }

      const out = (stdout = "", exitCode = 0, extra = {}) => ({
        stdout,
        stderr: "",
        exitCode,
        ...extra,
      });
      const errOut = (stderr, exitCode = 1) => ({
        stdout: "",
        stderr: stderr.endsWith("\n") ? stderr : `${stderr}\n`,
        exitCode,
      });

      // Execute `./script.sh` or compiled `./a.out` binary if executable
      if (cmd.startsWith("./") || cmd.startsWith("/") || cmd.startsWith("~/")) {
        try {
          const node = fs.stat(cmd, cwd);
          if (node.type === "dir") return errOut(`bash: ${cmd}: Is a directory`, 126);
          if ((node.mode & 0o111) === 0) return errOut(`bash: ${cmd}: Permission denied`, 126);
          const content = fs.readFile(node.path, "/");

          if (window.UbuntuCompiler && window.UbuntuCompiler.isCompiledBinary(content)) {
            const meta = window.UbuntuCompiler.decodeBinary(content);
            if (!meta || !meta.source) {
              return errOut(`bash: ${cmd}: corrupted compiled binary`, 126);
            }
            const res = await window.UbuntuCompiler.compileAndExecute({
              language: meta.language || "c",
              source: meta.source,
              filename: meta.sourceFile || "main.c",
              flags: Array.isArray(meta.flags) ? meta.flags : [],
              args,
              stdin,
            });
            if (!res.compiled) {
              return errOut(res.compileStderr || `${cmd}: failed to execute`, res.exitCode);
            }
            const stderrText = res.timedOut
              ? `${res.stderr}Execution timed out.\n`
              : res.stderr;
            return { stdout: res.stdout, stderr: stderrText, exitCode: res.exitCode };
          }

          return await runScript(content, args, tempVars, depth + 1);
        } catch (err) {
          if (err.code === "ENOENT") return errOut(`bash: ${cmd}: No such file or directory`, 127);
          return errOut(`bash: ${cmd}: ${err.message}`, 1);
        }
      }

      try {
        switch (cmd) {
          case "true":
          case ":":
            return out("", 0);

          case "false":
            return out("", 1);

          case "clear":
            return out("", 0, { clear: true });

          case "help": {
            if (args[0]) {
              const info = COMMAND_HELP[args[0]];
              return info
                ? out(`${info}\n`)
                : errOut(`help: no help topics match '${args[0]}'`);
            }
            const lines = [
              "Ubuntu Web Pure JS Shell (M5 Option C — runs on shared IndexedDB FS)",
              "",
              "Navigation:  pwd, ls, cd, tree",
              "Files:       mkdir, rmdir, touch, rm, cp, mv, cat, file",
              "Text/Pipes:  echo, grep, sort, wc, head, tail, cut, tr",
              "Permissions: chmod (numeric 755 & symbolic +x)",
              "Shell:       export, unset, env, alias, unalias, history, bash, clear, man",
              "System info: whoami, uname, date, id, ps (sim), kill (sim)",
              "Operators:   |  >  >>  <  ;  &&  ||  $VAR  '...'  \"...\"  * ?",
              "",
              "Tip: Type `man <command>` for usage. Press Tab to autocomplete, Ctrl+L to clear.",
            ];
            return out(`${lines.join("\n")}\n`);
          }

          case "man": {
            if (!args[0]) return errOut("What manual page do you want?");
            const info = COMMAND_HELP[args[0]];
            if (!info) return errOut(`No manual entry for ${args[0]}`);
            return out(`${info}\n`);
          }

          case "pwd":
            return out(`${cwd}\n`);

          case "whoami":
            return out(`${env.USER}\n`);

          case "id":
            return out("uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),46(plugdev)\n");

          case "date":
            return out(`${new Date().toString()}\n`);

          case "uname": {
            const { flags } = parseFlags(args);
            if (flags.has("a")) {
              return out("Linux ubuntu-web 6.8.0-45-generic #45-Ubuntu SMP PREEMPT_DYNAMIC x86_64 x86_64 x86_64 GNU/Linux\n");
            }
            if (flags.has("r")) return out("6.8.0-45-generic\n");
            if (flags.has("n")) return out("ubuntu-web\n");
            if (flags.has("m")) return out("x86_64\n");
            return out("Linux\n");
          }

          case "ps": {
            const header = "    PID TTY          TIME CMD";
            const rows = [
              ...simProcesses,
              { pid: 1099, tty: "pts/0", time: "00:00:00", cmd: "ps" },
            ].map(
              (p) => `${String(p.pid).padStart(7)} ${p.tty.padEnd(8)} ${p.time} ${p.cmd}`
            );
            return out(`${[header, ...rows].join("\n")}\n`);
          }

          case "kill": {
            const pidArg = args.find((a) => !a.startsWith("-"));
            if (!pidArg || !/^\d+$/.test(pidArg)) {
              return errOut("kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]");
            }
            const pid = parseInt(pidArg, 10);
            if (pid === 1) return errOut(`bash: kill: (1) - Operation not permitted`);
            const found = simProcesses.find((p) => p.pid === pid);
            if (!found) return errOut(`bash: kill: (${pid}) - No such process`);
            if (pid === 1024) {
              return errOut("bash: kill: (1024) - interactive shell protected");
            }
            simProcesses = simProcesses.filter((p) => p.pid !== pid);
            return out("");
          }

          case "history": {
            const hist = getHistory();
            if (hist.length === 0) return out("");
            const text = hist.map((item, i) => `${String(i + 1).padStart(4)}  ${item}`).join("\n");
            return out(`${text}\n`);
          }

          case "env": {
            const merged = { ...env, ...tempVars };
            const text = Object.keys(merged)
              .sort()
              .map((k) => `${k}=${merged[k]}`)
              .join("\n");
            return out(`${text}\n`);
          }

          case "export": {
            if (args.length === 0) {
              return executeCommand(["env"], stdin, localVars, depth);
            }
            for (const item of args) {
              const eq = item.indexOf("=");
              if (eq === -1) {
                env[item] = getVar(item, tempVars);
              } else {
                env[item.slice(0, eq)] = item.slice(eq + 1);
              }
            }
            return out("");
          }

          case "unset": {
            args.forEach((name) => {
              delete env[name];
            });
            return out("");
          }

          case "alias": {
            if (args.length === 0) {
              const lines = Object.entries(aliases).map(([k, v]) => `alias ${k}='${v}'`);
              return out(lines.length ? `${lines.join("\n")}\n` : "");
            }
            for (const arg of args) {
              const eq = arg.indexOf("=");
              if (eq === -1) {
                if (aliases[arg]) return out(`alias ${arg}='${aliases[arg]}'\n`);
                return errOut(`alias: ${arg}: not found`);
              }
              aliases[arg.slice(0, eq)] = arg.slice(eq + 1);
            }
            return out("");
          }

          case "unalias": {
            args.forEach((name) => delete aliases[name]);
            return out("");
          }

          case "echo": {
            let noNewline = false;
            let interpretEscapes = false;
            let start = 0;
            while (start < args.length && /^-[ne]+$/.test(args[start])) {
              if (args[start].includes("n")) noNewline = true;
              if (args[start].includes("e")) interpretEscapes = true;
              start += 1;
            }
            let text = args.slice(start).join(" ");
            if (interpretEscapes) text = decodeEscapeSequences(text);
            return out(noNewline ? text : `${text}\n`);
          }

          case "cd": {
            let target = args[0] || "~";
            if (target === "-") {
              target = prevCwd;
            }
            const abs = fs.path.normalize(target, cwd);
            const node = fs.stat(abs, "/");
            if (node.type !== "dir") {
              return errOut(`bash: cd: ${target}: Not a directory`);
            }
            if (((node.mode ?? 0o755) & 0o100) === 0) {
              return errOut(`bash: cd: ${target}: Permission denied`);
            }
            setCwd(node.path);
            return out(args[0] === "-" ? `${node.path}\n` : "");
          }

          case "ls": {
            const { flags, positionals } = parseFlags(args);
            const showAll = flags.has("a");
            const longFmt = flags.has("l");
            const human = flags.has("h");
            const onePerLine = flags.has("1");
            const reverse = flags.has("r");
            const recursive = flags.has("R");
            const slashDirs = flags.has("p");
            const classify = flags.has("F");
            const targets = positionals.length > 0 ? positionals : [cwd];

            const richLines = [];
            const plainBlocks = [];

            function itemSuffix(item) {
              if (item.type === "dir" && (slashDirs || classify)) return "/";
              if (item.type === "file" && classify && ((item.mode ?? 0o644) & 0o111) !== 0) return "*";
              return "";
            }

            function itemClass(item) {
              if (item.type === "dir") return "ls-dir";
              return ((item.mode ?? 0o644) & 0o111) !== 0 ? "ls-exec" : "ls-file";
            }

            function dirLinkCount(dirPath) {
              try {
                const subDirs = fs.listDir(dirPath, "/").filter((x) => x.type === "dir").length;
                return 2 + subDirs;
              } catch {
                return 2;
              }
            }

            function nodeByteSize(item) {
              return item.type === "dir" ? 4096 : (item.size || 0);
            }

            function nodeBlocks1K(item) {
              if (item.type === "dir") return 4;
              if (!item.size) return 0;
              return Math.ceil(item.size / 4096) * 4;
            }

            function formatLongLine(item, linkWidth, sizeWidth) {
              const perms = fs.formatPermissions(item);
              const links = String(item.type === "dir" ? dirLinkCount(item.path) : 1).padStart(linkWidth);
              const rawBytes = nodeByteSize(item);
              const sizeStr = (human ? formatGnuSize(rawBytes) : String(rawBytes)).padStart(sizeWidth);
              const d = new Date(item.updatedAt || Date.now());
              const stamp = `${d.toLocaleString("en-US", { month: "short" })} ${String(d.getDate()).padStart(2)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
              const displayName = `${item.name}${itemSuffix(item)}`;
              const cls = itemClass(item);
              return {
                plain: `${perms} ${links} ubuntu ubuntu ${sizeStr} ${stamp} ${displayName}`,
                segments: [
                  { text: `${perms} ${links} ubuntu ubuntu ${sizeStr} ${stamp} `, className: "" },
                  { text: displayName, className: cls },
                ],
              };
            }

            function renderDir(dirPath, header) {
              const dirNode = fs.stat(dirPath, "/");
              if (((dirNode.mode ?? 0o755) & 0o400) === 0) {
                throw new Error(`cannot open directory '${header || dirPath}': Permission denied`);
              }

              if (header) {
                plainBlocks.push(`${header}:`);
                richLines.push([{ text: `${header}:`, className: "" }]);
              }

              let items = fs.listDir(dirPath, "/");
              if (showAll) {
                const selfNode = fs.stat(dirPath, "/");
                const parentNode = fs.stat(fs.path.dirname(dirPath), "/");
                items = [
                  { ...selfNode, name: "." },
                  { ...parentNode, name: ".." },
                  ...items,
                ];
              } else {
                items = items.filter((item) => !item.name.startsWith("."));
              }

              items.sort(gnuLsCompare);
              if (reverse) items = items.slice().reverse();

              if (longFmt) {
                const totalBlocks = items.reduce((sum, item) => sum + nodeBlocks1K(item), 0);
                plainBlocks.push(`total ${totalBlocks}`);
                richLines.push([{ text: `total ${totalBlocks}`, className: "" }]);

                const linkWidth = Math.max(
                  1,
                  ...items.map((item) => String(item.type === "dir" ? dirLinkCount(item.path) : 1).length)
                );
                const sizeWidth = Math.max(
                  1,
                  ...items.map((item) => {
                    const bytes = nodeByteSize(item);
                    return (human ? formatGnuSize(bytes) : String(bytes)).length;
                  })
                );

                items.forEach((item) => {
                  const row = formatLongLine(item, linkWidth, sizeWidth);
                  plainBlocks.push(row.plain);
                  richLines.push(row.segments);
                });
              } else if (onePerLine) {
                items.forEach((item) => {
                  const displayName = `${item.name}${itemSuffix(item)}`;
                  plainBlocks.push(displayName);
                  richLines.push([{ text: displayName, className: itemClass(item) }]);
                });
              } else if (items.length > 0) {
                const segs = [];
                const plainNames = [];
                items.forEach((item, i) => {
                  const displayName = `${item.name}${itemSuffix(item)}`;
                  if (i > 0) segs.push({ text: "  ", className: "" });
                  segs.push({ text: displayName, className: itemClass(item) });
                  plainNames.push(displayName);
                });
                plainBlocks.push(plainNames.join("  "));
                richLines.push(segs);
              }

              if (recursive) {
                items
                  .filter((item) => item.type === "dir" && item.name !== "." && item.name !== "..")
                  .forEach((sub) => {
                    plainBlocks.push("");
                    richLines.push([{ text: "", className: "" }]);
                    renderDir(sub.path, sub.path);
                  });
              }
            }

            for (const t of targets) {
              const node = fs.stat(t, cwd);
              if (node.type === "dir") {
                renderDir(node.path, targets.length > 1 || recursive ? t : null);
              } else if (longFmt) {
                const row = formatLongLine(node, 1, (human ? formatGnuSize(node.size || 0) : String(node.size || 0)).length);
                plainBlocks.push(row.plain);
                richLines.push(row.segments);
              } else {
                const displayName = `${node.name}${itemSuffix(node)}`;
                plainBlocks.push(displayName);
                richLines.push([{ text: displayName, className: itemClass(node) }]);
              }
            }

            const stdout = plainBlocks.length > 0 ? `${plainBlocks.join("\n")}\n` : "";
            return out(stdout, 0, { richLines });
          }

          case "tree": {
            const { flags, values, positionals } = parseFlags(args, new Set(["L"]));
            const showAll = flags.has("a");
            const maxDepth = flags.has("L") ? Math.max(0, parseInt(values.L, 10) || 1) : Infinity;
            const target = positionals[0] || ".";
            const rootNode = fs.stat(target, cwd);
            if (rootNode.type !== "dir") return errOut(`tree: ${target}: Not a directory`);

            let dirCount = 0;
            let fileCount = 0;
            const lines = [target];

            function walk(dirPath, prefix, depth) {
              if (depth >= maxDepth) return;
              let items = fs.listDir(dirPath, "/");
              if (!showAll) items = items.filter((i) => !i.name.startsWith("."));
              items.sort(gnuLsCompare);
              items.forEach((item, i) => {
                const last = i === items.length - 1;
                const branch = last ? "└── " : "├── ";
                lines.push(`${prefix}${branch}${item.name}`);
                if (item.type === "dir") {
                  dirCount += 1;
                  walk(item.path, `${prefix}${last ? "    " : "│   "}`, depth + 1);
                } else {
                  fileCount += 1;
                }
              });
            }

            walk(rootNode.path, "", 0);
            lines.push("", `${dirCount} director${dirCount === 1 ? "y" : "ies"}, ${fileCount} file${fileCount === 1 ? "" : "s"}`);
            return out(`${lines.join("\n")}\n`);
          }

          case "mkdir": {
            const { flags, positionals } = parseFlags(args);
            if (positionals.length === 0) return errOut("mkdir: missing operand");
            for (const target of positionals) {
              await fs.mkdir(target, { cwd, recursive: flags.has("p") });
            }
            return out("");
          }

          case "rmdir": {
            if (args.length === 0) return errOut("rmdir: missing operand");
            for (const target of args) {
              const node = fs.stat(target, cwd);
              if (node.type !== "dir") return errOut(`rmdir: failed to remove '${target}': Not a directory`);
              await fs.remove(node.path, { cwd: "/", recursive: false });
            }
            return out("");
          }

          case "touch": {
            if (args.length === 0) return errOut("touch: missing file operand");
            for (const target of args) {
              await fs.touch(target, cwd);
            }
            return out("");
          }

          case "rm": {
            const { flags, positionals } = parseFlags(args);
            const recursive = flags.has("r") || flags.has("R");
            const force = flags.has("f");
            if (positionals.length === 0) {
              return force ? out("") : errOut("rm: missing operand");
            }
            for (const target of positionals) {
              try {
                await fs.remove(target, { cwd, recursive });
              } catch (err) {
                if (force && err.code === "ENOENT") continue;
                throw err;
              }
            }
            return out("");
          }

          case "cp": {
            const { flags, positionals } = parseFlags(args);
            if (positionals.length < 2) return errOut("cp: missing file operand");
            const dest = positionals[positionals.length - 1];
            const sources = positionals.slice(0, -1);
            for (const src of sources) {
              await fs.copy(src, dest, { cwd, recursive: flags.has("r") || flags.has("R") });
            }
            return out("");
          }

          case "mv": {
            if (args.length < 2) return errOut("mv: missing destination file operand");
            const dest = args[args.length - 1];
            const sources = args.slice(0, -1);
            for (const src of sources) {
              await fs.move(src, dest, cwd);
            }
            return out("");
          }

          case "chmod": {
            if (args.length < 2) return errOut("chmod: missing operand");
            const modeSpec = args[0];
            const targets = args.slice(1);
            for (const target of targets) {
              const node = fs.stat(target, cwd);
              const nextMode = applyChmodSpec(node.mode ?? (node.type === "dir" ? 0o755 : 0o644), modeSpec);
              await fs.chmod(node.path, nextMode, "/");
            }
            return out("");
          }

          case "file": {
            if (args.length === 0) return errOut("file: missing file operand");
            const lines = args.map((t) => {
              const node = fs.stat(t, cwd);
              return `${t}: ${detectFileType(node)}`;
            });
            return out(`${lines.join("\n")}\n`);
          }

          case "cat": {
            const { flags, positionals } = parseFlags(args);
            for (const f of positionals) {
              const node = fs.stat(f, cwd);
              if (node.type === "file" && ((node.mode ?? 0o644) & 0o400) === 0) {
                return errOut(`cat: ${f}: Permission denied`);
              }
            }
            const { content, error } = readInputs(positionals, stdin);
            if (error && positionals.length > 0 && content === "") {
              return errOut(`cat: ${error}`);
            }
            let output = content;
            if (flags.has("n")) {
              const lines = splitLinesKeepContent(content);
              output = lines.map((line, i) => `${String(i + 1).padStart(6)}\t${line}`).join("\n");
              if (lines.length > 0) output += "\n";
            }
            return {
              stdout: output,
              stderr: error ? `cat: ${error}\n` : "",
              exitCode: error ? 1 : 0,
            };
          }

          case "grep": {
            const { flags, positionals } = parseFlags(args);
            if (positionals.length === 0) return errOut("grep: missing pattern");
            const pattern = positionals[0];
            const files = positionals.slice(1);
            const extended = flags.has("E");
            const ignoreCase = flags.has("i");
            const invert = flags.has("v");
            const showNum = flags.has("n");
            const countOnly = flags.has("c");
            const filesOnly = flags.has("l");
            const wholeWord = flags.has("w");
            const recursive = flags.has("r") || flags.has("R");

            let source = extended ? pattern : breToJsRegex(pattern);
            if (wholeWord) source = `\\b(?:${source})\\b`;

            let regex;
            try {
              regex = new RegExp(source, ignoreCase ? "i" : "");
            } catch (err) {
              return errOut(`grep: Invalid regular expression: ${err.message}`, 2);
            }

            const targets = [];
            function collect(path) {
              const node = fs.stat(path, cwd);
              if (node.type === "dir") {
                if (!recursive) throw new Error(`${path}: Is a directory`);
                fs.listDir(node.path, "/").forEach((child) => collect(child.path));
              } else {
                targets.push({ label: path, content: fs.readFile(node.path, "/") });
              }
            }

            if (files.length === 0) {
              targets.push({ label: null, content: stdin });
            } else {
              files.forEach(collect);
            }

            const showFile = targets.length > 1 || recursive;
            const outLines = [];
            let totalMatches = 0;

            targets.forEach(({ label, content }) => {
              const lines = splitLinesKeepContent(content);
              let fileMatches = 0;
              lines.forEach((line, i) => {
                const matched = regex.test(line);
                if (invert ? !matched : matched) {
                  fileMatches += 1;
                  totalMatches += 1;
                  if (!countOnly && !filesOnly) {
                    const prefix = `${showFile && label ? `${label}:` : ""}${showNum ? `${i + 1}:` : ""}`;
                    outLines.push(`${prefix}${line}`);
                  }
                }
              });
              if (filesOnly && fileMatches > 0) {
                outLines.push(label || "(standard input)");
              } else if (countOnly) {
                outLines.push(`${showFile && label ? `${label}:` : ""}${fileMatches}`);
              }
            });

            return out(outLines.length ? `${outLines.join("\n")}\n` : "", totalMatches > 0 ? 0 : 1);
          }

          case "sort": {
            const { flags, positionals } = parseFlags(args);
            const { content, error } = readInputs(positionals, stdin);
            if (error) return errOut(`sort: ${error}`);
            let lines = splitLinesKeepContent(content);
            const numeric = flags.has("n");
            const reverse = flags.has("r");
            const unique = flags.has("u");
            const foldCase = flags.has("f");

            lines.sort((a, b) => {
              let cmp;
              if (numeric) {
                cmp = (parseFloat(a) || 0) - (parseFloat(b) || 0);
              } else {
                const la = foldCase ? a.toLowerCase() : a;
                const lb = foldCase ? b.toLowerCase() : b;
                cmp = la.localeCompare(lb);
              }
              return reverse ? -cmp : cmp;
            });

            if (unique) lines = Array.from(new Set(lines));
            return out(lines.length ? `${lines.join("\n")}\n` : "");
          }

          case "wc": {
            const { flags, positionals } = parseFlags(args);
            const showAny = flags.has("l") || flags.has("w") || flags.has("c");
            const showL = !showAny || flags.has("l");
            const showW = !showAny || flags.has("w");
            const showC = !showAny || flags.has("c");

            function countText(text) {
              return {
                l: (text.match(/\n/g) || []).length,
                w: text.trim() ? text.trim().split(/\s+/).length : 0,
                c: new TextEncoder().encode(text).length,
              };
            }

            if (positionals.length === 0) {
              const counts = countText(stdin);
              const cols = [];
              if (showL) cols.push(counts.l);
              if (showW) cols.push(counts.w);
              if (showC) cols.push(counts.c);
              const minW = cols.length > 1 ? 7 : 1;
              return out(`${cols.map((n) => String(n).padStart(minW)).join(" ")}\n`);
            }

            const entries = [];
            let stderr = "";
            let exitCode = 0;
            const total = { l: 0, w: 0, c: 0 };

            for (const f of positionals) {
              try {
                const counts = countText(fs.readFile(f, cwd));
                total.l += counts.l;
                total.w += counts.w;
                total.c += counts.c;
                entries.push({ label: f, ...counts });
              } catch (err) {
                stderr += `wc: ${f}: ${err.message}\n`;
                exitCode = 1;
              }
            }

            if (positionals.length > 1) {
              entries.push({ label: "total", ...total });
            }

            const allNums = entries.flatMap((e) => [
              ...(showL ? [e.l] : []),
              ...(showW ? [e.w] : []),
              ...(showC ? [e.c] : []),
            ]);
            const colWidth = Math.max(1, ...allNums.map((n) => String(n).length));

            const lines = entries.map((e) => {
              const cols = [];
              if (showL) cols.push(String(e.l).padStart(colWidth));
              if (showW) cols.push(String(e.w).padStart(colWidth));
              if (showC) cols.push(String(e.c).padStart(colWidth));
              return `${cols.join(" ")} ${e.label}`;
            });

            return { stdout: lines.length ? `${lines.join("\n")}\n` : "", stderr, exitCode };
          }

          case "head":
          case "tail": {
            const normalizedArgs = args.map((a) => (/^-\d+$/.test(a) ? `-n${a.slice(1)}` : a));
            const { flags, values, positionals } = parseFlags(normalizedArgs, new Set(["n"]));
            const count = flags.has("n") ? Math.max(0, parseInt(values.n, 10) || 0) : 10;
            const { content, error } = readInputs(positionals, stdin);
            if (error) return errOut(`${cmd}: ${error}`);
            const lines = splitLinesKeepContent(content);
            const sliced = cmd === "head" ? lines.slice(0, count) : count === 0 ? [] : lines.slice(-count);
            return out(sliced.length ? `${sliced.join("\n")}\n` : "");
          }

          case "cut": {
            const { flags, values, positionals } = parseFlags(args, new Set(["d", "f", "c"]));
            const delim = flags.has("d") ? values.d : "\t";
            const { content, error } = readInputs(positionals, stdin);
            if (error) return errOut(`cut: ${error}`);
            const lines = splitLinesKeepContent(content);

            if (flags.has("c")) {
              const idxs = parseIndexList(values.c || "");
              const outLines = lines.map((line) =>
                Array.from(line)
                  .filter((_, i) => idxs.has(i))
                  .join("")
              );
              return out(outLines.length ? `${outLines.join("\n")}\n` : "");
            }

            if (flags.has("f")) {
              const idxs = parseIndexList(values.f || "");
              const outLines = lines.map((line) => {
                if (!line.includes(delim)) return line;
                return line
                  .split(delim)
                  .filter((_, i) => idxs.has(i))
                  .join(delim);
              });
              return out(outLines.length ? `${outLines.join("\n")}\n` : "");
            }

            return errOut("cut: you must specify a list of characters (-c) or fields (-f)");
          }

          case "tr": {
            const { flags, positionals } = parseFlags(args);
            const del = flags.has("d");
            if (positionals.length === 0) return errOut("tr: missing operand");
            const set1 = expandCharSet(decodeEscapeSequences(positionals[0]));
            const set2 = positionals[1] ? expandCharSet(decodeEscapeSequences(positionals[1])) : "";

            let result = "";
            for (const ch of stdin) {
              const idxIn1 = set1.indexOf(ch);
              if (idxIn1 === -1) {
                result += ch;
              } else if (!del) {
                result += set2[Math.min(idxIn1, Math.max(0, set2.length - 1))] ?? ch;
              }
            }
            return out(result);
          }

          case "bash":
          case "sh": {
            if (args.length === 0) {
              return out("Interactive shell is already running. Usage: bash <script.sh> [args...]\n");
            }
            const scriptPath = args[0];
            const scriptText = fs.readFile(scriptPath, cwd);
            return await runScript(scriptText, args.slice(1), tempVars, depth + 1);
          }

          case "gcc":
          case "g++":
          case "cc":
          case "c++": {
            if (!window.UbuntuCompiler) {
              return errOut(`${cmd}: compiler module not loaded.`, 1);
            }

            if (args.length === 0) {
              return errOut(`${cmd}: fatal error: no input files\ncompilation terminated.`);
            }

            if (args.includes("--version")) {
              return out(
                `${cmd} (Godbolt GCC) 14.2.0\nCopyright (C) 2024 Free Software Foundation, Inc.\n`
              );
            }

            let outputName = "a.out";
            const flags = [];
            const sources = [];

            for (let i = 0; i < args.length; i += 1) {
              const arg = args[i];
              if (arg === "-o") {
                if (i + 1 >= args.length) {
                  return errOut(`${cmd}: error: missing filename after '-o'`);
                }
                outputName = args[i + 1];
                i += 1;
              } else if (arg.startsWith("-o") && arg.length > 2) {
                outputName = arg.slice(2);
              } else if (arg === "-c" || arg === "-S" || arg === "-E") {
                return errOut(
                  `${cmd}: flag '${arg}' is not supported by the online runner. Compile to an executable with '${cmd} file.c -o name'.`
                );
              } else if (arg.startsWith("-")) {
                flags.push(arg);
              } else {
                sources.push(arg);
              }
            }

            if (sources.length === 0) {
              return errOut(`${cmd}: fatal error: no input files\ncompilation terminated.`);
            }
            if (sources.length > 1) {
              return errOut(`${cmd}: multi-file linking is not supported yet — compile a single source file.`);
            }

            const srcPath = sources[0];
            const srcNode = fs.stat(srcPath, cwd);
            if (srcNode.type === "dir") {
              return errOut(`${cmd}: error: ${srcPath}: Is a directory`);
            }
            const sourceCode = fs.readFile(srcNode.path, "/");
            const language = window.UbuntuCompiler.detectLanguage(cmd, srcNode.name);

            const res = await window.UbuntuCompiler.compileAndExecute({
              language,
              source: sourceCode,
              filename: srcPath,
              flags,
            });

            if (!res.compiled) {
              return errOut(res.compileStderr, res.exitCode);
            }

            const outAbs = fs.path.normalize(outputName, cwd);
            const binaryPayload = window.UbuntuCompiler.encodeBinary({
              language,
              compiler: res.compilerId,
              flags,
              sourceFile: srcPath,
              source: sourceCode,
              compiledAt: new Date().toISOString(),
            });

            await fs.writeFile(outAbs, binaryPayload, "/");
            await fs.chmod(outAbs, 0o755, "/");

            return {
              stdout: "",
              stderr: res.compileStderr ? `${res.compileStderr}\n` : "",
              exitCode: 0,
            };
          }

          default:
            return errOut(`${cmd}: command not found`, 127);
        }
      } catch (err) {
        return errOut(`${cmd}: ${err.message}`, 1);
      }
    }

    /**
     * Executes a parsed command list (pipes, redirections, chaining).
     */
    async function executeLine(line, localVars = {}, depth = 0) {
      if (!line || !line.trim()) {
        return { stdout: "", stderr: "", exitCode: lastExitCode };
      }

      let lists;
      try {
        lists = parse(lex(line));
      } catch (err) {
        lastExitCode = 2;
        return { stdout: "", stderr: `${err.message}\n`, exitCode: 2 };
      }

      let combinedStdout = "";
      let combinedStderr = "";
      let clearRequested = false;
      let lastRichLines = null;

      for (const entry of lists) {
        if (entry.op === "&&" && lastExitCode !== 0) continue;
        if (entry.op === "||" && lastExitCode === 0) continue;

        let pipeData = "";
        let finalResult = { stdout: "", stderr: "", exitCode: 0 };

        for (let p = 0; p < entry.pipeline.length; p += 1) {
          const cmdSpec = entry.pipeline[p];
          const getVarFn = (name) => getVar(name, localVars);

          // Expand words (env vars + globs)
          const expandedArgs = [];
          for (const wordParts of cmdSpec.words) {
            const expanded = expandWordParts(wordParts, getVarFn, fs, cwd);
            expandedArgs.push(...expanded);
          }

          // Resolve input redirection `<`
          let cmdStdin = pipeData;
          let redirectErr = null;
          let outRedirect = null;

          for (const redir of cmdSpec.redirects) {
            const targetList = expandWordParts(redir.targetParts, getVarFn, fs, cwd);
            const target = targetList[0];
            if (redir.type === "<") {
              try {
                cmdStdin = fs.readFile(target, cwd);
              } catch (err) {
                redirectErr = `bash: ${target}: ${err.message}\n`;
                break;
              }
            } else {
              outRedirect = { type: redir.type, target };
            }
          }

          if (redirectErr) {
            finalResult = { stdout: "", stderr: redirectErr, exitCode: 1 };
            break;
          }

          if (expandedArgs.length === 0) {
            finalResult = { stdout: "", stderr: "", exitCode: 0 };
            continue;
          }

          const res = await executeCommand(expandedArgs, cmdStdin, localVars, depth);
          if (res.clear) clearRequested = true;
          combinedStderr += res.stderr || "";

          if (outRedirect) {
            try {
              if (outRedirect.type === ">") {
                await fs.writeFile(outRedirect.target, res.stdout, cwd);
              } else {
                const prev = fs.exists(outRedirect.target, cwd)
                  ? fs.readFile(outRedirect.target, cwd)
                  : "";
                await fs.writeFile(outRedirect.target, prev + res.stdout, cwd);
              }
              finalResult = { stdout: "", stderr: "", exitCode: res.exitCode };
              pipeData = "";
            } catch (err) {
              finalResult = { stdout: "", stderr: `bash: ${outRedirect.target}: ${err.message}\n`, exitCode: 1 };
              break;
            }
          } else {
            finalResult = res;
            pipeData = res.stdout;
          }
        }

        lastExitCode = finalResult.exitCode;
        if (finalResult.stderr) combinedStderr += finalResult.stderr;
        if (finalResult.stdout) {
          combinedStdout += finalResult.stdout;
          lastRichLines = entry.pipeline.length === 1 && finalResult.richLines ? finalResult.richLines : null;
        }
      }

      return {
        stdout: combinedStdout,
        stderr: combinedStderr,
        exitCode: lastExitCode,
        clear: clearRequested,
        richLines: combinedStdout && lists.length === 1 ? lastRichLines : null,
      };
    }

    /**
     * Runs a basic Bash script supporting comments, vars, if/else/fi, for, while, exit.
     */
    async function runScript(scriptText, scriptArgs = [], parentVars = {}, depth = 0) {
      if (depth > MAX_SCRIPT_DEPTH) {
        return { stdout: "", stderr: "bash: maximum script nesting depth exceeded\n", exitCode: 1 };
      }

      const lines = scriptText.replace(/\r/g, "").split("\n");
      const localVars = {
        ...parentVars,
        "0": "script",
        "#": String(scriptArgs.length),
        "@": scriptArgs.join(" "),
      };
      scriptArgs.forEach((arg, idx) => {
        localVars[String(idx + 1)] = arg;
      });

      let stdout = "";
      let stderr = "";
      let exitCode = 0;
      let stopped = false;

      async function execBlock(startIdx, endIdx) {
        let i = startIdx;
        while (i < endIdx && !stopped) {
          const raw = lines[i].trim();
          if (!raw || raw.startsWith("#")) {
            i += 1;
            continue;
          }

          if (raw.startsWith("exit")) {
            const parts = raw.split(/\s+/);
            exitCode = parts[1] ? parseInt(parts[1], 10) || 0 : lastExitCode;
            stopped = true;
            return i;
          }

          // if ...; then ... [else ...] fi
          if (/^if\b/.test(raw)) {
            const condMatch = raw.match(/^if\s+(.+?)(?:;\s*then)?$/);
            const condExpr = condMatch ? condMatch[1].trim() : "";
            let thenStart = i + 1;
            if (!/;\s*then\s*$/.test(raw) && lines[thenStart] && lines[thenStart].trim() === "then") {
              thenStart += 1;
            }
            let nest = 0;
            let elseIdx = -1;
            let fiIdx = -1;
            for (let j = thenStart; j < endIdx; j += 1) {
              const t = lines[j].trim();
              if (/^if\b/.test(t)) nest += 1;
              else if (t === "else" && nest === 0) elseIdx = j;
              else if (t === "fi") {
                if (nest === 0) {
                  fiIdx = j;
                  break;
                }
                nest -= 1;
              }
            }
            if (fiIdx === -1) {
              stderr += "bash: syntax error: missing 'fi'\n";
              exitCode = 2;
              stopped = true;
              return endIdx;
            }

            const condTokens = lex(condExpr)
              .filter((t) => t.type === "word")
              .flatMap((t) => expandWordParts(t.parts, (n) => getVar(n, localVars), fs, cwd));

            let truthy = false;
            if (condTokens[0] === "[" || condTokens[0] === "test") {
              truthy = evalTestCondition(condTokens.slice(1), fs, cwd);
            } else {
              const r = await executeLine(condExpr, localVars, depth);
              stdout += r.stdout;
              stderr += r.stderr;
              truthy = r.exitCode === 0;
            }

            if (truthy) {
              await execBlock(thenStart, elseIdx !== -1 ? elseIdx : fiIdx);
            } else if (elseIdx !== -1) {
              await execBlock(elseIdx + 1, fiIdx);
            }
            i = fiIdx + 1;
            continue;
          }

          // for var in ...; do ... done
          const forMatch = raw.match(/^for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+(.+?)(?:;\s*do)?$/);
          if (forMatch) {
            const varName = forMatch[1];
            const itemsExpr = forMatch[2].trim();
            let bodyStart = i + 1;
            if (!/;\s*do\s*$/.test(raw) && lines[bodyStart] && lines[bodyStart].trim() === "do") {
              bodyStart += 1;
            }
            let nest = 0;
            let doneIdx = -1;
            for (let j = bodyStart; j < endIdx; j += 1) {
              const t = lines[j].trim();
              if (/^(for|while)\b/.test(t)) nest += 1;
              else if (t === "done") {
                if (nest === 0) {
                  doneIdx = j;
                  break;
                }
                nest -= 1;
              }
            }
            if (doneIdx === -1) {
              stderr += "bash: syntax error: missing 'done'\n";
              exitCode = 2;
              stopped = true;
              return endIdx;
            }

            const items = lex(itemsExpr)
              .filter((t) => t.type === "word")
              .flatMap((t) => expandWordParts(t.parts, (n) => getVar(n, localVars), fs, cwd));

            let count = 0;
            for (const item of items) {
              if (stopped) break;
              if (++count > MAX_SCRIPT_ITERATIONS) {
                stderr += `bash: loop safety limit reached (${MAX_SCRIPT_ITERATIONS} iterations)\n`;
                exitCode = 1;
                stopped = true;
                break;
              }
              localVars[varName] = item;
              await execBlock(bodyStart, doneIdx);
            }
            i = doneIdx + 1;
            continue;
          }

          // while [ ... ]; do ... done
          const whileMatch = raw.match(/^while\s+(.+?)(?:;\s*do)?$/);
          if (whileMatch) {
            const condExpr = whileMatch[1].trim();
            let bodyStart = i + 1;
            if (!/;\s*do\s*$/.test(raw) && lines[bodyStart] && lines[bodyStart].trim() === "do") {
              bodyStart += 1;
            }
            let nest = 0;
            let doneIdx = -1;
            for (let j = bodyStart; j < endIdx; j += 1) {
              const t = lines[j].trim();
              if (/^(for|while)\b/.test(t)) nest += 1;
              else if (t === "done") {
                if (nest === 0) {
                  doneIdx = j;
                  break;
                }
                nest -= 1;
              }
            }
            if (doneIdx === -1) {
              stderr += "bash: syntax error: missing 'done'\n";
              exitCode = 2;
              stopped = true;
              return endIdx;
            }

            let count = 0;
            while (!stopped) {
              if (++count > MAX_SCRIPT_ITERATIONS) {
                stderr += `bash: loop safety limit reached (${MAX_SCRIPT_ITERATIONS} iterations)\n`;
                exitCode = 1;
                stopped = true;
                break;
              }
              const condTokens = lex(condExpr)
                .filter((t) => t.type === "word")
                .flatMap((t) => expandWordParts(t.parts, (n) => getVar(n, localVars), fs, cwd));
              const truthy =
                condTokens[0] === "[" || condTokens[0] === "test"
                  ? evalTestCondition(condTokens.slice(1), fs, cwd)
                  : (await executeLine(condExpr, localVars, depth)).exitCode === 0;
              if (!truthy) break;
              await execBlock(bodyStart, doneIdx);
            }
            i = doneIdx + 1;
            continue;
          }

          // Variable assignment local to script
          if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(raw) && !raw.includes(" ")) {
            const eq = raw.indexOf("=");
            const key = raw.slice(0, eq);
            const valParts = lex(raw.slice(eq + 1));
            const expanded = valParts[0]
              ? expandWordParts(valParts[0].parts, (n) => getVar(n, localVars), fs, cwd).join(" ")
              : "";
            localVars[key] = expanded;
            i += 1;
            continue;
          }

          const res = await executeLine(raw, localVars, depth);
          stdout += res.stdout;
          stderr += res.stderr;
          exitCode = res.exitCode;
          i += 1;
        }
        return i;
      }

      await execBlock(0, lines.length);
      lastExitCode = exitCode;
      return { stdout, stderr, exitCode };
    }

    /**
     * Tab-completion helper for commands and file/directory paths.
     */
    function autocomplete(line) {
      const hasTrailingSpace = /\s$/.test(line);
      const parts = hasTrailingSpace ? [...line.trim().split(/\s+/), ""] : line.split(/\s+/);
      const current = parts[parts.length - 1] || "";

      // Complete command name if first word
      if (parts.length === 1 && !current.includes("/") && !hasTrailingSpace) {
        const commands = Object.keys(COMMAND_HELP);
        const matches = commands.filter((c) => c.startsWith(current)).sort();
        if (matches.length === 0) return { line, suggestions: [] };
        if (matches.length === 1) return { line: `${matches[0]} `, suggestions: [] };
        return { line: replaceLast(line, current, commonPrefix(matches)), suggestions: matches };
      }

      // Complete file/directory path
      const slashIdx = current.lastIndexOf("/");
      const dirPrefix = slashIdx === -1 ? "" : current.slice(0, slashIdx + 1);
      const namePrefix = slashIdx === -1 ? current : current.slice(slashIdx + 1);
      const searchDir = dirPrefix ? dirPrefix : cwd;

      let entries = [];
      try {
        entries = fs.listDir(searchDir, cwd);
      } catch {
        return { line, suggestions: [] };
      }

      const matches = entries
        .filter((e) => e.name.startsWith(namePrefix))
        .map((e) => (e.type === "dir" ? `${e.name}/` : e.name));

      if (matches.length === 0) return { line, suggestions: [] };
      if (matches.length === 1) {
        const completed = `${dirPrefix}${matches[0]}`;
        const suffix = completed.endsWith("/") ? "" : " ";
        return { line: `${replaceLast(line, current, completed)}${suffix}`, suggestions: [] };
      }

      const prefix = commonPrefix(matches);
      return {
        line: replaceLast(line, current, `${dirPrefix}${prefix}`),
        suggestions: matches,
      };
    }

    function commonPrefix(strings) {
      let prefix = strings[0];
      for (let i = 1; i < strings.length; i += 1) {
        while (!strings[i].startsWith(prefix)) {
          prefix = prefix.slice(0, -1);
          if (!prefix) return "";
        }
      }
      return prefix;
    }

    function replaceLast(str, token, replacement) {
      if (!token) return str + replacement;
      const idx = str.lastIndexOf(token);
      return idx === -1 ? str : `${str.slice(0, idx)}${replacement}`;
    }

    return {
      execute: executeLine,
      autocomplete,
      getCwd: () => cwd,
      setCwd(next) {
        const node = fs.stat(next, cwd);
        if (node.type === "dir") setCwd(node.path);
      },
      getEnv: () => ({ ...env }),
      getCommands: () => Object.keys(COMMAND_HELP).sort(),
    };
  }

  window.UbuntuShell = { createShell };
})();
