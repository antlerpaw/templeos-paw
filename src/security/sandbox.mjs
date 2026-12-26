import { Interpreter } from "../pawlang/interpreter.mjs";
import { native, formatValue } from "../pawlang/stdlib.mjs";
import { normalizePath } from "../kernel/vfs.mjs";
import { serr, assertInteger, normalizeClock, uniqueStrings } from "./errors.mjs";
export const SANDBOX_CAPABILITIES = Object.freeze([
  "fs.read", "fs.write", "fs.list", "beep", "oracle", "draw",
  "print", "clock", "input", "network",
]);
export const PURE_STDLIB = Object.freeze([
  "len", "push", "pop", "str", "num", "int", "abs", "floor", "ceil",
  "round", "sqrt", "pow", "min", "max", "random", "seed_random",
  "rng_seed", "rng_int", "upper", "lower", "trim", "split", "join",
  "type", "keys", "values", "has", "range", "assert", "settings", "muted",
]);
export const HOST_EFFECT_NAMES = Object.freeze([
  "print", "beep", "oracle", "draw", "clear", "present", "stamp",
  "wait_key", "poll_key", "term", "screen", "wait", "clock", "now_ms",
]);
export const DEFAULT_LIMITS = Object.freeze({
  maxSteps: 200_000,
  maxDepth: 120,
  maxTimeMs: 2_000,
  maxMemoryBytes: 4 * 1024 * 1024,
  maxSourceBytes: 256 * 1024,
  maxOutputLines: 1_000,
  maxOutputBytes: 256 * 1024,
  maxBeeps: 64,
  maxOracleCalls: 32,
  maxFsBytes: 1024 * 1024,
  maxFsOps: 256,
  maxDrawCalls: 512,
});
export class SandboxError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "SandboxError";
    this.code = code;
    this.details = details;
  }
}
function sandboxError(code, message, details) {
  return new SandboxError(code, message, details);
}
export function normalizeCapabilities(capabilities = []) {
  const list = uniqueStrings(capabilities);
  for (const capability of list) {
    if (!SANDBOX_CAPABILITIES.includes(capability)) {
      throw serr("EINVAL", `unknown sandbox capability ${capability}`, { capability });
    }
  }
  return list;
}
export function normalizeLimits(limits = {}) {
  const merged = { ...DEFAULT_LIMITS, ...limits };
  for (const [key, value] of Object.entries(merged)) {
    assertInteger(value, `sandbox limit ${key}`, { min: 1 });
  }
  return merged;
}
export class SandboxPolicy {
  constructor(options = {}) {
    this.capabilities = normalizeCapabilities(options.capabilities ?? ["print"]);
    this.limits = normalizeLimits(options.limits ?? {});
    this.whitelist = uniqueStrings(options.whitelist ?? PURE_STDLIB);
    this.fsRoots = (options.fsRoots ?? []).map((root) => normalizePath(root));
    this.network = options.network ?? "off";
    if (!["off", "on"].includes(this.network)) throw serr("EINVAL", "sandbox network must be off or on");
    if (this.network === "off" && this.capabilities.includes("network")) {
      throw serr("EPOLICY", "network capability granted while network policy is off");
    }
  }
  has(capability) {
    return this.capabilities.includes(capability);
  }
  withCapabilities(extra) {
    return new SandboxPolicy({
      capabilities: [...this.capabilities, ...extra],
      limits: this.limits,
      whitelist: this.whitelist,
      fsRoots: this.fsRoots,
      network: this.network,
    });
  }
  withoutCapabilities(removed) {
    return new SandboxPolicy({
      capabilities: this.capabilities.filter((cap) => !removed.includes(cap)),
      limits: this.limits,
      whitelist: this.whitelist,
      fsRoots: this.fsRoots,
      network: this.network,
    });
  }
  describe() {
    return {
      capabilities: [...this.capabilities],
      limits: { ...this.limits },
      whitelist: [...this.whitelist],
      fsRoots: [...this.fsRoots],
      network: this.network,
    };
  }
  static lockedDown() {
    return new SandboxPolicy({
      capabilities: [],
      limits: { maxSteps: 50_000, maxTimeMs: 500, maxOutputLines: 100 },
    });
  }
  static reader(username) {
    return new SandboxPolicy({
      capabilities: ["print", "fs.read", "fs.list", "oracle"],
      fsRoots: [`/home/${username}`, "/tmp", "/public"],
    });
  }
  static writer(username) {
    return new SandboxPolicy({
      capabilities: ["print", "fs.read", "fs.write", "fs.list", "oracle", "beep"],
      fsRoots: [`/home/${username}`, "/tmp"],
    });
  }
  static game(username) {
    return new SandboxPolicy({
      capabilities: ["print", "beep", "oracle", "draw", "clock"],
      limits: { maxSteps: 2_000_000, maxTimeMs: 10_000, maxDrawCalls: 4096 },
      fsRoots: [`/home/${username}`],
    });
  }
}
export function stripStringsAndComments(source) {
  let out = "";
  let i = 0;
  const text = String(source);
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1] ?? "";
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < text.length && text[i] !== quote) {
        if (text[i] === "\\") i++;
        i++;
      }
      i++;
      out += '""';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}
