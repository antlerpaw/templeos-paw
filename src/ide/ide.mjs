import { PawProject, sampleProject, normalizePath } from "./project.mjs";
import { EditorSession } from "./editor-session.mjs";
import { DiagnosticsStore } from "./diagnostics.mjs";
import { SymbolIndex, outline, renameInProject } from "./symbols.mjs";
import { formatPawLang, checkFormatting } from "./formatter.mjs";
import { OutputConsole, Runner } from "./runner.mjs";
import { DebuggerSession, BreakpointStore, WatchList } from "./debugger-ui.mjs";
import { ProfilerView } from "./profiler-view.mjs";
import { ReplPanel } from "./repl.mjs";
import { ProjectSearch } from "./search.mjs";
export class PawIde {
  constructor(project = sampleProject(), options = {}) {
    this.project = project;
    this.console = options.console ?? new OutputConsole();
    this.diagnostics = new DiagnosticsStore();
    this.symbols = new SymbolIndex();
    this.breakpoints = new BreakpointStore();
    this.watches = new WatchList(project.config.watches ?? []);
    this.breakpoints.loadJSON(project.config.breakpoints ?? []);
    this.editor = new EditorSession(project, {
      diagnostics: this.diagnostics,
      breakpoints: this.breakpoints,
    });
    this.runner = new Runner(this.console, { maxSteps: project.config.maxSteps });
    this.debugger = new DebuggerSession(this.console, {
      breakpoints: this.breakpoints,
      watches: this.watches,
    });
    this.profiler = new ProfilerView(this.console);
    this.repl = new ReplPanel(this.console, { project });
    this.search = new ProjectSearch(project);
    this.listeners = new Set();
    this.lastBuild = null;
    this.refreshIndex();
  }
  static openProject(data, options = {}) {
    const project = typeof data === "string" ? PawProject.deserialize(data) : PawProject.fromJSON(data);
    return new PawIde(project, options);
  }
  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(kind, detail = {}) {
    const event = { kind, ...detail };
    for (const listener of [...this.listeners]) listener(event);
    return event;
  }
  refreshIndex() {
    const symbols = this.symbols.indexProject(this.project);
    const diagnostics = this.diagnostics.diagnoseProject(this.project);
    return { symbols, diagnostics };
  }
  refreshFile(path) {
    const file = this.project.getFile(path);
    if (file.language === "pawlang") {
      this.symbols.updateFile(file.path, file.content);
      this.diagnostics.update(file.path, file.content);
    }
    return {
      diagnostics: this.diagnostics.forFile(file.path),
      outline: file.language === "pawlang" ? outline(file.content, file.path) : null,
    };
  }
  openFile(path, options = {}) {
    const tab = this.editor.open(path, options);
    this.refreshFile(tab.path);
    this.emit("file-opened", { path: tab.path });
    return tab;
  }
  openEntry() {
    const entry = this.project.entryFile();
    if (!entry) throw new Error("project has no files to open");
    return this.openFile(entry.path);
  }
  createFile(path, content = "", options = {}) {
    const file = this.project.addFile(path, content);
    this.refreshFile(file.path);
    if (options.open !== false) this.openFile(file.path);
    this.emit("file-created", { path: file.path });
    return file;
  }
  deleteFile(path, options = {}) {
    const normalized = normalizePath(path);
    if (this.editor.isOpen(normalized)) this.editor.close(normalized, { force: true });
    const deleted = this.project.deleteFile(normalized, options);
    this.symbols.removeFile(normalized);
    this.diagnostics.remove(normalized);
    this.breakpoints.clear(normalized);
    this.emit("file-deleted", { path: normalized });
    return deleted;
  }
  renameFile(oldPath, newPath) {
    const file = this.project.renameFile(oldPath, newPath);
    this.editor.renamePath(oldPath, newPath);
    this.refreshIndex();
    this.emit("file-renamed", { from: normalizePath(oldPath), to: file.path });
    return file;
  }
  editActive(text) {
    const tab = this.editor.activeTab();
    if (!tab) throw new Error("no active file");
    tab.setText(text, { keepCursor: true });
    this.editor.syncTabToProject(tab.path);
    const refreshed = this.refreshFile(tab.path);
    this.emit("edited", { path: tab.path });
    return refreshed;
  }
  typeText(text) {
    this.editor.insertText(text);
    const path = this.editor.activePath;
    const refreshed = this.refreshFile(path);
    this.emit("edited", { path });
    return refreshed;
  }
  saveActive() {
    const tab = this.editor.activeTab();
    if (!tab) throw new Error("no active file");
    if (this.project.config.formatOnSave && tab.language === "pawlang") this.formatActive();
    const saved = this.editor.save(tab.path);
    this.persistConfig();
    this.emit("saved", { path: tab.path });
    return saved;
  }
  saveAll() {
    const saved = this.editor.saveAll();
    this.project.saveAll();
    this.persistConfig();
    this.emit("saved-all", { count: saved.length });
    return saved;
  }
  persistConfig() {
    this.project.config.breakpoints = this.breakpoints.toJSON();
    this.project.config.watches = this.watches.toJSON();
    return this.project.config;
  }
  formatActive(options = {}) {
    const tab = this.editor.activeTab();
    if (!tab) throw new Error("no active file");
    const check = checkFormatting(tab.text, {
      indentWidth: this.project.config.tabWidth,
      useTabs: this.project.config.useTabs,
      ...options,
    });
    if (!check.ok) {
      this.console.error(`format failed: ${check.error.message}`);
      return check;
    }
    if (check.changed) {
      tab.setText(check.formatted, { keepCursor: true });
      this.editor.syncTabToProject(tab.path);
      this.refreshFile(tab.path);
    }
    this.emit("formatted", { path: tab.path, changed: check.changed });
    return check;
  }
  formatFile(path, options = {}) {
    const file = this.project.getFile(path);
    const formatted = formatPawLang(file.content, {
      indentWidth: this.project.config.tabWidth,
      useTabs: this.project.config.useTabs,
      ...options,
    });
    this.project.writeFile(file.path, formatted);
    if (this.editor.isOpen(file.path)) this.editor.reloadFromProject(file.path);
    this.refreshFile(file.path);
    return formatted;
  }
  activeSource() {
    const tab = this.editor.activeTab();
    if (tab) {
      this.editor.syncTabToProject(tab.path);
      return { path: tab.path, source: tab.text };
    }
    const entry = this.project.entryFile();
    if (!entry) throw new Error("project has no runnable file");
    return { path: entry.path, source: entry.content };
  }
  run(engine = null, options = {}) {
    const { path, source } = options.path
      ? { path: normalizePath(options.path), source: this.project.readFile(options.path) }
      : this.activeSource();
    const chosen = engine ?? this.project.config.engine ?? "interpreter";
    const diagnostics = this.diagnostics.update(path, source);
    const errors = diagnostics.diagnostics.filter((d) => d.severity === "error");
    if (errors.length > 0 && !options.force) {
      for (const diag of errors) this.console.error(`${path}:${diag.line}:${diag.column} ${diag.message}`);
      return { engine: chosen, ok: false, path, output: [], value: null, error: { message: errors[0].message, line: errors[0].line }, diagnostics: errors };
    }
    const run = this.runner.run(source, chosen, { ...options, path });
    this.emit("ran", { path, engine: chosen, ok: run.ok });
    return run;
  }
  buildWasm(options = {}) {
    const { path, source } = options.path
      ? { path: normalizePath(options.path), source: this.project.readFile(options.path) }
      : this.activeSource();
    const build = this.runner.compileWasm(source, options);
    this.lastBuild = { path, ...build };
    if (build.ok && options.saveAs) {
      this.project.writeFile(options.saveAs, `wasm build of ${path}: ${build.size} bytes, exports ${build.exports.join(", ")}`, { save: true });
    }
    this.emit("built", { path, ok: build.ok, size: build.size });
    return this.lastBuild;
  }
  runWasm(options = {}) {
    const { path, source } = this.activeSource();
    return this.runner.runWasm(source, { ...options, path });
  }
  compareEngines(options = {}) {
    const { path, source } = this.activeSource();
    const comparison = this.runner.compareEngines(source, { ...options, path });
    this.console.info(
      `engines agree: output=${comparison.outputsAgree} value=${comparison.valuesAgree} fastest=${comparison.fastest}`,
    );
    return comparison;
  }
  startDebugging(options = {}) {
    const { path, source } = options.path
      ? { path: normalizePath(options.path), source: this.project.readFile(options.path) }
      : this.activeSource();
    const snapshot = this.debugger.start(source, { ...options, path });
    this.emit("debug-started", { path, state: snapshot.state });
    return snapshot;
  }
  debugContinue() {
    return this.debugger.continue();
  }
  debugStepInto() {
    return this.debugger.stepInto();
  }
  debugStepOver() {
    return this.debugger.stepOver();
  }
  debugStepOut() {
    return this.debugger.stepOut();
  }
  toggleBreakpoint(path = this.editor.activePath, line = null) {
    const targetPath = path ?? this.project.config.entry;
    const targetLine = line ?? this.editor.cursorPosition()?.line ?? 1;
    const bp = this.debugger.toggleBreakpoint(targetPath, targetLine);
    this.persistConfig();
    this.emit("breakpoint-toggled", { path: normalizePath(targetPath), line: targetLine, breakpoint: bp });
    return bp;
  }
  addWatch(expression) {
    const watch = this.debugger.addWatch(expression);
    this.persistConfig();
    return watch;
  }
  profile(options = {}) {
    const { path, source } = options.path
      ? { path: normalizePath(options.path), source: this.project.readFile(options.path) }
      : this.activeSource();
    const run = this.profiler.profile(source, { ...options, path });
    this.editor.coverage = run.coverage;
    this.emit("profiled", { path, ok: run.ok });
    return run;
  }
  findInProject(query, options = {}) {
    return this.search.find(query, options);
  }
  replaceInProject(query, replacement, options = {}) {
    const result = this.search.replaceAll(query, replacement, options);
    for (const file of result.files) {
      if (this.editor.isOpen(file.path)) this.editor.reloadFromProject(file.path);
    }
    this.refreshIndex();
    this.emit("replaced", { query, total: result.total });
    return result;
  }
  goToDefinition(path = this.editor.activePath, line = null, column = null) {
    const tab = path ? this.editor.tab(path) : this.editor.activeTab();
    const cursor = this.editor.cursorPosition();
    const targetLine = line ?? cursor?.line ?? 1;
    const targetColumn = column ?? cursor?.column ?? 1;
    const source = tab ? tab.text : this.project.readFile(path);
    const definition = this.symbols.definitionAt(normalizePath(path), targetLine, targetColumn, source);
    if (definition && definition.path && this.project.hasFile(definition.path)) {
      this.openFile(definition.path, { line: definition.line, column: definition.column });
    }
    return definition;
  }
  findReferences(name = null) {
    const target = name ?? this.editor.wordAtCursor()?.word;
    if (!target) return null;
    this.refreshIndex();
    return this.symbols.findReferences(target);
  }
  renameSymbol(oldName, newName) {
    this.editor.syncAllToProject();
    const result = renameInProject(this.project, oldName, newName);
    for (const file of result.files) {
      if (this.editor.isOpen(file.path)) this.editor.reloadFromProject(file.path);
    }
    this.refreshIndex();
    this.emit("renamed-symbol", result);
    return result;
  }
  completions(prefix = null) {
    const word = prefix ?? this.editor.wordAtCursor()?.word ?? "";
    return this.symbols.completions(word);
  }
  outlineActive() {
    const { path, source } = this.activeSource();
    return outline(source, path);
  }
  problems() {
    return {
      summary: this.diagnostics.summary(),
      diagnostics: this.diagnostics.all(),
      text: this.diagnostics.format(),
    };
  }
  replEval(source) {
    return this.repl.eval(source);
  }
  state() {
    return {
      project: this.project.stats(),
      tree: this.project.tree(),
      editor: this.editor.state(),
      view: this.editor.view(),
      problems: this.diagnostics.summary(),
      symbols: this.symbols.stats(),
      breakpoints: this.breakpoints.list(),
      watches: this.watches.list(),
      debugger: {
        state: this.debugger.state,
        location: this.debugger.location(),
        callStack: this.debugger.callStack(),
      },
      console: this.console.summary(),
      lastRun: this.runner.lastRun
        ? { engine: this.runner.lastRun.engine, ok: this.runner.lastRun.ok, valueText: this.runner.lastRun.valueText }
        : null,
      lastBuild: this.lastBuild
        ? { path: this.lastBuild.path, ok: this.lastBuild.ok, size: this.lastBuild.size }
        : null,
    };
  }
  serialize() {
    this.editor.syncAllToProject();
    this.persistConfig();
    return this.project.serialize();
  }
}
export function createIde(project, options) {
  return new PawIde(project, options);
}
