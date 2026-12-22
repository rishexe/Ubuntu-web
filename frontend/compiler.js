// Ubuntu Web Desktop — Online C/C++ Compiler Integration (Milestone 7)
// Separate from shell architecture: calls Compiler Explorer (Godbolt) public API
// using GCC 14.2 (`cg142` for C, `g142` for C++) — keyless, CORS-enabled (*).

(function () {
  const GODBOLT_BASE = "https://godbolt.org/api/compiler";
  const COMPILERS = {
    c: "cg142",
    cpp: "g142",
  };
  const BINARY_MAGIC = "#!ubuntu-web-bin\n";
  const REQUEST_TIMEOUT_MS = 15000;

  /**
   * Strips ANSI terminal color escape sequences from compiler diagnostics.
   */
  function stripAnsi(text) {
    return String(text || "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
  }

  function joinGodboltLines(lines) {
    if (!Array.isArray(lines)) return "";
    return lines.map((item) => stripAnsi(item && item.text ? item.text : "")).join("\n");
  }

  function replaceSourceLabel(text, filename) {
    if (!text) return "";
    return text.replace(/<source>/g, filename);
  }

  function isCompiledBinary(content) {
    return typeof content === "string" && content.startsWith(BINARY_MAGIC);
  }

  function encodeBinary(meta) {
    return `${BINARY_MAGIC}${JSON.stringify(meta, null, 2)}\n`;
  }

  function decodeBinary(content) {
    if (!isCompiledBinary(content)) return null;
    try {
      return JSON.parse(content.slice(BINARY_MAGIC.length));
    } catch {
      return null;
    }
  }

  function detectLanguage(commandName, sourcePath) {
    const ext = String(sourcePath || "").toLowerCase();
    if (commandName === "g++" || commandName === "c++") return "cpp";
    if (ext.endsWith(".cpp") || ext.endsWith(".cc") || ext.endsWith(".cxx") || ext.endsWith(".hpp")) {
      return "cpp";
    }
    return "c";
  }

  /**
   * Sends source code to Godbolt GCC 14.2 and returns build + execution results.
   * @param {{
   *   language: "c" | "cpp",
   *   source: string,
   *   filename?: string,
   *   flags?: string[],
   *   args?: string[],
   *   stdin?: string
   * }} options
   */
  async function compileAndExecute({
    language = "c",
    source,
    filename = language === "cpp" ? "main.cpp" : "main.c",
    flags = [],
    args = [],
    stdin = "",
  }) {
    const compilerId = COMPILERS[language] || COMPILERS.c;
    const url = `${GODBOLT_BASE}/${compilerId}/compile`;

    const payload = {
      source: String(source ?? ""),
      options: {
        userArguments: flags.join(" "),
        executeParameters: {
          args,
          stdin: String(stdin ?? ""),
        },
        compilerOptions: {
          executorRequest: true,
        },
        filters: {
          execute: true,
        },
      },
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("Compiler service timed out (15s). Please try again.");
      }
      throw new Error("Compiler service unreachable. Check your internet connection.");
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw new Error(`Compiler service error (HTTP ${response.status}).`);
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error("Invalid response received from compiler service.");
    }

    const build = data.buildResult || {};
    const rawCompileStderr = joinGodboltLines(build.stderr);
    const compileStderr = replaceSourceLabel(rawCompileStderr, filename);
    const buildFailed = !data.didExecute && (build.code ?? data.code) !== 0;

    if (buildFailed) {
      const fallback = joinGodboltLines(data.stderr) || "Compilation failed.";
      return {
        compiled: false,
        compileStderr: compileStderr || fallback,
        stdout: "",
        stderr: "",
        exitCode: typeof build.code === "number" && build.code !== 0 ? build.code : 1,
        timedOut: Boolean(build.timedOut),
      };
    }

    const rawOut = joinGodboltLines(data.stdout);
    const rawErr = joinGodboltLines(data.stderr);

    return {
      compiled: true,
      compileStderr,
      stdout: rawOut ? `${rawOut}\n` : "",
      stderr: rawErr ? `${rawErr}\n` : "",
      exitCode: typeof data.code === "number" ? data.code : 0,
      timedOut: Boolean(data.timedOut),
      execTime: data.execTime,
      compilerId,
    };
  }

  window.UbuntuCompiler = {
    compileAndExecute,
    detectLanguage,
    isCompiledBinary,
    encodeBinary,
    decodeBinary,
    BINARY_MAGIC,
    PROVIDER_NAME: "Compiler Explorer (Godbolt GCC 14.2)",
  };
})();