export function analyzeSource(source) {
  const stripped = stripStringsAndComments(source);
  const identifiers = new Set();
  for (const match of stripped.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) identifiers.add(match[0]);
  const memberCalls = [];
  for (const match of stripped.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
    memberCalls.push(`${match[1]}.${match[2]}`);
  }
  const effects = [];
  const effectMap = {
    beep: "beep",
    oracle: "oracle",
    draw: "draw",
    print: "print",
    clock: "clock",
    now_ms: "clock",
    wait_key: "input",
    poll_key: "input",
    fs_read: "fs.read",
    fs_write: "fs.write",
    fs_list: "fs.list",
    net_fetch: "network",
  };
  for (const [name, capability] of Object.entries(effectMap)) {
    if (identifiers.has(name)) effects.push(capability);
  }
  for (const call of memberCalls) {
    if (call === "fs.read") effects.push("fs.read");
    if (call === "fs.write" || call === "fs.remove" || call === "fs.mkdir") effects.push("fs.write");
    if (call === "fs.list") effects.push("fs.list");
    if (call.startsWith("net.")) effects.push("network");
    if (call.startsWith("term.")) effects.push("print");
    if (call.startsWith("screen.")) effects.push("draw");
  }
  return {
    identifiers: [...identifiers].sort(),
    memberCalls: [...new Set(memberCalls)].sort(),
    requiredCapabilities: [...new Set(effects)].sort(),
    lines: String(source).split("\n").length,
    bytes: new TextEncoder().encode(String(source)).length,
  };
}
export function estimateValueBytes(value, seen = new Set()) {
  if (value === null || value === undefined) return 8;
  if (typeof value === "number" || typeof value === "boolean") return 16;
  if (typeof value === "string") return 24 + value.length * 2;
  if (value instanceof Uint8Array) return 24 + value.length;
  if (typeof value === "object") {
    if (seen.has(value)) return 8;
    seen.add(value);
    if (value.__pawNative || value.__pawFn) return 64;
    let total = 32;
    if (Array.isArray(value)) {
      for (const entry of value) total += estimateValueBytes(entry, seen);
    } else {
      for (const [key, entry] of Object.entries(value)) {
        total += key.length * 2 + estimateValueBytes(entry, seen);
      }
    }
    return total;
  }
  return 16;
}
export class PawSandbox {
  constructor(options = {}) {
    this.vfs = options.vfs ?? null;
    this.acl = options.acl ?? null;
    this.users = options.users ?? null;
    this.audit = options.audit ?? null;
    this.host = options.host ?? {};
    this.now = normalizeClock(options.now);
    this.defaultPolicy = options.policy instanceof SandboxPolicy
      ? options.policy
      : new SandboxPolicy(options.policy ?? {});
    this.runs = 0;
    this.deniedRuns = 0;
  }
  _audit(event, options = {}) {
    if (this.audit) this.audit.record("sandbox", event, options);
  }
  _policyFor(options) {
    if (options.policy instanceof SandboxPolicy) return options.policy;
    const base = this.defaultPolicy;
    return new SandboxPolicy({
      capabilities: options.capabilities ?? base.capabilities,
      limits: { ...base.limits, ...(options.limits ?? {}) },
      whitelist: options.whitelist ?? base.whitelist,
      fsRoots: options.fsRoots ?? base.fsRoots,
      network: options.network ?? base.network,
    });
  }
  _rootsFor(policy, username) {
    if (policy.fsRoots.length > 0) return policy.fsRoots;
    if (username) return [`/home/${username}`, "/tmp"];
    return ["/tmp"];
  }
  _confinePath(policy, username, path, cwd) {
    const normalized = normalizePath(String(path), cwd ?? "/");
    const roots = this._rootsFor(policy, username);
    const inside = roots.some((root) => normalized === root || normalized.startsWith(`${root}/`));
    if (!inside) {
      throw sandboxError("ESANDBOX", `path ${normalized} is outside the sandbox roots (${roots.join(", ")})`, {
        path: normalized,
        roots,
      });
    }
    return normalized;
  }
  run(source, options = {}) {
    const policy = this._policyFor(options);
    const username = options.username ?? null;
    const limits = policy.limits;
    const text = String(source);
    const sourceBytes = new TextEncoder().encode(text).length;
    if (sourceBytes > limits.maxSourceBytes) {
      throw sandboxError("ELIMIT", `source is ${sourceBytes} bytes, limit is ${limits.maxSourceBytes}`);
    }
    if (username && this.users) {
      const user = this.users.getUser(username);
      if (user.disabled) throw sandboxError("EPERM", `user ${username} is disabled`);
      if (user.locked) throw sandboxError("EPERM", `user ${username} is locked out`);
    }
    const analysis = analyzeSource(text);
    const stats = {
      username,
      capabilities: [...policy.capabilities],
      sourceBytes,
      steps: 0,
      durationMs: 0,
      outputLines: 0,
      outputBytes: 0,
      beeps: 0,
      oracleCalls: 0,
      drawCalls: 0,
      fsReads: 0,
      fsWrites: 0,
      fsBytes: 0,
      fsOps: 0,
      allocatedBytes: sourceBytes,
      denied: [],
      requiredCapabilities: analysis.requiredCapabilities,
    };
    const startedAt = this.now();
    const deadline = startedAt + limits.maxTimeMs;
    const checkBudget = (where) => {
      if (this.now() > deadline) {
        throw sandboxError("ELIMIT", `sandbox time limit exceeded (${limits.maxTimeMs}ms) at ${where}`);
      }
      if (stats.allocatedBytes > limits.maxMemoryBytes) {
        throw sandboxError("ELIMIT", `sandbox memory limit exceeded (${limits.maxMemoryBytes} bytes) at ${where}`);
      }
    };
    const deny = (capability, detail) => {
      stats.denied.push({ capability, detail });
      this._audit("sandbox.deny", {
        actor: username,
        outcome: "failure",
        severity: "warning",
        detail: { capability, detail },
      });
      throw sandboxError("ESANDBOX", `capability ${capability} is not granted to this sandbox run`, {
        capability,
        detail,
      });
    };
    const requireCap = (capability, detail) => {
      if (!policy.has(capability)) deny(capability, detail);
    };
    const account = (bytes, where) => {
      stats.allocatedBytes += bytes;
      checkBudget(where);
    };
    const output = [];
    const host = {
      maxSteps: limits.maxSteps,
      maxDepth: limits.maxDepth,
      print: (line) => {
        requireCap("print", "print");
        const textLine = String(line);
        stats.outputLines++;
        stats.outputBytes += textLine.length + 1;
        if (stats.outputLines > limits.maxOutputLines) {
          throw sandboxError("ELIMIT", `sandbox output line limit exceeded (${limits.maxOutputLines})`);
        }
        if (stats.outputBytes > limits.maxOutputBytes) {
          throw sandboxError("ELIMIT", `sandbox output byte limit exceeded (${limits.maxOutputBytes})`);
        }
        account(textLine.length, "print");
        output.push(textLine);
        if (typeof this.host.print === "function") this.host.print(textLine);
      },
      beep: (freq, ms) => {
        requireCap("beep", `beep(${freq}, ${ms})`);
        const frequency = Number(freq);
        const duration = Number(ms);
        if (!Number.isFinite(frequency) || frequency < 20 || frequency > 20000) {
          throw sandboxError("EINVAL", `beep frequency ${freq} out of range 20..20000`);
        }
        if (!Number.isFinite(duration) || duration < 0 || duration > 5000) {
          throw sandboxError("EINVAL", `beep duration ${ms} out of range 0..5000`);
        }
        stats.beeps++;
        if (stats.beeps > limits.maxBeeps) throw sandboxError("ELIMIT", `beep limit exceeded (${limits.maxBeeps})`);
        checkBudget("beep");
        if (typeof this.host.beep === "function") this.host.beep(frequency, duration);
      },
      oracle: (seed) => {
        requireCap("oracle", "oracle");
        stats.oracleCalls++;
        if (stats.oracleCalls > limits.maxOracleCalls) {
          throw sandboxError("ELIMIT", `oracle call limit exceeded (${limits.maxOracleCalls})`);
        }
        checkBudget("oracle");
        if (typeof this.host.oracle === "function") return this.host.oracle(seed);
        return "chmura milczy, ogonek czuwa";
      },
      draw: (...args) => {
        requireCap("draw", "draw");
        stats.drawCalls++;
        if (stats.drawCalls > limits.maxDrawCalls) {
          throw sandboxError("ELIMIT", `draw call limit exceeded (${limits.maxDrawCalls})`);
        }
        checkBudget("draw");
        if (typeof this.host.draw === "function") return this.host.draw(...args);
        return null;
      },
      clock: () => {
        requireCap("clock", "clock");
        checkBudget("clock");
        return this.now();
      },
      readLine: (prompt) => {
        requireCap("input", "read_line");
        if (typeof this.host.readLine === "function") return this.host.readLine(prompt);
        return "";
      },
      key: () => {
        requireCap("input", "key");
        if (typeof this.host.key === "function") return this.host.key();
        return null;
      },
    };
    const fsRead = (path) => {
      requireCap("fs.read", `fs.read(${path})`);
      if (!this.vfs) throw sandboxError("ENOSYS", "sandbox has no filesystem attached");
      const normalized = this._confinePath(policy, username, path, options.cwd);
      if (this.acl && username) this.acl.require(username, normalized, "read");
      stats.fsOps++;
      if (stats.fsOps > limits.maxFsOps) throw sandboxError("ELIMIT", `filesystem op limit exceeded (${limits.maxFsOps})`);
      const data = this.vfs.readFile(normalized);
      stats.fsReads++;
      stats.fsBytes += data.length;
      if (stats.fsBytes > limits.maxFsBytes) throw sandboxError("ELIMIT", `filesystem byte limit exceeded (${limits.maxFsBytes})`);
      account(data.length, "fs.read");
      return new TextDecoder().decode(data);
    };
    const fsWrite = (path, content) => {
      requireCap("fs.write", `fs.write(${path})`);
      if (!this.vfs) throw sandboxError("ENOSYS", "sandbox has no filesystem attached");
      const normalized = this._confinePath(policy, username, path, options.cwd);
      const textContent = typeof content === "string" ? content : formatValue(content);
      const bytes = new TextEncoder().encode(textContent);
      if (this.acl && username) {
        const parent = normalized.slice(0, normalized.lastIndexOf("/")) || "/";
        if (this.vfs.exists(normalized)) this.acl.require(username, normalized, "write");
        else this.acl.require(username, parent, "write");
      }
      stats.fsOps++;
      if (stats.fsOps > limits.maxFsOps) throw sandboxError("ELIMIT", `filesystem op limit exceeded (${limits.maxFsOps})`);
      stats.fsWrites++;
      stats.fsBytes += bytes.length;
      if (stats.fsBytes > limits.maxFsBytes) throw sandboxError("ELIMIT", `filesystem byte limit exceeded (${limits.maxFsBytes})`);
      account(bytes.length, "fs.write");
      const ownerUid = username && this.users ? this.users.getUser(username).uid : undefined;
      this.vfs.writeFile(normalized, bytes, { mode: 0o644, ownerUid });
      this._audit("sandbox.fsWrite", {
        actor: username,
        target: normalized,
        outcome: "success",
        detail: { bytes: bytes.length },
      });
      return bytes.length;
    };
    const fsList = (path) => {
      requireCap("fs.list", `fs.list(${path})`);
      if (!this.vfs) throw sandboxError("ENOSYS", "sandbox has no filesystem attached");
      const normalized = this._confinePath(policy, username, path ?? "/", options.cwd);
      if (this.acl && username) this.acl.require(username, normalized, "read");
      stats.fsOps++;
      if (stats.fsOps > limits.maxFsOps) throw sandboxError("ELIMIT", `filesystem op limit exceeded (${limits.maxFsOps})`);
      const names = this.vfs.readdir(normalized);
      account(names.join("").length, "fs.list");
      return names;
    };
    const fsRemove = (path) => {
      requireCap("fs.write", `fs.remove(${path})`);
      if (!this.vfs) throw sandboxError("ENOSYS", "sandbox has no filesystem attached");
      const normalized = this._confinePath(policy, username, path, options.cwd);
      if (this.acl && username) {
        const verdict = this.acl.canDelete(username, normalized);
        if (!verdict.allowed) throw sandboxError("EACCES", verdict.reason);
      }
      stats.fsOps++;
      this.vfs.unlink(normalized);
      this._audit("sandbox.fsRemove", { actor: username, target: normalized, outcome: "success" });
      return true;
    };
    const fsMkdir = (path) => {
      requireCap("fs.write", `fs.mkdir(${path})`);
      if (!this.vfs) throw sandboxError("ENOSYS", "sandbox has no filesystem attached");
      const normalized = this._confinePath(policy, username, path, options.cwd);
      stats.fsOps++;
      const ownerUid = username && this.users ? this.users.getUser(username).uid : undefined;
      this.vfs.mkdir(normalized, { mode: 0o755, ownerUid });
      return true;
    };
    const netFetch = (url) => {
      if (policy.network === "off" || !policy.has("network")) {
        deny("network", `net.fetch(${url})`);
      }
      throw sandboxError("ENOSYS", "network transport is not attached to this sandbox");
    };
    const interpreter = new Interpreter(host);
    const originals = new Map();
    for (const [name, slot] of interpreter.globals.vars) originals.set(name, slot.value);
    const keep = new Set(policy.whitelist);
    if (policy.has("print")) keep.add("print");
    if (policy.has("beep")) keep.add("beep");
    if (policy.has("oracle")) keep.add("oracle");
    if (policy.has("draw")) {
      keep.add("draw");
      keep.add("clear");
      keep.add("present");
      keep.add("screen");
    }
    if (policy.has("print")) {
      keep.add("stamp");
      keep.add("term");
    }
    if (policy.has("clock")) {
      keep.add("clock");
      keep.add("now_ms");
    }
    if (policy.has("input")) {
      keep.add("wait_key");
      keep.add("poll_key");
    }
    for (const name of [...interpreter.globals.vars.keys()]) {
      if (!keep.has(name)) interpreter.globals.vars.delete(name);
    }
    const wrapAllocating = (name, estimator) => {
      const original = originals.get(name);
      if (!original || !interpreter.globals.vars.has(name)) return;
      const wrapped = native(name, original.params ?? [], (args, named) => {
        checkBudget(name);
        const result = original.fn(args, named);
        account(estimator(args, result), name);
        return result;
      });
      interpreter.globals.define(name, wrapped);
    };
    wrapAllocating("range", (args, result) => (Array.isArray(result) ? result.length * 16 : 16));
    wrapAllocating("push", (args) => estimateValueBytes(args.slice(1)));
    wrapAllocating("join", (args, result) => String(result).length * 2);
    wrapAllocating("split", (args, result) => estimateValueBytes(result));
    wrapAllocating("str", (args, result) => String(result).length * 2);
    wrapAllocating("upper", (args, result) => String(result).length * 2);
    wrapAllocating("lower", (args, result) => String(result).length * 2);
    const fsObject = {
      read: native("fs.read", ["path"], (args, named) => fsRead(named.path ?? args[0])),
      write: native("fs.write", ["path", "content"], (args, named) => fsWrite(named.path ?? args[0], named.content ?? args[1])),
      list: native("fs.list", ["path"], (args, named) => fsList(named.path ?? args[0] ?? "/")),
      remove: native("fs.remove", ["path"], (args, named) => fsRemove(named.path ?? args[0])),
      mkdir: native("fs.mkdir", ["path"], (args, named) => fsMkdir(named.path ?? args[0])),
      exists: native("fs.exists", ["path"], (args, named) => {
        requireCap("fs.list", "fs.exists");
        if (!this.vfs) return false;
        const normalized = this._confinePath(policy, username, named.path ?? args[0], options.cwd);
        return this.vfs.exists(normalized);
      }),
    };
    interpreter.globals.define("fs", fsObject);
    interpreter.globals.define("fs_read", fsObject.read);
    interpreter.globals.define("fs_write", fsObject.write);
    interpreter.globals.define("fs_list", fsObject.list);
    interpreter.globals.define("net", {
      fetch: native("net.fetch", ["url"], (args, named) => netFetch(named.url ?? args[0])),
      get: native("net.get", ["url"], (args, named) => netFetch(named.url ?? args[0])),
    });
    interpreter.globals.define("net_fetch", native("net_fetch", ["url"], (args) => netFetch(args[0])));
    if (!policy.has("beep")) {
      interpreter.globals.define("beep", native("beep", ["freq", "ms"], (args) => deny("beep", `beep(${args[0]}, ${args[1]})`)));
    }
    if (!policy.has("oracle")) {
      interpreter.globals.define("oracle", native("oracle", ["seed"], () => deny("oracle", "oracle")));
    }
    if (!policy.has("print")) {
      interpreter.globals.define("print", native("print", [], () => deny("print", "print")));
    }
    this.runs++;
    this._audit("sandbox.run", {
      actor: username,
      outcome: "success",
      detail: { sourceBytes, capabilities: policy.capabilities },
    });
    try {
      const result = interpreter.eval(text);
      stats.steps = interpreter.steps;
      stats.durationMs = Math.max(0, this.now() - startedAt);
      account(estimateValueBytes(result.value), "result");
      account(estimateValueBytes(output), "output");
      checkBudget("finish");
      if (stats.durationMs > limits.maxTimeMs) {
        throw sandboxError("ELIMIT", `sandbox time limit exceeded (${limits.maxTimeMs}ms)`);
      }
      this._audit("sandbox.complete", {
        actor: username,
        outcome: "success",
        detail: { steps: stats.steps, durationMs: stats.durationMs, outputLines: stats.outputLines },
      });
      return { value: result.value, output, stats, analysis };
    } catch (error) {
      stats.steps = interpreter.steps;
      stats.durationMs = Math.max(0, this.now() - startedAt);
      this.deniedRuns++;
      const isStepLimit = /step limit exceeded/.test(error.message ?? "");
      const wrapped = isStepLimit
        ? sandboxError("ELIMIT", `sandbox step limit exceeded (${limits.maxSteps})`, { steps: stats.steps })
        : error;
      wrapped.stats = stats;
      wrapped.output = output;
      this._audit("sandbox.fail", {
        actor: username,
        outcome: "failure",
        severity: wrapped.code === "ESANDBOX" ? "warning" : "notice",
        detail: { code: wrapped.code ?? "EERROR", message: wrapped.message, steps: stats.steps },
      });
      throw wrapped;
    }
  }
  tryRun(source, options = {}) {
    try {
      const result = this.run(source, options);
      return { ok: true, ...result };
    } catch (error) {
      return {
        ok: false,
        code: error.code ?? "EERROR",
        reason: error.message,
        output: error.output ?? [],
        stats: error.stats ?? null,
      };
    }
  }
  stats() {
    return { runs: this.runs, deniedRuns: this.deniedRuns };
  }
}
export function runSandboxed(source, options = {}) {
  const sandbox = new PawSandbox(options);
  return sandbox.run(source, options);
}
