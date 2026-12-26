const HELPERS = [
  "const __output = [];",
  "function __panic(message) { const e = new Error(message); e.isPanic = true; throw e; }",
  "function __deref(v) { if (v && typeof v === 'object' && v.__kind === 'ref') { return v.get ? v.get() : v.target; } return v; }",
  "function __display(v) {",
  "  v = __deref(v);",
  "  if (v === null || v === undefined) return '()';",
  "  if (typeof v === 'boolean') return v ? 'true' : 'false';",
  "  if (typeof v === 'number' || typeof v === 'string') return String(v);",
  "  if (Array.isArray(v)) return '[' + v.map(__display).join(', ') + ']';",
  "  if (v && v.__kind === 'enum') { if (v.__args.length === 0) return v.__variant; return v.__variant + '(' + v.__args.map(__display).join(', ') + ')'; }",
  "  if (v && v.__kind === 'struct') { const parts = []; for (const k of Object.keys(v)) { if (!k.startsWith('__')) parts.push(k + ': ' + __display(v[k])); } return v.__type + ' { ' + parts.join(', ') + ' }'; }",
  "  if (v && v.__kind === 'tuple') return '(' + v.items.map(__display).join(', ') + ')';",
  "  return String(v);",
  "}",
  "function __eq(a, b) {",
  "  a = __deref(a); b = __deref(b);",
  "  if (a === b) return true;",
  "  if (Array.isArray(a) && Array.isArray(b)) { return a.length === b.length && a.every(function (x, i) { return __eq(x, b[i]); }); }",
  "  if (a && b && typeof a === 'object' && typeof b === 'object') { const ka = Object.keys(a); const kb = Object.keys(b); return ka.length === kb.length && ka.every(function (k) { return __eq(a[k], b[k]); }); }",
  "  return false;",
  "}",
  "function __bin(op, l, r) {",
  "  l = __deref(l); r = __deref(r);",
  "  switch (op) {",
  "    case '+': return (typeof l === 'string' || typeof r === 'string') ? __display(l) + __display(r) : l + r;",
  "    case '-': return l - r;",
  "    case '*': return l * r;",
  "    case '/': if (r === 0) __panic('attempt to divide by zero'); return (Number.isInteger(l) && Number.isInteger(r)) ? Math.trunc(l / r) : l / r;",
  "    case '%': if (r === 0) __panic('attempt to calculate the remainder with a divisor of zero'); return l % r;",
  "    case '==': return __eq(l, r);",
  "    case '!=': return !__eq(l, r);",
  "    case '<': return l < r;",
  "    case '<=': return l <= r;",
  "    case '>': return l > r;",
  "    case '>=': return l >= r;",
  "    case '&&': return Boolean(l) && Boolean(r);",
  "    case '||': return Boolean(l) || Boolean(r);",
  "    case '&': return l & r;",
  "    case '|': return l | r;",
  "    case '^': return l ^ r;",
  "    case '<<': return l << r;",
  "    case '>>': return l >> r;",
  "    default: return __panic('unknown operator ' + op);",
  "  }",
  "}",
  "function __un(op, v) { v = __deref(v); if (op === '-') return -v; if (op === '!') return typeof v === 'boolean' ? !v : ~v; return v; }",
  "function __struct(typeName, fields) { const v = { __type: typeName, __kind: 'struct' }; for (const k of Object.keys(fields)) v[k] = fields[k]; return v; }",
  "function __enum(typeName, variant, args) { return { __type: typeName, __kind: 'enum', __variant: variant, __args: args || [] }; }",
  "function __field(obj, name) { const t = __deref(obj); if (t && Object.prototype.hasOwnProperty.call(t, name)) return t[name]; return __panic('no field ' + name + ' on ' + __display(t)); }",
  "function __index(obj, index) { const t = __deref(obj); if ((Array.isArray(t) || typeof t === 'string') && (index < 0 || index >= t.length)) __panic('index out of bounds: the len is ' + t.length + ' but the index is ' + index); return t[index]; }",
  "function __format(template, args) { let i = 0; return String(template).replace(/\\{\\}|\\{:\\?\\}/g, function () { const v = args[i]; i += 1; return __display(v); }); }",
  "function __builtin(name, args) {",
  "  switch (name) {",
  "    case 'println': case 'eprintln': { let text = args.map(function (a) { return __display(a); }).join(' '); if (args.length > 1 && typeof __deref(args[0]) === 'string' && String(__deref(args[0])).includes('{')) text = __format(__deref(args[0]), args.slice(1)); __output.push(text + '\\n'); return null; }",
  "    case 'print': { let text = args.map(function (a) { return __display(a); }).join(' '); if (args.length > 1 && typeof __deref(args[0]) === 'string' && String(__deref(args[0])).includes('{')) text = __format(__deref(args[0]), args.slice(1)); __output.push(text); return null; }",
  "    case 'format': return args.length === 0 ? '' : __format(__deref(args[0]), args.slice(1));",
  "    case 'panic': return __panic(args.length ? __display(args[0]) : 'explicit panic');",
  "    case 'todo': return __panic('not yet implemented');",
  "    case 'unreachable': return __panic('entered unreachable code');",
  "    case 'assert': if (__deref(args[0]) !== true) __panic(args[1] ? __display(args[1]) : 'assertion failed'); return null;",
  "    case 'assert_eq': if (!__eq(args[0], args[1])) __panic('assertion left == right failed: ' + __display(args[0]) + ' vs ' + __display(args[1])); return null;",
  "    case 'assert_ne': if (__eq(args[0], args[1])) __panic('assertion left != right failed'); return null;",
  "    case 'len': case 'str_len': return __deref(args[0]).length;",
  "    case 'to_string': case 'int_to_string': return __display(args[0]);",
  "    case 'abs': return Math.abs(__deref(args[0]));",
  "    case 'min': return Math.min(__deref(args[0]), __deref(args[1]));",
  "    case 'max': return Math.max(__deref(args[0]), __deref(args[1]));",
  "    case 'sqrt': return Math.sqrt(__deref(args[0]));",
  "    case 'floor': return Math.floor(__deref(args[0]));",
  "    case 'ceil': return Math.ceil(__deref(args[0]));",
  "    case 'pow': return Math.pow(__deref(args[0]), __deref(args[1]));",
  "    case 'clone': return JSON.parse(JSON.stringify(__deref(args[0])));",
  "    case 'parse_int': { const n = Number(String(__deref(args[0])).trim()); return Number.isNaN(n) ? __enum('Result', 'Err', ['invalid digit found in string']) : __enum('Result', 'Ok', [Math.trunc(n)]); }",
  "    default: return __panic('unknown builtin ' + name);",
  "  }",
  "}",
  "function __method(name, obj, args) {",
  "  const t = __deref(obj);",
  "  switch (name) {",
  "    case 'len': return t.length;",
  "    case 'is_empty': return t.length === 0;",
  "    case 'push': t.push(__deref(args[0])); return null;",
  "    case 'pop': return t.length === 0 ? __enum('Option', 'None', []) : __enum('Option', 'Some', [t.pop()]);",
  "    case 'clone': return JSON.parse(JSON.stringify(t));",
  "    case 'unwrap': case 'expect': if (t && t.__kind === 'enum' && (t.__variant === 'Some' || t.__variant === 'Ok')) return t.__args[0]; return __panic('called unwrap on ' + __display(t));",
  "    case 'unwrap_or': if (t && t.__kind === 'enum' && (t.__variant === 'Some' || t.__variant === 'Ok')) return t.__args[0]; return __deref(args[0]);",
  "    case 'is_some': return Boolean(t && t.__variant === 'Some');",
  "    case 'is_none': return Boolean(t && t.__variant === 'None');",
  "    case 'is_ok': return Boolean(t && t.__variant === 'Ok');",
  "    case 'is_err': return Boolean(t && t.__variant === 'Err');",
  "    case 'contains': return Array.isArray(t) ? t.some(function (x) { return __eq(x, args[0]); }) : String(t).includes(String(__deref(args[0])));",
  "    case 'to_string': return __display(t);",
  "    case 'iter': case 'into_iter': return t;",
  "    case 'trim': return String(t).trim();",
  "    case 'to_uppercase': return String(t).toUpperCase();",
  "    case 'to_lowercase': return String(t).toLowerCase();",
  "    case 'abs': return Math.abs(t);",
  "    case 'sqrt': return Math.sqrt(t);",
  "    case 'pow': return Math.pow(t, __deref(args[0]));",
  "    case 'min': return Math.min(t, __deref(args[0]));",
  "    case 'max': return Math.max(t, __deref(args[0]));",
  "    case 'map': if (t && (t.__variant === 'Some' || t.__variant === 'Ok')) return __enum(t.__type, t.__variant, [__callValue(args[0], [t.__args[0]])]); return t;",
  "    case 'first': return t.length ? __enum('Option', 'Some', [t[0]]) : __enum('Option', 'None', []);",
  "    case 'last': return t.length ? __enum('Option', 'Some', [t[t.length - 1]]) : __enum('Option', 'None', []);",
  "    case 'get': return (__deref(args[0]) >= 0 && __deref(args[0]) < t.length) ? __enum('Option', 'Some', [t[__deref(args[0])]]) : __enum('Option', 'None', []);",
  "    case 'insert': t.splice(__deref(args[0]), 0, __deref(args[1])); return null;",
  "    case 'remove': return t.splice(__deref(args[0]), 1)[0];",
  "    case 'clear': t.length = 0; return null;",
  "    case 'sum': return t.reduce(function (a, x) { return a + __deref(x); }, 0);",
  "    default: return __panic('unknown method ' + name);",
  "  }",
  "}",
  "function __cast(v, target) { v = __deref(v); if (typeof v !== 'number' || !target) return v; if (target.startsWith('f')) return v; if (target.startsWith('u')) return Math.trunc(v) >>> 0; return Math.trunc(v); }",
  "function __range(start, end, inclusive) { const out = []; if (inclusive) { for (let i = start; i <= end; i += 1) out.push(i); } else { for (let i = start; i < end; i += 1) out.push(i); } return out; }",
];
export function sanitizeName(name) {
  return "v_" + String(name).replace(/[^A-Za-z0-9_]/g, "_");
}
export function sanitizeFnName(name) {
  return "fn_" + String(name).replace(/[^A-Za-z0-9_]/g, "_");
}
function operandCode(operand) {
  if (!operand) {
    return "null";
  }
  if (operand.kind === "var") {
    return sanitizeName(operand.name);
  }
  if (operand.value === null || operand.value === undefined) {
    return "null";
  }
  return JSON.stringify(operand.value);
}
function collectVars(fn) {
  const vars = new Set();
  for (const param of fn.params) {
    vars.add(param);
  }
  for (const block of fn.blocks) {
    for (const instr of block.instrs) {
      if (instr.dst) {
        vars.add(instr.dst);
      }
      if (instr.targetVar) {
        vars.add(instr.targetVar);
      }
    }
  }
  return vars;
}
function instrCode(instr) {
  const dst = instr.dst ? sanitizeName(instr.dst) + " = " : "";
  const op = operandCode;
  switch (instr.op) {
    case "copy": {
      return dst + op(instr.src) + ";";
    }
    case "const": {
      return dst + JSON.stringify(instr.value) + ";";
    }
    case "bin": {
      return dst + "__bin(" + JSON.stringify(instr.operator) + ", " + op(instr.left) + ", " + op(instr.right) + ");";
    }
    case "un": {
      return dst + "__un(" + JSON.stringify(instr.operator) + ", " + op(instr.operand) + ");";
    }
    case "deref": {
      return dst + "__deref(" + op(instr.operand) + ");";
    }
    case "call": {
      const args = instr.args.map(op).join(", ");
      return dst + sanitizeFnName(instr.callee) + "(" + args + ");";
    }
    case "callValue": {
      const args = instr.args.map(op).join(", ");
      return dst + "__callValue(" + op(instr.callee) + ", [" + args + "]);";
    }
    case "builtin": {
      const args = instr.args.map(op).join(", ");
      return dst + "__builtin(" + JSON.stringify(instr.name) + ", [" + args + "]);";
    }
    case "builtinMethod": {
      const args = instr.args.map(op).join(", ");
      return dst + "__method(" + JSON.stringify(instr.name) + ", " + op(instr.obj) + ", [" + args + "]);";
    }
    case "makeStruct": {
      const fields = Object.keys(instr.fields)
        .map((key) => JSON.stringify(key) + ": " + op(instr.fields[key]))
        .join(", ");
      return dst + "__struct(" + JSON.stringify(instr.typeName) + ", { " + fields + " });";
    }
    case "makeStructRest": {
      const fields = Object.keys(instr.fields)
        .map((key) => JSON.stringify(key) + ": " + op(instr.fields[key]))
        .join(", ");
      return dst + "__struct(" + JSON.stringify(instr.typeName) + ", Object.assign({}, __deref(" + op(instr.rest) + "), { " + fields + " }));";
    }
    case "makeEnum": {
      const args = instr.args.map(op).join(", ");
      return dst + "__enum(" + JSON.stringify(instr.typeName) + ", " + JSON.stringify(instr.variant) + ", [" + args + "]);";
    }
    case "makeArray": {
      const items = instr.items.map(op).join(", ");
      return dst + "[" + items + "];";
    }
    case "arrayRepeat": {
      return dst + "Array.from({ length: __deref(" + op(instr.count) + ") }, function () { return " + op(instr.item) + "; });";
    }
    case "makeTuple": {
      const items = instr.items.map(op).join(", ");
      return dst + "{ __kind: 'tuple', items: [" + items + "] };";
    }
    case "field": {
      return dst + "__field(" + op(instr.obj) + ", " + JSON.stringify(instr.name) + ");";
    }
    case "index": {
      return dst + "__index(" + op(instr.obj) + ", __deref(" + op(instr.index) + "));";
    }
    case "tupleGet": {
      return dst + "(__deref(" + op(instr.obj) + ").items ? __deref(" + op(instr.obj) + ").items[" + instr.index + "] : __deref(" + op(instr.obj) + ")[" + JSON.stringify(String(instr.index)) + "]);";
    }
    case "payload": {
      return dst + "__deref(" + op(instr.obj) + ").__args[" + instr.index + "];";
    }
    case "isVariant": {
      return dst + "Boolean(__deref(" + op(instr.obj) + ") && __deref(" + op(instr.obj) + ").__variant === " + JSON.stringify(instr.variant) + ");";
    }
    case "closure": {
      const captures = instr.captures.map(op).join(", ");
      return dst + "{ __kind: 'closure', funcName: " + JSON.stringify(instr.funcName) + ", captures: [" + captures + "] };";
    }
    case "fnRef": {
      return dst + "{ __kind: 'fnRef', name: " + JSON.stringify(instr.name) + " };";
    }
    case "makeRef": {
      const target = sanitizeName(instr.targetVar);
      return dst + "{ __kind: 'ref', mut: " + Boolean(instr.mut) + ", get: function () { return " + target + "; }, set: function (v) { " + target + " = v; } };";
    }
    case "makeRefField": {
      return dst + "(function (o) { return { __kind: 'ref', mut: " + Boolean(instr.mut) + ", get: function () { return o[" + JSON.stringify(instr.name) + "]; }, set: function (v) { o[" + JSON.stringify(instr.name) + "] = v; } }; })(__deref(" + op(instr.obj) + "));";
    }
    case "makeRefIndex": {
      return dst + "(function (o, i) { return { __kind: 'ref', mut: " + Boolean(instr.mut) + ", get: function () { return o[i]; }, set: function (v) { o[i] = v; } }; })(__deref(" + op(instr.obj) + "), __deref(" + op(instr.index) + "));";
    }
    case "makeRefValue": {
      return dst + "(function (stored) { return { __kind: 'ref', mut: " + Boolean(instr.mut) + ", get: function () { return stored; }, set: function (v) { stored = v; } }; })(" + op(instr.value) + ");";
    }
    case "storeField": {
      return "__deref(" + op(instr.obj) + ")[" + JSON.stringify(instr.name) + "] = " + op(instr.value) + ";";
    }
    case "storeIndex": {
      return "__deref(" + op(instr.obj) + ")[__deref(" + op(instr.index) + ")] = " + op(instr.value) + ";";
    }
    case "storeDeref": {
      return op(instr.ref) + ".set(" + op(instr.value) + ");";
    }
    case "storeTuple": {
      return "__deref(" + op(instr.obj) + ").items[" + instr.index + "] = " + op(instr.value) + ";";
    }
    case "range": {
      return dst + "__range(__deref(" + op(instr.start) + "), __deref(" + op(instr.end) + "), " + Boolean(instr.inclusive) + ");";
    }
    case "cast": {
      return dst + "__cast(" + op(instr.operand) + ", " + JSON.stringify(instr.target) + ");";
    }
    default: {
      return "__panic(" + JSON.stringify("unknown IR instruction " + instr.op) + ");";
    }
  }
}
function termCode(term) {
  if (!term) {
    return ["return null;"];
  }
  if (term.op === "return") {
    return ["return " + operandCode(term.value) + ";"];
  }
  if (term.op === "jump") {
    return ["__pc = " + JSON.stringify(term.target) + ";", "break;"];
  }
  if (term.op === "branch") {
    return [
      "__pc = " + operandCode(term.cond) + " === true ? " + JSON.stringify(term.then) + " : " + JSON.stringify(term.else) + ";",
      "break;",
    ];
  }
  return ["return null;"];
}
export function generateFunction(fn) {
  const lines = [];
  const params = fn.params.map(sanitizeName).join(", ");
  lines.push("function " + sanitizeFnName(fn.name) + "(" + params + ") {");
  const vars = collectVars(fn);
  for (const param of fn.params) {
    vars.delete(param);
  }
  if (vars.size > 0) {
    const declarations = [...vars].map(sanitizeName).join(", ");
    lines.push("  let " + declarations + ";");
  }
  lines.push("  let __pc = " + JSON.stringify(fn.entry) + ";");
  lines.push("  while (true) {");
  lines.push("    switch (__pc) {");
  for (const block of fn.blocks) {
    lines.push("      case " + JSON.stringify(block.label) + ": {");
    for (const instr of block.instrs) {
      lines.push("        " + instrCode(instr));
    }
    for (const line of termCode(block.term)) {
      lines.push("        " + line);
    }
    lines.push("      }");
  }
  lines.push("      default: return null;");
  lines.push("    }");
  lines.push("  }");
  lines.push("}");
  return lines.join("\n");
}
export function generateJS(ir, entryName) {
  const entry = entryName || "main";
  const lines = [];
  lines.push('"use strict";');
  for (const helper of HELPERS) {
    lines.push(helper);
  }
  for (const fn of ir.functions) {
    lines.push(generateFunction(fn));
  }
  lines.push("const __fns = {};");
  for (const fn of ir.functions) {
    lines.push("__fns[" + JSON.stringify(fn.name) + "] = " + sanitizeFnName(fn.name) + ";");
  }
  lines.push("function __callValue(callee, args) {");
  lines.push("  const target = __deref(callee);");
  lines.push("  if (target && target.__kind === 'closure') return __fns[target.funcName](...target.captures, ...args);");
  lines.push("  if (target && target.__kind === 'fnRef') return __fns[target.name](...args);");
  lines.push("  if (typeof target === 'function') return target(...args);");
  lines.push("  return __panic('attempted to call non-function value');");
  lines.push("}");
  const entryFn = ir.functions.find((fn) => fn.name === entry);
  if (entryFn) {
    lines.push("return { entry: " + sanitizeFnName(entry) + ", output: __output, fns: __fns, display: __display };");
  } else {
    lines.push("return { entry: null, output: __output, fns: __fns, display: __display };");
  }
  return lines.join("\n") + "\n";
}
export function runGeneratedJS(ir, entryName, args) {
  const source = generateJS(ir, entryName);
  const factory = new Function(source);
  const program = factory();
  if (!program.entry) {
    throw new Error("no function named `" + (entryName || "main") + "` found");
  }
  const value = program.entry(...(args || []));
  return { value, output: program.output.join(""), source };
}
export function countGeneratedLines(ir) {
  return generateJS(ir).split("\n").length;
}
