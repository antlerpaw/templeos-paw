import {
  Atom,
  PawError,
  PawExit,
  PawFunction,
  PawMap,
  PawThrow,
  Pid,
  Reference,
  Tuple,
  atom,
  boolAtom,
  compareTerms,
  exactEqual,
  flattenList,
  formatTerm,
  hashTerm,
  isBooleanAtom,
  listHead,
  listLength,
  listTail,
  listToArray,
  truthy,
  tuple,
  typeName,
} from "./values.mjs";
function needList(value) {
  if (typeof value === "string") {
    return Array.from(value).map((ch) => ch.codePointAt(0));
  }
  return listToArray(value);
}
function needString(value) {
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) return new TextDecoder().decode(value);
  if (Array.isArray(value)) {
    return value.map((item) => String.fromCodePoint(item)).join("");
  }
  if (value instanceof Atom) return value.name;
  throw new PawError("badarg", "expected string, got " + formatTerm(value));
}
function needAtomName(value) {
  if (value instanceof Atom) return value.name;
  throw new PawError("badarg", "expected atom, got " + formatTerm(value));
}
function needNumber(value) {
  if (typeof value !== "number") {
    throw new PawError("badarg", "expected number, got " + formatTerm(value));
  }
  return value;
}
function needInteger(value) {
  if (!Number.isInteger(value)) {
    throw new PawError("badarg", "expected integer, got " + formatTerm(value));
  }
  return value;
}
function needMap(value) {
  if (!(value instanceof PawMap)) {
    throw new PawError("badmap", formatTerm(value));
  }
  return value;
}
function needTuple(value) {
  if (!(value instanceof Tuple)) {
    throw new PawError("badarg", "expected tuple, got " + formatTerm(value));
  }
  return value;
}
export function serializeTerm(value) {
  if (value instanceof Atom) return { t: "atom", v: value.name };
  if (typeof value === "number") return { t: "number", v: value };
  if (typeof value === "string") return { t: "string", v: value };
  if (Array.isArray(value)) return { t: "list", v: value.map(serializeTerm) };
  if (value instanceof Tuple) return { t: "tuple", v: value.items.map(serializeTerm) };
  if (value instanceof PawMap) {
    return {
      t: "map",
      v: value.entries.map((pair) => [serializeTerm(pair[0]), serializeTerm(pair[1])]),
    };
  }
  if (value instanceof Pid) return { t: "pid", v: value.id };
  if (value instanceof Reference) return { t: "ref", v: value.id };
  if (value instanceof Uint8Array) return { t: "binary", v: Array.from(value) };
  throw new PawError("badarg", "cannot serialize " + formatTerm(value));
}
export function deserializeTerm(data) {
  switch (data.t) {
    case "atom":
      return atom(data.v);
    case "number":
    case "string":
      return data.v;
    case "list":
      return data.v.map(deserializeTerm);
    case "tuple":
      return new Tuple(data.v.map(deserializeTerm));
    case "map":
      return new PawMap(
        data.v.map((pair) => [deserializeTerm(pair[0]), deserializeTerm(pair[1])]),
      );
    case "pid":
      return new Pid(data.v);
    case "ref":
      return new Reference(data.v);
    case "binary":
      return new Uint8Array(data.v);
    default:
      throw new PawError("badarg", "bad serialized term");
  }
}
export function formatIo(format, args) {
  const text = needString(format);
  const values = Array.isArray(args) ? args : [];
  let index = 0;
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== "~") {
      out += text[i];
      continue;
    }
    i += 1;
    if (i >= text.length) {
      out += "~";
      break;
    }
    let width = "";
    while (i < text.length && /[0-9.\-]/.test(text[i])) {
      width += text[i];
      i += 1;
    }
    const code = text[i];
    if (code === "n") {
      out += "\n";
    } else if (code === "~") {
      out += "~";
    } else if (code === "p" || code === "w" || code === "P" || code === "W") {
      out += formatTerm(values[index]);
      index += 1;
    } else if (code === "s") {
      out += needString(values[index]);
      index += 1;
    } else if (code === "B" || code === "b" || code === "x" || code === "X") {
      const value = values[index];
      index += 1;
      if (code === "x" || code === "X") {
        out += Number(value).toString(16);
      } else {
        out += String(value);
      }
    } else if (code === "f" || code === "e" || code === "g") {
      const value = Number(values[index]);
      index += 1;
      const precision = width.includes(".") ? Number(width.split(".")[1]) : 6;
      out += value.toFixed(Number.isNaN(precision) ? 6 : precision);
    } else if (code === "c") {
      out += String.fromCodePoint(values[index]);
      index += 1;
    } else {
      out += "~" + code;
    }
  }
  return out;
}
export function createStdlib(vm) {
  const modules = new Map();
  const define = (moduleName, name, arity, fn) => {
    if (!modules.has(moduleName)) {
      modules.set(moduleName, new Map());
    }
    modules.get(moduleName).set(name + "/" + arity, fn);
  };
  const defineMany = (moduleName, table) => {
    for (const pair of Object.entries(table)) {
      const slash = pair[0].lastIndexOf("/");
      const name = pair[0].slice(0, slash);
      const arity = Number(pair[0].slice(slash + 1));
      define(moduleName, name, arity, pair[1]);
    }
  };
  function* applyFun(ctx, fun, args) {
    return yield* vm.evaluator.applyFunction(fun, args, ctx);
  }
  const erlang = {
    "self/0": (ctx) => ctx.proc.pid,
    "node/0": () => atom("nonode@nohost"),
    "node/1": () => atom("nonode@nohost"),
    "nodes/0": () => [],
    "make_ref/0": () => vm.scheduler.makeRef(),
    "spawn/1": (ctx, args) => vm.spawnFun(args[0], ctx),
    "spawn/3": (ctx, args) =>
      vm.spawnMfa(needAtomName(args[0]), needAtomName(args[1]), needList(args[2]), ctx),
    "spawn_link/1": (ctx, args) => {
      const pid = vm.spawnFun(args[0], ctx);
      vm.scheduler.link(ctx.proc.pid, pid);
      return pid;
    },
    "spawn_link/3": (ctx, args) => {
      const pid = vm.spawnMfa(needAtomName(args[0]), needAtomName(args[1]), needList(args[2]), ctx);
      vm.scheduler.link(ctx.proc.pid, pid);
      return pid;
    },
    "spawn_monitor/1": (ctx, args) => {
      const pid = vm.spawnFun(args[0], ctx);
      const ref = vm.scheduler.monitor(ctx.proc.pid, pid);
      return tuple(pid, ref);
    },
    "spawn_monitor/3": (ctx, args) => {
      const pid = vm.spawnMfa(needAtomName(args[0]), needAtomName(args[1]), needList(args[2]), ctx);
      const ref = vm.scheduler.monitor(ctx.proc.pid, pid);
      return tuple(pid, ref);
    },
    "send/2": (ctx, args) => vm.sendMessage(ctx.proc, args[0], args[1]),
    "register/2": (ctx, args) => vm.scheduler.register(args[0], args[1]),
    "unregister/1": (ctx, args) => vm.scheduler.unregister(args[0]),
    "whereis/1": (ctx, args) => {
      const process = vm.scheduler.whereis(needAtomName(args[0]));
      return process ? process.pid : atom("undefined");
    },
    "registered/0": () => vm.scheduler.registeredNames(),
    "link/1": (ctx, args) => vm.scheduler.link(ctx.proc.pid, args[0]),
    "unlink/1": (ctx, args) => vm.scheduler.unlink(ctx.proc.pid, args[0]),
    "monitor/2": (ctx, args) => {
      if (args[0] instanceof Atom && args[0].name === "process") {
        return vm.scheduler.monitor(ctx.proc.pid, args[1]);
      }
      throw new PawError("badarg", "only process monitors supported");
    },
    "demonitor/1": (ctx, args) => vm.scheduler.demonitor(args[0], false),
    "demonitor/2": (ctx, args) => {
      const options = needList(args[1]);
      const flush = options.some((item) => item instanceof Atom && item.name === "flush");
      return vm.scheduler.demonitor(args[0], flush);
    },
    "exit/1": (ctx, args) => {
      throw new PawExit(args[0]);
    },
    "exit/2": (ctx, args) => {
      const target = vm.scheduler.resolveTarget(args[0]);
      if (target && target.pid.id === ctx.proc.pid.id) {
        throw new PawExit(args[1]);
      }
      return vm.scheduler.kill(args[0], args[1]);
    },
    "throw/1": (ctx, args) => {
      throw new PawThrow(args[0]);
    },
    "error/1": (ctx, args) => {
      const error = new PawError(
        args[0] instanceof Atom ? args[0].name : "error",
        args[0] instanceof Atom ? "" : formatTerm(args[0]),
      );
      error.term = args[0];
      throw error;
    },
    "error/2": (ctx, args) => {
      const error = new PawError(
        args[0] instanceof Atom ? args[0].name : "error",
        formatTerm(args[1]),
      );
      error.term = args[0];
      throw error;
    },
    "process_flag/2": (ctx, args) => {
      const flag = needAtomName(args[0]);
      if (flag === "trap_exit") {
        const old = ctx.proc.trapExit;
        ctx.proc.trapExit = truthy(args[1]);
        return boolAtom(old);
      }
      if (flag === "priority") {
        const old = ctx.proc.priority;
        ctx.proc.priority = needAtomName(args[1]);
        return atom(old);
      }
      return atom("undefined");
    },
    "process_info/1": (ctx, args) => processInfo(args[0]),
    "process_info/2": (ctx, args) => {
      const info = processInfo(args[0]);
      if (info instanceof Atom) return info;
      const wanted = needAtomName(args[1]);
      for (const item of info) {
        if (item.items[0].name === wanted) return item;
      }
      return atom("undefined");
    },
    "processes/0": () => vm.scheduler.processList(),
    "is_process_alive/1": (ctx, args) => boolAtom(vm.scheduler.isAlive(args[0])),
    "group_leader/0": (ctx) => ctx.proc.groupLeader || ctx.proc.pid,
    "group_leader/2": (ctx, args) => {
      const target = vm.scheduler.get(args[1]);
      if (target) target.groupLeader = args[0];
      return atom("true");
    },
    "put/2": (ctx, args) => {
      const key = formatTerm(args[0]);
      const old = ctx.proc.dictionary.get(key);
      ctx.proc.dictionary.set(key, [args[0], args[1]]);
      return old ? old[1] : atom("undefined");
    },
    "get/0": (ctx) =>
      Array.from(ctx.proc.dictionary.values()).map((pair) => tuple(pair[0], pair[1])),
    "get/1": (ctx, args) => {
      const entry = ctx.proc.dictionary.get(formatTerm(args[0]));
      return entry ? entry[1] : atom("undefined");
    },
    "erase/0": (ctx) => {
      const old = Array.from(ctx.proc.dictionary.values()).map((pair) =>
        tuple(pair[0], pair[1]),
      );
      ctx.proc.dictionary.clear();
      return old;
    },
    "erase/1": (ctx, args) => {
      const key = formatTerm(args[0]);
      const entry = ctx.proc.dictionary.get(key);
      ctx.proc.dictionary.delete(key);
      return entry ? entry[1] : atom("undefined");
    },
    "get_keys/1": (ctx, args) => {
      const out = [];
      for (const pair of ctx.proc.dictionary.values()) {
        if (exactEqual(pair[1], args[0])) out.push(pair[0]);
      }
      return out;
    },
    "length/1": (ctx, args) => {
      if (typeof args[0] === "string") return Array.from(args[0]).length;
      return listLength(args[0]);
    },
    "hd/1": (ctx, args) => {
      if (typeof args[0] === "string" && args[0].length > 0) {
        return args[0].codePointAt(0);
      }
      return listHead(args[0]);
    },
    "tl/1": (ctx, args) => {
      if (typeof args[0] === "string" && args[0].length > 0) {
        return Array.from(args[0]).slice(1).join("");
      }
      return listTail(args[0]);
    },
    "tuple_size/1": (ctx, args) => needTuple(args[0]).items.length,
    "element/2": (ctx, args) => {
      const index = needInteger(args[0]);
      const value = needTuple(args[1]);
      if (index < 1 || index > value.items.length) {
        throw new PawError("badarg", "element index out of range");
      }
      return value.items[index - 1];
    },
    "setelement/3": (ctx, args) => {
      const index = needInteger(args[0]);
      const value = needTuple(args[1]);
      if (index < 1 || index > value.items.length) {
        throw new PawError("badarg", "setelement index out of range");
      }
      const items = value.items.slice();
      items[index - 1] = args[2];
      return new Tuple(items);
    },
    "append_element/2": (ctx, args) =>
      new Tuple(needTuple(args[0]).items.concat([args[1]])),
    "insert_element/3": (ctx, args) => {
      const index = needInteger(args[0]);
      const items = needTuple(args[1]).items.slice();
      items.splice(index - 1, 0, args[2]);
      return new Tuple(items);
    },
    "delete_element/2": (ctx, args) => {
      const index = needInteger(args[0]);
      const items = needTuple(args[1]).items.slice();
      items.splice(index - 1, 1);
      return new Tuple(items);
    },
    "map_size/1": (ctx, args) => needMap(args[0]).size,
    "byte_size/1": (ctx, args) => {
      if (args[0] instanceof Uint8Array) return args[0].length;
      if (typeof args[0] === "string") return new TextEncoder().encode(args[0]).length;
      throw new PawError("badarg", "byte_size expects binary");
    },
    "bit_size/1": (ctx, args) => erlang["byte_size/1"](ctx, args) * 8,
    "abs/1": (ctx, args) => Math.abs(needNumber(args[0])),
    "float/1": (ctx, args) => Number(needNumber(args[0])),
    "trunc/1": (ctx, args) => Math.trunc(needNumber(args[0])),
    "round/1": (ctx, args) => Math.round(needNumber(args[0])),
    "ceil/1": (ctx, args) => Math.ceil(needNumber(args[0])),
    "floor/1": (ctx, args) => Math.floor(needNumber(args[0])),
    "max/2": (ctx, args) => (compareTerms(args[0], args[1]) >= 0 ? args[0] : args[1]),
    "min/2": (ctx, args) => (compareTerms(args[0], args[1]) <= 0 ? args[0] : args[1]),
    "is_atom/1": (ctx, args) => boolAtom(args[0] instanceof Atom),
    "is_binary/1": (ctx, args) => boolAtom(args[0] instanceof Uint8Array),
    "is_bitstring/1": (ctx, args) => boolAtom(args[0] instanceof Uint8Array),
    "is_boolean/1": (ctx, args) => boolAtom(isBooleanAtom(args[0])),
    "is_float/1": (ctx, args) =>
      boolAtom(typeof args[0] === "number" && !Number.isInteger(args[0])),
    "is_function/1": (ctx, args) => boolAtom(args[0] instanceof PawFunction),
    "is_function/2": (ctx, args) =>
      boolAtom(args[0] instanceof PawFunction && args[0].arity === args[1]),
    "is_integer/1": (ctx, args) => boolAtom(Number.isInteger(args[0])),
    "is_integer/3": (ctx, args) =>
      boolAtom(
        Number.isInteger(args[0]) && args[0] >= args[1] && args[0] <= args[2],
      ),
    "is_list/1": (ctx, args) => boolAtom(Array.isArray(args[0]) || typeof args[0] === "string"),
    "is_map/1": (ctx, args) => boolAtom(args[0] instanceof PawMap),
    "is_map_key/2": (ctx, args) => boolAtom(needMap(args[1]).has(args[0])),
    "is_number/1": (ctx, args) => boolAtom(typeof args[0] === "number"),
    "is_pid/1": (ctx, args) => boolAtom(args[0] instanceof Pid),
    "is_port/1": () => atom("false"),
    "is_record/2": (ctx, args) => {
      const tag = needAtomName(args[1]);
      return boolAtom(
        args[0] instanceof Tuple &&
          args[0].items[0] instanceof Atom &&
          args[0].items[0].name === tag,
      );
    },
    "is_record/3": (ctx, args) => {
      const tag = needAtomName(args[1]);
      return boolAtom(
        args[0] instanceof Tuple &&
          args[0].items.length === args[2] &&
          args[0].items[0] instanceof Atom &&
          args[0].items[0].name === tag,
      );
    },
    "is_reference/1": (ctx, args) => boolAtom(args[0] instanceof Reference),
    "is_tuple/1": (ctx, args) => boolAtom(args[0] instanceof Tuple),
    "atom_to_list/1": (ctx, args) => needAtomName(args[0]),
    "atom_to_binary/1": (ctx, args) => new TextEncoder().encode(needAtomName(args[0])),
    "atom_to_binary/2": (ctx, args) => new TextEncoder().encode(needAtomName(args[0])),
    "list_to_atom/1": (ctx, args) => atom(needString(args[0])),
    "binary_to_atom/1": (ctx, args) => atom(needString(args[0])),
    "binary_to_atom/2": (ctx, args) => atom(needString(args[0])),
    "list_to_binary/1": (ctx, args) => {
      const flat = flattenList(args[0]);
      const bytes = [];
      for (const item of flat) {
        if (item instanceof Uint8Array) bytes.push(...item);
        else if (typeof item === "string") bytes.push(...new TextEncoder().encode(item));
        else bytes.push(Number(item) & 255);
      }
      return new Uint8Array(bytes);
    },
    "binary_to_list/1": (ctx, args) => {
      if (args[0] instanceof Uint8Array) return Array.from(args[0]);
      return Array.from(needString(args[0])).map((ch) => ch.codePointAt(0));
    },
    "list_to_tuple/1": (ctx, args) => new Tuple(needList(args[0])),
    "tuple_to_list/1": (ctx, args) => needTuple(args[0]).items.slice(),
    "integer_to_list/1": (ctx, args) => String(needInteger(args[0])),
    "integer_to_list/2": (ctx, args) =>
      needInteger(args[0]).toString(needInteger(args[1])).toUpperCase(),
    "integer_to_binary/1": (ctx, args) =>
      new TextEncoder().encode(String(needInteger(args[0]))),
    "integer_to_binary/2": (ctx, args) =>
      new TextEncoder().encode(
        needInteger(args[0]).toString(needInteger(args[1])).toUpperCase(),
      ),
    "list_to_integer/1": (ctx, args) => {
      const value = parseInt(needString(args[0]), 10);
      if (Number.isNaN(value)) throw new PawError("badarg", "not an integer");
      return value;
    },
    "list_to_integer/2": (ctx, args) => {
      const value = parseInt(needString(args[0]), needInteger(args[1]));
      if (Number.isNaN(value)) throw new PawError("badarg", "not an integer");
      return value;
    },
    "binary_to_integer/1": (ctx, args) => erlang["list_to_integer/1"](ctx, args),
    "binary_to_integer/2": (ctx, args) => erlang["list_to_integer/2"](ctx, args),
    "float_to_list/1": (ctx, args) => String(needNumber(args[0])),
    "float_to_list/2": (ctx, args) => {
      const options = needList(args[1]);
      for (const option of options) {
        if (option instanceof Tuple && option.items[0].name === "decimals") {
          return needNumber(args[0]).toFixed(option.items[1]);
        }
      }
      return String(needNumber(args[0]));
    },
    "float_to_binary/1": (ctx, args) => new TextEncoder().encode(String(needNumber(args[0]))),
    "float_to_binary/2": (ctx, args) =>
      new TextEncoder().encode(erlang["float_to_list/2"](ctx, args)),
    "list_to_float/1": (ctx, args) => {
      const value = Number(needString(args[0]));
      if (Number.isNaN(value)) throw new PawError("badarg", "not a float");
      return value;
    },
    "binary_to_float/1": (ctx, args) => erlang["list_to_float/1"](ctx, args),
    "term_to_binary/1": (ctx, args) =>
      new TextEncoder().encode("PAW1:" + JSON.stringify(serializeTerm(args[0]))),
    "term_to_binary/2": (ctx, args) => erlang["term_to_binary/1"](ctx, args),
    "binary_to_term/1": (ctx, args) => {
      const text = needString(args[0]);
      if (!text.startsWith("PAW1:")) throw new PawError("badarg", "bad external term");
      return deserializeTerm(JSON.parse(text.slice(5)));
    },
    "binary_to_term/2": (ctx, args) => erlang["binary_to_term/1"](ctx, args),
    "phash2/1": (ctx, args) => hashTerm(args[0]),
    "phash2/2": (ctx, args) => hashTerm(args[0], needInteger(args[1])),
    "apply/2": function* (ctx, args) {
      return yield* applyFun(ctx, args[0], needList(args[1]));
    },
    "apply/3": function* (ctx, args) {
      return yield* vm.evaluator.callRemote(
        needAtomName(args[0]),
        needAtomName(args[1]),
        needList(args[2]),
        ctx,
      );
    },
    "function_exported/3": (ctx, args) =>
      boolAtom(
        vm.isExported(needAtomName(args[0]), needAtomName(args[1]), needInteger(args[2])),
      ),
    "module_loaded/1": (ctx, args) => boolAtom(vm.hasModule(needAtomName(args[0]))),
    "monotonic_time/0": () => vm.scheduler.now,
    "monotonic_time/1": (ctx, args) => convertTime(vm.scheduler.now, args[0]),
    "system_time/0": () => vm.scheduler.now,
    "system_time/1": (ctx, args) => convertTime(vm.scheduler.now, args[0]),
    "time/0": () => {
      const totalSeconds = Math.floor(vm.scheduler.now / 1000);
      const hours = Math.floor(totalSeconds / 3600) % 24;
      const minutes = Math.floor(totalSeconds / 60) % 60;
      const seconds = totalSeconds % 60;
      return tuple(hours, minutes, seconds);
    },
    "date/0": () => tuple(2026, 12, 27),
    "localtime/0": () => tuple(erlang["date/0"](null, []), erlang["time/0"](null, [])),
    "timestamp/0": () => {
      const ms = vm.scheduler.now;
      return tuple(Math.floor(ms / 1000000000), Math.floor(ms / 1000) % 1000000, (ms % 1000) * 1000);
    },
    "display/1": (ctx, args) => {
      vm.writeOutput(formatTerm(args[0]) + "\n");
      return atom("true");
    },
    "halt/0": () => {
      throw new PawExit(atom("halt"));
    },
    "halt/1": (ctx, args) => {
      throw new PawExit(tuple(atom("halt"), args[0]));
    },
    "binary_part/3": (ctx, args) => {
      const bytes =
        args[0] instanceof Uint8Array ? args[0] : new TextEncoder().encode(needString(args[0]));
      const start = needInteger(args[1]);
      const length = needInteger(args[2]);
      return bytes.slice(start, start + length);
    },
    "binary_part/2": (ctx, args) => {
      const range = needTuple(args[1]);
      return erlang["binary_part/3"](ctx, [args[0], range.items[0], range.items[1]]);
    },
    "iolist_to_binary/1": (ctx, args) => erlang["list_to_binary/1"](ctx, args),
    "iolist_size/1": (ctx, args) => erlang["list_to_binary/1"](ctx, args).length,
    "unique_integer/0": () => vm.nextUniqueInteger(),
    "unique_integer/1": () => vm.nextUniqueInteger(),
    "memory/0": () => [
      tuple(atom("total"), 1024 * 1024),
      tuple(atom("processes"), vm.scheduler.processList().length * 4096),
      tuple(atom("atom"), 8192),
    ],
    "system_info/1": (ctx, args) => {
      const key = needAtomName(args[0]);
      if (key === "process_count") return vm.scheduler.processList().length;
      if (key === "otp_release") return "PawOTP 1.0";
      if (key === "version") return "PawErlang 1.0";
      if (key === "schedulers") return 1;
      return atom("undefined");
    },
    "statistics/1": (ctx, args) => {
      const key = needAtomName(args[0]);
      if (key === "runtime") return tuple(vm.scheduler.now, 0);
      if (key === "reductions") return tuple(vm.scheduler.totalReductions, 0);
      return tuple(0, 0);
    },
    "garbage_collect/0": () => atom("true"),
    "garbage_collect/1": () => atom("true"),
    "yield/0": function* () {
      yield { type: "yield" };
      return atom("true");
    },
  };
  function processInfo(target) {
    const process = vm.scheduler.get(target);
    if (!process || !process.isAlive()) {
      return atom("undefined");
    }
    return [
      tuple(atom("message_queue_len"), process.mailbox.length),
      tuple(atom("links"), process.links.size ? Array.from(process.links).map((id) => new Pid(id)) : []),
      tuple(atom("registered_name"), process.registeredName ? atom(process.registeredName) : []),
      tuple(atom("trap_exit"), boolAtom(process.trapExit)),
      tuple(atom("status"), atom(process.state === "ready" ? "running" : "waiting")),
      tuple(atom("reductions"), process.reductions),
      tuple(atom("current_function"), process.currentFunction || atom("undefined")),
      tuple(atom("dictionary"), []),
    ];
  }
  function convertTime(milliseconds, unit) {
    const name = unit instanceof Atom ? unit.name : String(unit);
    if (name === "second") return Math.floor(milliseconds / 1000);
    if (name === "millisecond") return milliseconds;
    if (name === "microsecond") return milliseconds * 1000;
    if (name === "nanosecond") return milliseconds * 1000000;
    if (name === "native") return milliseconds;
    return milliseconds;
  }
  defineMany("erlang", erlang);
  const lists = {
    "map/2": function* (ctx, args) {
      const out = [];
      for (const item of needList(args[1])) {
        out.push(yield* applyFun(ctx, args[0], [item]));
      }
      return out;
    },
    "filter/2": function* (ctx, args) {
      const out = [];
      for (const item of needList(args[1])) {
        const keep = yield* applyFun(ctx, args[0], [item]);
        if (truthy(keep)) out.push(item);
      }
      return out;
    },
    "foldl/3": function* (ctx, args) {
      let acc = args[1];
      for (const item of needList(args[2])) {
        acc = yield* applyFun(ctx, args[0], [item, acc]);
      }
      return acc;
    },
    "foldr/3": function* (ctx, args) {
      let acc = args[1];
      const items = needList(args[2]).slice().reverse();
      for (const item of items) {
        acc = yield* applyFun(ctx, args[0], [item, acc]);
      }
      return acc;
    },
    "foreach/2": function* (ctx, args) {
      for (const item of needList(args[1])) {
        yield* applyFun(ctx, args[0], [item]);
      }
      return atom("ok");
    },
    "flatmap/2": function* (ctx, args) {
      const out = [];
      for (const item of needList(args[1])) {
        const mapped = yield* applyFun(ctx, args[0], [item]);
        out.push(...needList(mapped));
      }
      return out;
    },
    "filtermap/2": function* (ctx, args) {
      const out = [];
      for (const item of needList(args[1])) {
        const result = yield* applyFun(ctx, args[0], [item]);
        if (result instanceof Tuple && result.items[0].name === "true") {
          out.push(result.items[1]);
        } else if (truthy(result)) {
          out.push(item);
        }
      }
      return out;
    },
    "all/2": function* (ctx, args) {
      for (const item of needList(args[1])) {
        const result = yield* applyFun(ctx, args[0], [item]);
        if (!truthy(result)) return atom("false");
      }
      return atom("true");
    },
    "any/2": function* (ctx, args) {
      for (const item of needList(args[1])) {
        const result = yield* applyFun(ctx, args[0], [item]);
        if (truthy(result)) return atom("true");
      }
      return atom("false");
    },
    "partition/2": function* (ctx, args) {
      const yes = [];
      const no = [];
      for (const item of needList(args[1])) {
        const result = yield* applyFun(ctx, args[0], [item]);
        if (truthy(result)) yes.push(item);
        else no.push(item);
      }
      return tuple(yes, no);
    },
    "takewhile/2": function* (ctx, args) {
      const out = [];
      for (const item of needList(args[1])) {
        const result = yield* applyFun(ctx, args[0], [item]);
        if (!truthy(result)) break;
        out.push(item);
      }
      return out;
    },
    "dropwhile/2": function* (ctx, args) {
      const items = needList(args[1]);
      let index = 0;
      while (index < items.length) {
        const result = yield* applyFun(ctx, args[0], [items[index]]);
        if (!truthy(result)) break;
        index += 1;
      }
      return items.slice(index);
    },
    "search/2": function* (ctx, args) {
      for (const item of needList(args[1])) {
        const result = yield* applyFun(ctx, args[0], [item]);
        if (truthy(result)) return tuple(atom("value"), item);
      }
      return atom("false");
    },
    "sort/1": (ctx, args) => needList(args[0]).slice().sort(compareTerms),
    "sort/2": function* (ctx, args) {
      const items = needList(args[1]).slice();
      for (let i = 1; i < items.length; i += 1) {
        let j = i;
        while (j > 0) {
          const before = yield* applyFun(ctx, args[0], [items[j - 1], items[j]]);
          if (truthy(before)) break;
          const tmp = items[j - 1];
          items[j - 1] = items[j];
          items[j] = tmp;
          j -= 1;
        }
      }
      return items;
    },
    "usort/1": (ctx, args) => {
      const sorted = needList(args[0]).slice().sort(compareTerms);
      return sorted.filter(
        (item, index) => index === 0 || !exactEqual(item, sorted[index - 1]),
      );
    },
    "uniq/1": (ctx, args) => {
      const out = [];
      for (const item of needList(args[0])) {
        if (!out.some((seen) => exactEqual(seen, item))) out.push(item);
      }
      return out;
    },
    "reverse/1": (ctx, args) => needList(args[0]).slice().reverse(),
    "reverse/2": (ctx, args) => needList(args[0]).slice().reverse().concat(needList(args[1])),
    "member/2": (ctx, args) =>
      boolAtom(needList(args[1]).some((item) => exactEqual(item, args[0]))),
    "nth/2": (ctx, args) => {
      const items = needList(args[1]);
      const index = needInteger(args[0]);
      if (index < 1 || index > items.length) throw new PawError("badarg", "nth out of range");
      return items[index - 1];
    },
    "nthtail/2": (ctx, args) => needList(args[1]).slice(needInteger(args[0])),
    "sublist/2": (ctx, args) => needList(args[0]).slice(0, needInteger(args[1])),
    "sublist/3": (ctx, args) => {
      const start = needInteger(args[1]) - 1;
      return needList(args[0]).slice(start, start + needInteger(args[2]));
    },
    "flatten/1": (ctx, args) => flattenList(args[0]),
    "flatten/2": (ctx, args) => flattenList(args[0]).concat(needList(args[1])),
    "zip/2": (ctx, args) => {
      const left = needList(args[0]);
      const right = needList(args[1]);
      const out = [];
      for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
        out.push(tuple(left[i], right[i]));
      }
      return out;
    },
    "unzip/1": (ctx, args) => {
      const left = [];
      const right = [];
      for (const item of needList(args[0])) {
        const pair = needTuple(item);
        left.push(pair.items[0]);
        right.push(pair.items[1]);
      }
      return tuple(left, right);
    },
    "seq/2": (ctx, args) => {
      const out = [];
      for (let i = needInteger(args[0]); i <= needInteger(args[1]); i += 1) out.push(i);
      return out;
    },
    "seq/3": (ctx, args) => {
      const out = [];
      const step = needInteger(args[2]);
      if (step === 0) throw new PawError("badarg", "seq step 0");
      if (step > 0) {
        for (let i = args[0]; i <= args[1]; i += step) out.push(i);
      } else {
        for (let i = args[0]; i >= args[1]; i += step) out.push(i);
      }
      return out;
    },
    "sum/1": (ctx, args) => needList(args[0]).reduce((sum, item) => sum + needNumber(item), 0),
    "max/1": (ctx, args) => {
      const items = needList(args[0]);
      if (!items.length) throw new PawError("badarg", "max of empty");
      return items.reduce((best, item) => (compareTerms(item, best) > 0 ? item : best));
    },
    "min/1": (ctx, args) => {
      const items = needList(args[0]);
      if (!items.length) throw new PawError("badarg", "min of empty");
      return items.reduce((best, item) => (compareTerms(item, best) < 0 ? item : best));
    },
    "last/1": (ctx, args) => {
      const items = needList(args[0]);
      if (!items.length) throw new PawError("badarg", "last of empty");
      return items[items.length - 1];
    },
    "droplast/1": (ctx, args) => needList(args[0]).slice(0, -1),
    "split/2": (ctx, args) => {
      const items = needList(args[1]);
      const index = needInteger(args[0]);
      return tuple(items.slice(0, index), items.slice(index));
    },
    "join/2": (ctx, args) => {
      const items = needList(args[1]);
      const out = [];
      items.forEach((item, index) => {
        if (index > 0) out.push(args[0]);
        out.push(item);
      });
      return out;
    },
    "duplicate/2": (ctx, args) => Array.from({ length: needInteger(args[0]) }, () => args[1]),
    "delete/2": (ctx, args) => {
      const items = needList(args[1]).slice();
      const index = items.findIndex((item) => exactEqual(item, args[0]));
      if (index >= 0) items.splice(index, 1);
      return items;
    },
    "append/1": (ctx, args) => {
      const out = [];
      for (const item of needList(args[0])) out.push(...needList(item));
      return out;
    },
    "append/2": (ctx, args) => needList(args[0]).concat(needList(args[1])),
    "concat/1": (ctx, args) =>
      needList(args[0])
        .map((item) => (item instanceof Atom ? item.name : String(item)))
        .join(""),
    "enumerate/1": (ctx, args) => needList(args[0]).map((item, index) => tuple(index + 1, item)),
    "enumerate/2": (ctx, args) =>
      needList(args[1]).map((item, index) => tuple(args[0] + index, item)),
    "keyfind/3": (ctx, args) => {
      const position = needInteger(args[1]) - 1;
      for (const item of needList(args[2])) {
        if (item instanceof Tuple && exactEqual(item.items[position], args[0])) return item;
      }
      return atom("false");
    },
    "keymember/3": (ctx, args) => {
      const position = needInteger(args[1]) - 1;
      return boolAtom(
        needList(args[2]).some(
          (item) => item instanceof Tuple && exactEqual(item.items[position], args[0]),
        ),
      );
    },
    "keydelete/3": (ctx, args) => {
      const position = needInteger(args[1]) - 1;
      return needList(args[2]).filter(
        (item) => !(item instanceof Tuple && exactEqual(item.items[position], args[0])),
      );
    },
    "keyreplace/4": (ctx, args) => {
      const position = needInteger(args[1]) - 1;
      return needList(args[2]).map((item) =>
        item instanceof Tuple && exactEqual(item.items[position], args[0]) ? args[3] : item,
      );
    },
    "keystore/4": (ctx, args) => {
      const position = needInteger(args[1]) - 1;
      const items = needList(args[2]);
      const index = items.findIndex(
        (item) => item instanceof Tuple && exactEqual(item.items[position], args[0]),
      );
      if (index >= 0) {
        const copy = items.slice();
        copy[index] = args[3];
        return copy;
      }
      return items.concat([args[3]]);
    },
    "keysort/2": (ctx, args) => {
      const position = needInteger(args[0]) - 1;
      return needList(args[1])
        .slice()
        .sort((a, b) => compareTerms(a.items[position], b.items[position]));
    },
    "keytake/3": (ctx, args) => {
      const position = needInteger(args[1]) - 1;
      const items = needList(args[2]);
      const index = items.findIndex(
        (item) => item instanceof Tuple && exactEqual(item.items[position], args[0]),
      );
      if (index < 0) return atom("false");
      const rest = items.slice();
      const found = rest.splice(index, 1)[0];
      return tuple(atom("value"), found, rest);
    },
  };
  defineMany("lists", lists);
  const maps = {
    "new/0": () => new PawMap(),
    "get/2": (ctx, args) => {
      const map = needMap(args[1]);
      if (!map.has(args[0])) throw new PawError("badkey", formatTerm(args[0]));
      return map.get(args[0]);
    },
    "get/3": (ctx, args) => needMap(args[1]).get(args[0], args[2]),
    "put/3": (ctx, args) => needMap(args[2]).set(args[0], args[1]),
    "update/3": (ctx, args) => needMap(args[2]).update(args[0], args[1]),
    "remove/2": (ctx, args) => needMap(args[1]).remove(args[0]),
    "keys/1": (ctx, args) => needMap(args[0]).keys(),
    "values/1": (ctx, args) => needMap(args[0]).values(),
    "size/1": (ctx, args) => needMap(args[0]).size,
    "is_key/2": (ctx, args) => boolAtom(needMap(args[1]).has(args[0])),
    "find/2": (ctx, args) => {
      const map = needMap(args[1]);
      if (!map.has(args[0])) return atom("error");
      return tuple(atom("ok"), map.get(args[0]));
    },
    "from_list/1": (ctx, args) => {
      const map = new PawMap();
      for (const item of needList(args[0])) {
        const pair = needTuple(item);
        map.putInPlace(pair.items[0], pair.items[1]);
      }
      return map;
    },
    "to_list/1": (ctx, args) =>
      needMap(args[0]).entries.map((pair) => tuple(pair[0], pair[1])),
    "merge/2": (ctx, args) => {
      const result = new PawMap(needMap(args[0]).entries);
      for (const pair of needMap(args[1]).entries) {
        result.putInPlace(pair[0], pair[1]);
      }
      return result;
    },
    "map/2": function* (ctx, args) {
      const result = new PawMap();
      for (const pair of needMap(args[1]).entries) {
        const value = yield* applyFun(ctx, args[0], [pair[0], pair[1]]);
        result.putInPlace(pair[0], value);
      }
      return result;
    },
    "fold/3": function* (ctx, args) {
      let acc = args[1];
      for (const pair of needMap(args[2]).entries) {
        acc = yield* applyFun(ctx, args[0], [pair[0], pair[1], acc]);
      }
      return acc;
    },
    "filter/2": function* (ctx, args) {
      const result = new PawMap();
      for (const pair of needMap(args[1]).entries) {
        const keep = yield* applyFun(ctx, args[0], [pair[0], pair[1]]);
        if (truthy(keep)) result.putInPlace(pair[0], pair[1]);
      }
      return result;
    },
    "with/2": (ctx, args) => {
      const map = needMap(args[1]);
      const result = new PawMap();
      for (const key of needList(args[0])) {
        if (map.has(key)) result.putInPlace(key, map.get(key));
      }
      return result;
    },
    "without/2": (ctx, args) => {
      let result = needMap(args[1]);
      for (const key of needList(args[0])) {
        result = result.remove(key);
      }
      return result;
    },
    "take/2": (ctx, args) => {
      const map = needMap(args[1]);
      if (!map.has(args[0])) return atom("error");
      return tuple(map.get(args[0]), map.remove(args[0]));
    },
    "iterator/1": (ctx, args) => needMap(args[0]).entries.map((pair) => tuple(pair[0], pair[1])),
    "from_keys/2": (ctx, args) => {
      const map = new PawMap();
      for (const key of needList(args[0])) map.putInPlace(key, args[1]);
      return map;
    },
    "intersect/2": (ctx, args) => {
      const left = needMap(args[0]);
      const right = needMap(args[1]);
      const result = new PawMap();
      for (const pair of left.entries) {
        if (right.has(pair[0])) result.putInPlace(pair[0], pair[1]);
      }
      return result;
    },
    "intersect_with/3": function* (ctx, args) {
      const left = needMap(args[1]);
      const right = needMap(args[2]);
      const result = new PawMap();
      for (const pair of left.entries) {
        if (right.has(pair[0])) {
          const value = yield* applyFun(ctx, args[0], [pair[0], pair[1], right.get(pair[0])]);
          result.putInPlace(pair[0], value);
        }
      }
      return result;
    },
    "merge_with/3": function* (ctx, args) {
      const result = new PawMap(needMap(args[1]).entries);
      for (const pair of needMap(args[2]).entries) {
        if (result.has(pair[0])) {
          const value = yield* applyFun(ctx, args[0], [pair[0], result.get(pair[0]), pair[1]]);
          result.putInPlace(pair[0], value);
        } else {
          result.putInPlace(pair[0], pair[1]);
        }
      }
      return result;
    },
    "update_with/3": function* (ctx, args) {
      const map = needMap(args[2]);
      if (!map.has(args[0])) throw new PawError("badkey", formatTerm(args[0]));
      const value = yield* applyFun(ctx, args[1], [map.get(args[0])]);
      return map.set(args[0], value);
    },
    "update_with/4": function* (ctx, args) {
      const map = needMap(args[3]);
      if (!map.has(args[0])) return map.set(args[0], args[2]);
      const value = yield* applyFun(ctx, args[1], [map.get(args[0])]);
      return map.set(args[0], value);
    },
  };
  defineMany("maps", maps);
  const stringModule = {
    "length/1": (ctx, args) => Array.from(needString(args[0])).length,
    "uppercase/1": (ctx, args) => needString(args[0]).toUpperCase(),
    "lowercase/1": (ctx, args) => needString(args[0]).toLowerCase(),
    "titlecase/1": (ctx, args) => {
      const text = needString(args[0]);
      return text.replace(/\b\w/g, (ch) => ch.toUpperCase());
    },
    "trim/1": (ctx, args) => needString(args[0]).trim(),
    "trim/2": (ctx, args) => {
      const direction = needAtomName(args[1]);
      const text = needString(args[0]);
      if (direction === "leading") return text.replace(/^\s+/, "");
      if (direction === "trailing") return text.replace(/\s+$/, "");
      return text.trim();
    },
    "trim/3": (ctx, args) => {
      const chars = needString(args[2]);
      const direction = needAtomName(args[1]);
      let text = needString(args[0]);
      const inSet = (ch) => chars.includes(ch);
      if (direction !== "trailing") {
        while (text.length && inSet(text[0])) text = text.slice(1);
      }
      if (direction !== "leading") {
        while (text.length && inSet(text[text.length - 1])) text = text.slice(0, -1);
      }
      return text;
    },
    "split/2": (ctx, args) => needString(args[0]).split(needString(args[1])),
    "split/3": (ctx, args) => {
      const mode = needAtomName(args[2]);
      const text = needString(args[0]);
      const sep = needString(args[1]);
      if (mode === "all") return text.split(sep);
      const index = mode === "trailing" ? text.lastIndexOf(sep) : text.indexOf(sep);
      if (index < 0) return [text];
      return [text.slice(0, index), text.slice(index + sep.length)];
    },
    "join/2": (ctx, args) =>
      needList(args[0]).map((item) => needString(item)).join(needString(args[1])),
    "replace/3": (ctx, args) =>
      needString(args[0]).replace(needString(args[1]), needString(args[2])),
    "replace/4": (ctx, args) => {
      const mode = needAtomName(args[3]);
      if (mode === "all") {
        return needString(args[0]).split(needString(args[1])).join(needString(args[2]));
      }
      return needString(args[0]).replace(needString(args[1]), needString(args[2]));
    },
    "slice/2": (ctx, args) => Array.from(needString(args[0])).slice(needInteger(args[1])).join(""),
    "slice/3": (ctx, args) => {
      const start = needInteger(args[1]);
      return Array.from(needString(args[0])).slice(start, start + needInteger(args[2])).join("");
    },
    "find/2": (ctx, args) => {
      const text = needString(args[0]);
      const index = text.indexOf(needString(args[1]));
      if (index < 0) return atom("nomatch");
      return text.slice(index);
    },
    "find/3": (ctx, args) => {
      const text = needString(args[0]);
      const needle = needString(args[1]);
      const direction = needAtomName(args[2]);
      const index = direction === "trailing" ? text.lastIndexOf(needle) : text.indexOf(needle);
      if (index < 0) return atom("nomatch");
      return text.slice(index);
    },
    "prefix/2": (ctx, args) => {
      const text = needString(args[0]);
      const prefix = needString(args[1]);
      if (!text.startsWith(prefix)) return atom("nomatch");
      return text.slice(prefix.length);
    },
    "reverse/1": (ctx, args) => Array.from(needString(args[0])).reverse().join(""),
    "is_empty/1": (ctx, args) => boolAtom(needString(args[0]).length === 0),
    "lexemes/2": (ctx, args) => {
      const separators = needString(args[1]);
      const pattern = new RegExp("[" + separators.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "]+");
      return needString(args[0]).split(pattern).filter((part) => part.length > 0);
    },
    "equal/2": (ctx, args) => boolAtom(needString(args[0]) === needString(args[1])),
    "equal/4": (ctx, args) => {
      const left = needString(args[0]).slice(0, args[2]);
      const right = needString(args[1]).slice(0, args[2]);
      const ignore = args[3] instanceof Atom && args[3].name === "true";
      return boolAtom(ignore ? left.toLowerCase() === right.toLowerCase() : left === right);
    },
    "pad/2": (ctx, args) => needString(args[0]).padEnd(needInteger(args[1]), " "),
    "pad/3": (ctx, args) => {
      const direction = needAtomName(args[2]);
      const text = needString(args[0]);
      if (direction === "leading") return text.padStart(needInteger(args[1]), " ");
      return text.padEnd(needInteger(args[1]), " ");
    },
    "pad/4": (ctx, args) => {
      const direction = needAtomName(args[2]);
      const fill = needString(args[3]) || " ";
      const text = needString(args[0]);
      if (direction === "leading") return text.padStart(needInteger(args[1]), fill);
      return text.padEnd(needInteger(args[1]), fill);
    },
    "to_integer/1": (ctx, args) => {
      const text = needString(args[0]).trim();
      const match = text.match(/^[+-]?\d+/);
      if (!match) return tuple(atom("error"), atom("no_integer"));
      const rest = text.slice(match[0].length);
      return tuple(parseInt(match[0], 10), rest);
    },
    "to_float/1": (ctx, args) => {
      const text = needString(args[0]).trim();
      const match = text.match(/^[+-]?(\d+\.\d*|\d+)([eE][+-]?\d+)?/);
      if (!match) return tuple(atom("error"), atom("no_float"));
      return tuple(Number(match[0]), text.slice(match[0].length));
    },
    "chars/2": (ctx, args) => String.fromCodePoint(needInteger(args[0])).repeat(needInteger(args[1])),
    "copies/2": (ctx, args) => needString(args[0]).repeat(needInteger(args[1])),
    "words/1": (ctx, args) => needString(args[0]).split(/\s+/).filter(Boolean).length,
    "words/2": (ctx, args) =>
      needString(args[0]).split(needString(args[1])).filter(Boolean).length,
    "sub_string/2": (ctx, args) => needString(args[0]).slice(needInteger(args[1]) - 1),
    "sub_string/3": (ctx, args) =>
      needString(args[0]).slice(needInteger(args[1]) - 1, needInteger(args[2])),
    "chr/2": (ctx, args) => {
      const index = needString(args[0]).indexOf(String.fromCodePoint(needInteger(args[1])));
      return index + 1;
    },
    "rchr/2": (ctx, args) => {
      const index = needString(args[0]).lastIndexOf(String.fromCodePoint(needInteger(args[1])));
      return index + 1;
    },
    "str/2": (ctx, args) => needString(args[0]).indexOf(needString(args[1])) + 1,
    "rstr/2": (ctx, args) => needString(args[0]).lastIndexOf(needString(args[1])) + 1,
    "span/2": (ctx, args) => {
      const chars = needString(args[1]);
      let count = 0;
      for (const ch of needString(args[0])) {
        if (!chars.includes(ch)) break;
        count += 1;
      }
      return count;
    },
    "cspan/2": (ctx, args) => {
      const chars = needString(args[1]);
      let count = 0;
      for (const ch of needString(args[0])) {
        if (chars.includes(ch)) break;
        count += 1;
      }
      return count;
    },
    "next_grapheme/1": (ctx, args) => {
      const chars = Array.from(needString(args[0]));
      if (!chars.length) return [];
      return [chars[0].codePointAt(0), chars.slice(1).join("")];
    },
  };
  defineMany("string", stringModule);
  const mathModule = {};
  const mathFunctions = [
    "sin", "cos", "tan", "asin", "acos", "atan", "sinh", "cosh", "tanh",
    "exp", "log", "log2", "log10", "sqrt",
  ];
  for (const name of mathFunctions) {
    mathModule[name + "/1"] = (ctx, args) => Math[name](needNumber(args[0]));
  }
  mathModule["pi/0"] = () => Math.PI;
  mathModule["pow/2"] = (ctx, args) => Math.pow(needNumber(args[0]), needNumber(args[1]));
  mathModule["atan2/2"] = (ctx, args) => Math.atan2(needNumber(args[0]), needNumber(args[1]));
  mathModule["fmod/2"] = (ctx, args) => needNumber(args[0]) % needNumber(args[1]);
  mathModule["floor/1"] = (ctx, args) => Math.floor(needNumber(args[0]));
  mathModule["ceil/1"] = (ctx, args) => Math.ceil(needNumber(args[0]));
  defineMany("math", mathModule);
  defineMany("io", {
    "format/1": (ctx, args) => {
      vm.writeOutput(formatIo(args[0], []));
      return atom("ok");
    },
    "format/2": (ctx, args) => {
      const looksLikeDevice =
        args[0] instanceof Pid || (args[0] instanceof Atom && typeof args[1] === "string");
      if (looksLikeDevice && Array.isArray(args[1]) === false) {
        vm.writeOutput(formatIo(args[1], []));
      } else {
        vm.writeOutput(formatIo(args[0], args[1]));
      }
      return atom("ok");
    },
    "format/3": (ctx, args) => {
      vm.writeOutput(formatIo(args[1], args[2]));
      return atom("ok");
    },
    "nl/0": () => {
      vm.writeOutput("\n");
      return atom("ok");
    },
    "nl/1": () => {
      vm.writeOutput("\n");
      return atom("ok");
    },
    "put_chars/1": (ctx, args) => {
      vm.writeOutput(needString(args[0]));
      return atom("ok");
    },
    "put_chars/2": (ctx, args) => {
      vm.writeOutput(needString(args[1]));
      return atom("ok");
    },
    "write/1": (ctx, args) => {
      vm.writeOutput(formatTerm(args[0]));
      return atom("ok");
    },
    "get_line/1": () => atom("eof"),
    "get_line/2": () => atom("eof"),
  });
  defineMany("timer", {
    "sleep/1": function* (ctx, args) {
      const milliseconds = needInteger(args[0]);
      if (milliseconds > 0) {
        yield { type: "sleep", milliseconds };
      }
      return atom("ok");
    },
    "send_after/3": (ctx, args) => vm.sendAfter(needInteger(args[0]), args[1], args[2]),
    "send_after/2": (ctx, args) => vm.sendAfter(needInteger(args[0]), ctx.proc.pid, args[1]),
    "apply_after/4": (ctx, args) =>
      vm.applyAfter(needInteger(args[0]), needAtomName(args[1]), needAtomName(args[2]), needList(args[3])),
    "cancel/1": (ctx, args) => vm.cancelTimer(args[0]),
    "tc/3": function* (ctx, args) {
      const start = vm.scheduler.now;
      const result = yield* vm.evaluator.callRemote(
        needAtomName(args[0]),
        needAtomName(args[1]),
        needList(args[2]),
        ctx,
      );
      return tuple((vm.scheduler.now - start) * 1000, result);
    },
    "tc/1": function* (ctx, args) {
      const start = vm.scheduler.now;
      const result = yield* applyFun(ctx, args[0], []);
      return tuple((vm.scheduler.now - start) * 1000, result);
    },
    "tc/2": function* (ctx, args) {
      const start = vm.scheduler.now;
      const result = yield* applyFun(ctx, args[0], needList(args[1]));
      return tuple((vm.scheduler.now - start) * 1000, result);
    },
    "now_diff/2": () => 0,
  });
  defineMany("os", {
    "timestamp/0": (ctx, args) => erlang["timestamp/0"](ctx, args),
    "system_time/0": () => vm.scheduler.now,
    "system_time/1": (ctx, args) => convertTime(vm.scheduler.now, args[0]),
    "getenv/1": (ctx, args) => {
      const value = vm.environment[needString(args[0])];
      return value === undefined ? atom("false") : value;
    },
    "putenv/2": (ctx, args) => {
      vm.environment[needString(args[0])] = needString(args[1]);
      return atom("true");
    },
    "unsetenv/1": (ctx, args) => {
      delete vm.environment[needString(args[0])];
      return atom("true");
    },
    "cmd/1": () => "",
    "type/0": () => tuple(atom("unix"), atom("paw")),
    "version/0": () => tuple(1, 0, 0),
    "getpid/0": () => "1",
  });
  defineMany("rand", {
    "seed/1": (ctx, args) => {
      vm.seedRandom(args[0]);
      return atom("ok");
    },
    "seed/2": (ctx, args) => {
      vm.seedRandom(args[1]);
      return atom("ok");
    },
    "uniform/0": () => vm.nextRandom(),
    "uniform/1": (ctx, args) => 1 + Math.floor(vm.nextRandom() * needInteger(args[0])),
    "uniform_real/0": () => vm.nextRandom(),
  });
  defineMany("queue", queueModule());
  defineMany("sets", setsModule());
  defineMany("proplists", {
    "get_value/2": (ctx, args) => proplistValue(args[0], args[1], atom("undefined")),
    "get_value/3": (ctx, args) => proplistValue(args[0], args[1], args[2]),
    "lookup/2": (ctx, args) => {
      for (const item of needList(args[1])) {
        if (item instanceof Atom && exactEqual(item, args[0])) return tuple(item, atom("true"));
        if (item instanceof Tuple && exactEqual(item.items[0], args[0])) return item;
      }
      return atom("none");
    },
    "delete/2": (ctx, args) =>
      needList(args[1]).filter((item) => {
        if (item instanceof Atom) return !exactEqual(item, args[0]);
        if (item instanceof Tuple) return !exactEqual(item.items[0], args[0]);
        return true;
      }),
    "is_defined/2": (ctx, args) =>
      boolAtom(
        needList(args[1]).some((item) => {
          if (item instanceof Atom) return exactEqual(item, args[0]);
          if (item instanceof Tuple) return exactEqual(item.items[0], args[0]);
          return false;
        }),
      ),
    "get_keys/1": (ctx, args) => {
      const keys = [];
      for (const item of needList(args[0])) {
        const key = item instanceof Tuple ? item.items[0] : item;
        if (!keys.some((seen) => exactEqual(seen, key))) keys.push(key);
      }
      return keys;
    },
    "get_bool/2": (ctx, args) => {
      const value = proplistValue(args[0], args[1], atom("false"));
      return boolAtom(value instanceof Atom && value.name === "true");
    },
    "compact/1": (ctx, args) => needList(args[0]),
    "expand/1": (ctx, args) => needList(args[0]),
  });
  function proplistValue(key, list, fallback) {
    for (const item of needList(list)) {
      if (item instanceof Atom && exactEqual(item, key)) return atom("true");
      if (item instanceof Tuple && exactEqual(item.items[0], key)) return item.items[1];
    }
    return fallback;
  }
  function queueModule() {
    const itemsOf = (queue) => {
      const value = needTuple(queue);
      if (value.items[0].name !== "queue") throw new PawError("badarg", "not a queue");
      return needList(value.items[1]);
    };
    const make = (items) => tuple(atom("queue"), items);
    return {
      "new/0": () => make([]),
      "in/2": (ctx, args) => make(itemsOf(args[1]).concat([args[0]])),
      "in_r/2": (ctx, args) => make([args[0]].concat(itemsOf(args[1]))),
      "out/1": (ctx, args) => {
        const items = itemsOf(args[0]);
        if (!items.length) return tuple(atom("empty"), make([]));
        return tuple(tuple(atom("value"), items[0]), make(items.slice(1)));
      },
      "out_r/1": (ctx, args) => {
        const items = itemsOf(args[0]);
        if (!items.length) return tuple(atom("empty"), make([]));
        return tuple(tuple(atom("value"), items[items.length - 1]), make(items.slice(0, -1)));
      },
      "peek/1": (ctx, args) => {
        const items = itemsOf(args[0]);
        return items.length ? tuple(atom("value"), items[0]) : atom("empty");
      },
      "peek_r/1": (ctx, args) => {
        const items = itemsOf(args[0]);
        return items.length ? tuple(atom("value"), items[items.length - 1]) : atom("empty");
      },
      "len/1": (ctx, args) => itemsOf(args[0]).length,
      "is_empty/1": (ctx, args) => boolAtom(itemsOf(args[0]).length === 0),
      "is_queue/1": (ctx, args) =>
        boolAtom(
          args[0] instanceof Tuple &&
            args[0].items[0] instanceof Atom &&
            args[0].items[0].name === "queue",
        ),
      "to_list/1": (ctx, args) => itemsOf(args[0]).slice(),
      "from_list/1": (ctx, args) => make(needList(args[0])),
      "join/2": (ctx, args) => make(itemsOf(args[0]).concat(itemsOf(args[1]))),
      "reverse/1": (ctx, args) => make(itemsOf(args[0]).slice().reverse()),
      "filter/2": function* (ctx, args) {
        const out = [];
        for (const item of itemsOf(args[1])) {
          const keep = yield* applyFun(ctx, args[0], [item]);
          if (truthy(keep)) out.push(item);
        }
        return make(out);
      },
      "member/2": (ctx, args) =>
        boolAtom(itemsOf(args[1]).some((item) => exactEqual(item, args[0]))),
      "drop/1": (ctx, args) => make(itemsOf(args[0]).slice(1)),
      "drop_r/1": (ctx, args) => make(itemsOf(args[0]).slice(0, -1)),
      "get/1": (ctx, args) => {
        const items = itemsOf(args[0]);
        if (!items.length) throw new PawError("empty", "queue");
        return items[0];
      },
      "get_r/1": (ctx, args) => {
        const items = itemsOf(args[0]);
        if (!items.length) throw new PawError("empty", "queue");
        return items[items.length - 1];
      },
      "split/2": (ctx, args) => {
        const items = itemsOf(args[1]);
        const index = needInteger(args[0]);
        return tuple(make(items.slice(0, index)), make(items.slice(index)));
      },
    };
  }
  function setsModule() {
    const itemsOf = (set) => {
      const value = needTuple(set);
      if (value.items[0].name !== "set") throw new PawError("badarg", "not a set");
      return needList(value.items[1]);
    };
    const make = (items) => {
      const unique = [];
      for (const item of items) {
        if (!unique.some((seen) => exactEqual(seen, item))) unique.push(item);
      }
      return tuple(atom("set"), unique);
    };
    return {
      "new/0": () => make([]),
      "new/1": () => make([]),
      "add_element/2": (ctx, args) => make(itemsOf(args[1]).concat([args[0]])),
      "del_element/2": (ctx, args) =>
        make(itemsOf(args[1]).filter((item) => !exactEqual(item, args[0]))),
      "is_element/2": (ctx, args) =>
        boolAtom(itemsOf(args[1]).some((item) => exactEqual(item, args[0]))),
      "size/1": (ctx, args) => itemsOf(args[0]).length,
      "to_list/1": (ctx, args) => itemsOf(args[0]).slice(),
      "from_list/1": (ctx, args) => make(needList(args[0])),
      "from_list/2": (ctx, args) => make(needList(args[0])),
      "union/2": (ctx, args) => make(itemsOf(args[0]).concat(itemsOf(args[1]))),
      "intersection/2": (ctx, args) =>
        make(
          itemsOf(args[0]).filter((item) =>
            itemsOf(args[1]).some((other) => exactEqual(other, item)),
          ),
        ),
      "difference/2": (ctx, args) =>
        make(
          itemsOf(args[0]).filter(
            (item) => !itemsOf(args[1]).some((other) => exactEqual(other, item)),
          ),
        ),
      "is_subset/2": (ctx, args) =>
        boolAtom(
          itemsOf(args[0]).every((item) =>
            itemsOf(args[1]).some((other) => exactEqual(other, item)),
          ),
        ),
      "is_disjoint/2": (ctx, args) =>
        boolAtom(
          !itemsOf(args[0]).some((item) =>
            itemsOf(args[1]).some((other) => exactEqual(other, item)),
          ),
        ),
      "fold/3": function* (ctx, args) {
        let acc = args[1];
        for (const item of itemsOf(args[2])) {
          acc = yield* applyFun(ctx, args[0], [item, acc]);
        }
        return acc;
      },
      "map/2": function* (ctx, args) {
        const out = [];
        for (const item of itemsOf(args[1])) {
          out.push(yield* applyFun(ctx, args[0], [item]));
        }
        return make(out);
      },
      "filter/2": function* (ctx, args) {
        const out = [];
        for (const item of itemsOf(args[1])) {
          const keep = yield* applyFun(ctx, args[0], [item]);
          if (truthy(keep)) out.push(item);
        }
        return make(out);
      },
    };
  }
  defineMany("base64", {
    "encode/1": (ctx, args) => {
      const bytes =
        args[0] instanceof Uint8Array
          ? args[0]
          : new TextEncoder().encode(needString(args[0]));
      return Buffer.from(bytes).toString("base64");
    },
    "decode/1": (ctx, args) => new Uint8Array(Buffer.from(needString(args[0]), "base64")),
    "encode_to_string/1": (ctx, args) => {
      const bytes =
        args[0] instanceof Uint8Array
          ? args[0]
          : new TextEncoder().encode(needString(args[0]));
      return Buffer.from(bytes).toString("base64");
    },
    "decode_to_string/1": (ctx, args) =>
      Buffer.from(needString(args[0]), "base64").toString("utf8"),
  });
  defineMany("calendar", {
    "universal_time/0": (ctx, args) => tuple(erlang["date/0"](ctx, args), erlang["time/0"](ctx, args)),
    "local_time/0": (ctx, args) => tuple(erlang["date/0"](ctx, args), erlang["time/0"](ctx, args)),
    "date_to_gregorian_days/3": (ctx, args) => {
      const date = new Date(Date.UTC(args[0], args[1] - 1, args[2]));
      return Math.floor(date.getTime() / 86400000) + 719528;
    },
    "day_of_the_week/3": (ctx, args) => {
      const date = new Date(Date.UTC(args[0], args[1] - 1, args[2]));
      const day = date.getUTCDay();
      return day === 0 ? 7 : day;
    },
    "is_leap_year/1": (ctx, args) => {
      const year = needInteger(args[0]);
      return boolAtom(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0));
    },
    "last_day_of_the_month/2": (ctx, args) =>
      new Date(Date.UTC(args[0], args[1], 0)).getUTCDate(),
    "valid_date/3": (ctx, args) => {
      const date = new Date(Date.UTC(args[0], args[1] - 1, args[2]));
      return boolAtom(
        date.getUTCFullYear() === args[0] &&
          date.getUTCMonth() === args[1] - 1 &&
          date.getUTCDate() === args[2],
      );
    },
  });
  defineMany("code", {
    "which/1": (ctx, args) => (vm.hasModule(needAtomName(args[0])) ? "paw" : atom("non_existing")),
    "is_loaded/1": (ctx, args) =>
      vm.hasModule(needAtomName(args[0]))
        ? tuple(atom("file"), "paw")
        : atom("false"),
    "all_loaded/0": () => vm.moduleNames().map((name) => tuple(atom(name), "paw")),
    "purge/1": (ctx, args) => boolAtom(vm.purgeModule(needAtomName(args[0]))),
    "soft_purge/1": (ctx, args) => boolAtom(vm.softPurgeModule(needAtomName(args[0]))),
    "delete/1": (ctx, args) => boolAtom(vm.deleteModule(needAtomName(args[0]))),
    "load_file/1": (ctx, args) =>
      vm.hasModule(needAtomName(args[0]))
        ? tuple(atom("module"), args[0])
        : tuple(atom("error"), atom("nofile")),
    "ensure_loaded/1": (ctx, args) =>
      vm.hasModule(needAtomName(args[0]))
        ? tuple(atom("module"), args[0])
        : tuple(atom("error"), atom("nofile")),
    "module_status/1": (ctx, args) =>
      atom(vm.hasModule(needAtomName(args[0])) ? "loaded" : "not_loaded"),
    "get_object_code/1": () => atom("error"),
    "add_path/1": () => atom("true"),
    "add_patha/1": () => atom("true"),
    "add_pathz/1": () => atom("true"),
    "get_path/0": () => ["."],
  });
  defineMany("gen_server", {
    "call/2": function* (ctx, args) {
      return yield* vm.genServerCall(ctx, args[0], args[1], null);
    },
    "call/3": function* (ctx, args) {
      return yield* vm.genServerCall(ctx, args[0], args[1], args[2]);
    },
    "cast/2": (ctx, args) => vm.genServerCast(ctx, args[0], args[1]),
    "reply/2": (ctx, args) => vm.genServerReply(ctx, args[0], args[1]),
    "stop/1": function* (ctx, args) {
      return yield* vm.genServerStop(ctx, args[0], atom("normal"), null);
    },
    "stop/2": function* (ctx, args) {
      return yield* vm.genServerStop(ctx, args[0], args[1], null);
    },
    "stop/3": function* (ctx, args) {
      return yield* vm.genServerStop(ctx, args[0], args[1], args[2]);
    },
    "start_link/3": (ctx, args) =>
      vm.startGenServer(ctx, null, needAtomName(args[0]), args[1], args[2], true),
    "start_link/4": (ctx, args) =>
      vm.startGenServer(ctx, args[0], needAtomName(args[1]), args[2], args[3], true),
    "start/3": (ctx, args) =>
      vm.startGenServer(ctx, null, needAtomName(args[0]), args[1], args[2], false),
    "start/4": (ctx, args) =>
      vm.startGenServer(ctx, args[0], needAtomName(args[1]), args[2], args[3], false),
  });
  defineMany("supervisor", {
    "start_link/3": (ctx, args) => {
      if (args[0] instanceof Tuple) {
        return vm.startSupervisor(ctx, args[0], needAtomName(args[1]), args[2], []);
      }
      if (
        args[0] instanceof Atom &&
        args[1] instanceof Atom &&
        vm.hasModule(args[1].name) &&
        !vm.hasModule(args[0].name)
      ) {
        return vm.startSupervisor(ctx, args[0], args[1].name, args[2], []);
      }
      return vm.startSupervisor(ctx, null, needAtomName(args[0]), args[1], args[2]);
    },
    "start_link/2": (ctx, args) =>
      vm.startSupervisor(ctx, null, needAtomName(args[0]), args[1], []),
    "which_children/1": (ctx, args) => vm.supervisorChildren(args[0]),
    "count_children/1": (ctx, args) => vm.supervisorCount(args[0]),
    "terminate_child/2": function* (ctx, args) {
      return yield* vm.supervisorCall(ctx, args[0], "$terminate_child", args[1]);
    },
    "restart_child/2": function* (ctx, args) {
      return yield* vm.supervisorCall(ctx, args[0], "$restart_child", args[1]);
    },
    "delete_child/2": function* (ctx, args) {
      return yield* vm.supervisorCall(ctx, args[0], "$delete_child", args[1]);
    },
    "start_child/2": function* (ctx, args) {
      return yield* vm.supervisorCall(ctx, args[0], "$start_child", args[1]);
    },
    "start_link/4": (ctx, args) =>
      vm.startSupervisor(ctx, args[0], needAtomName(args[1]), args[2], args[3]),
  });
  defineMany("application", {
    "ensure_all_started/1": () => tuple(atom("ok"), []),
    "start/1": () => atom("ok"),
    "stop/1": () => atom("ok"),
    "get_env/2": (ctx, args) => {
      const value = vm.appEnv(needAtomName(args[0]), args[1]);
      return value === undefined ? atom("undefined") : tuple(atom("ok"), value);
    },
    "set_env/3": (ctx, args) => {
      vm.setAppEnv(needAtomName(args[0]), args[1], args[2]);
      return atom("ok");
    },
    "unset_env/2": (ctx, args) => {
      vm.setAppEnv(needAtomName(args[0]), args[1], undefined);
      return atom("ok");
    },
  });
  return modules;
}
export function stdlibModuleNames(modules) {
  return Array.from(modules.keys()).sort();
}
export function stdlibFunctions(modules, moduleName) {
  const table = modules.get(moduleName);
  if (!table) return [];
  return Array.from(table.keys()).sort();
}
export { needAtomName, needList, needMap, needNumber, needString, needTuple, typeName };
