import { VFS, normalizePath, joinPath } from "../kernel/vfs.mjs";
import { Scheduler } from "../kernel/scheduler.mjs";
import { parseShell, splitScriptLines, wordLiteral, ShellSyntaxError } from "./parser.mjs";
import { Expander, splitPathList } from "./expand.mjs";
import { ShellHistory } from "./history.mjs";
import { JobControl } from "./jobs.mjs";
import { Completer } from "./completion.mjs";
import { PackageManager } from "./packages.mjs";
import { PawScriptRunner, isPawScript } from "./pawscript.mjs";
import { renderPrompt } from "./prompt.mjs";
import { createBuiltins, addTextBuiltins, addSystemBuiltins, ok, fail, joinLines } from "./builtins.mjs";
export class Shell {
  constructor(opts = {}) {
    this.kernel = opts.kernel ?? null;
    this.vfs = opts.vfs ?? this.kernel?.vfs ?? new VFS();
    this.scheduler = opts.scheduler ?? this.kernel?.scheduler ?? new Scheduler();
    this.hostname = opts.hostname ?? this.kernel?.hostname ?? "templeos-paw";
    this.user = opts.user ?? "osaka";
    this.uid = opts.uid ?? (this.user === "root" ? 0 : 1000);
    this.gid = opts.gid ?? this.uid;
    this.home = opts.home ?? (this.user === "root" ? "/root" : `/home/${this.user}`);
    this.cwd = opts.cwd ?? this.home;
    this.shellName = opts.shellName ?? "pawsh";
    this.env = {
      HOME: this.home,
      USER: this.user,
      LOGNAME: this.user,
      HOSTNAME: this.hostname,
      PWD: this.cwd,
      OLDPWD: this.cwd,
      SHELL: "/bin/pawsh",
      PATH: "/usr/local/bin:/bin:/usr/bin",
      TERM: "pawterm",
      LANG: "pl_PL.UTF-8",
      PS1: "\\u@\\h:\\w\\g\\$ ",
      ...(opts.env ?? {}),
    };
    this.exported = new Set(Object.keys(this.env));
    this.aliases = new Map(Object.entries(opts.aliases ?? {}));
    this.positional = [...(opts.args ?? [])];
    this.dirStack = [];
    this.options = {
      pipefail: false, errexit: false, xtrace: false, nounset: false,
      noglob: false, nullglob: false, failglob: false,
    };
    this.umask = 0o022;
    this.lastExitCode = 0;
    this.lastBackgroundPid = null;
    this.shouldExit = false;
    this.exitCode = 0;
    this.beeps = [];
    this.userHomes = { root: "/root", guest: "/home/guest", osaka: "/home/osaka" };
    this.ensureBaseDirs();
    const proc = this.scheduler.spawn(this.shellName, {
      ownerUid: this.uid, cwd: this.cwd, env: { ...this.env },
    });
    this.pid = proc.pid;
    this.env.SHLVL = String(Number(this.env.SHLVL ?? 0) + 1);
    this.history = new ShellHistory(
      this.vfs,
      opts.historyPath ?? joinPath(this.home, ".paw_history"),
      opts.historyMax ?? 1000,
    );
    this.history.load();
    this.jobs = new JobControl(this.scheduler, this.pid);
    this.packages = new PackageManager(this.vfs, opts.packageOpts ?? {});
    this.pawRunner = new PawScriptRunner(this);
    this.expander = new Expander(this);
    const { builtins } = createBuiltins();
    addTextBuiltins(builtins);
    addSystemBuiltins(builtins);
    this.builtins = builtins;
    this.registerScriptBuiltins();
    this.completer = new Completer(this, () => [...this.builtins.keys()]);
    this.rcPath = opts.rcPath ?? joinPath(this.home, ".pawrc");
    this.rcResult = null;
    if (opts.runRc !== false) this.rcResult = this.runRcFile();
  }
  ensureBaseDirs() {
    for (const dir of ["/bin", "/usr/bin", "/usr/local/bin", "/tmp", "/home", this.home]) {
      try {
        if (!this.vfs.exists(dir)) this.vfs.mkdirp(dir);
      } catch { void 0; }
    }
    try {
      if (!this.vfs.exists(this.cwd)) this.vfs.mkdirp(this.cwd);
    } catch { void 0; }
  }
  registerScriptBuiltins() {
    this.builtins.set("paw", ({ args, stdin }) => this.builtinPaw(args, stdin));
    this.builtins.set("pawlang", ({ args, stdin }) => this.builtinPaw(args, stdin));
    this.builtins.set("pkg", ({ args }) => this.builtinPkg(args));
    this.builtins.set("pawpkg", ({ args }) => this.builtinPkg(args));
    this.builtins.set("source", ({ args }) => this.builtinSource(args));
    this.builtins.set(".", ({ args }) => this.builtinSource(args));
    this.builtins.set("run", ({ args }) => {
      if (args.length === 0) return fail("run: missing script", 2);
      return this.runScriptFile(args[0], args.slice(1));
    });
  }
  builtinPaw(args, stdin) {
    if (args.length === 0) {
      if (stdin.trim() === "") return fail("paw: missing file or -e code", 2);
      return this.pawRunner.runSource(stdin, []);
    }
    if (args[0] === "-e" || args[0] === "--eval") {
      if (args.length < 2) return fail("paw: -e needs code", 2);
      return this.pawRunner.evalInline(args[1], args.slice(2));
    }
    if (args[0] === "-") return this.pawRunner.runSource(stdin, args.slice(1));
    return this.pawRunner.runFile(args[0], args.slice(1));
  }
  builtinPkg(args) {
    const subcommand = args[0] ?? "list";
    try {
      if (subcommand === "list" || subcommand === "ls") {
        if (args.includes("--available") || args.includes("-a")) {
          const seen = new Set();
          const lines = [];
          for (const pkg of this.packages.available()) {
            if (seen.has(pkg.name)) continue;
            seen.add(pkg.name);
            lines.push(`${pkg.name} ${pkg.version} - ${pkg.description ?? ""}`);
          }
          return ok(joinLines(lines));
        }
        const installed = this.packages.listInstalled();
        if (installed.length === 0) return ok("no packages installed\n");
        return ok(joinLines(installed.map((pkg) => `${pkg.name} ${pkg.version}`)));
      }
      if (subcommand === "search") {
        const found = this.packages.search(args[1] ?? "");
        return ok(joinLines(found.map((pkg) => `${pkg.name} ${pkg.version} - ${pkg.description ?? ""}`)));
      }
      if (subcommand === "info" || subcommand === "show") {
        if (!args[1]) return fail("pkg info: missing name", 2);
        const info = this.packages.info(args[1]);
        if (!info) return fail(`pkg: package ${args[1]} not found`);
        const lines = [
          `name: ${info.name}`,
          `latest: ${info.latest}`,
          `installed: ${info.installed ?? "no"}`,
          `description: ${info.description}`,
          `versions: ${info.versions.join(", ")}`,
          `checksum: ${info.checksum}`,
        ];
        for (const [dep, range] of Object.entries(info.dependencies)) {
          lines.push(`depends: ${dep} ${range}`);
        }
        return ok(joinLines(lines));
      }
      if (subcommand === "install" || subcommand === "add") {
        if (!args[1]) return fail("pkg install: missing name", 2);
        const results = this.packages.install(args[1], args[2] ?? "*");
        return ok(joinLines(results.map((result) =>
          `${result.action} ${result.name} ${result.version}`)));
      }
      if (subcommand === "remove" || subcommand === "uninstall" || subcommand === "rm") {
        if (!args[1]) return fail("pkg remove: missing name", 2);
        const result = this.packages.remove(args[1], { force: args.includes("--force") });
        return ok(`removed ${result.name} ${result.version}\n`);
      }
      if (subcommand === "verify") {
        const results = this.packages.verifyInstalled(args[1] ?? null);
        const lines = results.map((result) => result.ok
          ? `${result.name} ${result.version}: ok`
          : `${result.name}: FAILED ${result.problems.join("; ")}`);
        return {
          stdout: joinLines(lines), stderr: "",
          exitCode: results.every((result) => result.ok) ? 0 : 1,
        };
      }
      if (subcommand === "outdated") {
        const outdated = this.packages.outdated();
        if (outdated.length === 0) return ok("all packages up to date\n");
        return ok(joinLines(outdated.map((pkg) => `${pkg.name} ${pkg.installed} -> ${pkg.latest}`)));
      }
      if (subcommand === "publish") {
        if (!args[1]) return fail("pkg publish: missing manifest path", 2);
        const manifest = JSON.parse(this.vfs.readText(normalizePath(args[1], this.cwd)));
        const stored = this.packages.publish(manifest);
        return ok(`published ${stored.name} ${stored.version} ${stored.checksum}\n`);
      }
      return fail(`pkg: unknown subcommand ${subcommand}`, 2);
    } catch (error) {
      return fail(`pkg: ${error.message}`);
    }
  }
  builtinSource(args) {
    if (args.length === 0) return fail("source: missing file", 2);
    return this.runScriptFile(args[0], args.slice(1), { source: true });
  }
  runScriptFile(path, args = [], opts = {}) {
    const normalized = normalizePath(path, this.cwd);
    if (!this.vfs.exists(normalized)) {
      return fail(`${opts.source ? "source" : "run"}: ${path}: no such file`, 127);
    }
    let content;
    try {
      content = this.vfs.readText(normalized);
    } catch (error) {
      return fail(`source: ${path}: ${error.code ?? error.message}`);
    }
    if (isPawScript(normalized, content)) {
      return this.pawRunner.runFile(normalized, args);
    }
    const previousPositional = this.positional;
    if (args.length > 0) this.positional = [...args];
    try {
      return this.execScript(content);
    } finally {
      this.positional = previousPositional;
    }
  }
  execScript(source) {
    let stdout = "";
    let stderr = "";
    let exitCode = 0;
    for (const line of splitScriptLines(source)) {
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) continue;
      const result = this.exec(line, { recordHistory: false, nested: true });
      stdout += result.stdout;
      stderr += result.stderr;
      exitCode = result.exitCode;
      if (this.shouldExit) break;
      if (this.options.errexit && exitCode !== 0) break;
    }
    return { stdout, stderr, exitCode };
  }
  runRcFile() {
    try {
      if (!this.vfs.exists(this.rcPath)) return null;
      const content = this.vfs.readText(this.rcPath);
      return this.execScript(content);
    } catch (error) {
      return fail(`rc: ${error.message}`);
    }
  }
  quote(value) {
    const text = String(value);
    if (/^[A-Za-z0-9_@%+=:,.\/-]+$/.test(text)) return text;
    return `'${text.replace(/'/g, `'\\''`)}'`;
  }
  withEnv(overrides, fn) {
    const previous = {};
    for (const [key, value] of Object.entries(overrides)) {
      previous[key] = this.env[key];
      this.env[key] = value;
    }
    try {
      return fn();
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete this.env[key];
        else this.env[key] = value;
      }
    }
  }
  lookupCommand(name) {
    if (!name) return null;
    if (name.includes("/")) {
      const path = normalizePath(name, this.cwd);
      return this.vfs.lexists(path) ? path : null;
    }
    for (const dir of splitPathList(this.env.PATH)) {
      for (const candidate of [joinPath(dir, name), joinPath(dir, `${name}.paw`)]) {
        if (this.vfs.lexists(candidate)) return candidate;
      }
    }
    return null;
  }
  prompt() {
    return renderPrompt(this);
  }
  complete(line, cursor) {
    return this.completer.complete(line, cursor);
  }
  tick(ticks = 1) {
    const result = this.jobs.tick(ticks);
    const stdout = result.completed
      .map((view) => this.jobs.jobs.get(view.id)?.stdout ?? "").join("");
    return { ...result, stdout };
  }
  exec(line, opts = {}) {
    const source = String(line ?? "");
    if (source.trim() === "") return { stdout: "", stderr: "", exitCode: this.lastExitCode };
    let expandedLine = source;
    if (!opts.nested && !source.trim().startsWith("history")) {
      const expansion = this.history.expand(source);
      if (expansion.error) {
        return { stdout: "", stderr: `pawsh: ${expansion.error}\n`, exitCode: 1 };
      }
      expandedLine = expansion.line;
    }
    if (opts.recordHistory !== false) this.history.add(expandedLine);
    let ast;
    try {
      ast = parseShell(expandedLine);
    } catch (error) {
      if (error instanceof ShellSyntaxError) {
        this.lastExitCode = 2;
        return { stdout: "", stderr: `pawsh: syntax error: ${error.message}\n`, exitCode: 2 };
      }
      throw error;
    }
    let stdout = "";
    let stderr = "";
    let exitCode = 0;
    for (const item of ast.items) {
      if (item.background) {
        const commandText = expandedLine.replace(/\s*&\s*$/, "");
        const delay = this.backgroundDelay(item.node);
        const job = this.jobs.register(commandText, () => {
          const result = this.execAndOr(item.node, opts.stdin ?? "");
          return result;
        }, { cwd: this.cwd, env: { ...this.env }, delayTicks: delay });
        this.lastBackgroundPid = job.pid;
        stdout += `[${job.id}] ${job.pid}\n`;
        exitCode = 0;
        this.lastExitCode = 0;
        continue;
      }
      const result = this.execAndOr(item.node, opts.stdin ?? "");
      stdout += result.stdout;
      stderr += result.stderr;
      exitCode = result.exitCode;
      this.lastExitCode = exitCode;
      if (this.shouldExit) break;
      if (this.options.errexit && exitCode !== 0 && !opts.nested) break;
    }
    if (opts.recordHistory !== false) {
      try { this.history.save(); } catch { void 0; }
    }
    return { stdout, stderr, exitCode };
  }
  backgroundDelay(node) {
    try {
      const simple = node.first.commands[0];
      const name = simple.words.length ? wordLiteral(simple.words[0]) : null;
      if (name === "sleep" && simple.words[1]) {
        return Math.max(0, Math.round(Number(wordLiteral(simple.words[1])) || 0));
      }
    } catch { void 0; }
    return 0;
  }
  execute(line, opts) {
    return this.exec(line, opts);
  }
  run(line, opts) {
    return this.exec(line, opts);
  }
  execAndOr(node, stdin) {
    let result = this.execPipeline(node.first, stdin);
    for (const step of node.rest) {
      if (step.op === "&&" && result.exitCode !== 0) continue;
      if (step.op === "||" && result.exitCode === 0) continue;
      const next = this.execPipeline(step.pipeline, stdin);
      result = {
        stdout: result.stdout + next.stdout,
        stderr: result.stderr + next.stderr,
        exitCode: next.exitCode,
      };
    }
    return result;
  }
  execPipeline(pipeline, stdin) {
    let currentStdin = stdin;
    let stderr = "";
    let stdout = "";
    const codes = [];
    for (let index = 0; index < pipeline.commands.length; index++) {
      const isLast = index === pipeline.commands.length - 1;
      const result = this.execSimple(pipeline.commands[index], currentStdin);
      codes.push(result.exitCode);
      stderr += result.stderr;
      if (isLast) stdout = result.stdout;
      else currentStdin = result.stdout;
      this.lastExitCode = result.exitCode;
    }
    let exitCode = codes[codes.length - 1] ?? 0;
    if (this.options.pipefail) {
      const failed = codes.filter((code) => code !== 0);
      if (failed.length > 0) exitCode = failed[failed.length - 1];
    }
    if (pipeline.negated) exitCode = exitCode === 0 ? 1 : 0;
    this.lastExitCode = exitCode;
    return { stdout, stderr, exitCode, pipeCodes: codes };
  }
  expandAlias(words, skipAlias) {
    if (skipAlias || words.length === 0) return words;
    const seen = new Set();
    let current = words;
    for (let depth = 0; depth < 16; depth++) {
      const literal = wordLiteral(current[0]);
      if (literal === null || !this.aliases.has(literal) || seen.has(literal)) break;
      seen.add(literal);
      const aliasAst = parseShell(this.aliases.get(literal));
      const aliasSimple = aliasAst.items[0]?.node.first.commands[0];
      if (!aliasSimple || aliasAst.items.length !== 1) break;
      current = [...aliasSimple.words, ...current.slice(1)];
    }
    return current;
  }
  execSimple(command, stdin) {
    const assignmentValues = {};
    for (const assignment of command.assignments) {
      const raw = this.expander.expandWordToString(assignment.word);
      const eq = raw.indexOf("=");
      const value = raw.slice(eq + 1);
      assignmentValues[assignment.name] = assignment.append
        ? `${this.env[assignment.name] ?? ""}${value}` : value;
    }
    if (command.words.length === 0) {
      for (const [name, value] of Object.entries(assignmentValues)) this.env[name] = value;
      const redirected = this.applyRedirects(command, { stdout: "", stderr: "", exitCode: 0 }, stdin);
      return redirected.result;
    }
    let argv;
    try {
      const words = this.expandAlias(command.words, false);
      argv = this.expander.expandWords(words);
    } catch (error) {
      return fail(`pawsh: ${error.message}`);
    }
    if (argv.length === 0) return ok();
    if (this.options.xtrace) {
      process.stderr?.write?.(`+ ${argv.join(" ")}\n`);
    }
    const input = this.readRedirectInput(command, stdin);
    if (input.error) return input.error;
    const run = () => this.dispatch(argv, input.stdin);
    const result = Object.keys(assignmentValues).length > 0
      ? this.withEnv(assignmentValues, run) : run();
    const redirected = this.applyRedirects(command, result, stdin);
    this.lastExitCode = redirected.result.exitCode;
    return redirected.result;
  }
  readRedirectInput(command, stdin) {
    let current = stdin;
    for (const redirect of command.redirects) {
      if (redirect.op !== "<") continue;
      const target = this.expander.expandWordToString(redirect.target);
      try {
        current = this.vfs.readText(normalizePath(target, this.cwd));
      } catch (error) {
        return { stdin: current, error: fail(`pawsh: ${target}: ${error.code ?? error.message}`) };
      }
    }
    return { stdin: current, error: null };
  }
  applyRedirects(command, result, _stdin) {
    let stdout = result.stdout ?? "";
    let stderr = result.stderr ?? "";
    let exitCode = result.exitCode ?? 0;
    for (const redirect of command.redirects) {
      if (redirect.op === "dup") {
        if (redirect.fd === 2 && redirect.targetFd === 1) {
          stdout += stderr;
          stderr = "";
        } else if (redirect.fd === 1 && redirect.targetFd === 2) {
          stderr += stdout;
          stdout = "";
        }
        continue;
      }
      if (redirect.op === "<") continue;
      const target = this.expander.expandWordToString(redirect.target);
      const path = normalizePath(target, this.cwd);
      const content = redirect.fd === 2 ? stderr : stdout;
      try {
        if (redirect.op === ">>") this.vfs.appendFile(path, content);
        else this.vfs.writeFile(path, content);
      } catch (error) {
        stderr += `pawsh: ${target}: ${error.code ?? error.message}\n`;
        exitCode = 1;
        continue;
      }
      if (redirect.fd === 2) stderr = "";
      else stdout = "";
    }
    return { result: { stdout, stderr, exitCode } };
  }
  dispatch(argv, stdin) {
    const [name, ...args] = argv;
    const builtin = this.builtins.get(name);
    if (builtin) {
      try {
        const result = builtin({ shell: this, args, stdin, argv });
        return {
          stdout: result.stdout ?? "",
          stderr: result.stderr ?? "",
          exitCode: result.exitCode ?? 0,
          value: result.value,
        };
      } catch (error) {
        return fail(`${name}: ${error.message}`);
      }
    }
    const path = this.lookupCommand(name);
    if (path) {
      let content = "";
      try { content = this.vfs.readText(path); } catch { content = ""; }
      let realPath = path;
      try { realPath = this.vfs.realpath(path); } catch { void 0; }
      if (isPawScript(path, content) || isPawScript(realPath, content)) {
        return this.pawRunner.runFile(path, args);
      }
      if (content.startsWith("#!")) return this.runScriptFile(path, args);
      return fail(`${name}: cannot execute ${path}`, 126);
    }
    if (name.endsWith(".paw") || name.includes("/")) {
      const candidate = normalizePath(name, this.cwd);
      if (this.vfs.exists(candidate)) return this.runScriptFile(candidate, args);
    }
    return fail(`pawsh: command not found: ${name}`, 127);
  }
  builtinNames() {
    return [...this.builtins.keys()].sort();
  }
}
export function createShell(opts = {}) {
  return new Shell(opts);
}
