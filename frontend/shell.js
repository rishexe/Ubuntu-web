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

      // Multi-char redirection / chaining operators
      const four = input.slice(i, i + 4);
      if (four === "2>&1") {
        tokens.push({ type: "op", value: "2>&1" });
        i += 4;
        continue;
      }

      const three = input.slice(i, i + 3);
      if (three === "2>>" || three === "1>>") {
        tokens.push({ type: "op", value: three });
        i += 3;
        continue;
      }

      const two = input.slice(i, i + 2);
      if (two === "&&" || two === "||" || two === ">>" || two === "2>" || two === "1>" || two === "<<") {
        tokens.push({ type: "op", value: two });
        i += 2;
        continue;
      }

      if (ch === "|" || ch === ";" || ch === ">" || ch === "<" || ch === "&") {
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
        if (c === "&") break;
        if ((c === "2" || c === "1") && input[i + 1] === ">" && parts.length === 0 && currentText === "") break;

        if (c === "$" && input.slice(i, i + 3) === "$((") {
          flush(currentMode);
          let depth = 0;
          let expr = "";
          while (i < len) {
            if (input.slice(i, i + 2) === "((") {
              depth += 2;
              expr += "((";
              i += 2;
              continue;
            }
            if (input[i] === "(") {
              depth += 1;
              expr += "(";
              i += 1;
              continue;
            }
            if (input.slice(i, i + 2) === "))" && depth === 2) {
              expr += "))";
              i += 2;
              depth = 0;
              break;
            }
            if (input[i] === ")") {
              depth -= 1;
              expr += ")";
              i += 1;
              if (depth === 0) break;
              continue;
            }
            expr += input[i];
            i += 1;
          }
          parts.push({ mode: "double", text: expr });
          continue;
        }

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

  /**
   * Safe recursive-descent evaluator for Bash `$(( ... ))` integer arithmetic.
   * Supports +, -, *, /, %, unary +/-, parentheses, and variables (no eval).
   */
  function evalArithmetic(expr, getVar) {
    const replaced = String(expr).replace(/\$?([A-Za-z_][A-Za-z0-9_]*)/g, (_, name) => {
      const val = getVar(name);
      return Number.isFinite(Number(val)) && val !== "" ? String(Math.trunc(Number(val))) : "0";
    });

    const tokens = replaced.match(/\d+|<=|>=|==|!=|&&|\|\||[+\-*/%()<>]/g) || [];
    let pos = 0;

    function peek() { return tokens[pos]; }
    function consume() { return tokens[pos++]; }

    function parsePrimary() {
      const tok = peek();
      if (tok === "(") {
        consume();
        const v = parseOr();
        if (peek() === ")") consume();
        return v;
      }
      if (tok === "+") { consume(); return parsePrimary(); }
      if (tok === "-") { consume(); return -parsePrimary(); }
      if (tok !== undefined && /^\d+$/.test(tok)) {
        consume();
        return parseInt(tok, 10);
      }
      return 0;
    }

    function parseMul() {
      let left = parsePrimary();
      while (peek() === "*" || peek() === "/" || peek() === "%") {
        const op = consume();
        const right = parsePrimary();
        if (op === "*") left *= right;
        else if (op === "/") left = right === 0 ? 0 : Math.trunc(left / right);
        else left = right === 0 ? 0 : left % right;
      }
      return left;
    }

    function parseAdd() {
      let left = parseMul();
      while (peek() === "+" || peek() === "-") {
        const op = consume();
        const right = parseMul();
        left = op === "+" ? left + right : left - right;
      }
      return left;
    }

    function parseCmp() {
      let left = parseAdd();
      while (["<", "<=", ">", ">=", "==", "!="].includes(peek())) {
        const op = consume();
        const right = parseAdd();
        if (op === "<") left = left < right ? 1 : 0;
        else if (op === "<=") left = left <= right ? 1 : 0;
        else if (op === ">") left = left > right ? 1 : 0;
        else if (op === ">=") left = left >= right ? 1 : 0;
        else if (op === "==") left = left === right ? 1 : 0;
        else if (op === "!=") left = left !== right ? 1 : 0;
      }
      return left;
    }

    function parseAnd() {
      let left = parseCmp();
      while (peek() === "&&") {
        consume();
        const right = parseCmp();
        left = left && right ? 1 : 0;
      }
      return left;
    }

    function parseOr() {
      let left = parseAnd();
      while (peek() === "||") {
        consume();
        const right = parseAnd();
        left = left || right ? 1 : 0;
      }
      return left;
    }

    return parseOr();
  }

  /**
   * Formats simple Bash `printf` templates (%s, %d, %f, %.Nf, width, escapes).
   */
  function runPrintf(format, args) {
    let argIdx = 0;
    const fmt = decodeEscapeSequences(String(format ?? ""));
    return fmt.replace(/%%|%(-?)(\d*)(?:\.(\d+))?([sdf])/g, (match, leftAlign, widthStr, precStr, spec) => {
      if (match === "%%") return "%";
      const raw = args[argIdx++] ?? "";
      let out = "";
      if (spec === "s") {
        out = String(raw);
        if (precStr !== undefined) out = out.slice(0, parseInt(precStr, 10));
      } else if (spec === "d") {
        out = String(parseInt(raw, 10) || 0);
      } else if (spec === "f") {
        const num = parseFloat(raw) || 0;
        const prec = precStr !== undefined ? parseInt(precStr, 10) : 6;
        out = num.toFixed(prec);
      }
      const width = widthStr ? parseInt(widthStr, 10) : 0;
      if (out.length < width) {
        const pad = " ".repeat(width - out.length);
        out = leftAlign ? out + pad : pad + out;
      }
      return out;
    });
  }

  function expandVars(text, getVar, getArray = () => null) {
    // 1. Arithmetic expansion: $(( ... ))
    let out = String(text).replace(/\$\(\(([^)]*)\)\)/g, (_, expr) =>
      String(evalArithmetic(expr, getVar))
    );

    // 2. Braced array & variable expansions: ${arr[...]}, ${#arr[@]}, ${!arr[@]}, ${arr[@]:start:len}, ${VAR}
    out = out.replace(/\$\{([#!])?([A-Za-z_][A-Za-z0-9_]*)(?:\[([^\]]+)\])?(?::(\d+)(?::(\d+))?)?\}/g, (match, prefix, name, idxSpec, sliceStart, sliceLen) => {
      const arr = getArray(name);
      if (idxSpec !== undefined && arr) {
        if (idxSpec === "@" || idxSpec === "*") {
          if (prefix === "#") return String(arr.filter((v) => v !== undefined).length);
          if (prefix === "!") return arr.map((v, i) => (v !== undefined ? i : null)).filter((x) => x !== null).join(" ");
          let vals = arr.filter((v) => v !== undefined);
          if (sliceStart !== undefined) {
            const st = parseInt(sliceStart, 10);
            vals = sliceLen !== undefined ? vals.slice(st, st + parseInt(sliceLen, 10)) : vals.slice(st);
          }
          return vals.join(" ");
        }
        const idx = evalArithmetic(idxSpec, getVar);
        const item = arr[idx] ?? "";
        return prefix === "#" ? String(item.length) : String(item);
      }
      if (prefix === "#") return String((getVar(name) ?? "").length);
      return getVar(name) ?? "";
    });

    // 3. Plain $VAR, $?, $$, $!, $#, $@, $0..$9
    out = out.replace(/\$([A-Za-z_?!#@*0-9][A-Za-z0-9_]*|\d)/g, (_, name) => {
      return getVar(name) ?? "";
    });
    return out;
  }

  function expandWordParts(parts, getVar, fs, cwd, getArray) {
    let value = "";
    let hasUnquotedGlob = false;

    for (const part of parts) {
      if (part.mode === "single") {
        value += part.text;
      } else if (part.mode === "double") {
        value += expandVars(part.text, getVar, getArray);
      } else {
        const expanded = expandVars(part.text, getVar, getArray);
        if (expanded.includes("*") || expanded.includes("?") || /\[[^\]]+\]/.test(expanded)) {
          hasUnquotedGlob = true;
        }
        value += expanded;
      }
    }

    if (!hasUnquotedGlob) return [value];
    return expandGlob(value, fs, cwd);
  }

  function globToRegex(pattern) {
    let re = "^";
    for (let i = 0; i < pattern.length; i += 1) {
      const ch = pattern[i];
      if (ch === "*") {
        re += ".*";
      } else if (ch === "?") {
        re += ".";
      } else if (ch === "[") {
        const close = pattern.indexOf("]", i + 1);
        if (close === -1) {
          re += "\\[";
        } else {
          let cls = pattern.slice(i + 1, close);
          if (cls.startsWith("!")) cls = `^${cls.slice(1)}`;
          re += `[${cls}]`;
          i = close;
        }
      } else if (".+^${}()|\\".includes(ch)) {
        re += `\\${ch}`;
      } else {
        re += ch;
      }
    }
    return new RegExp(`${re}$`);
  }

  function expandGlob(pattern, fs, cwd) {
    const slashIdx = pattern.lastIndexOf("/");
    const dirPart = slashIdx === -1 ? "" : pattern.slice(0, slashIdx) || "/";
    const namePattern = slashIdx === -1 ? pattern : pattern.slice(slashIdx + 1);

    if (!namePattern.includes("*") && !namePattern.includes("?") && !/\[[^\]]+\]/.test(namePattern)) {
      return [pattern];
    }

    let entries = [];
    try {
      entries = fs.listDir(dirPart || cwd, cwd);
    } catch {
      return [pattern];
    }

    const regex = globToRegex(namePattern);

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
        } else if (tok.value === "&") {
          finishCmd();
          if (pipeline.length > 0) {
            lists.push({ op: currentOp, pipeline, background: true });
          }
          pipeline = [];
          currentOp = null;
        } else if (tok.value === ";" || tok.value === "&&" || tok.value === "||") {
          finishPipeline();
          currentOp = tok.value === ";" ? null : tok.value;
        } else if (tok.value === "2>&1") {
          currentCmd.redirects.push({ type: "2>&1" });
        } else if (
          tok.value === ">" ||
          tok.value === ">>" ||
          tok.value === "1>" ||
          tok.value === "1>>" ||
          tok.value === "2>" ||
          tok.value === "2>>" ||
          tok.value === "<" ||
          tok.value === "<<"
        ) {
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

  // --------------------------------------------------------------------------
  // Wave 1 helpers: sed, awk, find size/mtime, umask symbolic
  // --------------------------------------------------------------------------
  function formatUmaskSymbolic(mask) {
    const perms = 0o777 & ~mask;
    const fmt = (n) => `${n & 4 ? "r" : ""}${n & 2 ? "w" : ""}${n & 1 ? "x" : ""}`;
    return `u=${fmt((perms >> 6) & 7)},g=${fmt((perms >> 3) & 7)},o=${fmt(perms & 7)}`;
  }

  function parseFindSize(spec) {
    const m = String(spec || "").match(/^([+-]?)(\d+)([ckMGb]?)$/);
    if (!m) return null;
    const sign = m[1];
    const num = parseInt(m[2], 10);
    const unit = m[3] || "b";
    const mult =
      unit === "c" ? 1 :
      unit === "k" ? 1024 :
      unit === "M" ? 1024 * 1024 :
      unit === "G" ? 1024 * 1024 * 1024 :
      512;
    const bytes = num * mult;
    return (nodeSize) => {
      if (sign === "+") return nodeSize > bytes;
      if (sign === "-") return nodeSize < bytes;
      return nodeSize === bytes;
    };
  }

  function parseFindMtime(spec) {
    const m = String(spec || "").match(/^([+-]?)(\d+)$/);
    if (!m) return null;
    const sign = m[1];
    const days = parseInt(m[2], 10);
    const dayMs = 86400000;
    return (updatedAt) => {
      const ageDays = (Date.now() - (updatedAt || Date.now())) / dayMs;
      if (sign === "+") return ageDays > days;
      if (sign === "-") return ageDays < days;
      return Math.floor(ageDays) === days;
    };
  }

  function parseSedExpression(expr) {
    const s = expr.trim();
    // Substitution with optional address: [addr]s<delim>pat<delim>rep<delim>[flags]
    const subMatch = s.match(/^(?:(\d+|\$)(?:,(\d+|\$))?)?s(.)([\s\S]*)$/);
    if (subMatch && subMatch[3]) {
      const delim = subMatch[3];
      const rest = subMatch[4];
      const parts = [];
      let cur = "";
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i] === "\\" && rest[i + 1] === delim) {
          cur += delim;
          i += 1;
        } else if (rest[i] === delim && parts.length < 2) {
          parts.push(cur);
          cur = "";
        } else {
          cur += rest[i];
        }
      }
      parts.push(cur);
      if (parts.length >= 2) {
        return {
          type: "sub",
          start: subMatch[1] || null,
          end: subMatch[2] || subMatch[1] || null,
          pattern: parts[0],
          replacement: parts[1],
          flags: parts[2] || "",
        };
      }
    }

    const cmdMatch = s.match(/^(?:(\d+|\$)(?:,(\d+|\$))?)?([dp])$/);
    if (cmdMatch) {
      return {
        type: cmdMatch[3],
        start: cmdMatch[1] || null,
        end: cmdMatch[2] || cmdMatch[1] || null,
      };
    }

    throw new Error(`invalid command: '${expr}'`);
  }

  function runSedExpressions(inputText, expressions, suppressPrint) {
    const lines = splitLinesKeepContent(inputText);
    const parsed = expressions.map(parseSedExpression);
    const total = lines.length;
    const output = [];

    function inRange(cmd, lineNum) {
      if (!cmd.start) return true;
      const startNum = cmd.start === "$" ? total : parseInt(cmd.start, 10);
      const endNum = cmd.end === "$" ? total : parseInt(cmd.end, 10);
      return lineNum >= startNum && lineNum <= endNum;
    }

    for (let i = 0; i < lines.length; i += 1) {
      let line = lines[i];
      const lineNum = i + 1;
      let deleted = false;
      let printedExplicit = false;

      for (const cmd of parsed) {
        if (!inRange(cmd, lineNum)) continue;
        if (cmd.type === "d") {
          deleted = true;
          break;
        }
        if (cmd.type === "p") {
          output.push(line);
          printedExplicit = true;
        }
        if (cmd.type === "sub") {
          const isGlobal = cmd.flags.includes("g");
          const isCase = cmd.flags.includes("i");
          const reFlags = `${isGlobal ? "g" : ""}${isCase ? "i" : ""}`;
          const re = new RegExp(breToJsRegex(cmd.pattern), reFlags);
          line = line.replace(re, cmd.replacement);
          if (cmd.flags.includes("p")) {
            output.push(line);
            printedExplicit = true;
          }
        }
      }

      if (!deleted && !suppressPrint) {
        output.push(line);
      }
    }

    return output.length ? `${output.join("\n")}\n` : "";
  }

  function splitAwkProgram(program) {
    const rules = [];
    let i = 0;
    const len = program.length;

    while (i < len) {
      while (i < len && /[\s;]/.test(program[i])) i += 1;
      if (i >= len) break;

      let pattern = "";
      let body = "";

      if (program[i] === "{") {
        pattern = "";
      } else {
        while (i < len && program[i] !== "{") {
          pattern += program[i];
          i += 1;
        }
        pattern = pattern.trim();
      }

      if (program[i] === "{") {
        let depth = 0;
        i += 1;
        while (i < len) {
          if (program[i] === "{") depth += 1;
          else if (program[i] === "}") {
            if (depth === 0) {
              i += 1;
              break;
            }
            depth -= 1;
          }
          body += program[i];
          i += 1;
        }
      } else {
        body = "print $0";
      }

      rules.push({ pattern, body: body.trim() });
    }
    return rules;
  }

  function runAwkProgram(inputText, program, initialFs) {
    const rules = splitAwkProgram(program);
    const vars = {};
    let fsSep = initialFs;
    let output = "";

    function resolveExpr(expr, fields, nr, nf) {
      const e = expr.trim();
      if (!e) return "";
      if ((e.startsWith('"') && e.endsWith('"')) || (e.startsWith("'") && e.endsWith("'"))) {
        return decodeEscapeSequences(e.slice(1, -1));
      }
      if (e === "$0") return fields[0] ?? "";
      if (e === "NR") return nr;
      if (e === "NF") return nf;
      if (e === "FS") return fsSep ?? " ";
      const fieldMatch = e.match(/^\$(\d+)$/);
      if (fieldMatch) {
        const idx = parseInt(fieldMatch[1], 10);
        return fields[idx] ?? "";
      }
      if (/^-?\d+(\.\d+)?$/.test(e)) return Number(e);
      if (Object.prototype.hasOwnProperty.call(vars, e)) return vars[e];

      // Simple binary arithmetic: a + b, a - b, a * b, a / b, a % b
      const arith = e.match(/^(.+?)\s*([+\-*/%])\s*(.+)$/);
      if (arith) {
        const a = Number(resolveExpr(arith[1], fields, nr, nf)) || 0;
        const b = Number(resolveExpr(arith[3], fields, nr, nf)) || 0;
        switch (arith[2]) {
          case "+": return a + b;
          case "-": return a - b;
          case "*": return a * b;
          case "/": return b === 0 ? 0 : a / b;
          case "%": return b === 0 ? 0 : a % b;
        }
      }
      return e;
    }

    function evalCondition(pattern, fields, nr, nf) {
      if (!pattern) return true;
      if (pattern === "BEGIN" || pattern === "END") return false;
      if (pattern.startsWith("/") && pattern.endsWith("/") && pattern.length > 1) {
        return new RegExp(pattern.slice(1, -1)).test(fields[0]);
      }
      const cmp = pattern.match(/^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/);
      if (cmp) {
        const lv = resolveExpr(cmp[1], fields, nr, nf);
        const rv = resolveExpr(cmp[3], fields, nr, nf);
        const bothNum = lv !== "" && rv !== "" && !Number.isNaN(Number(lv)) && !Number.isNaN(Number(rv));
        const a = bothNum ? Number(lv) : String(lv);
        const b = bothNum ? Number(rv) : String(rv);
        switch (cmp[2]) {
          case "==": return a === b;
          case "!=": return a !== b;
          case ">": return a > b;
          case "<": return a < b;
          case ">=": return a >= b;
          case "<=": return a <= b;
        }
      }
      const val = resolveExpr(pattern, fields, nr, nf);
      return Boolean(val && val !== "0");
    }

    function splitPrintArgs(argStr) {
      const args = [];
      let cur = "";
      let inQuote = null;
      for (let i = 0; i < argStr.length; i += 1) {
        const c = argStr[i];
        if (inQuote) {
          cur += c;
          if (c === inQuote) inQuote = null;
        } else if (c === '"' || c === "'") {
          inQuote = c;
          cur += c;
        } else if (c === ",") {
          args.push(cur.trim());
          cur = "";
        } else {
          cur += c;
        }
      }
      if (cur.trim()) args.push(cur.trim());
      return args;
    }

    function execBody(body, fields, nr, nf) {
      const stmts = body.split(";").map((s) => s.trim()).filter(Boolean);
      for (const stmt of stmts) {
        if (stmt === "print") {
          output += `${fields[0] ?? ""}\n`;
          continue;
        }
        if (stmt.startsWith("print ")) {
          const rawArgs = stmt.slice(6).trim();
          const parts = splitPrintArgs(rawArgs).map((a) => String(resolveExpr(a, fields, nr, nf)));
          output += `${parts.join(" ")}\n`;
          continue;
        }
        const inc = stmt.match(/^([A-Za-z_][A-Za-z0-9_]*)\+\+$/);
        if (inc) {
          vars[inc[1]] = (Number(vars[inc[1]]) || 0) + 1;
          continue;
        }
        const dec = stmt.match(/^([A-Za-z_][A-Za-z0-9_]*)--$/);
        if (dec) {
          vars[dec[1]] = (Number(vars[dec[1]]) || 0) - 1;
          continue;
        }
        const comp = stmt.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(\+=|-=|\*=|\/=)\s*(.+)$/);
        if (comp) {
          const cur = Number(vars[comp[1]]) || 0;
          const rhs = Number(resolveExpr(comp[3], fields, nr, nf)) || 0;
          if (comp[2] === "+=") vars[comp[1]] = cur + rhs;
          else if (comp[2] === "-=") vars[comp[1]] = cur - rhs;
          else if (comp[2] === "*=") vars[comp[1]] = cur * rhs;
          else if (comp[2] === "/=") vars[comp[1]] = rhs === 0 ? 0 : cur / rhs;
          continue;
        }
        const assign = stmt.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
        if (assign) {
          const val = resolveExpr(assign[2], fields, nr, nf);
          if (assign[1] === "FS") fsSep = String(val);
          else vars[assign[1]] = val;
        }
      }
    }

    // BEGIN rules
    rules
      .filter((r) => r.pattern === "BEGIN")
      .forEach((r) => execBody(r.body, [""], 0, 0));

    // Per-line rules
    const lines = splitLinesKeepContent(inputText);
    const bodyRules = rules.filter((r) => r.pattern !== "BEGIN" && r.pattern !== "END");
    lines.forEach((line, idx) => {
      const nr = idx + 1;
      const splitParts =
        fsSep === null
          ? (line.trim() ? line.trim().split(/\s+/) : [])
          : line.split(fsSep);
      const fields = [line, ...splitParts];
      const nf = splitParts.length;

      bodyRules.forEach((r) => {
        if (evalCondition(r.pattern, fields, nr, nf)) {
          execBody(r.body, fields, nr, nf);
        }
      });
    });

    // END rules
    rules
      .filter((r) => r.pattern === "END")
      .forEach((r) => execBody(r.body, [""], lines.length, 0));

    return output;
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
      if (op === "-s") return fs.exists(val, cwd) && (fs.stat(val, cwd).size || 0) > 0;
      if (op === "-r") {
        if (!fs.exists(val, cwd)) return false;
        return ((fs.stat(val, cwd).mode ?? 0o644) & 0o400) !== 0;
      }
      if (op === "-w") {
        if (!fs.exists(val, cwd)) return false;
        return ((fs.stat(val, cwd).mode ?? 0o644) & 0o200) !== 0;
      }
      if (op === "-x") {
        if (!fs.exists(val, cwd)) return false;
        return ((fs.stat(val, cwd).mode ?? 0o644) & 0o111) !== 0;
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
    ls: "ls [-laFRhptir1d] [path...] — List directory contents (GNU format).",
    cd: "cd [dir|~|-] — Change directory.",
    tree: "tree [-a] [-L depth] [dir] — Display directory tree.",
    mkdir: "mkdir [-p] <dir...> — Create directories.",
    rmdir: "rmdir <dir...> — Remove empty directories.",
    touch: "touch <file...> — Create empty file or update timestamp.",
    rm: "rm [-r|-rf|-f] <target...> — Remove files or directories.",
    cp: "cp [-r] <src> <dest> — Copy files or directories.",
    mv: "mv <src> <dest> — Move or rename files/directories.",
    cat: "cat [-n] [file...] — Concatenate and print files (or stdin).",
    more: "more [file...] — Display file content page-friendly.",
    file: "file <path...> — Determine file type.",
    stat: "stat <path...> — Display detailed file/inode metadata.",
    umask: "umask [-S] [octal] — View or set file creation mask.",
    find: "find [path] [-name pat] [-iname pat] [-type f|d] [-empty] [-size N] [-mtime N] [-delete] [-exec cmd {} \\;]",
    which: "which <cmd...> — Show command path.",
    whereis: "whereis <cmd...> — Locate command binary path.",
    type: "type [-a] <cmd...> — Show how a command is interpreted.",
    command: "command -v <cmd> — Check if a command exists.",
    echo: "echo [-n] [-e] [text...] — Display text.",
    grep: "grep [-Einvclwor] [--color=auto] <pattern> [file...] — Filter matching lines.",
    sed: "sed [-n] [-i] [-e expr] <expr> [file...] — Stream editor (s///, d, p).",
    awk: "awk [-F sep] '<program>' [file...] — Field/pattern processing (BEGIN, END, NR, NF, $0..).",
    sort: "sort [-rnuf] [file...] — Sort lines of text.",
    uniq: "uniq [-cdui] [file...] — Filter or count adjacent duplicate lines.",
    wc: "wc [-lwc] [file...] — Count lines, words, and bytes (GNU aligned + total).",
    head: "head [-n count] [file...] — Output first lines (default 10).",
    tail: "tail [-n count] [file...] — Output last lines (default 10).",
    cut: "cut -d <delim> -f <list> | -c <list> [file...] — Cut fields or chars.",
    tr: "tr [-ds] <set1> [set2] — Translate, delete, or squeeze characters from stdin.",
    tee: "tee [-a] [file...] — Read stdin, write to stdout and files.",
    chmod: "chmod <mode> <path...> — Change permissions (e.g. 755, +x, u-w).",
    whoami: "whoami — Print current user name.",
    uname: "uname [-asnrm] — Print system info (simulated Ubuntu 24.04 metadata).",
    date: "date — Print current browser date/time.",
    id: "id — Print user/group IDs (simulated ubuntu uid=1000).",
    ps: "ps [-ef] — List session processes (SIMULATED — no real Linux kernel).",
    pstree: "pstree — Display simulated process tree.",
    top: "top — Show simulated system/process snapshot.",
    jobs: "jobs — List background jobs.",
    fg: "fg [%job] — Bring background job to foreground.",
    bg: "bg [%job] — Resume stopped job in background.",
    sleep: "sleep <seconds> — Pause execution (supports & for background).",
    pkill: "pkill <name> — Kill simulated processes matching name.",
    kill: "kill [-9|-STOP|-CONT|-TERM|-INT|-HUP] <pid> — Send signal to simulated PID.",
    crontab: "crontab [-l|-r|-e|file] — Manage simulated cron schedule (persisted).",
    at: "at <time...> — Schedule simulated one-shot job from stdin (persisted).",
    atq: "atq — List scheduled `at` jobs.",
    atrm: "atrm <id> — Remove a scheduled `at` job.",
    who: "who — Show logged-in users (simulated).",
    w: "w — Show who is logged in and activity (simulated).",
    free: "free [-h|-m] — Show memory usage (simulated).",
    ifconfig: "ifconfig — Show network interfaces (simulated).",
    export: "export VAR=value — Set environment variable.",
    unset: "unset VAR — Remove environment variable.",
    env: "env — Print environment variables.",
    alias: "alias [name='value'] — Define or list command aliases.",
    unalias: "unalias <name> — Remove a command alias.",
    printf: "printf <fmt> [args...] — Format and print data (%s, %d, %f).",
    read: "read <var> — Read one line from stdin into a variable.",
    test: "test <expr> / [ <expr> ] — Evaluate conditional expression.",
    set: "set -e|+e — Toggle shell options (exit on error).",
    trap: "trap '<cmd>' <SIG...> — Register signal/EXIT handler.",
    history: "history — Show command history for this session.",
    bash: "bash <script.sh> [args...] — Run basic Bash script (if/for/while/vars).",
    gcc: "gcc [flags] <file.c> [-o out] — Compile C via Godbolt GCC 14.2 API (creates ./a.out or -o file).",
    "g++": "g++ [flags] <file.cpp> [-o out] — Compile C++ via Godbolt GCC 14.2 API (creates ./a.out or -o file).",
    vi: "vi [file] — Interactive terminal modal editor (i/a/o, Esc, dd/yy/p/u, :w, :q, :wq, :q!, :set nu).",
    vim: "vim [file] — Alias for vi modal terminal editor.",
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

    const arrays = {};
    const functions = {};
    let shellPid = 1024;
    let lastBgPid = "";
    let setExitOnError = false;
    const traps = {};

    const CRON_KEY = "ubuntu-web-crontab";
    const AT_KEY = "ubuntu-web-at-jobs";

    function loadStorageJson(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch {
        return fallback;
      }
    }

    function saveStorageJson(key, val) {
      try {
        localStorage.setItem(key, JSON.stringify(val));
      } catch {
        // Ignore storage errors (e.g. Node VM or private mode)
      }
    }

    let cronLines = loadStorageJson(CRON_KEY, []);
    let atJobs = loadStorageJson(AT_KEY, []);
    let nextAtId = atJobs.reduce((m, j) => Math.max(m, j.id || 0), 0) + 1;
    let nextPid = 1100;
    let nextJobId = 1;
    const jobsList = [];

    // Simulated session process table (exact GNU `ps` stdout; simulation documented in help/man)
    let simProcesses = [
      { pid: 1, ppid: 0, user: "root", tty: "?", time: "00:00:01", state: "S", cmd: "/sbin/init" },
      { pid: 412, ppid: 1, user: "ubuntu", tty: "?", time: "00:00:03", state: "S", cmd: "gnome-shell" },
      { pid: 1024, ppid: 412, user: "ubuntu", tty: "pts/0", time: "00:00:00", state: "S", cmd: "bash" },
    ];

    const SIGNAL_MAP = {
      HUP: 1, 1: 1,
      INT: 2, 2: 2,
      QUIT: 3, 3: 3,
      FPE: 8, 8: 8,
      KILL: 9, 9: 9,
      ALRM: 14, 14: 14,
      TERM: 15, 15: 15,
      CONT: 18, 18: 18,
      STOP: 19, 19: 19,
    };

    function getVar(name, localVars = {}) {
      if (name === "?") return String(lastExitCode);
      if (name === "$") return String(shellPid);
      if (name === "!") return String(lastBgPid);
      if (Object.prototype.hasOwnProperty.call(localVars, name)) return localVars[name];
      if (Object.prototype.hasOwnProperty.call(env, name)) return env[name];
      return "";
    }

    function getArray(name, localArrays = {}) {
      if (Object.prototype.hasOwnProperty.call(localArrays, name)) return localArrays[name];
      if (Object.prototype.hasOwnProperty.call(arrays, name)) return arrays[name];
      return null;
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

      // Call user-defined Bash function if registered
      if (Object.prototype.hasOwnProperty.call(functions, cmd)) {
        return await runScript(functions[cmd], args, tempVars, depth + 1);
      }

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
            const needsInput = /\b(scanf|sscanf|fscanf|fgets|getchar|gets|getline|std::cin|cin\s*>>)\b/.test(meta.source);
            if (needsInput && !stdin && !localVars.__FROM_STDIN_COLLECT) {
              return out("", 0, {
                stdinCollect: {
                  kind: "exec",
                  label: cmd,
                  meta,
                  args,
                },
              });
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
            const { flags } = parseFlags(args);
            const full = flags.has("e") || flags.has("f");
            if (full) {
              const header = "UID          PID    PPID  C STIME TTY          TIME CMD";
              const rows = [
                ...simProcesses,
                { pid: nextPid + 1, ppid: 1024, user: "ubuntu", tty: "pts/0", time: "00:00:00", state: "R", cmd: "ps -ef" },
              ].map(
                (p) =>
                  `${p.user.padEnd(8)} ${String(p.pid).padStart(7)} ${String(p.ppid).padStart(7)}  0 00:00 ${p.tty.padEnd(8)} ${p.time} ${p.cmd}`
              );
              return out(`${[header, ...rows].join("\n")}\n`);
            }
            const header = "    PID TTY          TIME CMD";
            const rows = [
              ...simProcesses.filter((p) => p.tty === "pts/0"),
              { pid: nextPid + 1, tty: "pts/0", time: "00:00:00", cmd: "ps" },
            ].map((p) => `${String(p.pid).padStart(7)} ${p.tty.padEnd(8)} ${p.time} ${p.cmd}`);
            return out(`${[header, ...rows].join("\n")}\n`);
          }

          case "pstree": {
            const lines = ["systemd─┬─gnome-shell───bash───pstree"];
            jobsList.forEach((j, i) => {
              const branch = i === jobsList.length - 1 ? "        └─" : "        ├─";
              lines.push(`${branch}${j.cmd} [${j.state}]`);
            });
            return out(`${lines.join("\n")}\n`);
          }

          case "top": {
            const now = new Date();
            const hms = now.toTimeString().slice(0, 8);
            const running = simProcesses.filter((p) => p.state === "R").length;
            const stopped = simProcesses.filter((p) => p.state === "T").length;
            const lines = [
              `top - ${hms} up 23 min,  1 user,  load average: 0.14, 0.10, 0.08`,
              `Tasks: ${String(simProcesses.length).padStart(3)} total, ${String(Math.max(1, running)).padStart(3)} running, ${String(simProcesses.length - stopped - Math.max(1, running)).padStart(3)} sleeping, ${String(stopped).padStart(3)} stopped,   0 zombie`,
              "%Cpu(s):  1.8 us,  0.6 sy,  0.0 ni, 97.6 id,  0.0 wa,  0.0 hi,  0.0 si,  0.0 st",
              "MiB Mem :   8000.0 total,   5000.0 free,   1906.0 used,   1094.0 buff/cache",
              "MiB Swap:   2000.0 total,   2000.0 free,      0.0 used.   6094.0 avail Mem",
              "",
              "    PID USER      PR  NI    VIRT    RES    SHR S  %CPU  %MEM     TIME+ COMMAND",
              ...simProcesses.map(
                (p) =>
                  `${String(p.pid).padStart(7)} ${p.user.padEnd(9)} 20   0   14280   4620   3420 ${p.state}   0.0   0.1   ${p.time} ${p.cmd}`
              ),
            ];
            return out(`${lines.join("\n")}\n`);
          }

          case "sleep": {
            const secs = Math.max(0, parseFloat(args[0]) || 0);
            const ms = Math.min(secs * 1000, 3000);
            await new Promise((resolve) => setTimeout(resolve, ms));
            return out("");
          }

          case "jobs": {
            if (jobsList.length === 0) return out("");
            const lines = jobsList.map(
              (j, i) => `[${j.id}]${i === jobsList.length - 1 ? "+" : "-"}  ${j.state.padEnd(24)}${j.cmd} &`
            );
            return out(`${lines.join("\n")}\n`);
          }

          case "fg": {
            if (jobsList.length === 0) return errOut("bash: fg: current: no such job");
            const idArg = (args[0] || "").replace(/^%/, "");
            const idx = idArg ? jobsList.findIndex((j) => String(j.id) === idArg) : jobsList.length - 1;
            if (idx === -1) return errOut(`bash: fg: %${idArg}: no such job`);
            const job = jobsList.splice(idx, 1)[0];
            simProcesses = simProcesses.filter((p) => p.pid !== job.pid);
            return out(`${job.cmd}\n`);
          }

          case "bg": {
            if (jobsList.length === 0) return errOut("bash: bg: current: no such job");
            const idArg = (args[0] || "").replace(/^%/, "");
            const job = idArg ? jobsList.find((j) => String(j.id) === idArg) : jobsList[jobsList.length - 1];
            if (!job) return errOut(`bash: bg: %${idArg}: no such job`);
            job.state = "Running";
            const proc = simProcesses.find((p) => p.pid === job.pid);
            if (proc) proc.state = "S";
            return out(`[${job.id}]+ ${job.cmd} &\n`);
          }

          case "pkill": {
            const pattern = args.find((a) => !a.startsWith("-"));
            if (!pattern) return errOut("pkill: no matching criteria specified");
            const matched = simProcesses.filter(
              (p) => p.pid !== 1 && p.pid !== 1024 && p.cmd.toLowerCase().includes(pattern.toLowerCase())
            );
            if (matched.length === 0) return out("", 1);
            const pids = new Set(matched.map((p) => p.pid));
            simProcesses = simProcesses.filter((p) => !pids.has(p.pid));
            for (let i = jobsList.length - 1; i >= 0; i -= 1) {
              if (pids.has(jobsList[i].pid)) jobsList.splice(i, 1);
            }
            return out("", 0);
          }

          case "kill": {
            let signal = "TERM";
            const targets = [];
            for (let i = 0; i < args.length; i += 1) {
              const a = args[i];
              if (a === "-l") {
                return out(" 1) SIGHUP\t 2) SIGINT\t 3) SIGQUIT\t 8) SIGFPE\n 9) SIGKILL\t14) SIGALRM\t15) SIGTERM\t18) SIGCONT\t19) SIGSTOP\n");
              }
              if (a === "-s" && i + 1 < args.length) {
                signal = args[++i].replace(/^SIG/i, "").toUpperCase();
              } else if (a.startsWith("-") && a.length > 1) {
                signal = a.slice(1).replace(/^SIG/i, "").toUpperCase();
              } else {
                targets.push(a);
              }
            }
            if (targets.length === 0) {
              return errOut("kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]");
            }
            if (!Object.prototype.hasOwnProperty.call(SIGNAL_MAP, signal)) {
              return errOut(`bash: kill: ${signal}: invalid signal specification`);
            }
            const sigNum = SIGNAL_MAP[signal];
            for (const target of targets) {
              let pid;
              if (target.startsWith("%")) {
                const job = jobsList.find((j) => String(j.id) === target.slice(1));
                if (!job) return errOut(`bash: kill: ${target}: no such job`);
                pid = job.pid;
              } else if (/^\d+$/.test(target)) {
                pid = parseInt(target, 10);
              } else {
                return errOut(`bash: kill: ${target}: arguments must be process or job IDs`);
              }
              if (pid === 1) return errOut("bash: kill: (1) - Operation not permitted");
              const proc = simProcesses.find((p) => p.pid === pid);
              if (!proc) return errOut(`bash: kill: (${pid}) - No such process`);
              if (pid === 1024) return errOut("bash: kill: (1024) - interactive shell protected");

              const job = jobsList.find((j) => j.pid === pid);
              if (sigNum === 19) {
                proc.state = "T";
                if (job) job.state = "Stopped";
              } else if (sigNum === 18) {
                proc.state = "S";
                if (job) job.state = "Running";
              } else {
                simProcesses = simProcesses.filter((p) => p.pid !== pid);
                const ji = jobsList.findIndex((j) => j.pid === pid);
                if (ji !== -1) jobsList.splice(ji, 1);
              }
            }
            return out("");
          }

          case "crontab": {
            const { flags, positionals } = parseFlags(args);
            if (flags.has("l")) {
              if (cronLines.length === 0) return errOut("no crontab for ubuntu");
              return out(`${cronLines.join("\n")}\n`);
            }
            if (flags.has("r")) {
              cronLines = [];
              saveStorageJson(CRON_KEY, cronLines);
              return out("");
            }
            if (flags.has("e")) {
              return out(
                "# Edit a schedule file (e.g. mycron.txt) and install it with: crontab mycron.txt\n# Format: MIN HOUR DAY MONTH WEEKDAY COMMAND\n"
              );
            }
            if (positionals[0]) {
              const content = fs.readFile(positionals[0], cwd);
              cronLines = content
                .replace(/\r/g, "")
                .split("\n")
                .map((l) => l.trim())
                .filter((l) => l && !l.startsWith("#"));
              saveStorageJson(CRON_KEY, cronLines);
              return out("");
            }
            return errOut("crontab: usage: crontab [-e | -l | -r | file]");
          }

          case "at": {
            const when = args.join(" ").trim();
            if (!when) return errOut("at: missing time specification");
            const cmdText = stdin.trim();
            if (!cmdText) return errOut("at: empty command (pipe one in, e.g. echo \"date\" | at 14:30)");
            const job = {
              id: nextAtId++,
              when,
              cmd: cmdText,
              createdAt: new Date().toISOString(),
            };
            atJobs.push(job);
            saveStorageJson(AT_KEY, atJobs);
            return { stdout: "", stderr: `job ${job.id} at ${when}\n`, exitCode: 0 };
          }

          case "atq": {
            if (atJobs.length === 0) return out("");
            const lines = atJobs.map((j) => `${j.id}\t${j.when}\ta ubuntu (${j.cmd})`);
            return out(`${lines.join("\n")}\n`);
          }

          case "atrm": {
            if (args.length === 0) return errOut("atrm: missing job number");
            for (const idStr of args) {
              const id = parseInt(idStr, 10);
              const idx = atJobs.findIndex((j) => j.id === id);
              if (idx === -1) return errOut(`Cannot find jobid ${idStr}`);
              atJobs.splice(idx, 1);
            }
            saveStorageJson(AT_KEY, atJobs);
            return out("");
          }

          case "who": {
            const d = new Date();
            const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
            return out(`ubuntu   pts/0        ${stamp} (browser)\n`);
          }

          case "w": {
            const hms = new Date().toTimeString().slice(0, 8);
            const lines = [
              ` ${hms} up 23 min,  1 user,  load average: 0.14, 0.10, 0.08`,
              "USER     TTY      FROM             LOGIN@   IDLE   JCPU   PCPU WHAT",
              `ubuntu   pts/0    browser          00:00    0.00s  0.04s  0.00s w`,
            ];
            return out(`${lines.join("\n")}\n`);
          }

          case "free": {
            const { flags } = parseFlags(args);
            if (flags.has("h")) {
              return out(
                [
                  "               total        used        free      shared  buff/cache   available",
                  "Mem:           7.8Gi       1.9Gi       4.9Gi       128Mi       1.1Gi       5.9Gi",
                  "Swap:          2.0Gi          0B       2.0Gi",
                ].join("\n") + "\n"
              );
            }
            if (flags.has("m")) {
              return out(
                [
                  "               total        used        free      shared  buff/cache   available",
                  "Mem:            8000        1906        5000         128        1094        6094",
                  "Swap:           2000           0        2000",
                ].join("\n") + "\n"
              );
            }
            return out(
              [
                "               total        used        free      shared  buff/cache   available",
                "Mem:         8192000     1951744     5120000      131072     1120256     6240256",
                "Swap:        2048000           0     2048000",
              ].join("\n") + "\n"
            );
          }

          case "ifconfig": {
            return out(
              [
                "eth0: flags=4163<UP,BROADCAST,RUNNING,MULTICAST>  mtu 1500",
                "        inet 10.0.2.15  netmask 255.255.255.0  broadcast 10.0.2.255",
                "        ether 52:54:00:12:34:56  txqueuelen 1000  (Ethernet)",
                "        RX packets 1420  bytes 1843200 (1.8 MB)",
                "        TX packets 980  bytes 245760 (245.7 KB)",
                "",
                "lo: flags=73<UP,LOOPBACK,RUNNING>  mtu 65536",
                "        inet 127.0.0.1  netmask 255.0.0.0",
                "        loop  txqueuelen 1000  (Local Loopback)",
              ].join("\n") + "\n"
            );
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
              const arrMatch = name.match(/^([A-Za-z_][A-Za-z0-9_]*)\[(\d+)\]$/);
              if (arrMatch && arrays[arrMatch[1]]) {
                delete arrays[arrMatch[1]][parseInt(arrMatch[2], 10)];
              } else {
                delete env[name];
                delete arrays[name];
              }
            });
            return out("");
          }

          case "set": {
            if (args.includes("-e")) setExitOnError = true;
            if (args.includes("+e")) setExitOnError = false;
            return out("");
          }

          case "trap": {
            if (args.length === 0) {
              const lines = Object.entries(traps).map(([sig, cmdStr]) => `trap -- '${cmdStr}' ${sig}`);
              return out(lines.length ? `${lines.join("\n")}\n` : "");
            }
            const cmdStr = args[0];
            args.slice(1).forEach((sig) => {
              traps[sig.toUpperCase()] = cmdStr;
            });
            return out("");
          }

          case "printf": {
            if (args.length === 0) return errOut("printf: usage: printf format [arguments]");
            return out(runPrintf(args[0], args.slice(1)));
          }

          case "test":
          case "[": {
            return out("", evalTestCondition(args, fs, cwd) ? 0 : 1);
          }

          case "read": {
            const varName = args.find((a) => !a.startsWith("-")) || "REPLY";
            const firstLine = stdin ? stdin.split("\n")[0].replace(/\r$/, "") : "";
            env[varName] = firstLine;
            return out("", stdin ? 0 : 1);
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
            const dirOnly = flags.has("d");
            const sortByTime = flags.has("t");
            const showInode = flags.has("i");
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

            function inodePrefix(item, inodeWidth) {
              return showInode ? `${String(item.inode ?? 0).padStart(inodeWidth)} ` : "";
            }

            function sortItems(items) {
              if (sortByTime) {
                items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || gnuLsCompare(a, b));
              } else {
                items.sort(gnuLsCompare);
              }
              return reverse ? items.slice().reverse() : items;
            }

            function formatLongLine(item, linkWidth, sizeWidth, inodeWidth, displayOverride) {
              const iPrefix = inodePrefix(item, inodeWidth);
              const perms = fs.formatPermissions(item);
              const links = String(item.type === "dir" ? dirLinkCount(item.path) : 1).padStart(linkWidth);
              const rawBytes = nodeByteSize(item);
              const sizeStr = (human ? formatGnuSize(rawBytes) : String(rawBytes)).padStart(sizeWidth);
              const d = new Date(item.updatedAt || Date.now());
              const stamp = `${d.toLocaleString("en-US", { month: "short" })} ${String(d.getDate()).padStart(2)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
              const displayName = `${displayOverride ?? item.name}${itemSuffix(item)}`;
              const cls = itemClass(item);
              return {
                plain: `${iPrefix}${perms} ${links} ubuntu ubuntu ${sizeStr} ${stamp} ${displayName}`,
                segments: [
                  { text: `${iPrefix}${perms} ${links} ubuntu ubuntu ${sizeStr} ${stamp} `, className: "" },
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

              items = sortItems(items);
              const inodeWidth = showInode
                ? Math.max(1, ...items.map((item) => String(item.inode ?? 0).length))
                : 0;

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
                  const row = formatLongLine(item, linkWidth, sizeWidth, inodeWidth);
                  plainBlocks.push(row.plain);
                  richLines.push(row.segments);
                });
              } else if (onePerLine || showInode) {
                items.forEach((item) => {
                  const iPrefix = inodePrefix(item, inodeWidth);
                  const displayName = `${item.name}${itemSuffix(item)}`;
                  plainBlocks.push(`${iPrefix}${displayName}`);
                  richLines.push([
                    ...(iPrefix ? [{ text: iPrefix, className: "" }] : []),
                    { text: displayName, className: itemClass(item) },
                  ]);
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
              if (node.type === "dir" && !dirOnly) {
                renderDir(node.path, targets.length > 1 || recursive ? t : null);
              } else if (longFmt) {
                const iw = showInode ? String(node.inode ?? 0).length : 0;
                const lw = String(node.type === "dir" ? dirLinkCount(node.path) : 1).length;
                const sw = (human ? formatGnuSize(nodeByteSize(node)) : String(nodeByteSize(node))).length;
                const row = formatLongLine(node, lw, sw, iw, t);
                plainBlocks.push(row.plain);
                richLines.push(row.segments);
              } else {
                const iPrefix = showInode ? `${node.inode ?? 0} ` : "";
                const displayName = `${t}${itemSuffix(node)}`;
                plainBlocks.push(`${iPrefix}${displayName}`);
                richLines.push([
                  ...(iPrefix ? [{ text: iPrefix, className: "" }] : []),
                  { text: displayName, className: itemClass(node) },
                ]);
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

          case "stat": {
            if (args.length === 0) return errOut("stat: missing operand");
            const blocks = [];
            for (const target of args) {
              const node = fs.stat(target, cwd);
              const octal = `0${(node.mode ?? (node.type === "dir" ? 0o755 : 0o644)).toString(8).padStart(3, "0")}`;
              const perms = fs.formatPermissions(node);
              const links = node.type === "dir" ? 2 + fs.listDir(node.path, "/").filter((x) => x.type === "dir").length : 1;
              const size = node.type === "dir" ? 4096 : (node.size || 0);
              const blk = node.type === "dir" ? 8 : Math.ceil(size / 512);
              const kind = node.type === "dir" ? "directory" : (size === 0 ? "regular empty file" : "regular file");
              const ts = new Date(node.updatedAt || Date.now()).toISOString().replace("T", " ").replace("Z", " +0000");
              blocks.push(
                [
                  `  File: ${target}`,
                  `  Size: ${String(size).padEnd(10)} Blocks: ${String(blk).padEnd(10)} IO Block: 4096   ${kind}`,
                  `Device: 0,1\tInode: ${String(node.inode ?? 0).padEnd(10)} Links: ${links}`,
                  `Access: (${octal}/${perms})  Uid: ( 1000/  ubuntu)   Gid: ( 1000/  ubuntu)`,
                  `Access: ${ts}`,
                  `Modify: ${ts}`,
                  `Change: ${ts}`,
                ].join("\n")
              );
            }
            return out(`${blocks.join("\n")}\n`);
          }

          case "umask": {
            const { flags, positionals } = parseFlags(args);
            if (positionals.length === 0) {
              const mask = fs.getUmask();
              return out(
                flags.has("S")
                  ? `${formatUmaskSymbolic(mask)}\n`
                  : `${mask.toString(8).padStart(4, "0")}\n`
              );
            }
            const spec = positionals[0];
            if (!/^[0-7]{1,4}$/.test(spec)) {
              return errOut(`bash: umask: ${spec}: octal number out of range`);
            }
            fs.setUmask(parseInt(spec, 8));
            return out("");
          }

          case "which": {
            if (args.length === 0) return out("", 1);
            const found = [];
            let missing = false;
            for (const name of args) {
              if (COMMAND_HELP[name] || name === "cc" || name === "c++" || name === "sh") {
                found.push(`/usr/bin/${name}`);
              } else {
                missing = true;
              }
            }
            return out(found.length ? `${found.join("\n")}\n` : "", missing ? 1 : 0);
          }

          case "whereis": {
            if (args.length === 0) return errOut("whereis: not enough arguments");
            const lines = args.map((name) =>
              COMMAND_HELP[name] || name === "sh" ? `${name}: /usr/bin/${name}` : `${name}:`
            );
            return out(`${lines.join("\n")}\n`);
          }

          case "type": {
            const { flags, positionals } = parseFlags(args);
            if (positionals.length === 0) return out("", 1);
            const BUILTINS = new Set(["cd", "pwd", "echo", "export", "unset", "alias", "unalias", "history", "umask", "type", "command", "help", "true", "false"]);
            const lines = [];
            let errText = "";
            let code = 0;

            for (const name of positionals) {
              let matched = false;
              if (aliases[name]) {
                lines.push(`${name} is aliased to \`${aliases[name]}'`);
                matched = true;
                if (!flags.has("a")) continue;
              }
              if (BUILTINS.has(name)) {
                lines.push(`${name} is a shell builtin`);
                matched = true;
                if (!flags.has("a")) continue;
              }
              if (COMMAND_HELP[name] || name === "sh" || name === "cc" || name === "c++") {
                lines.push(`${name} is /usr/bin/${name}`);
                matched = true;
              }
              if (!matched) {
                errText += `bash: type: ${name}: not found\n`;
                code = 1;
              }
            }
            return { stdout: lines.length ? `${lines.join("\n")}\n` : "", stderr: errText, exitCode: code };
          }

          case "command": {
            const { flags, positionals } = parseFlags(args);
            if (positionals.length === 0) return out("", 0);
            if (flags.has("v") || flags.has("V")) {
              const name = positionals[0];
              if (aliases[name]) return out(`alias ${name}='${aliases[name]}'\n`);
              if (COMMAND_HELP[name] || name === "sh" || name === "cc" || name === "c++") {
                return out(flags.has("v") ? `/usr/bin/${name}\n` : `${name} is /usr/bin/${name}\n`);
              }
              return out("", 1);
            }
            return executeCommand(positionals, stdin, localVars, depth);
          }

          case "more": {
            const { content, error } = readInputs(args, stdin);
            if (error) return errOut(`more: ${error}`);
            return out(content);
          }

          case "tee": {
            const { flags, positionals } = parseFlags(args);
            const append = flags.has("a");
            for (const target of positionals) {
              const prev = append && fs.exists(target, cwd) ? fs.readFile(target, cwd) : "";
              await fs.writeFile(target, append ? prev + stdin : stdin, cwd);
            }
            return out(stdin);
          }

          case "find": {
            let startPath = ".";
            let idxF = 0;
            if (args[0] && !args[0].startsWith("-")) {
              startPath = args[0];
              idxF = 1;
            }
            const tests = [];
            let doDelete = false;
            let execTemplate = null;

            for (let i = idxF; i < args.length; i += 1) {
              const a = args[i];
              if (a === "-name" && i + 1 < args.length) {
                const re = globToRegex(args[++i]);
                tests.push((node) => re.test(node.name));
              } else if (a === "-iname" && i + 1 < args.length) {
                const pat = args[++i].toLowerCase();
                const re = globToRegex(pat);
                tests.push((node) => re.test(node.name.toLowerCase()));
              } else if (a === "-type" && i + 1 < args.length) {
                const t = args[++i];
                tests.push((node) => (t === "f" ? node.type === "file" : t === "d" ? node.type === "dir" : false));
              } else if (a === "-empty") {
                tests.push((node) =>
                  node.type === "file"
                    ? (node.size || 0) === 0
                    : fs.listDir(node.path, "/").length === 0
                );
              } else if (a === "-size" && i + 1 < args.length) {
                const fn = parseFindSize(args[++i]);
                if (!fn) return errOut(`find: invalid argument to '-size'`);
                tests.push((node) => fn(node.type === "dir" ? 4096 : (node.size || 0)));
              } else if (a === "-mtime" && i + 1 < args.length) {
                const fn = parseFindMtime(args[++i]);
                if (!fn) return errOut(`find: invalid argument to '-mtime'`);
                tests.push((node) => fn(node.updatedAt));
              } else if (a === "-delete") {
                doDelete = true;
              } else if (a === "-exec") {
                const cmdParts = [];
                while (i + 1 < args.length && args[i + 1] !== ";") {
                  cmdParts.push(args[++i]);
                }
                i += 1; // skip ';'
                execTemplate = cmdParts;
              }
            }

            const startAbs = fs.path.normalize(startPath, cwd);
            const rootNode = fs.stat(startAbs, "/");
            const matches = [];

            function walkFind(node, displayPath) {
              if (tests.every((t) => t(node))) {
                matches.push({ node, displayPath });
              }
              if (node.type === "dir") {
                let children = [];
                try {
                  children = fs.listDir(node.path, "/");
                } catch {
                  return;
                }
                children.sort(gnuLsCompare);
                children.forEach((child) => {
                  const childDisplay = displayPath.endsWith("/")
                    ? `${displayPath}${child.name}`
                    : `${displayPath}/${child.name}`;
                  walkFind(child, childDisplay);
                });
              }
            }

            walkFind(rootNode, startPath === "/" ? "/" : startPath.replace(/\/+$/, ""));

            if (doDelete) {
              // Delete deepest paths first
              const sorted = matches.slice().sort((a, b) => b.node.path.length - a.node.path.length);
              for (const m of sorted) {
                if (m.node.path === startAbs && rootNode.type === "dir") continue;
                await fs.remove(m.node.path, { cwd: "/", recursive: false });
              }
              return out("");
            }

            if (execTemplate) {
              let stdout = "";
              let stderr = "";
              for (const m of matches) {
                const expanded = execTemplate.map((p) => (p === "{}" ? m.displayPath : p));
                const r = await executeCommand(expanded, "", localVars, depth);
                stdout += r.stdout || "";
                stderr += r.stderr || "";
              }
              return { stdout, stderr, exitCode: 0 };
            }

            return out(matches.length ? `${matches.map((m) => m.displayPath).join("\n")}\n` : "");
          }

          case "uniq": {
            const { flags, positionals } = parseFlags(args);
            const countMode = flags.has("c");
            const dupOnly = flags.has("d");
            const uniqOnly = flags.has("u");
            const ignoreCase = flags.has("i");
            const { content, error } = readInputs(positionals, stdin);
            if (error) return errOut(`uniq: ${error}`);
            const lines = splitLinesKeepContent(content);
            if (lines.length === 0) return out("");

            const groups = [];
            for (const line of lines) {
              const key = ignoreCase ? line.toLowerCase() : line;
              const prev = groups[groups.length - 1];
              if (prev && prev.key === key) {
                prev.count += 1;
              } else {
                groups.push({ key, line, count: 1 });
              }
            }

            const outLines = groups
              .filter((g) => {
                if (dupOnly) return g.count > 1;
                if (uniqOnly) return g.count === 1;
                return true;
              })
              .map((g) => (countMode ? `${String(g.count).padStart(7)} ${g.line}` : g.line));

            return out(outLines.length ? `${outLines.join("\n")}\n` : "");
          }

          case "sed": {
            const { flags, values, positionals } = parseFlags(args, new Set(["e"]));
            const suppressPrint = flags.has("n");
            const inPlace = flags.has("i");
            const exprs = [];
            let fileArgs = positionals;

            if (flags.has("e")) {
              exprs.push(values.e);
            } else if (positionals.length > 0) {
              exprs.push(positionals[0]);
              fileArgs = positionals.slice(1);
            } else {
              return errOut("sed: no script specified");
            }

            if (inPlace) {
              if (fileArgs.length === 0) return errOut("sed: -i requires a filename");
              for (const f of fileArgs) {
                const text = fs.readFile(f, cwd);
                const next = runSedExpressions(text, exprs, suppressPrint);
                await fs.writeFile(f, next, cwd);
              }
              return out("");
            }

            const { content, error } = readInputs(fileArgs, stdin);
            if (error) return errOut(`sed: ${error}`);
            return out(runSedExpressions(content, exprs, suppressPrint));
          }

          case "awk": {
            const { flags, values, positionals } = parseFlags(args, new Set(["F"]));
            if (positionals.length === 0) return errOut("awk: missing program");
            const program = positionals[0];
            const fileArgs = positionals.slice(1);
            const sep = flags.has("F") ? values.F : null;
            const { content, error } = readInputs(fileArgs, stdin);
            if (error) return errOut(`awk: ${error}`);
            return out(runAwkProgram(content, program, sep));
          }

          case "grep": {
            const filteredArgs = args.filter((a) => a !== "--color=auto" && a !== "--color=always" && a !== "--color=never");
            const wantColor = args.includes("--color=auto") || args.includes("--color=always");
            const { flags, positionals } = parseFlags(filteredArgs);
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
            const onlyMatching = flags.has("o");
            const recursive = flags.has("r") || flags.has("R");

            let source = extended ? pattern : breToJsRegex(pattern);
            if (wholeWord) source = `\\b(?:${source})\\b`;

            let regex;
            try {
              regex = new RegExp(source, `${ignoreCase ? "i" : ""}${onlyMatching || wantColor ? "g" : ""}`);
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
            const richLines = wantColor && !countOnly && !filesOnly ? [] : null;
            let totalMatches = 0;

            targets.forEach(({ label, content }) => {
              const lines = splitLinesKeepContent(content);
              let fileMatches = 0;
              lines.forEach((line, i) => {
                regex.lastIndex = 0;
                const matched = regex.test(line);
                if (invert ? !matched : matched) {
                  fileMatches += 1;
                  totalMatches += 1;
                  if (!countOnly && !filesOnly) {
                    const prefix = `${showFile && label ? `${label}:` : ""}${showNum ? `${i + 1}:` : ""}`;
                    if (onlyMatching && !invert) {
                      regex.lastIndex = 0;
                      let m;
                      while ((m = regex.exec(line)) !== null) {
                        outLines.push(`${prefix}${m[0]}`);
                        if (richLines) richLines.push([...(prefix ? [{ text: prefix, className: "" }] : []), { text: m[0], className: "grep-match" }]);
                        if (m[0].length === 0) regex.lastIndex += 1;
                      }
                    } else {
                      outLines.push(`${prefix}${line}`);
                      if (richLines && !invert) {
                        const segs = prefix ? [{ text: prefix, className: "" }] : [];
                        regex.lastIndex = 0;
                        let lastIdx = 0;
                        let m;
                        while ((m = regex.exec(line)) !== null) {
                          if (m.index > lastIdx) segs.push({ text: line.slice(lastIdx, m.index), className: "" });
                          segs.push({ text: m[0], className: "grep-match" });
                          lastIdx = m.index + m[0].length;
                          if (m[0].length === 0) regex.lastIndex += 1;
                        }
                        if (lastIdx < line.length) segs.push({ text: line.slice(lastIdx), className: "" });
                        richLines.push(segs);
                      }
                    }
                  }
                }
              });
              if (filesOnly && fileMatches > 0) {
                outLines.push(label || "(standard input)");
              } else if (countOnly) {
                outLines.push(`${showFile && label ? `${label}:` : ""}${fileMatches}`);
              }
            });

            return out(
              outLines.length ? `${outLines.join("\n")}\n` : "",
              totalMatches > 0 ? 0 : 1,
              richLines ? { richLines } : {}
            );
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
            const squeeze = flags.has("s");
            if (positionals.length === 0) return errOut("tr: missing operand");
            const set1 = expandCharSet(decodeEscapeSequences(positionals[0]));
            const set2 = positionals[1] ? expandCharSet(decodeEscapeSequences(positionals[1])) : "";

            let result = "";
            for (const ch of stdin) {
              const idxIn1 = set1.indexOf(ch);
              let outCh = ch;
              if (idxIn1 !== -1) {
                if (del) continue;
                if (set2) outCh = set2[Math.min(idxIn1, set2.length - 1)];
              }
              if (squeeze) {
                const checkSet = del || !set2 ? set1 : set2;
                if (result.length > 0 && result[result.length - 1] === outCh && checkSet.includes(outCh)) {
                  continue;
                }
              }
              result += outCh;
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

          case "vi":
          case "vim": {
            const target = args.find((a) => !a.startsWith("-")) || "";
            if (!target) {
              return out("", 0, {
                viOpen: { path: null, displayName: "[No Name]", content: "", isNew: true },
              });
            }
            const abs = fs.path.normalize(target, cwd);
            if (fs.exists(abs, "/")) {
              const node = fs.stat(abs, "/");
              if (node.type === "dir") {
                return errOut(`${cmd}: ${target}: Is a directory`, 1);
              }
              if (((node.mode ?? 0o644) & 0o400) === 0) {
                return errOut(`${cmd}: ${target}: Permission denied`, 1);
              }
              return out("", 0, {
                viOpen: {
                  path: abs,
                  displayName: target,
                  content: fs.readFile(abs, "/"),
                  isNew: false,
                },
              });
            }
            return out("", 0, {
              viOpen: { path: abs, displayName: target, content: "", isNew: true },
            });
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
     * Expands unquoted/double-quoted `$(command)` substitutions cleanly (depth-limited, no eval).
     */
    async function expandCommandSubstitutions(rawLine, localVars, depth) {
      if (!rawLine.includes("$(") || depth > 4) return rawLine;
      let result = "";
      let i = 0;
      let inSingle = false;

      while (i < rawLine.length) {
        const ch = rawLine[i];
        if (ch === "'" && (i === 0 || rawLine[i - 1] !== "\\")) {
          inSingle = !inSingle;
          result += ch;
          i += 1;
          continue;
        }
        // Leave arithmetic `$((...))` untouched
        if (!inSingle && rawLine.slice(i, i + 3) === "$((") {
          result += "$((";
          i += 3;
          continue;
        }
        if (!inSingle && rawLine.slice(i, i + 2) === "$(") {
          let pDepth = 1;
          let j = i + 2;
          while (j < rawLine.length && pDepth > 0) {
            if (rawLine[j] === "(") pDepth += 1;
            else if (rawLine[j] === ")") pDepth -= 1;
            j += 1;
          }
          if (pDepth === 0) {
            const inner = rawLine.slice(i + 2, j - 1);
            const savedExit = lastExitCode;
            const subRes = await executeLine(inner, localVars, depth + 1);
            lastExitCode = savedExit;
            result += (subRes.stdout || "").replace(/\n+$/, "");
            i = j;
            continue;
          }
        }
        result += ch;
        i += 1;
      }
      return result;
    }

    /**
     * Executes a parsed command list (pipes, redirections, chaining).
     */
    async function executeLine(line, localVars = {}, depth = 0) {
      if (!line || !line.trim()) {
        return { stdout: "", stderr: "", exitCode: lastExitCode };
      }

      const expandedLine = await expandCommandSubstitutions(line, localVars, depth);

      let lists;
      try {
        lists = parse(lex(expandedLine));
      } catch (err) {
        lastExitCode = 2;
        return { stdout: "", stderr: `${err.message}\n`, exitCode: 2 };
      }

      let combinedStdout = "";
      let combinedStderr = "";
      let clearRequested = false;
      let lastRichLines = null;
      let viOpenReq = null;
      let stdinCollectReq = null;

      for (const entry of lists) {
        if (entry.op === "&&" && lastExitCode !== 0) continue;
        if (entry.op === "||" && lastExitCode === 0) continue;

        if (entry.background && entry.pipeline.length === 1) {
          const cmdSpec = entry.pipeline[0];
          const getVarFn = (name) => getVar(name, localVars);
          const getArrayFn = (name) => getArray(name);
          const bgArgs = cmdSpec.words.flatMap((wp) => expandWordParts(wp, getVarFn, fs, cwd, getArrayFn));
          const bgCmd = bgArgs.join(" ");
          const pid = nextPid++;
          const jobId = nextJobId++;
          lastBgPid = String(pid);
          jobsList.push({ id: jobId, pid, state: "Running", cmd: bgCmd });
          simProcesses.push({
            pid,
            ppid: 1024,
            user: "ubuntu",
            tty: "pts/0",
            time: "00:00:00",
            state: "S",
            cmd: bgCmd,
          });
          combinedStdout += `[${jobId}] ${pid}\n`;
          lastExitCode = 0;
          continue;
        }

        let pipeData = "";
        let finalResult = { stdout: "", stderr: "", exitCode: 0 };

        for (let p = 0; p < entry.pipeline.length; p += 1) {
          const cmdSpec = entry.pipeline[p];
          const getVarFn = (name) => getVar(name, localVars);
          const getArrayFn = (name) => getArray(name);

          // Expand words (env vars + arrays + arithmetic + globs)
          const expandedArgs = [];
          for (const wordParts of cmdSpec.words) {
            const expanded = expandWordParts(wordParts, getVarFn, fs, cwd, getArrayFn);
            expandedArgs.push(...expanded);
          }

          // Resolve redirections: `<`, `>`, `>>`, `1>`, `1>>`, `2>`, `2>>`, `2>&1`, `<<`
          let cmdStdin = pipeData;
          let redirectErr = null;
          let outRedirect = null;
          let errRedirect = null;
          let mergeErrToOut = false;

          for (const redir of cmdSpec.redirects) {
            if (redir.type === "2>&1") {
              mergeErrToOut = true;
              continue;
            }
            const targetList = expandWordParts(redir.targetParts, getVarFn, fs, cwd);
            const target = targetList[0];
            if (redir.type === "<") {
              try {
                cmdStdin = fs.readFile(target, cwd);
              } catch (err) {
                redirectErr = `bash: ${target}: ${err.message}\n`;
                break;
              }
            } else if (redir.type === "<<") {
              cmdStdin = `${target}\n`;
            } else if (redir.type === "2>" || redir.type === "2>>") {
              errRedirect = { type: redir.type === "2>>" ? ">>" : ">", target };
            } else {
              outRedirect = { type: redir.type === "1>>" || redir.type === ">>" ? ">>" : ">", target };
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

          // Interactive `cat > file` / `cat >> file` when run at top-level with no pipe/heredoc
          if (
            depth === 0 &&
            entry.pipeline.length === 1 &&
            expandedArgs[0] === "cat" &&
            expandedArgs.length === 1 &&
            !cmdStdin &&
            !cmdSpec.redirects.some((r) => r.type === "<" || r.type === "<<") &&
            outRedirect &&
            outRedirect.target !== "/dev/null"
          ) {
            return {
              stdout: "",
              stderr: "",
              exitCode: 0,
              stdinCollect: {
                kind: "file",
                mode: outRedirect.type,
                path: fs.path.normalize(outRedirect.target, cwd),
                label: outRedirect.target,
              },
            };
          }

          const res = await executeCommand(expandedArgs, cmdStdin, localVars, depth);
          if (res.clear) clearRequested = true;
          if (res.viOpen) viOpenReq = res.viOpen;
          if (res.stdinCollect && depth === 0 && entry.pipeline.length === 1) {
            stdinCollectReq = res.stdinCollect;
            break;
          }

          let stepStdout = res.stdout || "";
          let stepStderr = res.stderr || "";

          if (mergeErrToOut && stepStderr) {
            stepStdout += stepStderr;
            stepStderr = "";
          }

          if (errRedirect) {
            try {
              const prevErr =
                errRedirect.type === ">>" && fs.exists(errRedirect.target, cwd)
                  ? fs.readFile(errRedirect.target, cwd)
                  : "";
              await fs.writeFile(
                errRedirect.target,
                errRedirect.type === ">>" ? prevErr + stepStderr : stepStderr,
                cwd
              );
              stepStderr = "";
            } catch (err) {
              stepStderr = `bash: ${errRedirect.target}: ${err.message}\n`;
            }
          }

          if (outRedirect) {
            try {
              const prev =
                outRedirect.type === ">>" && fs.exists(outRedirect.target, cwd)
                  ? fs.readFile(outRedirect.target, cwd)
                  : "";
              await fs.writeFile(
                outRedirect.target,
                outRedirect.type === ">>" ? prev + stepStdout : stepStdout,
                cwd
              );
              finalResult = { stdout: "", stderr: stepStderr, exitCode: res.exitCode };
              pipeData = "";
            } catch (err) {
              finalResult = { stdout: "", stderr: `bash: ${outRedirect.target}: ${err.message}\n`, exitCode: 1 };
              break;
            }
          } else {
            finalResult = { ...res, stdout: stepStdout, stderr: stepStderr };
            pipeData = stepStdout;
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
        viOpen: viOpenReq,
        stdinCollect: stdinCollectReq,
        richLines: combinedStdout && lists.length === 1 ? lastRichLines : null,
      };
    }

    /**
     * Runs a Bash script supporting comments, vars, arrays, functions,
     * arithmetic $(( )), if/elif/else/fi, case/esac, for/for(( )), while, until,
     * break/continue, heredocs (<<EOF), set -e, trap EXIT, and exit.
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

      const getVarFn = (n) => getVar(n, localVars);
      const getArrayFn = (n) => getArray(n);

      let stdout = "";
      let stderr = "";
      let exitCode = 0;
      let stopped = false;
      let loopControl = null; // "break" | "continue" | null

      function expandText(expr) {
        return lex(expr)
          .filter((t) => t.type === "word")
          .flatMap((t) => expandWordParts(t.parts, getVarFn, fs, cwd, getArrayFn));
      }

      async function evalCond(condExpr) {
        const condTokens = expandText(condExpr);
        if (condTokens[0] === "[" || condTokens[0] === "test") {
          return evalTestCondition(condTokens.slice(1), fs, cwd);
        }
        const r = await executeLine(condExpr, localVars, depth);
        stdout += r.stdout;
        stderr += r.stderr;
        return r.exitCode === 0;
      }

      function findBlockEnd(startIdx, endIdx, openRe, closeWord) {
        let nest = 0;
        for (let j = startIdx; j < endIdx; j += 1) {
          const t = lines[j].trim();
          if (openRe.test(t)) nest += 1;
          else if (t === closeWord) {
            if (nest === 0) return j;
            nest -= 1;
          }
        }
        return -1;
      }

      async function execBlock(startIdx, endIdx) {
        let i = startIdx;
        while (i < endIdx && !stopped && !loopControl) {
          const raw = lines[i].trim();
          if (!raw || raw.startsWith("#")) {
            i += 1;
            continue;
          }

          if (raw === "break") {
            loopControl = "break";
            return i;
          }
          if (raw === "continue") {
            loopControl = "continue";
            return i;
          }

          if (/^exit(\s|$)/.test(raw)) {
            const parts = raw.split(/\s+/);
            exitCode = parts[1] ? parseInt(parts[1], 10) || 0 : lastExitCode;
            stopped = true;
            return i;
          }

          // Multi-line heredoc: cmd <<EOF ... EOF
          const hdMatch = raw.match(/^(.*?)<<-?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?\s*$/);
          if (hdMatch) {
            const cmdPart = hdMatch[1].trim();
            const marker = hdMatch[2];
            const hdLines = [];
            let j = i + 1;
            while (j < endIdx && lines[j].trim() !== marker) {
              hdLines.push(lines[j]);
              j += 1;
            }
            const bodyText = hdLines.join("\n") + (hdLines.length ? "\n" : "");
            const quoteDelim = raw.includes(`'${marker}'`) || raw.includes(`"${marker}"`);
            const expandedBody = quoteDelim ? bodyText : expandVars(bodyText, getVarFn, getArrayFn);
            const r = await executeLine(`${cmdPart} << ${JSON.stringify(expandedBody.replace(/\n$/, ""))}`, localVars, depth);
            stdout += r.stdout;
            stderr += r.stderr;
            exitCode = r.exitCode;
            i = j + 1;
            continue;
          }

          // Function definition: myfunc() { ... } or function myfunc { ... }
          const fnMatch = raw.match(/^(?:function\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:\(\s*\))?\s*\{$/);
          if (fnMatch) {
            const fnName = fnMatch[1];
            let braceDepth = 1;
            let j = i + 1;
            const bodyLines = [];
            while (j < endIdx && braceDepth > 0) {
              const t = lines[j].trim();
              if (t.endsWith("{")) braceDepth += 1;
              if (t === "}") {
                braceDepth -= 1;
                if (braceDepth === 0) break;
              }
              bodyLines.push(lines[j]);
              j += 1;
            }
            functions[fnName] = bodyLines.join("\n");
            i = j + 1;
            continue;
          }

          // Array literal: arr=(10 20 30)
          const arrInit = raw.match(/^([A-Za-z_][A-Za-z0-9_]*)=\((.*)\)$/);
          if (arrInit) {
            arrays[arrInit[1]] = arrInit[2].trim() ? expandText(arrInit[2]) : [];
            i += 1;
            continue;
          }

          // Array append: arr+=(40)
          const arrAppend = raw.match(/^([A-Za-z_][A-Za-z0-9_]*)\+=\((.*)\)$/);
          if (arrAppend) {
            const target = arrays[arrAppend[1]] || (arrays[arrAppend[1]] = []);
            const additions = arrAppend[2].trim() ? expandText(arrAppend[2]) : [];
            target.push(...additions);
            i += 1;
            continue;
          }

          // Array element assign: arr[0]=99
          const arrSet = raw.match(/^([A-Za-z_][A-Za-z0-9_]*)\[([^\]]+)\]=(.*)$/);
          if (arrSet) {
            const target = arrays[arrSet[1]] || (arrays[arrSet[1]] = []);
            const idx = evalArithmetic(arrSet[2], getVarFn);
            const vals = arrSet[3] ? expandText(arrSet[3]) : [""];
            target[idx] = vals.join(" ");
            i += 1;
            continue;
          }

          // if ...; then ... [elif ...; then ...] [else ...] fi
          if (/^if\b/.test(raw)) {
            let nest = 0;
            const branches = [];
            let fiIdx = -1;
            let curCond = raw.replace(/^if\s+/, "").replace(/;\s*then\s*$/, "").trim();
            let curStart = i + 1;
            if (!/;\s*then\s*$/.test(raw) && lines[curStart] && lines[curStart].trim() === "then") {
              curStart += 1;
            }

            for (let j = curStart; j < endIdx; j += 1) {
              const t = lines[j].trim();
              if (/^if\b/.test(t)) nest += 1;
              else if (nest === 0 && /^elif\b/.test(t)) {
                branches.push({ cond: curCond, start: curStart, end: j });
                curCond = t.replace(/^elif\s+/, "").replace(/;\s*then\s*$/, "").trim();
                curStart = j + 1;
                if (!/;\s*then\s*$/.test(t) && lines[curStart] && lines[curStart].trim() === "then") {
                  curStart += 1;
                  j += 1;
                }
              } else if (nest === 0 && t === "else") {
                branches.push({ cond: curCond, start: curStart, end: j });
                curCond = null;
                curStart = j + 1;
              } else if (t === "fi") {
                if (nest === 0) {
                  branches.push({ cond: curCond, start: curStart, end: j });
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

            for (const b of branches) {
              if (b.cond === null || (await evalCond(b.cond))) {
                await execBlock(b.start, b.end);
                break;
              }
            }
            i = fiIdx + 1;
            continue;
          }

          // case $expr in ... esac
          const caseMatch = raw.match(/^case\s+(.+?)\s+in$/);
          if (caseMatch) {
            const word = expandText(caseMatch[1]).join(" ");
            const esacIdx = findBlockEnd(i + 1, endIdx, /^case\b/, "esac");
            if (esacIdx === -1) {
              stderr += "bash: syntax error: missing 'esac'\n";
              exitCode = 2;
              stopped = true;
              return endIdx;
            }
            let j = i + 1;
            while (j < esacIdx) {
              const t = lines[j].trim();
              const patMatch = t.match(/^(.+?)\)(.*)$/);
              if (patMatch) {
                const pats = patMatch[1].split("|").map((p) => p.trim());
                const matched = pats.some((p) => globToRegex(p).test(word));
                let bodyEnd = j;
                while (bodyEnd < esacIdx && !lines[bodyEnd].trim().endsWith(";;")) {
                  bodyEnd += 1;
                }
                if (matched) {
                  const inline = patMatch[2].replace(/;;\s*$/, "").trim();
                  if (inline) {
                    const r = await executeLine(inline, localVars, depth);
                    stdout += r.stdout;
                    stderr += r.stderr;
                    exitCode = r.exitCode;
                  }
                  if (bodyEnd > j) {
                    await execBlock(j + 1, bodyEnd);
                  }
                  break;
                }
                j = bodyEnd + 1;
                continue;
              }
              j += 1;
            }
            i = esacIdx + 1;
            continue;
          }

          // C-style for ((i=0; i<5; i++)); do ... done
          const cForMatch = raw.match(/^for\s*\(\(([^;]+);([^;]+);([^)]+)\)\)(?:;\s*do)?$/);
          if (cForMatch) {
            const [, initExpr, condExpr, stepExpr] = cForMatch;
            let bodyStart = i + 1;
            if (!/;\s*do\s*$/.test(raw) && lines[bodyStart] && lines[bodyStart].trim() === "do") {
              bodyStart += 1;
            }
            const doneIdx = findBlockEnd(bodyStart, endIdx, /^(for|while|until)\b/, "done");
            if (doneIdx === -1) {
              stderr += "bash: syntax error: missing 'done'\n";
              exitCode = 2;
              stopped = true;
              return endIdx;
            }

            function applyStep(exprStr) {
              const s = exprStr.trim();
              const inc = s.match(/^([A-Za-z_][A-Za-z0-9_]*)\+\+$/);
              if (inc) { localVars[inc[1]] = String((Number(localVars[inc[1]]) || 0) + 1); return; }
              const dec = s.match(/^([A-Za-z_][A-Za-z0-9_]*)--$/);
              if (dec) { localVars[dec[1]] = String((Number(localVars[dec[1]]) || 0) - 1); return; }
              const assign = s.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.+)$/);
              if (assign) { localVars[assign[1]] = String(evalArithmetic(assign[2], getVarFn)); return; }
              const comp = s.match(/^([A-Za-z_][A-Za-z0-9_]*)(\+=|-=)(.+)$/);
              if (comp) {
                const cur = Number(localVars[comp[1]]) || 0;
                const rhs = evalArithmetic(comp[3], getVarFn);
                localVars[comp[1]] = String(comp[2] === "+=" ? cur + rhs : cur - rhs);
              }
            }

            applyStep(initExpr);
            let count = 0;
            while (!stopped && evalArithmetic(condExpr, getVarFn) !== 0) {
              if (++count > MAX_SCRIPT_ITERATIONS) {
                stderr += `bash: loop safety limit reached (${MAX_SCRIPT_ITERATIONS} iterations)\n`;
                exitCode = 1;
                stopped = true;
                break;
              }
              await execBlock(bodyStart, doneIdx);
              if (loopControl === "break") { loopControl = null; break; }
              if (loopControl === "continue") loopControl = null;
              applyStep(stepExpr);
            }
            i = doneIdx + 1;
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
            const doneIdx = findBlockEnd(bodyStart, endIdx, /^(for|while|until)\b/, "done");
            if (doneIdx === -1) {
              stderr += "bash: syntax error: missing 'done'\n";
              exitCode = 2;
              stopped = true;
              return endIdx;
            }

            const items = expandText(itemsExpr);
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
              if (loopControl === "break") { loopControl = null; break; }
              if (loopControl === "continue") loopControl = null;
            }
            i = doneIdx + 1;
            continue;
          }

          // while / until [ ... ]; do ... done
          const loopMatch = raw.match(/^(while|until)\s+(.+?)(?:;\s*do)?$/);
          if (loopMatch) {
            const isUntil = loopMatch[1] === "until";
            const condExpr = loopMatch[2].trim();
            let bodyStart = i + 1;
            if (!/;\s*do\s*$/.test(raw) && lines[bodyStart] && lines[bodyStart].trim() === "do") {
              bodyStart += 1;
            }
            const doneIdx = findBlockEnd(bodyStart, endIdx, /^(for|while|until)\b/, "done");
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
              const truthy = await evalCond(condExpr);
              if (isUntil ? truthy : !truthy) break;
              await execBlock(bodyStart, doneIdx);
              if (loopControl === "break") { loopControl = null; break; }
              if (loopControl === "continue") loopControl = null;
            }
            i = doneIdx + 1;
            continue;
          }

          // Variable assignment local to script (supports spaces inside quotes like name="Rishi K")
          const assignMatch = raw.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
          if (assignMatch && !assignMatch[1].includes(" ")) {
            const key = assignMatch[1];
            const valRaw = assignMatch[2];
            if (!valRaw.startsWith("(")) {
              const vals = valRaw ? expandText(valRaw) : [""];
              localVars[key] = vals.join(" ");
              i += 1;
              continue;
            }
          }

          const res = await executeLine(raw, localVars, depth);
          stdout += res.stdout;
          stderr += res.stderr;
          exitCode = res.exitCode;
          if (setExitOnError && exitCode !== 0 && depth === 1) {
            stopped = true;
            return endIdx;
          }
          i += 1;
        }
        return i;
      }

      await execBlock(0, lines.length);

      // Run EXIT trap if registered at script top level
      if (depth === 1 && traps.EXIT) {
        const trapRes = await executeLine(traps.EXIT, localVars, depth + 1);
        stdout += trapRes.stdout;
        stderr += trapRes.stderr;
        delete traps.EXIT;
      }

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
