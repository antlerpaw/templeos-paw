import {
  Atom,
  PawError,
  PawExit,
  PawFunction,
  PawThrow,
  Pid,
  Reference,
  Tuple,
  atom,
  errorTerm,
  exactEqual,
  formatTerm,
  fromJS,
  tuple,
} from "./values.mjs";
import { parseExpressions, parseModule } from "./parser.mjs";
import { Env } from "./pattern.mjs";
import { Evaluator, NOT_FOUND, isGenerator } from "./interpreter.mjs";
import { PawProcess, Scheduler } from "./process.mjs";
import { createStdlib, stdlibFunctions, stdlibModuleNames } from "./stdlib.mjs";
import {
  genServerLoop,
  genServerReply,
  supervisorChildrenTerm,
  supervisorCountTerm,
  supervisorLoop,
} from "./supervisor.mjs";
export class PawErlang {
  constructor(options = {}) {
    this.scheduler = new Scheduler({ trace: options.trace });
    this.evaluator = new Evaluator(this);
    this.modules = new Map();
    this.stdlib = createStdlib(this);
    this.output = "";
    this.outputListeners = [];
    this.environment = { ...(options.environment || {}) };
    this.appEnvironment = new Map();
    this.pendingTimers = [];
    this.randomState = options.seed || 123456789;
    this.uniqueCounter = 0;
    this.replEnv = new Env();
    this.mainProcess = new PawProcess({
      pid: new Pid(0),
      generator: null,
      state: "external",
      createdAt: 0,
    });
    this.mainProcess.trapExit = true;
    this.scheduler.processes.set(0, this.mainProcess);
    if (options.modules) {
      for (const source of options.modules) {
        this.loadModule(source);
      }
    }
  }
  writeOutput(text) {
    this.output += text;
    for (const listener of this.outputListeners) {
      listener(text);
    }
    return text;
  }
  clearOutput() {
    const old = this.output;
    this.output = "";
    return old;
  }
  onOutput(listener) {
    this.outputListeners.push(listener);
    return () => {
      this.outputListeners = this.outputListeners.filter((item) => item !== listener);
    };
  }
  nextUniqueInteger() {
    this.uniqueCounter += 1;
    return this.uniqueCounter;
  }
  seedRandom(seed) {
    let value = 0;
    const text = formatTerm(seed);
    for (let i = 0; i < text.length; i += 1) {
      value = (value * 31 + text.charCodeAt(i)) >>> 0;
    }
    this.randomState = value || 987654321;
    return this.randomState;
  }
  nextRandom() {
    this.randomState = (Math.imul(this.randomState, 1664525) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }
  appEnv(app, key) {
    const mapKey = app + ":" + formatTerm(key);
    return this.appEnvironment.get(mapKey);
  }
  setAppEnv(app, key, value) {
    const mapKey = app + ":" + formatTerm(key);
    if (value === undefined) {
      this.appEnvironment.delete(mapKey);
    } else {
      this.appEnvironment.set(mapKey, value);
    }
    return atom("ok");
  }
  loadModule(source, options = {}) {
    const ast = typeof source === "string" ? parseModule(source) : source;
    const name = options.name || ast.name;
    if (!name) {
      throw new PawError("no_module_name", "module attribute missing");
    }
    ast.name = name;
    const previous = this.modules.get(name) || null;
    const version = previous ? previous.current.version + 1 : 1;
    const loaded = {
      name,
      version,
      ast,
      functions: ast.functions,
      exports: ast.exports,
      records: ast.records,
      imports: ast.imports,
      attributes: ast.attributes,
      source: typeof source === "string" ? source : null,
      loadedAt: this.scheduler.now,
    };
    const entry = {
      name,
      current: loaded,
      old: previous ? previous.current : null,
      history: previous ? previous.history.concat([previous.current]) : [],
    };
    this.modules.set(name, entry);
    return {
      module: name,
      version,
      previousVersion: previous ? previous.current.version : null,
      functions: Object.keys(ast.functions).sort(),
      exports: ast.exports.map((item) => item.name + "/" + item.arity),
    };
  }
  loadModules(sources) {
    return sources.map((source) => this.loadModule(source));
  }
  hasModule(name) {
    return this.modules.has(name) || this.stdlib.has(name);
  }
  moduleNames() {
    const names = new Set([...this.modules.keys(), ...stdlibModuleNames(this.stdlib)]);
    return Array.from(names).sort();
  }
  moduleInfo(name) {
    const entry = this.modules.get(name);
    if (entry) {
      return {
        name,
        version: entry.current.version,
        oldVersion: entry.old ? entry.old.version : null,
        functions: Object.keys(entry.current.functions).sort(),
        exports: entry.current.exports.map((item) => item.name + "/" + item.arity),
        records: Object.keys(entry.current.records),
        loadedAt: entry.current.loadedAt,
      };
    }
    if (this.stdlib.has(name)) {
      return {
        name,
        version: 1,
        oldVersion: null,
        functions: stdlibFunctions(this.stdlib, name),
        exports: stdlibFunctions(this.stdlib, name),
        records: [],
        loadedAt: 0,
      };
    }
    return null;
  }
  moduleVersions(name) {
    const entry = this.modules.get(name);
    if (!entry) return [];
    const versions = entry.history.map((item) => item.version);
    versions.push(entry.current.version);
    return versions;
  }
  moduleContext(name) {
    const entry = name ? this.modules.get(name) : null;
    if (!entry) {
      return { name: name || null, records: {}, imports: [], attributes: {}, version: 0 };
    }
    return {
      name,
      records: entry.current.records,
      imports: entry.current.imports,
      attributes: entry.current.attributes,
      version: entry.current.version,
    };
  }
  lookupFunction(moduleName, functionName, arity, ctx) {
    const entry = this.modules.get(moduleName);
    if (!entry) {
      return null;
    }
    const definition = entry.current.functions[functionName + "/" + arity];
    if (!definition) {
      return null;
    }
    return {
      name: functionName,
      arity,
      clauses: definition.clauses,
      env: null,
      native: null,
      moduleContext: this.moduleContext(moduleName),
      version: entry.current.version,
    };
  }
  isExported(moduleName, functionName, arity) {
    if (this.stdlib.has(moduleName)) {
      return this.stdlib.get(moduleName).has(functionName + "/" + arity);
    }
    const entry = this.modules.get(moduleName);
    if (!entry) return false;
    if (!entry.current.functions[functionName + "/" + arity]) return false;
    if (entry.current.exports.length === 0) return true;
    return entry.current.exports.some(
      (item) => item.name === functionName && item.arity === arity,
    );
  }
  processesOnOldCode(name) {
    const entry = this.modules.get(name);
    if (!entry || !entry.old) return [];
    const out = [];
    for (const process of this.scheduler.processes.values()) {
      if (
        process.isAlive() &&
        process.moduleName === name &&
        process.moduleVersion === entry.old.version
      ) {
        out.push(process);
      }
    }
    return out;
  }
  softPurgeModule(name) {
    const entry = this.modules.get(name);
    if (!entry || !entry.old) return true;
    if (this.processesOnOldCode(name).length > 0) return false;
    entry.old = null;
    return true;
  }
  purgeModule(name) {
    const entry = this.modules.get(name);
    if (!entry) return false;
    for (const process of this.processesOnOldCode(name)) {
      this.scheduler.kill(process.pid, atom("killed"));
    }
    entry.old = null;
    return true;
  }
  deleteModule(name) {
    const entry = this.modules.get(name);
    if (!entry) return false;
    entry.old = entry.current;
    this.modules.delete(name);
    return true;
  }
  callBif(moduleName, functionName, args, ctx) {
    const tableName = moduleName === null ? "erlang" : moduleName;
    const table = this.stdlib.get(tableName);
    if (!table) {
      return NOT_FOUND;
    }
    const fn = table.get(functionName + "/" + args.length);
    if (!fn) {
      return NOT_FOUND;
    }
    if (moduleName !== null && this.modules.has(moduleName)) {
      return NOT_FOUND;
    }
    return fn(ctx, args);
  }
  mainContext() {
    return this.evaluator.makeContext(this.mainProcess, this.moduleContext(null), false);
  }
  eval(source, options = {}) {
    const expressions = parseExpressions(source);
    const env = options.env || (options.persist ? this.replEnv : new Env());
    if (options.bindings) {
      for (const pair of Object.entries(options.bindings)) {
        env.set(pair[0], fromJS(pair[1]));
      }
    }
    const moduleContext = options.module
      ? this.moduleContext(options.module)
      : this.moduleContext(null);
    const ctx = this.evaluator.makeContext(this.mainProcess, moduleContext, false);
    const result = this.evaluator.driveSync(
      this.evaluator.evalSequence(expressions, env, ctx),
      ctx,
    );
    if (options.returnEnv) {
      return { value: result, env };
    }
    return result;
  }
  evalExpr(source, options = {}) {
    return this.eval(source, options);
  }
  call(moduleName, functionName, args = []) {
    const converted = args.map((arg) => fromJS(arg));
    const ctx = this.mainContext();
    return this.evaluator.driveSync(
      this.evaluator.callRemote(moduleName, functionName, converted, ctx),
      ctx,
    );
  }
  apply(fun, args = []) {
    const ctx = this.mainContext();
    return this.evaluator.driveSync(
      this.evaluator.applyFunction(fun, args.map((arg) => fromJS(arg)), ctx),
      ctx,
    );
  }
  atom(name) {
    return atom(name);
  }
  tuple(...items) {
    return tuple(...items.map((item) => fromJS(item)));
  }
  sendMessage(fromProcess, target, message) {
    return this.scheduler.send(target, message);
  }
  send(target, message) {
    return this.scheduler.send(target, fromJS(message));
  }
  self() {
    return this.mainProcess.pid;
  }
  register(name, pid) {
    return this.scheduler.register(name, pid);
  }
  whereis(name) {
    const process = this.scheduler.whereis(name);
    return process ? process.pid : atom("undefined");
  }
  recv() {
    return this.mainProcess.mailbox.shift();
  }
  drainMailbox() {
    return this.mainProcess.mailbox.clear();
  }
  mailbox() {
    return this.mainProcess.mailbox.peekAll();
  }
  waitRecv(timeout = null) {
    const deadline = timeout === null ? null : this.scheduler.now + timeout;
    for (;;) {
      const message = this.recv();
      if (message !== undefined) return message;
      const progressed = this.runReady();
      if (this.mainProcess.mailbox.length > 0) continue;
      const next = this.nextDeadline();
      if (next !== null && (deadline === null || next <= deadline)) {
        this.advanceClockTo(next);
        continue;
      }
      if (deadline !== null) {
        this.advanceClockTo(deadline);
        this.runReady();
        const late = this.recv();
        return late === undefined ? atom("timeout") : late;
      }
      if (!progressed) {
        return atom("timeout");
      }
    }
  }
  spawnFun(fun, ctx) {
    if (!(fun instanceof PawFunction) || fun.arity !== 0) {
      throw new PawError("badarg", "spawn expects fun/0");
    }
    const process = this.scheduler.spawn(null, {
      parent: ctx && ctx.proc ? ctx.proc.pid : null,
      moduleName: fun.moduleName,
      currentFunction: fun.toString(),
    });
    const childCtx = this.evaluator.makeContext(
      process,
      fun.moduleContext || (ctx ? ctx.module : this.moduleContext(null)),
      true,
    );
    process.generator = this.evaluator.applyFunction(fun, [], childCtx);
    this.scheduler.enqueue(process);
    return process.pid;
  }
  spawnMfa(moduleName, functionName, args, ctx) {
    const process = this.scheduler.spawn(null, {
      parent: ctx && ctx.proc ? ctx.proc.pid : null,
      moduleName,
      currentFunction: moduleName + ":" + functionName + "/" + args.length,
    });
    const childCtx = this.evaluator.makeContext(
      process,
      this.moduleContext(moduleName),
      true,
    );
    process.generator = this.evaluator.callRemote(moduleName, functionName, args, childCtx);
    this.scheduler.enqueue(process);
    return process.pid;
  }
  spawn(moduleName, functionName, args = []) {
    if (typeof moduleName === "function" || moduleName instanceof PawFunction) {
      return this.spawnFun(moduleName, this.mainContext());
    }
    return this.spawnMfa(
      moduleName,
      functionName,
      args.map((arg) => fromJS(arg)),
      this.mainContext(),
    );
  }
  spawnEval(source, options = {}) {
    const expressions = parseExpressions(source);
    const process = this.scheduler.spawn(null, {
      parent: this.mainProcess.pid,
      moduleName: options.module || null,
    });
    const env = new Env();
    if (options.bindings) {
      for (const pair of Object.entries(options.bindings)) {
        env.set(pair[0], fromJS(pair[1]));
      }
    }
    const ctx = this.evaluator.makeContext(
      process,
      options.module ? this.moduleContext(options.module) : this.moduleContext(null),
      true,
    );
    process.generator = this.evaluator.evalSequence(expressions, env, ctx);
    this.scheduler.enqueue(process);
    return process.pid;
  }
  isAlive(pid) {
    return this.scheduler.isAlive(pid);
  }
  processInfo(pid) {
    const process = this.scheduler.get(pid);
    return process ? process.info() : null;
  }
  processes() {
    return this.scheduler.processList();
  }
  now() {
    return this.scheduler.now;
  }
  stats() {
    return {
      ...this.scheduler.stats(),
      modules: this.moduleNames().length,
      userModules: Array.from(this.modules.keys()),
      pendingTimers: this.pendingTimers.length,
      outputLength: this.output.length,
    };
  }
  sendAfter(milliseconds, target, message) {
    const ref = this.scheduler.makeRef();
    this.pendingTimers.push({
      ref,
      deadline: this.scheduler.now + milliseconds,
      target,
      message,
      apply: null,
    });
    return tuple(atom("ok"), ref);
  }
  applyAfter(milliseconds, moduleName, functionName, args) {
    const ref = this.scheduler.makeRef();
    this.pendingTimers.push({
      ref,
      deadline: this.scheduler.now + milliseconds,
      target: null,
      message: null,
      apply: { moduleName, functionName, args },
    });
    return tuple(atom("ok"), ref);
  }
  cancelTimer(refOrTuple) {
    let ref = refOrTuple;
    if (refOrTuple instanceof Tuple) {
      ref = refOrTuple.items[1];
    }
    const before = this.pendingTimers.length;
    this.pendingTimers = this.pendingTimers.filter(
      (timer) => !(timer.ref instanceof Reference && ref instanceof Reference && timer.ref.id === ref.id),
    );
    if (this.pendingTimers.length !== before) {
      return tuple(atom("ok"), atom("cancel"));
    }
    return tuple(atom("ok"), atom("cancel"));
  }
  nextDeadline() {
    const candidates = [];
    const processDeadline = this.scheduler.nextTimerDeadline();
    if (processDeadline !== null) candidates.push(processDeadline);
    for (const timer of this.pendingTimers) {
      candidates.push(timer.deadline);
    }
    if (!candidates.length) return null;
    return Math.min(...candidates);
  }
  fireDueTimers() {
    this.scheduler.fireTimers();
    const due = [];
    const remaining = [];
    for (const timer of this.pendingTimers) {
      if (timer.deadline <= this.scheduler.now) due.push(timer);
      else remaining.push(timer);
    }
    this.pendingTimers = remaining;
    for (const timer of due) {
      if (timer.apply) {
        this.spawnMfa(
          timer.apply.moduleName,
          timer.apply.functionName,
          timer.apply.args,
          this.mainContext(),
        );
      } else {
        this.scheduler.send(timer.target, timer.message);
      }
    }
    return due.length;
  }
  advanceClockTo(deadline) {
    if (deadline > this.scheduler.now) {
      this.scheduler.now = deadline;
    }
    this.fireDueTimers();
  }
  advanceTime(milliseconds, options = {}) {
    if (options.run !== false) {
      this.runReady(options);
    }
    const target = this.scheduler.now + milliseconds;
    if (options.run !== false) {
      let guard = 0;
      for (;;) {
        const next = this.nextDeadline();
        if (next === null || next > target || guard > 100000) {
          break;
        }
        guard += 1;
        this.advanceClockTo(next);
        this.runReady(options);
      }
    }
    this.scheduler.now = target;
    this.fireDueTimers();
    if (options.run !== false) {
      this.runReady(options);
    }
    return this.scheduler.now;
  }
  stepProcess(process) {
    if (!process || !process.isAlive() || !process.generator) {
      return false;
    }
    if (process.receiveRequest) {
      const request = process.receiveRequest;
      const matched = this.evaluator.tryReceive(process, request);
      if (matched) {
        process.receiveRequest = null;
        this.scheduler.cancelTimers(process);
        process.resumeValue = { status: "matched", clause: matched.clause, env: matched.env };
      } else if (request.deadline !== null && this.scheduler.now >= request.deadline) {
        process.receiveRequest = null;
        process.resumeValue = { status: "timeout" };
      } else {
        process.state = "waiting";
        return false;
      }
    }
    process.state = "running";
    if (process.startedAt === null) {
      process.startedAt = this.scheduler.now;
    }
    process.reductions += 1;
    this.scheduler.totalReductions += 1;
    let step;
    try {
      step = process.generator.next(process.resumeValue);
    } catch (error) {
      process.resumeValue = undefined;
      process.error = error;
      let reason;
      if (error instanceof PawExit) {
        reason = error.term;
      } else if (error instanceof PawThrow) {
        reason = tuple(atom("nocatch"), error.term);
      } else {
        reason = errorTerm(error);
      }
      this.scheduler.exitProcess(process, reason);
      return true;
    }
    process.resumeValue = undefined;
    if (step.done) {
      process.result = step.value;
      const reason = process.meta.exitReason || atom("normal");
      this.scheduler.exitProcess(process, reason);
      return true;
    }
    const effect = step.value;
    if (!effect || typeof effect !== "object") {
      this.scheduler.enqueue(process);
      return true;
    }
    if (effect.type === "yield") {
      this.scheduler.enqueue(process);
      return true;
    }
    if (effect.type === "sleep") {
      process.state = "sleeping";
      process.sleepUntil = this.scheduler.now + effect.milliseconds;
      this.scheduler.addTimer(process.sleepUntil, process, "sleep");
      return true;
    }
    if (effect.type === "receive") {
      const ctx = effect.ctx || this.evaluator.makeContext(process, this.moduleContext(null), true);
      const request = { ...effect, ctx };
      const matched = this.evaluator.tryReceive(process, request);
      if (matched) {
        process.resumeValue = { status: "matched", clause: matched.clause, env: matched.env };
        this.scheduler.enqueue(process);
        return true;
      }
      if (effect.timeout !== null && effect.timeout !== undefined && effect.timeout <= 0) {
        process.resumeValue = { status: "timeout" };
        this.scheduler.enqueue(process);
        return true;
      }
      process.state = "waiting";
      request.deadline =
        effect.timeout === null || effect.timeout === undefined
          ? null
          : this.scheduler.now + effect.timeout;
      process.receiveRequest = request;
      if (request.deadline !== null) {
        this.scheduler.addTimer(request.deadline, process, "receive");
      }
      return true;
    }
    this.scheduler.enqueue(process);
    return true;
  }
  runReady(options = {}) {
    const maxSteps = options.maxSteps || 100000;
    let steps = 0;
    this.fireDueTimers();
    while (steps < maxSteps) {
      const process = this.scheduler.dequeue();
      if (!process) break;
      if (!process.isAlive()) continue;
      const progressed = this.stepProcess(process);
      if (progressed) steps += 1;
      this.fireDueTimers();
    }
    return steps;
  }
  run(options = {}) {
    const maxSteps = options.maxSteps || 1000000;
    let totalSteps = 0;
    for (;;) {
      totalSteps += this.runReady({ maxSteps: maxSteps - totalSteps });
      if (totalSteps >= maxSteps) break;
      const next = this.nextDeadline();
      if (next === null) break;
      if (options.advanceTime === false) break;
      if (options.until !== undefined && next > options.until) {
        this.advanceClockTo(options.until);
        totalSteps += this.runReady({ maxSteps: maxSteps - totalSteps });
        break;
      }
      this.advanceClockTo(next);
    }
    return {
      steps: totalSteps,
      now: this.scheduler.now,
      alive: this.scheduler.processList().length,
      stats: this.stats(),
    };
  }
  pumpScheduler() {
    return this.runReady();
  }
  parseServerName(nameSpec) {
    if (nameSpec === null || nameSpec === undefined) return null;
    if (nameSpec instanceof Atom) return nameSpec.name;
    if (typeof nameSpec === "string") return nameSpec;
    if (nameSpec instanceof Tuple && nameSpec.items.length === 2) {
      const kind = nameSpec.items[0];
      const name = nameSpec.items[1];
      if (kind instanceof Atom && (kind.name === "local" || kind.name === "global")) {
        return name instanceof Atom ? name.name : String(name);
      }
    }
    return null;
  }
  driveInit(process) {
    let guard = 0;
    while (!process.meta.initDone && process.isAlive() && guard < 100000) {
      guard += 1;
      this.scheduler.ready = this.scheduler.ready.filter((item) => item !== process);
      const progressed = this.stepProcess(process);
      if (process.meta.initDone || !process.isAlive()) break;
      if (!progressed) {
        const otherSteps = this.runReady();
        if (process.meta.initDone || !process.isAlive()) break;
        const next = this.nextDeadline();
        if (next !== null) {
          this.advanceClockTo(next);
          continue;
        }
        if (otherSteps === 0) break;
      }
    }
    if (process.meta.initResult) {
      return process.meta.initResult;
    }
    if (!process.isAlive()) {
      return tuple(atom("error"), process.exitReason || atom("noproc"));
    }
    return tuple(atom("error"), atom("init_timeout"));
  }
  startGenServer(ctx, nameSpec, moduleName, initArg, options, link) {
    const name = this.parseServerName(nameSpec);
    if (name) {
      const existing = this.scheduler.whereis(name);
      if (existing) {
        return tuple(atom("error"), tuple(atom("already_started"), existing.pid));
      }
    }
    const process = this.scheduler.spawn(null, {
      parent: ctx && ctx.proc ? ctx.proc.pid : null,
      moduleName,
      currentFunction: moduleName + ":init/1",
      meta: { kind: "gen_server", module: moduleName, initDone: false, options },
    });
    process.generator = genServerLoop(this, process, moduleName, initArg);
    if (name) {
      this.scheduler.register(name, process.pid);
    }
    if (link && ctx && ctx.proc && ctx.proc.pid.id !== 0) {
      this.scheduler.link(ctx.proc.pid, process.pid);
    }
    this.scheduler.ready = this.scheduler.ready.filter((item) => item !== process);
    return this.driveInit(process);
  }
  startSupervisor(ctx, nameSpec, moduleName, initArg, options) {
    const name = this.parseServerName(nameSpec);
    if (name) {
      const existing = this.scheduler.whereis(name);
      if (existing) {
        return tuple(atom("error"), tuple(atom("already_started"), existing.pid));
      }
    }
    const process = this.scheduler.spawn(null, {
      parent: ctx && ctx.proc ? ctx.proc.pid : null,
      moduleName,
      currentFunction: moduleName + ":init/1",
      meta: { kind: "supervisor", module: moduleName, initDone: false, options },
    });
    process.generator = supervisorLoop(this, process, moduleName, initArg);
    if (name) {
      this.scheduler.register(name, process.pid);
    }
    if (ctx && ctx.proc && ctx.proc.pid.id !== 0) {
      this.scheduler.link(ctx.proc.pid, process.pid);
    }
    this.scheduler.ready = this.scheduler.ready.filter((item) => item !== process);
    return this.driveInit(process);
  }
  resolveProcess(target) {
    return this.scheduler.resolveTarget(target);
  }
  *genServerCall(ctx, target, request, timeoutArg) {
    const process = this.resolveProcess(target);
    if (!process || !process.isAlive()) {
      throw new PawExit(tuple(atom("noproc"), tuple(atom("gen_server"), atom("call"), target)));
    }
    let timeout = 5000;
    if (timeoutArg === null || timeoutArg === undefined) {
      timeout = 5000;
    } else if (timeoutArg instanceof Atom && timeoutArg.name === "infinity") {
      timeout = null;
    } else if (typeof timeoutArg === "number") {
      timeout = timeoutArg;
    }
    const ref = this.scheduler.makeRef();
    const monitorRef = this.scheduler.monitor(ctx.proc.pid, process.pid);
    const from = tuple(ctx.proc.pid, ref);
    this.scheduler.send(process.pid, tuple(atom("$gen_call"), from, request));
    const env = new Env();
    env.set("Ref", ref);
    env.set("MonRef", monitorRef);
    const clause = {
      pattern: {
        kind: "tuplePattern",
        items: [
          { kind: "variable", name: "Ref" },
          { kind: "variable", name: "Reply" },
        ],
      },
      guard: null,
      body: [],
    };
    const downClause = {
      pattern: {
        kind: "tuplePattern",
        items: [
          { kind: "atom", value: "DOWN" },
          { kind: "variable", name: "MonRef" },
          { kind: "atom", value: "process" },
          { kind: "variable", name: "_DownPid" },
          { kind: "variable", name: "DownReason" },
        ],
      },
      guard: null,
      body: [],
    };
    const response = yield {
      type: "receive",
      clauses: [clause, downClause],
      timeout,
      env,
      ctx,
    };
    this.scheduler.demonitor(monitorRef, true);
    if (response && response.status === "matched" && response.clause === downClause) {
      throw new PawExit(response.env.get("DownReason"));
    }
    if (response && response.status === "matched") {
      return response.env.get("Reply");
    }
    throw new PawExit(tuple(atom("timeout"), tuple(atom("gen_server"), atom("call"), target)));
  }
  genServerCast(ctx, target, request) {
    const process = this.resolveProcess(target);
    if (process && process.isAlive()) {
      this.scheduler.send(process.pid, tuple(atom("$gen_cast"), request));
    }
    return atom("ok");
  }
  *genServerStop(ctx, target, reason, timeoutArg) {
    const process = this.resolveProcess(target);
    if (!process || !process.isAlive()) {
      throw new PawExit(atom("noproc"));
    }
    const ref = this.scheduler.makeRef();
    const from = tuple(ctx.proc.pid, ref);
    this.scheduler.send(process.pid, tuple(atom("$gen_stop"), from, reason));
    const env = new Env();
    env.set("Ref", ref);
    const clause = {
      pattern: {
        kind: "tuplePattern",
        items: [
          { kind: "variable", name: "Ref" },
          { kind: "variable", name: "Reply" },
        ],
      },
      guard: null,
      body: [],
    };
    let timeout = 5000;
    if (timeoutArg instanceof Atom && timeoutArg.name === "infinity") timeout = null;
    if (typeof timeoutArg === "number") timeout = timeoutArg;
    const response = yield { type: "receive", clauses: [clause], timeout, env, ctx };
    if (response && response.status === "matched") {
      return response.env.get("Reply");
    }
    throw new PawExit(atom("timeout"));
  }
  genServerReply(ctx, from, reply) {
    return genServerReply(this, from, reply);
  }
  callServer(target, request, timeout = 5000) {
    const ctx = this.mainContext();
    return this.evaluator.driveSync(
      this.genServerCall(ctx, fromJS(target), fromJS(request), timeout),
      ctx,
    );
  }
  castServer(target, request) {
    return this.genServerCast(this.mainContext(), fromJS(target), fromJS(request));
  }
  stopServer(target, reason = atom("normal")) {
    const ctx = this.mainContext();
    return this.evaluator.driveSync(
      this.genServerStop(ctx, fromJS(target), fromJS(reason), 5000),
      ctx,
    );
  }
  codeChange(target, oldVersion = atom("undefined"), extra = atom("undefined")) {
    const process = this.resolveProcess(fromJS(target));
    if (!process) return tuple(atom("error"), atom("noproc"));
    const ref = this.scheduler.makeRef();
    const from = tuple(this.mainProcess.pid, ref);
    this.scheduler.send(
      process.pid,
      tuple(atom("$code_change"), from, fromJS(oldVersion), fromJS(extra)),
    );
    this.run();
    const index = this.mainProcess.mailbox.findIndex(
      (message) =>
        message instanceof Tuple &&
        message.items[1] !== undefined &&
        exactEqual(message.items[0], ref),
    );
    if (index >= 0) {
      return this.mainProcess.mailbox.removeAt(index).items[1];
    }
    return tuple(atom("error"), atom("timeout"));
  }
  supervisorChildren(target) {
    const process = this.resolveProcess(target);
    return supervisorChildrenTerm(this, process);
  }
  supervisorCount(target) {
    const process = this.resolveProcess(target);
    return supervisorCountTerm(this, process);
  }
  *supervisorCall(ctx, target, messageHead, payload) {
    const process = this.resolveProcess(target);
    if (!process || !process.isAlive()) {
      return tuple(atom("error"), atom("noproc"));
    }
    const ref = this.scheduler.makeRef();
    const from = tuple(ctx.proc.pid, ref);
    this.scheduler.send(process.pid, tuple(atom(messageHead), from, payload));
    const env = new Env();
    env.set("Ref", ref);
    const clause = {
      pattern: {
        kind: "tuplePattern",
        items: [
          { kind: "variable", name: "Ref" },
          { kind: "variable", name: "Reply" },
        ],
      },
      guard: null,
      body: [],
    };
    const response = yield { type: "receive", clauses: [clause], timeout: 5000, env, ctx };
    if (response && response.status === "matched") {
      return response.env.get("Reply");
    }
    return tuple(atom("error"), atom("timeout"));
  }
  supervisorTerminateChild(ctx, target, childId) {
    return this.evaluator.driveSync(
      this.supervisorCall(ctx, target, "$terminate_child", childId),
      ctx,
    );
  }
  supervisorRestartChild(ctx, target, childId) {
    return this.evaluator.driveSync(
      this.supervisorCall(ctx, target, "$restart_child", childId),
      ctx,
    );
  }
  supervisorDeleteChild(ctx, target, childId) {
    return this.evaluator.driveSync(
      this.supervisorCall(ctx, target, "$delete_child", childId),
      ctx,
    );
  }
  supervisorStartChild(ctx, target, spec) {
    return this.evaluator.driveSync(
      this.supervisorCall(ctx, target, "$start_child", spec),
      ctx,
    );
  }
  formatTerm(value) {
    return formatTerm(value);
  }
}
export function createVM(options = {}) {
  return new PawErlang(options);
}
export { isGenerator };
