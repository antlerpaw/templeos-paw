import {
  Atom,
  PawError,
  PawExit,
  PawMap,
  Tuple,
  atom,
  formatTerm,
  tuple,
} from "./values.mjs";
import { Env } from "./pattern.mjs";
function isAtom(value, name) {
  return value instanceof Atom && (name === undefined || value.name === name);
}
function atomName(value, fallback) {
  if (value instanceof Atom) return value.name;
  if (typeof value === "string") return value;
  return fallback;
}
function contextFor(vm, proc, moduleName) {
  const moduleContext = vm.moduleContext(moduleName);
  return vm.evaluator.makeContext(proc, moduleContext, true);
}
function* callCallback(vm, proc, moduleName, functionName, args) {
  const ctx = contextFor(vm, proc, moduleName);
  return yield* vm.evaluator.callRemote(moduleName, functionName, args, ctx);
}
function hasCallback(vm, moduleName, functionName, arity) {
  return Boolean(vm.lookupFunction(moduleName, functionName, arity, null));
}
function* receiveAny(timeout) {
  const env = new Env();
  const clause = {
    pattern: { kind: "variable", name: "Msg" },
    guard: null,
    body: [],
  };
  const response = yield {
    type: "receive",
    clauses: [clause],
    timeout,
    env,
    ctx: null,
  };
  if (response && response.status === "timeout") {
    return { timeout: true, message: atom("timeout") };
  }
  return { timeout: false, message: response.env.get("Msg") };
}
function parseTimeout(value) {
  if (value === undefined || value === null) return null;
  if (isAtom(value, "infinity")) return null;
  if (isAtom(value, "hibernate")) return null;
  if (typeof value === "number") return value;
  return null;
}
export function* genServerLoop(vm, proc, moduleName, initArg) {
  proc.trapExit = proc.meta.trapExit === true;
  let state;
  let timeout = null;
  try {
    const initResult = yield* callCallback(vm, proc, moduleName, "init", [initArg]);
    if (isAtom(initResult, "ignore")) {
      proc.meta.initDone = true;
      proc.meta.initResult = atom("ignore");
      return atom("ignore");
    }
    if (initResult instanceof Tuple && isAtom(initResult.items[0], "stop")) {
      proc.meta.initDone = true;
      proc.meta.initResult = tuple(atom("error"), initResult.items[1]);
      return initResult;
    }
    if (!(initResult instanceof Tuple) || !isAtom(initResult.items[0], "ok")) {
      throw new PawError("bad_init_return", formatTerm(initResult));
    }
    state = initResult.items[1];
    timeout = parseTimeout(initResult.items[2]);
    if (initResult.items[2] instanceof Tuple && isAtom(initResult.items[2].items[0], "continue")) {
      const continueArg = initResult.items[2].items[1];
      const continued = yield* handleContinue(vm, proc, moduleName, continueArg, state);
      if (continued.stop) {
        return yield* stopServer(vm, proc, moduleName, continued.reason, continued.state);
      }
      state = continued.state;
      timeout = continued.timeout;
    }
  } catch (error) {
    proc.meta.initDone = true;
    proc.meta.initResult = tuple(atom("error"), errorTermOf(error));
    throw error;
  }
  proc.meta.state = state;
  proc.meta.initDone = true;
  proc.meta.initResult = tuple(atom("ok"), proc.pid);
  for (;;) {
    const received = yield* receiveAny(timeout);
    timeout = null;
    const message = received.message;
    if (received.timeout) {
      const outcome = yield* dispatchInfo(vm, proc, moduleName, atom("timeout"), state);
      if (outcome.stop) {
        return yield* stopServer(vm, proc, moduleName, outcome.reason, outcome.state);
      }
      state = outcome.state;
      timeout = outcome.timeout;
      proc.meta.state = state;
      continue;
    }
    if (message instanceof Tuple && isAtom(message.items[0], "$gen_call")) {
      const from = message.items[1];
      const request = message.items[2];
      const outcome = yield* dispatchCall(vm, proc, moduleName, request, from, state);
      if (outcome.reply !== undefined) {
        replyTo(vm, from, outcome.reply);
      }
      if (outcome.stop) {
        return yield* stopServer(vm, proc, moduleName, outcome.reason, outcome.state);
      }
      state = outcome.state;
      timeout = outcome.timeout;
      proc.meta.state = state;
      continue;
    }
    if (message instanceof Tuple && isAtom(message.items[0], "$gen_cast")) {
      const outcome = yield* dispatchCast(vm, proc, moduleName, message.items[1], state);
      if (outcome.stop) {
        return yield* stopServer(vm, proc, moduleName, outcome.reason, outcome.state);
      }
      state = outcome.state;
      timeout = outcome.timeout;
      proc.meta.state = state;
      continue;
    }
    if (message instanceof Tuple && isAtom(message.items[0], "$gen_stop")) {
      const from = message.items[1];
      const reason = message.items[2] || atom("normal");
      replyTo(vm, from, atom("ok"));
      return yield* stopServer(vm, proc, moduleName, reason, state);
    }
    if (message instanceof Tuple && isAtom(message.items[0], "$code_change")) {
      const from = message.items[1];
      const oldVersion = message.items[2];
      const extra = message.items[3];
      if (hasCallback(vm, moduleName, "code_change", 3)) {
        const changed = yield* callCallback(vm, proc, moduleName, "code_change", [
          oldVersion,
          state,
          extra,
        ]);
        if (changed instanceof Tuple && isAtom(changed.items[0], "ok")) {
          state = changed.items[1];
          proc.meta.state = state;
          replyTo(vm, from, atom("ok"));
        } else {
          replyTo(vm, from, tuple(atom("error"), changed));
        }
      } else {
        replyTo(vm, from, atom("ok"));
      }
      continue;
    }
    if (message instanceof Tuple && isAtom(message.items[0], "EXIT")) {
      if (!proc.trapExit) {
        return yield* stopServer(vm, proc, moduleName, message.items[2], state);
      }
    }
    const outcome = yield* dispatchInfo(vm, proc, moduleName, message, state);
    if (outcome.stop) {
      return yield* stopServer(vm, proc, moduleName, outcome.reason, outcome.state);
    }
    state = outcome.state;
    timeout = outcome.timeout;
    proc.meta.state = state;
  }
}
function errorTermOf(error) {
  if (error && error.term !== undefined) return error.term;
  return tuple(atom("error"), String(error && error.message ? error.message : error));
}
function replyTo(vm, from, reply) {
  if (from instanceof Tuple && from.items.length === 2) {
    vm.scheduler.send(from.items[0], tuple(from.items[1], reply));
    return;
  }
  vm.scheduler.send(from, reply);
}
export function genServerReply(vm, from, reply) {
  replyTo(vm, from, reply);
  return atom("ok");
}
function* handleContinue(vm, proc, moduleName, continueArg, state) {
  if (!hasCallback(vm, moduleName, "handle_continue", 2)) {
    return { stop: false, state, timeout: null };
  }
  const result = yield* callCallback(vm, proc, moduleName, "handle_continue", [
    continueArg,
    state,
  ]);
  return interpretNoreply(result, state);
}
function interpretNoreply(result, oldState) {
  if (result instanceof Tuple && isAtom(result.items[0], "noreply")) {
    let timeout = parseTimeout(result.items[2]);
    return { stop: false, state: result.items[1], timeout, continue: result.items[2] };
  }
  if (result instanceof Tuple && isAtom(result.items[0], "stop")) {
    return { stop: true, reason: result.items[1], state: result.items[2] };
  }
  throw new PawError("bad_return", formatTerm(result) + " from state " + formatTerm(oldState));
}
function* dispatchCall(vm, proc, moduleName, request, from, state) {
  if (!hasCallback(vm, moduleName, "handle_call", 3)) {
    return { stop: false, reply: tuple(atom("error"), atom("not_implemented")), state, timeout: null };
  }
  const result = yield* callCallback(vm, proc, moduleName, "handle_call", [
    request,
    from,
    state,
  ]);
  if (result instanceof Tuple && isAtom(result.items[0], "reply")) {
    return {
      stop: false,
      reply: result.items[1],
      state: result.items[2],
      timeout: parseTimeout(result.items[3]),
      continue: result.items[3],
    };
  }
  if (result instanceof Tuple && isAtom(result.items[0], "noreply")) {
    return {
      stop: false,
      reply: undefined,
      state: result.items[1],
      timeout: parseTimeout(result.items[2]),
      continue: result.items[2],
    };
  }
  if (result instanceof Tuple && isAtom(result.items[0], "stop")) {
    if (result.items.length >= 4) {
      return {
        stop: true,
        reason: result.items[1],
        reply: result.items[2],
        state: result.items[3],
      };
    }
    return { stop: true, reason: result.items[1], reply: undefined, state: result.items[2] };
  }
  throw new PawError("bad_handle_call_return", formatTerm(result));
}
function* dispatchCast(vm, proc, moduleName, request, state) {
  if (!hasCallback(vm, moduleName, "handle_cast", 2)) {
    return { stop: false, state, timeout: null };
  }
  const result = yield* callCallback(vm, proc, moduleName, "handle_cast", [request, state]);
  const outcome = interpretNoreply(result, state);
  if (!outcome.stop && outcome.continue instanceof Tuple && isAtom(outcome.continue.items[0], "continue")) {
    return yield* handleContinue(vm, proc, moduleName, outcome.continue.items[1], outcome.state);
  }
  return outcome;
}
function* dispatchInfo(vm, proc, moduleName, message, state) {
  if (!hasCallback(vm, moduleName, "handle_info", 2)) {
    return { stop: false, state, timeout: null };
  }
  const result = yield* callCallback(vm, proc, moduleName, "handle_info", [message, state]);
  const outcome = interpretNoreply(result, state);
  if (!outcome.stop && outcome.continue instanceof Tuple && isAtom(outcome.continue.items[0], "continue")) {
    return yield* handleContinue(vm, proc, moduleName, outcome.continue.items[1], outcome.state);
  }
  return outcome;
}
function* stopServer(vm, proc, moduleName, reason, state) {
  proc.meta.state = state;
  if (hasCallback(vm, moduleName, "terminate", 2)) {
    try {
      yield* callCallback(vm, proc, moduleName, "terminate", [reason, state]);
    } catch (error) {
      proc.meta.terminateError = errorTermOf(error);
    }
  }
  if (isAtom(reason, "normal") || isAtom(reason, "shutdown")) {
    return reason;
  }
  if (reason instanceof Tuple && isAtom(reason.items[0], "shutdown")) {
    return reason;
  }
  throw new PawExit(reason);
}
export function parseChildSpec(spec) {
  if (spec instanceof PawMap) {
    const id = spec.get(atom("id"));
    const start = spec.get(atom("start"));
    return {
      id,
      start,
      restart: atomName(spec.get(atom("restart"), atom("permanent")), "permanent"),
      shutdown: spec.get(atom("shutdown"), 5000),
      type: atomName(spec.get(atom("type"), atom("worker")), "worker"),
      modules: spec.get(atom("modules"), []),
    };
  }
  if (spec instanceof Tuple && spec.items.length >= 2) {
    return {
      id: spec.items[0],
      start: spec.items[1],
      restart: atomName(spec.items[2] || atom("permanent"), "permanent"),
      shutdown: spec.items[3] === undefined ? 5000 : spec.items[3],
      type: atomName(spec.items[4] || atom("worker"), "worker"),
      modules: spec.items[5] || [],
    };
  }
  throw new PawError("bad_child_spec", formatTerm(spec));
}
export function childSpecToTerm(child) {
  return tuple(
    child.id,
    child.pid && vmAlive(child) ? child.pid : atom("undefined"),
    atom(child.spec.type),
    child.spec.modules || [],
  );
}
function vmAlive(child) {
  return child.alive !== false;
}
export function parseSupervisorFlags(flags) {
  if (flags instanceof PawMap) {
    return {
      strategy: atomName(flags.get(atom("strategy"), atom("one_for_one")), "one_for_one"),
      intensity: flags.get(atom("intensity"), 1),
      period: flags.get(atom("period"), 5),
    };
  }
  if (flags instanceof Tuple) {
    return {
      strategy: atomName(flags.items[0], "one_for_one"),
      intensity: flags.items[1] === undefined ? 1 : flags.items[1],
      period: flags.items[2] === undefined ? 5 : flags.items[2],
    };
  }
  return { strategy: "one_for_one", intensity: 1, period: 5 };
}
export function* supervisorLoop(vm, proc, moduleName, initArg) {
  proc.trapExit = true;
  let flags;
  let childSpecs;
  try {
    const initResult = yield* callCallback(vm, proc, moduleName, "init", [initArg]);
    if (isAtom(initResult, "ignore")) {
      proc.meta.initDone = true;
      proc.meta.initResult = atom("ignore");
      return atom("ignore");
    }
    if (!(initResult instanceof Tuple) || !isAtom(initResult.items[0], "ok")) {
      throw new PawError("bad_supervisor_init", formatTerm(initResult));
    }
    const payload = initResult.items[1];
    if (!(payload instanceof Tuple) || payload.items.length !== 2) {
      throw new PawError("bad_supervisor_init", formatTerm(payload));
    }
    flags = parseSupervisorFlags(payload.items[0]);
    childSpecs = Array.isArray(payload.items[1]) ? payload.items[1] : [];
  } catch (error) {
    proc.meta.initDone = true;
    proc.meta.initResult = tuple(atom("error"), errorTermOf(error));
    throw error;
  }
  proc.meta.flags = flags;
  proc.meta.children = new Map();
  proc.meta.childOrder = [];
  proc.meta.restartHistory = [];
  proc.meta.terminating = new Set();
  proc.meta.terminatingPids = new Set();
  for (const rawSpec of childSpecs) {
    const spec = parseChildSpec(rawSpec);
    const child = {
      id: spec.id,
      spec,
      pid: null,
      alive: false,
      restarts: 0,
    };
    proc.meta.children.set(formatTerm(spec.id), child);
    proc.meta.childOrder.push(formatTerm(spec.id));
    if (flags.strategy !== "simple_one_for_one") {
      yield* startChild(vm, proc, child, []);
    }
  }
  proc.meta.initDone = true;
  proc.meta.initResult = tuple(atom("ok"), proc.pid);
  for (;;) {
    const received = yield* receiveAny(null);
    const message = received.message;
    if (message instanceof Tuple && isAtom(message.items[0], "EXIT")) {
      const childPid = message.items[1];
      const reason = message.items[2];
      const outcome = yield* handleChildExit(vm, proc, childPid, reason);
      if (outcome && outcome.shutdown) {
        yield* terminateAllChildren(vm, proc);
        throw new PawExit(atom("shutdown"));
      }
      continue;
    }
    if (message instanceof Tuple && isAtom(message.items[0], "$supervisor_stop")) {
      yield* terminateAllChildren(vm, proc);
      return atom("normal");
    }
    if (message instanceof Tuple && isAtom(message.items[0], "$start_child")) {
      const from = message.items[1];
      const specOrArgs = message.items[2];
      const result = yield* supervisorStartChildMessage(vm, proc, specOrArgs);
      replyTo(vm, from, result);
      continue;
    }
    if (message instanceof Tuple && isAtom(message.items[0], "$terminate_child")) {
      const from = message.items[1];
      const childId = message.items[2];
      const key = formatTerm(childId);
      const child = proc.meta.children.get(key);
      if (!child) {
        replyTo(vm, from, tuple(atom("error"), atom("not_found")));
      } else {
        if (child.alive && child.pid) {
          proc.meta.terminating.add(key);
          proc.meta.terminatingPids.add(child.pid.id);
          vm.scheduler.kill(child.pid, atom("shutdown"));
          child.alive = false;
        }
        replyTo(vm, from, atom("ok"));
      }
      continue;
    }
    if (message instanceof Tuple && isAtom(message.items[0], "$restart_child")) {
      const from = message.items[1];
      const childId = message.items[2];
      const key = formatTerm(childId);
      const child = proc.meta.children.get(key);
      if (!child) {
        replyTo(vm, from, tuple(atom("error"), atom("not_found")));
      } else if (child.alive && child.pid && vm.scheduler.isAlive(child.pid)) {
        replyTo(vm, from, tuple(atom("error"), atom("running")));
      } else {
        child.restarts += 1;
        const result = yield* startChild(vm, proc, child, child.extraArgs || []);
        replyTo(vm, from, result);
      }
      continue;
    }
    if (message instanceof Tuple && isAtom(message.items[0], "$delete_child")) {
      const from = message.items[1];
      const childId = message.items[2];
      const key = formatTerm(childId);
      const child = proc.meta.children.get(key);
      if (!child) {
        replyTo(vm, from, tuple(atom("error"), atom("not_found")));
      } else if (child.alive && child.pid && vm.scheduler.isAlive(child.pid)) {
        replyTo(vm, from, tuple(atom("error"), atom("running")));
      } else {
        proc.meta.children.delete(key);
        proc.meta.childOrder = proc.meta.childOrder.filter((item) => item !== key);
        replyTo(vm, from, atom("ok"));
      }
      continue;
    }
  }
}
function* startChild(vm, supervisorProc, child, extraArgs) {
  const start = child.spec.start;
  if (!(start instanceof Tuple) || start.items.length !== 3) {
    throw new PawError("bad_child_start", formatTerm(start));
  }
  const moduleName = atomName(start.items[0]);
  const functionName = atomName(start.items[1]);
  const baseArgs = Array.isArray(start.items[2]) ? start.items[2] : [];
  const args = baseArgs.concat(extraArgs);
  const ctx = vm.evaluator.makeContext(supervisorProc, vm.moduleContext(moduleName), true);
  let result;
  try {
    result = yield* vm.evaluator.callRemote(moduleName, functionName, args, ctx);
  } catch (error) {
    child.alive = false;
    child.lastError = errorTermOf(error);
    return tuple(atom("error"), child.lastError);
  }
  if (result instanceof Tuple && isAtom(result.items[0], "ok")) {
    child.pid = result.items[1];
    child.alive = true;
    if (child.pid && vm.scheduler.isAlive(child.pid)) {
      try {
        vm.scheduler.link(supervisorProc.pid, child.pid);
      } catch (error) {
        child.alive = false;
      }
    }
    return result;
  }
  if (isAtom(result, "ignore")) {
    child.alive = false;
    return atom("ignore");
  }
  child.alive = false;
  child.lastError = result;
  return result;
}
function shouldRestart(child, reason) {
  if (child.spec.restart === "permanent") return true;
  if (child.spec.restart === "temporary") return false;
  if (child.spec.restart === "transient") {
    if (isAtom(reason, "normal")) return false;
    if (isAtom(reason, "shutdown")) return false;
    if (reason instanceof Tuple && isAtom(reason.items[0], "shutdown")) return false;
    return true;
  }
  return false;
}
function findChildByPid(proc, pid) {
  for (const child of proc.meta.children.values()) {
    if (child.pid && pid && child.pid.id === pid.id) {
      return child;
    }
  }
  return null;
}
function* handleChildExit(vm, proc, childPid, reason) {
  const child = findChildByPid(proc, childPid);
  if (!child) {
    if (childPid) proc.meta.terminatingPids.delete(childPid.id);
    return null;
  }
  child.alive = false;
  const key = formatTerm(child.id);
  if (childPid && proc.meta.terminatingPids.has(childPid.id)) {
    proc.meta.terminatingPids.delete(childPid.id);
    proc.meta.terminating.delete(key);
    return null;
  }
  if (!shouldRestart(child, reason)) {
    return null;
  }
  const now = vm.scheduler.now;
  proc.meta.restartHistory = proc.meta.restartHistory.filter(
    (time) => now - time <= proc.meta.flags.period * 1000,
  );
  proc.meta.restartHistory.push(now);
  if (proc.meta.restartHistory.length > proc.meta.flags.intensity) {
    return { shutdown: true };
  }
  const strategy = proc.meta.flags.strategy;
  if (strategy === "one_for_one" || strategy === "simple_one_for_one") {
    child.restarts += 1;
    yield* startChild(vm, proc, child, child.extraArgs || []);
    return null;
  }
  if (strategy === "one_for_all") {
    for (const other of proc.meta.children.values()) {
      if (other !== child && other.alive && other.pid) {
        proc.meta.terminating.add(formatTerm(other.id));
        proc.meta.terminatingPids.add(other.pid.id);
        vm.scheduler.kill(other.pid, atom("shutdown"));
        other.alive = false;
      }
    }
    for (const key2 of proc.meta.childOrder) {
      const entry = proc.meta.children.get(key2);
      entry.restarts += 1;
      yield* startChild(vm, proc, entry, entry.extraArgs || []);
    }
    return null;
  }
  if (strategy === "rest_for_one") {
    const index = proc.meta.childOrder.indexOf(key);
    const affected = proc.meta.childOrder.slice(index);
    for (const affectedKey of affected.slice(1)) {
      const other = proc.meta.children.get(affectedKey);
      if (other.alive && other.pid) {
        proc.meta.terminating.add(affectedKey);
        proc.meta.terminatingPids.add(other.pid.id);
        vm.scheduler.kill(other.pid, atom("shutdown"));
        other.alive = false;
      }
    }
    for (const affectedKey of affected) {
      const entry = proc.meta.children.get(affectedKey);
      entry.restarts += 1;
      yield* startChild(vm, proc, entry, entry.extraArgs || []);
    }
    return null;
  }
  child.restarts += 1;
  yield* startChild(vm, proc, child, child.extraArgs || []);
  return null;
}
export function* terminateAllChildren(vm, proc) {
  if (!proc.meta.children) {
    return atom("ok");
  }
  const keys = proc.meta.childOrder.slice().reverse();
  for (const key of keys) {
    const child = proc.meta.children.get(key);
    if (child && child.alive && child.pid) {
      proc.meta.terminating.add(key);
      proc.meta.terminatingPids.add(child.pid.id);
      vm.scheduler.kill(child.pid, atom("shutdown"));
      child.alive = false;
    }
  }
  return atom("ok");
}
function* supervisorStartChildMessage(vm, proc, specOrArgs) {
  if (proc.meta.flags.strategy === "simple_one_for_one") {
    const templateKey = proc.meta.childOrder[0];
    const template = proc.meta.children.get(templateKey);
    const extraArgs = Array.isArray(specOrArgs) ? specOrArgs : [specOrArgs];
    const child = {
      id: tuple(atom("simple"), vm.scheduler.makeRef()),
      spec: template.spec,
      pid: null,
      alive: false,
      restarts: 0,
      extraArgs,
    };
    const key = formatTerm(child.id);
    proc.meta.children.set(key, child);
    proc.meta.childOrder.push(key);
    const result = yield* startChild(vm, proc, child, extraArgs);
    return result;
  }
  const spec = parseChildSpec(specOrArgs);
  const child = { id: spec.id, spec, pid: null, alive: false, restarts: 0 };
  const key = formatTerm(spec.id);
  if (proc.meta.children.has(key)) {
    return tuple(atom("error"), atom("already_present"));
  }
  proc.meta.children.set(key, child);
  proc.meta.childOrder.push(key);
  return yield* startChild(vm, proc, child, []);
}
export function supervisorChildrenTerm(vm, supervisorProc) {
  if (!supervisorProc || !supervisorProc.meta.children) {
    return [];
  }
  const out = [];
  for (const key of supervisorProc.meta.childOrder) {
    const child = supervisorProc.meta.children.get(key);
    const alive = child.pid && vm.scheduler.isAlive(child.pid);
    out.push(
      tuple(
        child.id,
        alive ? child.pid : atom("undefined"),
        atom(child.spec.type),
        child.spec.modules || [],
      ),
    );
  }
  return out;
}
export function supervisorCountTerm(vm, supervisorProc) {
  const children = supervisorProc && supervisorProc.meta.children
    ? Array.from(supervisorProc.meta.children.values())
    : [];
  const active = children.filter(
    (child) => child.pid && vm.scheduler.isAlive(child.pid),
  ).length;
  const workers = children.filter((child) => child.spec.type === "worker").length;
  const supervisors = children.filter((child) => child.spec.type === "supervisor").length;
  return [
    tuple(atom("specs"), children.length),
    tuple(atom("active"), active),
    tuple(atom("supervisors"), supervisors),
    tuple(atom("workers"), workers),
  ];
}
