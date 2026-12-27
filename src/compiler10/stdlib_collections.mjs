import {
  PawArray, PawClass, PawHash, PawMatch, PawObject, PawProc, PawRange,
  PawRegexp, PawString, PawSymbol, PawFloat, BreakSignal, NextSignal, isTruthy, unwrapNumber,
  structuralEqual, eqlValue, inspectBasic, emptyParams,
} from "./values.mjs";
import {
  makeEnumerator, makeLazyEnumerator, methodNameArg, cloneProcWithSelf,
  defineMethodFromProc, gcd, formatString,
} from "./stdlib.mjs";
import { installCollections2 } from "./stdlib_collections2.mjs";
export function installCollections(runtime, h, interpreter) {
  installEnumerable(runtime, h);
  installNumeric(runtime, h);
  installString(runtime, h);
  installCollections2(runtime, h, interpreter, {
    makeEnumerator,
    makeLazyEnumerator,
    methodNameArg,
    cloneProcWithSelf,
    defineMethodFromProc,
  });
}
export function enumValues(h, ctx, receiver) {
  return h.collectEach(ctx, receiver).map((args) => (args.length === 1 ? args[0] : h.arr(args)));
}
export function callBlock(ctx, block, args) {
  return ctx.callProc(block, args);
}
export function sortValues(runtime, ctx, values, block) {
  const decorated = values.map((value, index) => ({ value, index }));
  decorated.sort((a, b) => {
    let result;
    if (block) {
      result = ctx.callProc(block, [a.value, b.value]);
      if (typeof result !== "number") {
        runtime.raise("ArgumentError", "comparison failed");
      }
    } else {
      result = runtime.compare(a.value, b.value);
      if (result === null) {
        runtime.raise("ArgumentError", `comparison of ${runtime.typeName(a.value)} with ${runtime.typeName(b.value)} failed`);
      }
    }
    if (result === 0) return a.index - b.index;
    return result;
  });
  return decorated.map((item) => item.value);
}
function installEnumerable(runtime, h) {
  const enumerable = h.cls("Enumerable");
  const noBlockEnum = (ctx, name, args = []) => {
    return makeEnumerator(runtime, () => {
      const out = [];
      const proc = runtime.makeProc({
        builtin: (innerCtx, callArgs) => {
          out.push(callArgs);
          return null;
        },
      });
      ctx.call(ctx.receiver, name, args, new Map(), proc);
      return out;
    }, ctx.receiver, name, { receiver: ctx.receiver, name, args });
  };
  h.defAll(enumerable, {
    map: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "map");
      const out = [];
      h.eachArgs(ctx, self, (callArgs) => {
        out.push(callBlock(ctx, block, callArgs));
        return null;
      });
      return h.arr(out);
    },
    collect: (ctx, self, args, kwargs, block) => ctx.call(self, "map", args, kwargs, block),
    filter_map: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "filter_map");
      const out = [];
      h.eachArgs(ctx, self, (callArgs) => {
        const value = callBlock(ctx, block, callArgs);
        if (isTruthy(value)) out.push(value);
        return null;
      });
      return h.arr(out);
    },
    select: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "select");
      const out = [];
      h.eachArgs(ctx, self, (callArgs) => {
        if (isTruthy(callBlock(ctx, block, callArgs))) {
          out.push(callArgs.length === 1 ? callArgs[0] : h.arr(callArgs));
        }
        return null;
      });
      return h.arr(out);
    },
    filter: (ctx, self, args, kwargs, block) => ctx.call(self, "select", args, kwargs, block),
    find_all: (ctx, self, args, kwargs, block) => ctx.call(self, "select", args, kwargs, block),
    reject: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "reject");
      const out = [];
      h.eachArgs(ctx, self, (callArgs) => {
        if (!isTruthy(callBlock(ctx, block, callArgs))) {
          out.push(callArgs.length === 1 ? callArgs[0] : h.arr(callArgs));
        }
        return null;
      });
      return h.arr(out);
    },
    find: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "find");
      let found = null;
      let hasFound = false;
      try {
        h.eachArgs(ctx, self, (callArgs) => {
          if (isTruthy(callBlock(ctx, block, callArgs))) {
            found = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
            hasFound = true;
            throw new BreakSignal(found);
          }
          return null;
        });
      } catch (error) {
        if (!(error instanceof BreakSignal)) throw error;
      }
      if (hasFound) return found;
      if (args[0] instanceof PawProc) return ctx.callProc(args[0], []);
      return null;
    },
    detect: (ctx, self, args, kwargs, block) => ctx.call(self, "find", args, kwargs, block),
    find_index: (ctx, self, args, kwargs, block) => {
      let index = 0;
      let result = null;
      try {
        h.eachArgs(ctx, self, (callArgs) => {
          const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
          const matched = block ? isTruthy(callBlock(ctx, block, callArgs)) : runtime.equals(value, args[0]);
          if (matched) {
            result = index;
            throw new BreakSignal(index);
          }
          index += 1;
          return null;
        });
      } catch (error) {
        if (!(error instanceof BreakSignal)) throw error;
      }
      return result;
    },
    count: (ctx, self, args, kwargs, block) => {
      let total = 0;
      h.eachArgs(ctx, self, (callArgs) => {
        const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
        if (block) {
          if (isTruthy(callBlock(ctx, block, callArgs))) total += 1;
        } else if (args.length > 0) {
          if (runtime.equals(value, args[0])) total += 1;
        } else {
          total += 1;
        }
        return null;
      });
      return total;
    },
    inject: (ctx, self, args, kwargs, block) => injectImpl(runtime, h, ctx, self, args, block),
    reduce: (ctx, self, args, kwargs, block) => injectImpl(runtime, h, ctx, self, args, block),
    sum: (ctx, self, args, kwargs, block) => {
      let total = args.length > 0 ? args[0] : 0;
      h.eachArgs(ctx, self, (callArgs) => {
        let value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
        if (block) value = callBlock(ctx, block, callArgs);
        total = ctx.call(total, "+", [value]);
        return null;
      });
      return total;
    },
    min: (ctx, self, args, kwargs, block) => minMaxImpl(runtime, h, ctx, self, args, block, -1),
    max: (ctx, self, args, kwargs, block) => minMaxImpl(runtime, h, ctx, self, args, block, 1),
    minmax: (ctx, self, args, kwargs, block) => {
      const values = enumValues(h, ctx, self);
      if (values.length === 0) return h.arr([null, null]);
      const sorted = sortValues(runtime, ctx, values, block);
      return h.arr([sorted[0], sorted[sorted.length - 1]]);
    },
    min_by: (ctx, self, args, kwargs, block) => minMaxByImpl(runtime, h, ctx, self, args, block, -1),
    max_by: (ctx, self, args, kwargs, block) => minMaxByImpl(runtime, h, ctx, self, args, block, 1),
    minmax_by: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "minmax_by");
      const values = enumValues(h, ctx, self);
      if (values.length === 0) return h.arr([null, null]);
      const keyed = values.map((value) => ({ value, key: ctx.callProc(block, [value]) }));
      keyed.sort((a, b) => runtime.compare(a.key, b.key) || 0);
      return h.arr([keyed[0].value, keyed[keyed.length - 1].value]);
    },
    sort: (ctx, self, args, kwargs, block) => {
      const values = enumValues(h, ctx, self);
      return h.arr(sortValues(runtime, ctx, values, block));
    },
    sort_by: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "sort_by");
      const values = enumValues(h, ctx, self);
      const keyed = values.map((value, index) => ({ value, index, key: ctx.callProc(block, [value]) }));
      keyed.sort((a, b) => {
        const result = runtime.compare(a.key, b.key);
        if (result === null) runtime.raise("ArgumentError", "comparison of keys failed");
        if (result === 0) return a.index - b.index;
        return result;
      });
      return h.arr(keyed.map((item) => item.value));
    },
    group_by: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "group_by");
      const hash = h.hash();
      h.eachArgs(ctx, self, (callArgs) => {
        const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
        const key = callBlock(ctx, block, callArgs);
        const entry = hash.getEntry(key);
        if (entry) entry.value.items.push(value);
        else hash.set(key, h.arr([value]));
        return null;
      });
      return hash;
    },
    partition: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "partition");
      const yes = [];
      const no = [];
      h.eachArgs(ctx, self, (callArgs) => {
        const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
        if (isTruthy(callBlock(ctx, block, callArgs))) yes.push(value);
        else no.push(value);
        return null;
      });
      return h.arr([h.arr(yes), h.arr(no)]);
    },
    each_with_index: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "each_with_index");
      let index = 0;
      h.eachArgs(ctx, self, (callArgs) => {
        const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
        callBlock(ctx, block, [value, index]);
        index += 1;
        return null;
      });
      return self;
    },
    each_with_object: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "each_with_object", args);
      const memo = args[0];
      h.eachArgs(ctx, self, (callArgs) => {
        const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
        callBlock(ctx, block, [value, memo]);
        return null;
      });
      return memo;
    },
    each_slice: (ctx, self, args, kwargs, block) => {
      const size = runtime.expectInteger(args[0]);
      if (size <= 0) runtime.raise("ArgumentError", "invalid slice size");
      const values = enumValues(h, ctx, self);
      const slices = [];
      for (let i = 0; i < values.length; i += size) {
        slices.push(values.slice(i, i + size));
      }
      if (!block) {
        return makeEnumerator(runtime, () => slices.map((slice) => [h.arr(slice)]), self, "each_slice");
      }
      for (const slice of slices) ctx.callProc(block, [h.arr(slice)]);
      return null;
    },
    each_cons: (ctx, self, args, kwargs, block) => {
      const size = runtime.expectInteger(args[0]);
      if (size <= 0) runtime.raise("ArgumentError", "invalid size");
      const values = enumValues(h, ctx, self);
      const groups = [];
      for (let i = 0; i + size <= values.length; i += 1) {
        groups.push(values.slice(i, i + size));
      }
      if (!block) {
        return makeEnumerator(runtime, () => groups.map((group) => [h.arr(group)]), self, "each_cons");
      }
      for (const group of groups) ctx.callProc(block, [h.arr(group)]);
      return null;
    },
    take: (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      if (count < 0) runtime.raise("ArgumentError", "attempt to take negative size");
      const values = enumValues(h, ctx, self);
      return h.arr(values.slice(0, count));
    },
    take_while: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "take_while");
      const out = [];
      try {
        h.eachArgs(ctx, self, (callArgs) => {
          if (!isTruthy(callBlock(ctx, block, callArgs))) {
            throw new BreakSignal(null);
          }
          out.push(callArgs.length === 1 ? callArgs[0] : h.arr(callArgs));
          return null;
        });
      } catch (error) {
        if (!(error instanceof BreakSignal)) throw error;
      }
      return h.arr(out);
    },
    drop: (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      if (count < 0) runtime.raise("ArgumentError", "attempt to drop negative size");
      const values = enumValues(h, ctx, self);
      return h.arr(values.slice(count));
    },
    drop_while: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "drop_while");
      const out = [];
      let dropping = true;
      h.eachArgs(ctx, self, (callArgs) => {
        if (dropping && isTruthy(callBlock(ctx, block, callArgs))) return null;
        dropping = false;
        out.push(callArgs.length === 1 ? callArgs[0] : h.arr(callArgs));
        return null;
      });
      return h.arr(out);
    },
    first: (ctx, self, args) => {
      const values = enumValues(h, ctx, self);
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        return h.arr(values.slice(0, count));
      }
      return values.length > 0 ? values[0] : null;
    },
    to_a: (ctx, self, args, kwargs, block) => {
      const values = enumValues(h, ctx, self);
      if (block) {
        return h.arr(values.map((value) => ctx.callProc(block, [value])));
      }
      return h.arr(values);
    },
    entries: (ctx, self, args, kwargs, block) => ctx.call(self, "to_a", args, kwargs, block),
    "include?": (ctx, self, args) => {
      let found = false;
      try {
        h.eachArgs(ctx, self, (callArgs) => {
          const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
          if (runtime.equals(value, args[0])) {
            found = true;
            throw new BreakSignal(true);
          }
          return null;
        });
      } catch (error) {
        if (!(error instanceof BreakSignal)) throw error;
      }
      return found;
    },
    "member?": (ctx, self, args) => ctx.call(self, "include?", args),
    "all?": (ctx, self, args, kwargs, block) => predicateImpl(runtime, h, ctx, self, args, block, "all"),
    "any?": (ctx, self, args, kwargs, block) => predicateImpl(runtime, h, ctx, self, args, block, "any"),
    "none?": (ctx, self, args, kwargs, block) => predicateImpl(runtime, h, ctx, self, args, block, "none"),
    "one?": (ctx, self, args, kwargs, block) => predicateImpl(runtime, h, ctx, self, args, block, "one"),
    zip: (ctx, self, args, kwargs, block) => {
      const columns = [enumValues(h, ctx, self)];
      for (const arg of args) {
        columns.push(enumValues(h, ctx, arg));
      }
      const length = columns[0].length;
      const rows = [];
      for (let i = 0; i < length; i += 1) {
        rows.push(h.arr(columns.map((column) => (i < column.length ? column[i] : null))));
      }
      if (block) {
        for (const row of rows) ctx.callProc(block, [row]);
        return null;
      }
      return h.arr(rows);
    },
    cycle: (ctx, self, args, kwargs, block) => {
      const values = enumValues(h, ctx, self);
      if (!block) {
        return makeEnumerator(runtime, () => {
          const out = [];
          const times = args.length > 0 && args[0] !== null ? runtime.expectInteger(args[0]) : 1;
          for (let i = 0; i < times; i += 1) {
            for (const value of values) out.push([value]);
          }
          return out;
        }, self, "cycle");
      }
      const times = args.length > 0 && args[0] !== null ? runtime.expectInteger(args[0]) : Infinity;
      let round = 0;
      try {
        while (round < times) {
          for (const value of values) ctx.callProc(block, [value]);
          round += 1;
          if (values.length === 0) break;
        }
      } catch (error) {
        if (error instanceof BreakSignal) return error.value;
        throw error;
      }
      return null;
    },
    tally: (ctx, self, args, kwargs, block) => {
      const hash = args[0] instanceof PawHash ? args[0] : h.hash();
      h.eachArgs(ctx, self, (callArgs) => {
        const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
        const entry = hash.getEntry(value);
        hash.set(value, entry ? entry.value + 1 : 1);
        return null;
      });
      void block;
      return hash;
    },
    uniq: (ctx, self, args, kwargs, block) => {
      const seen = new Set();
      const out = [];
      h.eachArgs(ctx, self, (callArgs) => {
        const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
        const keyValue = block ? callBlock(ctx, block, callArgs) : value;
        const key = `${runtime.typeName(keyValue)}:${runtime.inspect(keyValue)}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(value);
        }
        return null;
      });
      return h.arr(out);
    },
    compact: (ctx, self) => {
      const values = enumValues(h, ctx, self);
      return h.arr(values.filter((value) => value !== null));
    },
    each_entry: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "each_entry");
      h.eachArgs(ctx, self, (callArgs) => {
        callBlock(ctx, block, callArgs);
        return null;
      });
      return self;
    },
    lazy: (ctx, self) => {
      return makeLazyEnumerator(runtime, function* generator() {
        const values = enumValues(h, ctx, self);
        for (const value of values) yield value;
      }, self);
    },
    chunk: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "chunk");
      const values = enumValues(h, ctx, self);
      const groups = [];
      for (const value of values) {
        const key = ctx.callProc(block, [value]);
        if (key === null || key === false) continue;
        const last = groups[groups.length - 1];
        if (last && runtime.equals(last[0], key)) last[1].push(value);
        else groups.push([key, [value]]);
      }
      return makeEnumerator(runtime, () => groups.map(([key, items]) => [h.arr([key, h.arr(items)])]), self, "chunk");
    },
    slice_when: (ctx, self, args, kwargs, block) => {
      if (!block) return noBlockEnum(ctx, "slice_when");
      const values = enumValues(h, ctx, self);
      const groups = [];
      let current = [];
      for (let i = 0; i < values.length; i += 1) {
        if (i > 0 && isTruthy(ctx.callProc(block, [values[i - 1], values[i]]))) {
          groups.push(current);
          current = [];
        }
        current.push(values[i]);
      }
      if (current.length > 0) groups.push(current);
      return makeEnumerator(runtime, () => groups.map((group) => [h.arr(group)]), self, "slice_when");
    },
    to_h: (ctx, self, args, kwargs, block) => {
      const hash = h.hash();
      h.eachArgs(ctx, self, (callArgs) => {
        let pair = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
        if (block) pair = callBlock(ctx, block, callArgs);
        if (pair instanceof PawArray && pair.items.length >= 2) {
          hash.set(pair.items[0], pair.items[1]);
        } else {
          runtime.raise("ArgumentError", "wrong array length (expected 2)");
        }
        return null;
      });
      return hash;
    },
  });
}
function injectImpl(runtime, h, ctx, self, args, block) {
  let memo;
  let hasMemo = false;
  let symbolName = null;
  if (args.length === 1 && (args[0] instanceof PawSymbol || args[0] instanceof PawString)) {
    symbolName = args[0] instanceof PawSymbol ? args[0].name : args[0].value;
  } else if (args.length === 1) {
    memo = args[0];
    hasMemo = true;
  } else if (args.length >= 2) {
    memo = args[0];
    hasMemo = true;
    symbolName = args[1] instanceof PawSymbol ? args[1].name : runtime.toString(args[1]);
  }
  if (!block && !symbolName) {
    runtime.raise("LocalJumpError", "no block given");
  }
  h.eachArgs(ctx, self, (callArgs) => {
    const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
    if (!hasMemo) {
      memo = value;
      hasMemo = true;
      return null;
    }
    if (symbolName) {
      memo = ctx.call(memo, symbolName, [value]);
    } else {
      memo = ctx.callProc(block, [memo, value]);
    }
    return null;
  });
  return hasMemo ? memo : null;
}
function minMaxImpl(runtime, h, ctx, self, args, block, direction) {
  const values = enumValues(h, ctx, self);
  const sorted = sortValues(runtime, ctx, values, block);
  if (args.length > 0) {
    const count = runtime.expectInteger(args[0]);
    if (direction < 0) return h.arr(sorted.slice(0, count));
    return h.arr(sorted.slice(Math.max(0, sorted.length - count)).reverse());
  }
  if (sorted.length === 0) return null;
  return direction < 0 ? sorted[0] : sorted[sorted.length - 1];
}
function minMaxByImpl(runtime, h, ctx, self, args, block, direction) {
  if (!block) {
    return makeEnumerator(runtime, () => [], self, direction < 0 ? "min_by" : "max_by");
  }
  const values = enumValues(h, ctx, self);
  const keyed = values.map((value) => ({ value, key: ctx.callProc(block, [value]) }));
  keyed.sort((a, b) => runtime.compare(a.key, b.key) || 0);
  if (args.length > 0) {
    const count = runtime.expectInteger(args[0]);
    const slice = direction < 0 ? keyed.slice(0, count) : keyed.slice(Math.max(0, keyed.length - count)).reverse();
    return h.arr(slice.map((item) => item.value));
  }
  if (keyed.length === 0) return null;
  return direction < 0 ? keyed[0].value : keyed[keyed.length - 1].value;
}
function predicateImpl(runtime, h, ctx, self, args, block, kind) {
  let matches = 0;
  let total = 0;
  h.eachArgs(ctx, self, (callArgs) => {
    const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
    let result;
    if (block) result = isTruthy(callBlock(ctx, block, callArgs));
    else if (args.length > 0) result = runtime.caseEquals(args[0], value);
    else result = isTruthy(value);
    total += 1;
    if (result) matches += 1;
    return null;
  });
  if (kind === "all") return matches === total;
  if (kind === "any") return matches > 0;
  if (kind === "none") return matches === 0;
  return matches === 1;
}
function numericBinary(runtime, ctx, self, other, op, compute) {
  const selfValue = unwrapNumber(self);
  const otherValue = unwrapNumber(other);
  if (selfValue !== null && otherValue !== null) {
    const floatMode = self instanceof PawFloat || other instanceof PawFloat;
    const result = compute(selfValue, otherValue, floatMode);
    if (floatMode || (typeof result === "number" && !Number.isInteger(result))) {
      return runtime.makeFloat(result);
    }
    return result;
  }
  const coerced = runtime.coerceNumericPair(self, other);
  if (coerced) {
    return ctx.call(coerced[0], op, [coerced[1]]);
  }
  runtime.raise("TypeError", `${runtime.typeName(other)} can't be coerced into ${runtime.typeName(self)}`);
  return null;
}
function installNumeric(runtime, h) {
  const numeric = h.cls("Numeric");
  const integer = h.cls("Integer");
  const float = h.cls("Float");
  const val = (value) => unwrapNumber(value);
  const wrapLike = (value, original) => (original instanceof PawFloat ? runtime.makeFloat(value) : value);
  const shared = {
    "+@": (ctx, self) => self,
    "-@": (ctx, self) => wrapLike(-val(self), self),
    abs: (ctx, self) => wrapLike(Math.abs(val(self)), self),
    magnitude: (ctx, self) => wrapLike(Math.abs(val(self)), self),
    "zero?": (ctx, self) => val(self) === 0,
    "positive?": (ctx, self) => val(self) > 0,
    "negative?": (ctx, self) => val(self) < 0,
    "nonzero?": (ctx, self) => (val(self) === 0 ? null : self),
    to_i: (ctx, self) => Math.trunc(val(self)),
    to_int: (ctx, self) => Math.trunc(val(self)),
    to_f: (ctx, self) => runtime.makeFloat(val(self)),
    to_s: (ctx, self) => h.str(self instanceof PawFloat ? floatToString(self.value) : numberToString(self)),
    inspect: (ctx, self) => h.str(self instanceof PawFloat ? floatToString(self.value) : numberToString(self)),
    coerce: (ctx, self, args) => {
      const other = args[0];
      const otherValue = unwrapNumber(other);
      if (otherValue !== null) {
        if (self instanceof PawFloat && !(other instanceof PawFloat)) {
          return h.arr([runtime.makeFloat(otherValue), self]);
        }
        if (!(self instanceof PawFloat) && other instanceof PawFloat) {
          return h.arr([other, runtime.makeFloat(val(self))]);
        }
        return h.arr([other, self]);
      }
      runtime.raise("TypeError", `${runtime.typeName(other)} can't be coerced into ${runtime.typeName(self)}`);
      return null;
    },
    "<=>": (ctx, self, args) => {
      const otherValue = unwrapNumber(args[0]);
      if (otherValue === null) return null;
      if (val(self) < otherValue) return -1;
      if (val(self) > otherValue) return 1;
      return 0;
    },
    "==": (ctx, self, args) => {
      const otherValue = unwrapNumber(args[0]);
      return otherValue !== null && val(self) === otherValue;
    },
    "===": (ctx, self, args) => {
      const otherValue = unwrapNumber(args[0]);
      return otherValue !== null && val(self) === otherValue;
    },
    "eql?": (ctx, self, args) => (self instanceof PawFloat) === (args[0] instanceof PawFloat)
      && unwrapNumber(args[0]) !== null && val(self) === unwrapNumber(args[0]),
    "<": (ctx, self, args) => numericCompare(runtime, self, args[0], (a, b) => a < b),
    ">": (ctx, self, args) => numericCompare(runtime, self, args[0], (a, b) => a > b),
    "<=": (ctx, self, args) => numericCompare(runtime, self, args[0], (a, b) => a <= b),
    ">=": (ctx, self, args) => numericCompare(runtime, self, args[0], (a, b) => a >= b),
    "between?": (ctx, self, args) => {
      const low = runtime.expectNumber(args[0]);
      const high = runtime.expectNumber(args[1]);
      return isTruthy(args[2]) ? val(self) >= low && val(self) < high : val(self) >= low && val(self) <= high;
    },
    clamp: (ctx, self, args) => {
      let min;
      let max;
      if (args.length === 1 && args[0] instanceof PawRange) {
        min = args[0].begin;
        max = args[0].end;
      } else {
        min = args[0];
        max = args[1];
      }
      if (min !== null && min !== undefined && val(self) < runtime.expectNumber(min)) return min;
      if (max !== null && max !== undefined && val(self) > runtime.expectNumber(max)) return max;
      return self;
    },
    hash: (ctx, self) => Math.abs(Math.floor(val(self) * 2654435761) % 2147483647),
    fdiv: (ctx, self, args) => runtime.makeFloat(val(self) / runtime.expectNumber(args[0])),
    divmod: (ctx, self, args) => {
      const other = runtime.expectNumber(args[0]);
      if (other === 0) runtime.raise("ZeroDivisionError", "divided by 0");
      const quotient = Math.floor(val(self) / other);
      const remainder = val(self) - quotient * other;
      return h.arr([quotient, wrapLike(remainder, self)]);
    },
    modulo: (ctx, self, args) => {
      const other = runtime.expectNumber(args[0]);
      if (other === 0) runtime.raise("ZeroDivisionError", "divided by 0");
      return wrapLike(((val(self) % other) + other) % other, self);
    },
    "%": (ctx, self, args) => ctx.call(self, "modulo", args),
    remainder: (ctx, self, args) => {
      const other = runtime.expectNumber(args[0]);
      return wrapLike(val(self) - Math.trunc(val(self) / other) * other, self);
    },
    div: (ctx, self, args) => Math.floor(val(self) / runtime.expectNumber(args[0])),
    ceil: (ctx, self, args) => roundWithDigits(Math.ceil, val(self), args[0]),
    floor: (ctx, self, args) => roundWithDigits(Math.floor, val(self), args[0]),
    truncate: (ctx, self, args) => roundWithDigits(Math.trunc, val(self), args[0]),
    round: (ctx, self, args, kwargs) => {
      const digits = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      const half = kwargs && kwargs.has("half") ? kwargs.get("half") : null;
      const factor = 10 ** digits;
      let scaled = val(self) * factor;
      if (half instanceof PawSymbol && half.name === "even") {
        const floor = Math.floor(scaled);
        const diff = scaled - floor;
        if (diff > 0.5) scaled = floor + 1;
        else if (diff < 0.5) scaled = floor;
        else scaled = floor % 2 === 0 ? floor : floor + 1;
      } else if (half instanceof PawSymbol && half.name === "down") {
        scaled = Math.sign(scaled) * Math.ceil(Math.abs(scaled) - 0.5);
      } else {
        scaled = Math.sign(scaled) * Math.round(Math.abs(scaled));
      }
      const result = scaled / factor;
      return digits <= 0 ? Math.trunc(result) : runtime.makeFloat(result);
    },
    "integer?": (ctx, self) => typeof self === "number",
    to_r: (ctx, self) => {
      const object = new PawObject(h.cls("Rational"));
      if (typeof self === "number") {
        object.data = { numerator: self, denominator: 1 };
      } else {
        const denominator = 1000000;
        const numerator = Math.round(val(self) * denominator);
        const divisor = gcd(Math.abs(numerator), denominator);
        object.data = { numerator: numerator / divisor, denominator: denominator / divisor };
      }
      object.frozen = true;
      return object;
    },
    rationalize: (ctx, self, args) => ctx.call(self, "to_r", []),
    numerator: (ctx, self) => (typeof self === "number" ? self : ctx.call(ctx.call(self, "to_r", []), "numerator", [])),
    denominator: (ctx, self) => (typeof self === "number" ? 1 : ctx.call(ctx.call(self, "to_r", []), "denominator", [])),
    to_c: (ctx, self) => {
      const object = new PawObject(h.cls("Complex"));
      object.data = { real: val(self), imaginary: 0 };
      object.frozen = true;
      return object;
    },
    real: (ctx, self) => self,
    imaginary: () => 0,
    imag: () => 0,
    conj: (ctx, self) => self,
    conjugate: (ctx, self) => self,
    arg: (ctx, self) => runtime.makeFloat(val(self) < 0 ? Math.PI : 0),
    angle: (ctx, self) => runtime.makeFloat(val(self) < 0 ? Math.PI : 0),
    phase: (ctx, self) => runtime.makeFloat(val(self) < 0 ? Math.PI : 0),
    polar: (ctx, self) => h.arr([wrapLike(Math.abs(val(self)), self), runtime.makeFloat(val(self) < 0 ? Math.PI : 0)]),
    rect: (ctx, self) => h.arr([self, 0]),
    rectangular: (ctx, self) => h.arr([self, 0]),
    "real?": () => true,
    step: (ctx, self, args, kwargs, block) => {
      let limit = null;
      let step = 1;
      if (args.length === 1 && args[0] instanceof PawHash) {
        const by = args[0].getEntry(h.sym("by"));
        const to = args[0].getEntry(h.sym("to"));
        if (by) step = runtime.expectNumber(by.value);
        if (to) limit = runtime.expectNumber(to.value);
      } else {
        if (args.length > 0) limit = runtime.expectNumber(args[0]);
        if (args.length > 1) step = runtime.expectNumber(args[1]);
      }
      if (kwargs && kwargs.has("by")) step = runtime.expectNumber(kwargs.get("by"));
      if (kwargs && kwargs.has("to")) limit = runtime.expectNumber(kwargs.get("to"));
      if (step === 0) runtime.raise("ArgumentError", "step can't be 0");
      const values = [];
      let current = val(self);
      let guard = 0;
      while (guard < 1000000) {
        if (limit !== null) {
          if (step > 0 && current > limit) break;
          if (step < 0 && current < limit) break;
        }
        values.push(self instanceof PawFloat || !Number.isInteger(current) ? runtime.makeFloat(current) : current);
        if (limit === null && values.length >= 10000) break;
        current += step;
        guard += 1;
      }
      if (!block) {
        return makeEnumerator(runtime, () => values.map((value) => [value]), self, "step");
      }
      for (const value of values) {
        try {
          ctx.callProc(block, [value]);
        } catch (error) {
          if (error instanceof BreakSignal) return error.value;
          if (error instanceof NextSignal) continue;
          throw error;
        }
      }
      return self;
    },
  };
  h.defAll(numeric, shared);
  const arithmetic = {
    "+": (ctx, self, args) => numericBinary(runtime, ctx, self, args[0], "+", (a, b) => a + b),
    "-": (ctx, self, args) => numericBinary(runtime, ctx, self, args[0], "-", (a, b) => a - b),
    "*": (ctx, self, args) => numericBinary(runtime, ctx, self, args[0], "*", (a, b) => a * b),
    "/": (ctx, self, args) => numericBinary(runtime, ctx, self, args[0], "/", (a, b, floatMode) => {
      if (b === 0) {
        if (!floatMode) runtime.raise("ZeroDivisionError", "divided by 0");
        return a / b;
      }
      if (!floatMode && Number.isInteger(a) && Number.isInteger(b)) return Math.floor(a / b);
      return a / b;
    }),
    "**": (ctx, self, args) => numericBinary(runtime, ctx, self, args[0], "**", (a, b) => {
      const result = a ** b;
      return result;
    }),
    pow: (ctx, self, args) => ctx.call(self, "**", args),
  };
  h.defAll(integer, arithmetic);
  h.defAll(float, arithmetic);
  h.defAll(integer, {
    times: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => Array.from({ length: Math.max(0, self) }, (_, i) => [i]), self, "times");
      for (let i = 0; i < self; i += 1) {
        try {
          ctx.callProc(block, [i]);
        } catch (error) {
          if (error instanceof BreakSignal) return error.value;
          if (error instanceof NextSignal) continue;
          throw error;
        }
      }
      return self;
    },
    upto: (ctx, self, args, kwargs, block) => {
      const limit = runtime.expectInteger(args[0]);
      const values = [];
      for (let i = self; i <= limit; i += 1) values.push(i);
      if (!block) return makeEnumerator(runtime, () => values.map((value) => [value]), self, "upto");
      for (const value of values) ctx.callProc(block, [value]);
      return self;
    },
    downto: (ctx, self, args, kwargs, block) => {
      const limit = runtime.expectInteger(args[0]);
      const values = [];
      for (let i = self; i >= limit; i -= 1) values.push(i);
      if (!block) return makeEnumerator(runtime, () => values.map((value) => [value]), self, "downto");
      for (const value of values) ctx.callProc(block, [value]);
      return self;
    },
    succ: (ctx, self) => self + 1,
    next: (ctx, self) => self + 1,
    pred: (ctx, self) => self - 1,
    "even?": (ctx, self) => self % 2 === 0,
    "odd?": (ctx, self) => Math.abs(self % 2) === 1,
    chr: (ctx, self, args) => {
      if (self < 0 || self > 0x10ffff) runtime.raise("RangeError", `${self} out of char range`);
      void args;
      return h.str(String.fromCodePoint(self));
    },
    ord: (ctx, self) => self,
    to_s: (ctx, self, args) => {
      const base = args.length > 0 ? runtime.expectInteger(args[0]) : 10;
      if (base < 2 || base > 36) runtime.raise("ArgumentError", "invalid radix");
      return h.str(self.toString(base));
    },
    digits: (ctx, self, args) => {
      const base = args.length > 0 ? runtime.expectInteger(args[0]) : 10;
      if (self < 0) runtime.raise("MathDomainError", "out of domain");
      if (self === 0) return h.arr([0]);
      const out = [];
      let current = self;
      while (current > 0) {
        out.push(current % base);
        current = Math.floor(current / base);
      }
      return h.arr(out);
    },
    gcd: (ctx, self, args) => gcd(self, runtime.expectInteger(args[0])),
    lcm: (ctx, self, args) => {
      const other = runtime.expectInteger(args[0]);
      if (self === 0 || other === 0) return 0;
      return Math.abs((self / gcd(self, other)) * other);
    },
    gcdlcm: (ctx, self, args) => h.arr([ctx.call(self, "gcd", args), ctx.call(self, "lcm", args)]),
    "&": (ctx, self, args) => self & runtime.expectInteger(args[0]),
    "|": (ctx, self, args) => self | runtime.expectInteger(args[0]),
    "^": (ctx, self, args) => self ^ runtime.expectInteger(args[0]),
    "~": (ctx, self) => ~self,
    "<<": (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      if (count < 0) return self >> -count;
      return self * (2 ** count);
    },
    ">>": (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      if (count < 0) return self * (2 ** -count);
      return Math.floor(self / (2 ** count));
    },
    "[]": (ctx, self, args) => {
      const index = runtime.expectInteger(args[0]);
      if (index < 0) return 0;
      return Math.floor(Math.abs(self) / (2 ** index)) % 2;
    },
    bit_length: (ctx, self) => {
      if (self === 0) return 0;
      return Math.floor(Math.log2(Math.abs(self))) + 1;
    },
    size: () => 8,
    to_sym: (ctx, self) => runtime.raise("NoMethodError", "undefined method 'to_sym' for Integer"),
  });
  h.defClass(integer, "sqrt", (ctx, self, args) => {
    const value = runtime.expectInteger(args[0]);
    if (value < 0) runtime.raise("MathDomainError", "Numerical argument is out of domain");
    return Math.floor(Math.sqrt(value));
  });
  h.defAll(float, {
    "finite?": (ctx, self) => Number.isFinite(self),
    "infinite?": (ctx, self) => {
      if (self === Infinity) return 1;
      if (self === -Infinity) return -1;
      return null;
    },
    "nan?": (ctx, self) => Number.isNaN(self),
    to_s: (ctx, self) => h.str(floatToString(self)),
    inspect: (ctx, self) => h.str(floatToString(self)),
    next_float: (ctx, self) => self + Math.abs(self) * Number.EPSILON + Number.MIN_VALUE,
    prev_float: (ctx, self) => self - Math.abs(self) * Number.EPSILON - Number.MIN_VALUE,
    ceil: (ctx, self, args) => roundWithDigits(Math.ceil, val(self), args[0]),
    floor: (ctx, self, args) => roundWithDigits(Math.floor, val(self), args[0]),
    truncate: (ctx, self, args) => roundWithDigits(Math.trunc, val(self), args[0]),
  });
  float.constants.set("INFINITY", runtime.makeFloat(Infinity));
  float.constants.set("NAN", runtime.makeFloat(NaN));
  float.constants.set("MAX", runtime.makeFloat(Number.MAX_VALUE));
  float.constants.set("MIN", runtime.makeFloat(Number.MIN_VALUE));
  float.constants.set("EPSILON", runtime.makeFloat(Number.EPSILON));
  float.constants.set("DIG", 15);
  float.constants.set("MANT_DIG", 53);
  integer.constants.set("MAX", Number.MAX_SAFE_INTEGER);
  integer.constants.set("MIN", Number.MIN_SAFE_INTEGER);
}
export function numberToString(value) {
  if (Number.isInteger(value)) return String(value);
  return floatToString(value);
}
export function floatToString(value) {
  if (Number.isNaN(value)) return "NaN";
  if (value === Infinity) return "Infinity";
  if (value === -Infinity) return "-Infinity";
  let text = String(value);
  if (!text.includes(".") && !text.includes("e") && !text.includes("E")) {
    text += ".0";
  }
  return text;
}
function numericCompare(runtime, self, other, compute) {
  const otherValue = unwrapNumber(other);
  if (otherValue === null) {
    runtime.raise("ArgumentError", `comparison of ${runtime.typeName(self)} with ${runtime.typeName(other)} failed`);
  }
  return compute(unwrapNumber(self), otherValue);
}
function roundWithDigits(fn, value, digitsArg) {
  const digits = digitsArg === undefined || digitsArg === null ? 0 : Math.trunc(digitsArg);
  if (digits === 0) return fn(value);
  const factor = 10 ** digits;
  const result = fn(value * factor) / factor;
  return digits > 0 ? new PawFloat(result) : Math.trunc(result);
}
export function stringArg(runtime, value) {
  if (value instanceof PawString) return value.value;
  if (value instanceof PawSymbol) return value.name;
  return runtime.expectString(value);
}
export function regexpArg(runtime, ctx, value) {
  if (value instanceof PawRegexp) return value;
  if (value instanceof PawString) return runtime.makeRegexp(escapeRegexp(value.value), "");
  runtime.raise("TypeError", `wrong argument type ${runtime.typeName(value)} (expected Regexp)`);
  return null;
}
export function escapeRegexp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
export function jsRegexpFor(regexp, global = false) {
  let flags = regexp.js.flags.replace("d", "");
  if (global && !flags.includes("g")) flags += "g";
  return new RegExp(regexp.js.source, flags);
}
export function setMatchData(ctx, runtime, regexp, text, jsMatch) {
  if (!jsMatch) {
    if (ctx.frame) ctx.frame.matchData = null;
    return null;
  }
  const match = new PawMatch(regexp, text, jsMatch);
  match.klass = runtime.classes.get("MatchData");
  if (ctx.frame) ctx.frame.matchData = match;
  return match;
}
function installString(runtime, h) {
  const stringClass = h.cls("String");
  h.defClass(stringClass, "new", (ctx, self, args, kwargs) => {
    let text = args.length > 0 ? stringArg(runtime, args[0]) : "";
    const value = h.str(text);
    if (kwargs && kwargs.has("capacity")) void kwargs;
    return value;
  });
  const table = {
    length: (ctx, self) => [...self.value].length,
    size: (ctx, self) => [...self.value].length,
    bytesize: (ctx, self) => new TextEncoder().encode(self.value).length,
    "empty?": (ctx, self) => self.value.length === 0,
    to_s: (ctx, self) => self,
    to_str: (ctx, self) => self,
    inspect: (ctx, self) => h.str(inspectBasic(self)),
    to_sym: (ctx, self) => h.sym(self.value),
    intern: (ctx, self) => h.sym(self.value),
    to_i: (ctx, self, args) => {
      const base = args.length > 0 ? runtime.expectInteger(args[0]) : 10;
      const text = self.value.trim();
      const match = /^[+-]?[0-9a-zA-Z_]+/.exec(text);
      if (!match) return 0;
      const parsed = parseInt(match[0].replace(/_/g, ""), base);
      return Number.isNaN(parsed) ? 0 : parsed;
    },
    to_f: (ctx, self) => {
      const match = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(self.value.trim());
      return runtime.makeFloat(match ? parseFloat(match[0]) : 0.0);
    },
    to_c: (ctx, self) => {
      const object = new PawObject(h.cls("Complex"));
      const match = /^([+-]?[\d.]+)([+-][\d.]+)i$/.exec(self.value.trim());
      object.data = match
        ? { real: parseFloat(match[1]), imaginary: parseFloat(match[2]) }
        : { real: parseFloat(self.value) || 0, imaginary: 0 };
      object.frozen = true;
      return object;
    },
    to_r: (ctx, self) => ctx.call(self, "to_f", []).to_r ? null : null,
    upcase: (ctx, self) => h.str(self.value.toUpperCase()),
    downcase: (ctx, self) => h.str(self.value.toLowerCase()),
    capitalize: (ctx, self) => {
      if (self.value.length === 0) return h.str("");
      return h.str(self.value[0].toUpperCase() + self.value.slice(1).toLowerCase());
    },
    swapcase: (ctx, self) => h.str(Array.from(self.value, (ch) => {
      if (ch === ch.toUpperCase()) return ch.toLowerCase();
      return ch.toUpperCase();
    }).join("")),
    "upcase!": (ctx, self) => mutateString(runtime, self, self.value.toUpperCase()),
    "downcase!": (ctx, self) => mutateString(runtime, self, self.value.toLowerCase()),
    "capitalize!": (ctx, self) => mutateString(runtime, self, ctx.call(self, "capitalize", []).value),
    "swapcase!": (ctx, self) => mutateString(runtime, self, ctx.call(self, "swapcase", []).value),
    reverse: (ctx, self) => h.str([...self.value].reverse().join("")),
    "reverse!": (ctx, self) => mutateString(runtime, self, [...self.value].reverse().join("")),
    strip: (ctx, self) => h.str(self.value.replace(/^\s+|\s+$/g, "")),
    lstrip: (ctx, self) => h.str(self.value.replace(/^\s+/, "")),
    rstrip: (ctx, self) => h.str(self.value.replace(/\s+$/, "")),
    "strip!": (ctx, self) => mutateString(runtime, self, self.value.trim(), true),
    "lstrip!": (ctx, self) => mutateString(runtime, self, self.value.replace(/^\s+/, ""), true),
    "rstrip!": (ctx, self) => mutateString(runtime, self, self.value.replace(/\s+$/, ""), true),
    chomp: (ctx, self, args) => {
      let text = self.value;
      if (args.length > 0 && args[0] !== null) {
        const separator = stringArg(runtime, args[0]);
        if (separator === "") {
          text = text.replace(/(\r\n|\n|\r)+$/, "");
        } else if (text.endsWith(separator)) {
          text = text.slice(0, -separator.length);
        }
      } else {
        text = text.replace(/\r\n$|\n$|\r$/, "");
      }
      return h.str(text);
    },
    "chomp!": (ctx, self, args) => mutateString(runtime, self, ctx.call(self, "chomp", args).value, true),
    chop: (ctx, self) => {
      if (self.value.endsWith("\r\n")) return h.str(self.value.slice(0, -2));
      return h.str(self.value.slice(0, -1));
    },
    "chop!": (ctx, self) => mutateString(runtime, self, ctx.call(self, "chop", []).value, true),
    "+": (ctx, self, args) => h.str(self.value + stringArg(runtime, args[0])),
    "*": (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      if (count < 0) runtime.raise("ArgumentError", "negative argument");
      return h.str(self.value.repeat(count));
    },
    "<<": (ctx, self, args) => {
      runtime.checkFrozen(self);
      if (typeof args[0] === "number") {
        self.value += String.fromCodePoint(args[0]);
      } else {
        self.value += stringArg(runtime, args[0]);
      }
      return self;
    },
    concat: (ctx, self, args) => {
      runtime.checkFrozen(self);
      for (const arg of args) {
        if (typeof arg === "number") self.value += String.fromCodePoint(arg);
        else self.value += stringArg(runtime, arg);
      }
      return self;
    },
    prepend: (ctx, self, args) => {
      runtime.checkFrozen(self);
      const prefix = args.map((arg) => stringArg(runtime, arg)).join("");
      self.value = prefix + self.value;
      return self;
    },
    replace: (ctx, self, args) => {
      runtime.checkFrozen(self);
      self.value = stringArg(runtime, args[0]);
      return self;
    },
    clear: (ctx, self) => {
      runtime.checkFrozen(self);
      self.value = "";
      return self;
    },
    insert: (ctx, self, args) => {
      runtime.checkFrozen(self);
      let index = runtime.expectInteger(args[0]);
      const text = stringArg(runtime, args[1]);
      if (index < 0) index = self.value.length + index + 1;
      if (index < 0 || index > self.value.length) runtime.raise("IndexError", "index out of string");
      self.value = self.value.slice(0, index) + text + self.value.slice(index);
      return self;
    },
    "==": (ctx, self, args) => args[0] instanceof PawString && self.value === args[0].value,
    "eql?": (ctx, self, args) => args[0] instanceof PawString && self.value === args[0].value,
    "===": (ctx, self, args) => args[0] instanceof PawString && self.value === args[0].value,
    "<=>": (ctx, self, args) => {
      if (!(args[0] instanceof PawString)) return null;
      if (self.value < args[0].value) return -1;
      if (self.value > args[0].value) return 1;
      return 0;
    },
    "<": (ctx, self, args) => compareString(runtime, self, args[0]) < 0,
    ">": (ctx, self, args) => compareString(runtime, self, args[0]) > 0,
    "<=": (ctx, self, args) => compareString(runtime, self, args[0]) <= 0,
    ">=": (ctx, self, args) => compareString(runtime, self, args[0]) >= 0,
    "casecmp?": (ctx, self, args) => {
      if (!(args[0] instanceof PawString)) return null;
      return self.value.toLowerCase() === args[0].value.toLowerCase();
    },
    casecmp: (ctx, self, args) => {
      if (!(args[0] instanceof PawString)) return null;
      const a = self.value.toLowerCase();
      const b = args[0].value.toLowerCase();
      if (a < b) return -1;
      if (a > b) return 1;
      return 0;
    },
    "include?": (ctx, self, args) => self.value.includes(stringArg(runtime, args[0])),
    "start_with?": (ctx, self, args) => args.some((arg) => {
      if (arg instanceof PawRegexp) return jsRegexpFor(arg).test(self.value) && self.value.search(jsRegexpFor(arg)) === 0;
      return self.value.startsWith(stringArg(runtime, arg));
    }),
    "end_with?": (ctx, self, args) => args.some((arg) => self.value.endsWith(stringArg(runtime, arg))),
    index: (ctx, self, args) => {
      const offset = args.length > 1 ? runtime.expectInteger(args[1]) : 0;
      const start = offset < 0 ? Math.max(0, self.value.length + offset) : offset;
      if (args[0] instanceof PawRegexp) {
        const js = jsRegexpFor(args[0]);
        const match = js.exec(self.value.slice(start));
        if (!match) {
          setMatchData(ctx, runtime, args[0], self.value, null);
          return null;
        }
        const full = jsRegexpFor(args[0]).exec(self.value.slice(start));
        void full;
        setMatchData(ctx, runtime, args[0], self.value, matchWithOffset(match, start));
        return start + match.index;
      }
      const needle = stringArg(runtime, args[0]);
      const found = self.value.indexOf(needle, start);
      return found === -1 ? null : found;
    },
    rindex: (ctx, self, args) => {
      const offset = args.length > 1 ? runtime.expectInteger(args[1]) : self.value.length;
      const start = offset < 0 ? self.value.length + offset : offset;
      if (args[0] instanceof PawRegexp) {
        const js = jsRegexpFor(args[0], true);
        let last = null;
        let match;
        while ((match = js.exec(self.value)) !== null) {
          if (match.index <= start) last = match;
          if (match[0].length === 0) js.lastIndex += 1;
        }
        if (!last) return null;
        setMatchData(ctx, runtime, args[0], self.value, last);
        return last.index;
      }
      const needle = stringArg(runtime, args[0]);
      const found = self.value.lastIndexOf(needle, start);
      return found === -1 ? null : found;
    },
    count: (ctx, self, args) => {
      let sets = args.map((arg) => charSet(stringArg(runtime, arg)));
      let total = 0;
      for (const ch of self.value) {
        if (sets.every((set) => set.has(ch))) total += 1;
      }
      return total;
    },
    delete: (ctx, self, args) => {
      const sets = args.map((arg) => charSet(stringArg(runtime, arg)));
      return h.str(Array.from(self.value).filter((ch) => !sets.every((set) => set.has(ch))).join(""));
    },
    "delete!": (ctx, self, args) => mutateString(runtime, self, ctx.call(self, "delete", args).value, true),
    squeeze: (ctx, self, args) => {
      const sets = args.map((arg) => charSet(stringArg(runtime, arg)));
      let out = "";
      let previous = null;
      for (const ch of self.value) {
        const applies = sets.length === 0 || sets.every((set) => set.has(ch));
        if (applies && ch === previous) continue;
        out += ch;
        previous = ch;
      }
      return h.str(out);
    },
    "squeeze!": (ctx, self, args) => mutateString(runtime, self, ctx.call(self, "squeeze", args).value, true),
    tr: (ctx, self, args) => {
      const from = expandCharSpec(stringArg(runtime, args[0]));
      const to = expandCharSpec(stringArg(runtime, args[1]));
      const negate = stringArg(runtime, args[0]).startsWith("^");
      let out = "";
      for (const ch of self.value) {
        const index = from.indexOf(ch);
        if (negate) {
          if (index === -1) out += to.length > 0 ? to[to.length - 1] : "";
          else out += ch;
        } else if (index !== -1) {
          if (to.length > 0) out += to[Math.min(index, to.length - 1)];
        } else {
          out += ch;
        }
      }
      return h.str(out);
    },
    "tr!": (ctx, self, args) => mutateString(runtime, self, ctx.call(self, "tr", args).value, true),
    tr_s: (ctx, self, args) => {
      const translated = ctx.call(self, "tr", args).value;
      return h.str(translated.replace(/(.)\1+/g, "$1"));
    },
    center: (ctx, self, args) => padString(self.value, args, runtime, "center"),
    ljust: (ctx, self, args) => padString(self.value, args, runtime, "left"),
    rjust: (ctx, self, args) => padString(self.value, args, runtime, "right"),
    chars: (ctx, self, args, kwargs, block) => {
      const items = [...self.value].map((ch) => h.str(ch));
      if (block) {
        for (const item of items) ctx.callProc(block, [item]);
        return self;
      }
      return h.arr(items);
    },
    each_char: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => [...self.value].map((ch) => [h.str(ch)]), self, "each_char");
      for (const ch of self.value) ctx.callProc(block, [h.str(ch)]);
      return self;
    },
    bytes: (ctx, self, args, kwargs, block) => {
      const items = Array.from(new TextEncoder().encode(self.value));
      if (block) {
        for (const item of items) ctx.callProc(block, [item]);
        return self;
      }
      return h.arr(items);
    },
    each_byte: (ctx, self, args, kwargs, block) => {
      const items = Array.from(new TextEncoder().encode(self.value));
      if (!block) return makeEnumerator(runtime, () => items.map((item) => [item]), self, "each_byte");
      for (const item of items) ctx.callProc(block, [item]);
      return self;
    },
    codepoints: (ctx, self, args, kwargs, block) => {
      const items = [...self.value].map((ch) => ch.codePointAt(0));
      if (block) {
        for (const item of items) ctx.callProc(block, [item]);
        return self;
      }
      return h.arr(items);
    },
    each_codepoint: (ctx, self, args, kwargs, block) => ctx.call(self, "codepoints", args, kwargs, block),
    lines: (ctx, self, args, kwargs, block) => {
      const separator = args.length > 0 && args[0] !== null ? stringArg(runtime, args[0]) : "\n";
      const items = splitLines(self.value, separator).map((line) => h.str(line));
      if (block) {
        for (const item of items) ctx.callProc(block, [item]);
        return self;
      }
      return h.arr(items);
    },
    each_line: (ctx, self, args, kwargs, block) => {
      if (!block) {
        return makeEnumerator(runtime, () => ctx.call(self, "lines", args).items.map((item) => [item]), self, "each_line");
      }
      return ctx.call(self, "lines", args, kwargs, block);
    },
    split: (ctx, self, args) => splitString(runtime, h, ctx, self.value, args),
    partition: (ctx, self, args) => partitionString(runtime, h, ctx, self.value, args[0], false),
    rpartition: (ctx, self, args) => partitionString(runtime, h, ctx, self.value, args[0], true),
    scan: (ctx, self, args, kwargs, block) => {
      const regexp = regexpArg(runtime, ctx, args[0]);
      const js = jsRegexpFor(regexp, true);
      const out = [];
      let match;
      while ((match = js.exec(self.value)) !== null) {
        setMatchData(ctx, runtime, regexp, self.value, match);
        let item;
        if (match.length > 1) {
          item = h.arr(match.slice(1).map((part) => (part === undefined ? null : h.str(part))));
        } else {
          item = h.str(match[0]);
        }
        if (block) ctx.callProc(block, [item]);
        else out.push(item);
        if (match[0].length === 0) js.lastIndex += 1;
      }
      return block ? self : h.arr(out);
    },
    match: (ctx, self, args, kwargs, block) => {
      const regexp = regexpArg(runtime, ctx, args[0]);
      const offset = args.length > 1 ? runtime.expectInteger(args[1]) : 0;
      const start = offset < 0 ? Math.max(0, self.value.length + offset) : offset;
      const js = jsRegexpFor(regexp);
      const match = js.exec(self.value.slice(start));
      if (!match) {
        setMatchData(ctx, runtime, regexp, self.value, null);
        return null;
      }
      const adjusted = matchWithOffset(match, start);
      const matchData = setMatchData(ctx, runtime, regexp, self.value, adjusted);
      if (block) return ctx.callProc(block, [matchData]);
      return matchData;
    },
    "match?": (ctx, self, args) => {
      const regexp = regexpArg(runtime, ctx, args[0]);
      const offset = args.length > 1 ? runtime.expectInteger(args[1]) : 0;
      return jsRegexpFor(regexp).test(self.value.slice(offset));
    },
    "=~": (ctx, self, args) => {
      if (args[0] instanceof PawRegexp) {
        const match = jsRegexpFor(args[0]).exec(self.value);
        if (!match) {
          setMatchData(ctx, runtime, args[0], self.value, null);
          return null;
        }
        setMatchData(ctx, runtime, args[0], self.value, match);
        return match.index;
      }
      if (args[0] instanceof PawString) {
        return ctx.call(args[0], "=~", [self]);
      }
      return null;
    },
    sub: (ctx, self, args, kwargs, block) => substituteString(runtime, h, ctx, self, args, block, false),
    gsub: (ctx, self, args, kwargs, block) => substituteString(runtime, h, ctx, self, args, block, true),
    "sub!": (ctx, self, args, kwargs, block) => {
      const result = substituteString(runtime, h, ctx, self, args, block, false);
      return mutateString(runtime, self, result.value, true);
    },
    "gsub!": (ctx, self, args, kwargs, block) => {
      const result = substituteString(runtime, h, ctx, self, args, block, true);
      return mutateString(runtime, self, result.value, true);
    },
    "[]": (ctx, self, args) => stringSlice(runtime, h, ctx, self, args),
    slice: (ctx, self, args) => stringSlice(runtime, h, ctx, self, args),
    "[]=": (ctx, self, args) => stringAssign(runtime, h, ctx, self, args),
    ord: (ctx, self) => {
      if (self.value.length === 0) runtime.raise("ArgumentError", "empty string");
      return self.value.codePointAt(0);
    },
    chr: (ctx, self) => h.str(self.value.charAt(0)),
    getbyte: (ctx, self, args) => {
      const bytes = new TextEncoder().encode(self.value);
      let index = runtime.expectInteger(args[0]);
      if (index < 0) index += bytes.length;
      return index >= 0 && index < bytes.length ? bytes[index] : null;
    },
    setbyte: (ctx, self, args) => {
      runtime.checkFrozen(self);
      const bytes = Array.from(new TextEncoder().encode(self.value));
      let index = runtime.expectInteger(args[0]);
      if (index < 0) index += bytes.length;
      if (index < 0 || index >= bytes.length) runtime.raise("IndexError", "index out of string");
      bytes[index] = runtime.expectInteger(args[1]) & 0xff;
      self.value = new TextDecoder().decode(new Uint8Array(bytes));
      return args[1];
    },
    succ: (ctx, self) => h.str(succString(self.value)),
    next: (ctx, self) => h.str(succString(self.value)),
    "succ!": (ctx, self) => mutateString(runtime, self, succString(self.value)),
    upto: (ctx, self, args, kwargs, block) => {
      const limit = stringArg(runtime, args[0]);
      const exclusive = isTruthy(args[1]);
      const values = [];
      let current = self.value;
      let guard = 0;
      while (guard < 100000) {
        if (exclusive ? current >= limit : current > limit) break;
        if (current.length > limit.length && current > limit) break;
        values.push(self instanceof PawFloat || !Number.isInteger(current) ? runtime.makeFloat(current) : current);
        if (current === limit) break;
        current = succString(current);
        guard += 1;
      }
      if (!block) return makeEnumerator(runtime, () => values.map((value) => [h.str(value)]), self, "upto");
      for (const value of values) ctx.callProc(block, [h.str(value)]);
      return self;
    },
    "%": (ctx, self, args) => {
      const values = args[0] instanceof PawArray ? args[0].items : [args[0]];
      return h.str(formatString(runtime, ctx, [self, ...values]));
    },
    crypt: (ctx, self, args) => h.str(`${self.value}:${stringArg(runtime, args[0])}`),
    dump: (ctx, self) => h.str(inspectBasic(self)),
    undump: (ctx, self) => h.str(self.value),
    encode: (ctx, self, args) => h.str(self.value),
    force_encoding: (ctx, self, args) => {
      runtime.checkFrozen(self);
      void args;
      return self;
    },
    encoding: () => {
      const object = new PawObject(h.cls("Encoding"));
      object.data = { name: "UTF-8", inspectText: "#<Encoding:UTF-8>" };
      return object;
    },
    "valid_encoding?": () => true,
    "ascii_only?": (ctx, self) => /^[\x00-\x7f]*$/.test(self.value),
    unpack: (ctx, self, args) => unpackString(runtime, h, self.value, stringArg(runtime, args[0])),
    unpack1: (ctx, self, args) => {
      const result = unpackString(runtime, h, self.value, stringArg(runtime, args[0]));
      return result.items.length > 0 ? result.items[0] : null;
    },
    hex: (ctx, self) => parseInt(self.value.trim(), 16) || 0,
    oct: (ctx, self) => parseInt(self.value.trim(), 8) || 0,
    sum: (ctx, self, args) => {
      const bits = args.length > 0 ? runtime.expectInteger(args[0]) : 16;
      let total = 0;
      for (const byte of new TextEncoder().encode(self.value)) total += byte;
      if (bits > 0) total %= 2 ** bits;
      return total;
    },
    scrub: (ctx, self) => h.str(self.value),
    unicode_normalize: (ctx, self, args) => {
      const form = args[0] instanceof PawSymbol ? args[0].name.toUpperCase() : "NFC";
      return h.str(self.value.normalize(form));
    },
    grapheme_clusters: (ctx, self) => h.arr([...self.value].map((ch) => h.str(ch))),
    each_grapheme_cluster: (ctx, self, args, kwargs, block) => ctx.call(self, "chars", args, kwargs, block),
  };
  h.defAll(stringClass, table);
  h.defClass(stringClass, "try_convert", (ctx, self, args) => {
    if (args[0] instanceof PawString) return args[0];
    const converted = runtime.tryConvert(args[0], "to_str");
    return converted instanceof PawString ? converted : null;
  });
}
export function mutateString(runtime, self, nextValue, nilIfSame = false) {
  runtime.checkFrozen(self);
  if (nilIfSame && self.value === nextValue) return null;
  self.value = nextValue;
  return self;
}
function compareString(runtime, self, other) {
  if (!(other instanceof PawString)) {
    runtime.raise("ArgumentError", `comparison of String with ${runtime.typeName(other)} failed`);
  }
  if (self.value < other.value) return -1;
  if (self.value > other.value) return 1;
  return 0;
}
export function matchWithOffset(match, offset) {
  const adjusted = [...match];
  adjusted.index = match.index + offset;
  adjusted.input = match.input;
  adjusted.groups = match.groups;
  return adjusted;
}
export function charSet(spec) {
  const chars = expandCharSpec(spec);
  return new Set(chars);
}
export function expandCharSpec(spec) {
  let text = String(spec);
  let negate = false;
  if (text.startsWith("^") && text.length > 1) {
    negate = true;
    text = text.slice(1);
  }
  const chars = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\" && i + 1 < text.length) {
      chars.push(text[i + 1]);
      i += 1;
      continue;
    }
    if (text[i + 1] === "-" && i + 2 < text.length) {
      const start = text.codePointAt(i);
      const end = text.codePointAt(i + 2);
      if (start <= end) {
        for (let code = start; code <= end; code += 1) chars.push(String.fromCodePoint(code));
      }
      i += 2;
      continue;
    }
    chars.push(text[i]);
  }
  if (!negate) return chars;
  const excluded = new Set(chars);
  const out = [];
  for (let code = 0; code < 256; code += 1) {
    const ch = String.fromCodePoint(code);
    if (!excluded.has(ch)) out.push(ch);
  }
  return out;
}
function padString(text, args, runtime, mode) {
  const width = runtime.expectInteger(args[0]);
  const padding = args.length > 1 ? stringArg(runtime, args[1]) : " ";
  if (padding.length === 0) runtime.raise("ArgumentError", "zero width padding");
  if (text.length >= width) return runtime.makeString(text);
  const needed = width - text.length;
  const makePad = (count) => padding.repeat(Math.ceil(count / padding.length)).slice(0, count);
  if (mode === "left") return runtime.makeString(text + makePad(needed));
  if (mode === "right") return runtime.makeString(makePad(needed) + text);
  const left = Math.floor(needed / 2);
  const right = needed - left;
  return runtime.makeString(makePad(left) + text + makePad(right));
}
export function splitLines(text, separator) {
  if (text.length === 0) return [];
  if (separator === "") return [...text];
  const parts = [];
  let start = 0;
  while (start < text.length) {
    const index = text.indexOf(separator, start);
    if (index === -1) {
      parts.push(text.slice(start));
      break;
    }
    parts.push(text.slice(start, index + separator.length));
    start = index + separator.length;
  }
  return parts;
}
function splitString(runtime, h, ctx, text, args) {
  let pattern = args.length > 0 ? args[0] : null;
  let limit = args.length > 1 ? runtime.expectInteger(args[1]) : 0;
  if (pattern === null) {
    const separator = runtime.globals.get("$;");
    pattern = separator instanceof PawString ? separator : h.str(" ");
  }
  let parts;
  if (pattern instanceof PawString && pattern.value === " ") {
    parts = text.trim().length === 0 ? [] : text.trim().split(/\s+/);
    if (limit > 0 && parts.length > limit) {
      const head = parts.slice(0, limit - 1);
      const rest = text.trim().split(/\s+/, limit);
      void rest;
      parts = [...head, parts.slice(limit - 1).join(" ")];
    }
    return h.arr(parts.map((part) => h.str(part)));
  }
  if (pattern instanceof PawString && pattern.value === "") {
    parts = [...text];
    if (limit > 0 && parts.length > limit) {
      parts = [...parts.slice(0, limit - 1), parts.slice(limit - 1).join("")];
    }
    return h.arr(parts.map((part) => h.str(part)));
  }
  if (pattern instanceof PawRegexp) {
    const js = jsRegexpFor(pattern, true);
    parts = [];
    let lastIndex = 0;
    let match;
    while ((match = js.exec(text)) !== null) {
      if (limit > 0 && parts.length >= limit - 1) break;
      parts.push(text.slice(lastIndex, match.index));
      for (let i = 1; i < match.length; i += 1) {
        parts.push(match[i] === undefined ? null : match[i]);
      }
      lastIndex = match.index + match[0].length;
      if (match[0].length === 0) {
        if (lastIndex < text.length) {
          parts[parts.length - 1] += text[lastIndex];
          lastIndex += 1;
          js.lastIndex = lastIndex;
        } else {
          break;
        }
      }
    }
    parts.push(text.slice(lastIndex));
  } else {
    const separator = stringArg(runtime, pattern);
    if (limit > 0) {
      parts = [];
      let rest = text;
      while (parts.length < limit - 1) {
        const index = rest.indexOf(separator);
        if (index === -1) break;
        parts.push(rest.slice(0, index));
        rest = rest.slice(index + separator.length);
      }
      parts.push(rest);
    } else {
      parts = text.split(separator);
    }
  }
  if (limit === 0) {
    while (parts.length > 0 && (parts[parts.length - 1] === "" || parts[parts.length - 1] === null)) {
      if (parts[parts.length - 1] === null) break;
      parts.pop();
    }
  }
  void ctx;
  return h.arr(parts.map((part) => (part === null ? null : h.str(part))));
}
function partitionString(runtime, h, ctx, text, pattern, fromRight) {
  let index = -1;
  let matched = "";
  if (pattern instanceof PawRegexp) {
    const js = jsRegexpFor(pattern, fromRight);
    if (fromRight) {
      let match;
      let last = null;
      while ((match = js.exec(text)) !== null) {
        last = match;
        if (match[0].length === 0) js.lastIndex += 1;
      }
      if (last) {
        index = last.index;
        matched = last[0];
        setMatchData(ctx, runtime, pattern, text, last);
      }
    } else {
      const match = js.exec(text);
      if (match) {
        index = match.index;
        matched = match[0];
        setMatchData(ctx, runtime, pattern, text, match);
      }
    }
  } else {
    matched = stringArg(runtime, pattern);
    index = fromRight ? text.lastIndexOf(matched) : text.indexOf(matched);
  }
  if (index === -1) {
    if (fromRight) return h.arr([h.str(""), h.str(""), h.str(text)]);
    return h.arr([h.str(text), h.str(""), h.str("")]);
  }
  return h.arr([
    h.str(text.slice(0, index)),
    h.str(matched),
    h.str(text.slice(index + matched.length)),
  ]);
}
function substituteString(runtime, h, ctx, self, args, block, global) {
  const pattern = args[0];
  const replacement = args.length > 1 ? args[1] : null;
  if (!block && replacement === null && !(replacement instanceof PawHash)) {
    return makeEnumerator(runtime, () => [[self]], self, global ? "gsub" : "sub");
  }
  const regexp = pattern instanceof PawRegexp ? pattern : runtime.makeRegexp(escapeRegexp(stringArg(runtime, pattern)), "");
  const js = jsRegexpFor(regexp, global);
  let replaced = false;
  const result = self.value.replace(js, (...matchArgs) => {
    replaced = true;
    const matchText = matchArgs[0];
    const groups = typeof matchArgs[matchArgs.length - 1] === "object" ? matchArgs[matchArgs.length - 1] : undefined;
    const offset = groups ? matchArgs[matchArgs.length - 3] : matchArgs[matchArgs.length - 2];
    const captures = matchArgs.slice(1, groups ? -3 : -2);
    const fakeMatch = [matchText, ...captures];
    fakeMatch.index = offset;
    fakeMatch.input = self.value;
    fakeMatch.groups = groups;
    setMatchData(ctx, runtime, regexp, self.value, fakeMatch);
    if (block) {
      const value = ctx.callProc(block, [h.str(matchText)]);
      return runtime.toString(value);
    }
    if (replacement instanceof PawHash) {
      const entry = replacement.getEntry(h.str(matchText));
      return entry ? runtime.toString(entry.value) : "";
    }
    let text = stringArg(runtime, replacement);
    text = text.replace(/\\(\d+|&|`|'|\+|k<([^>]+)>)/g, (whole, ref, named) => {
      if (ref === "&") return matchText;
      if (ref === "`") return self.value.slice(0, offset);
      if (ref === "'") return self.value.slice(offset + matchText.length);
      if (ref === "+") {
        for (let i = captures.length - 1; i >= 0; i -= 1) {
          if (captures[i] !== undefined) return captures[i];
        }
        return "";
      }
      if (named) return groups && groups[named] !== undefined ? groups[named] : "";
      const index = Number(ref);
      if (index === 0) return matchText;
      return captures[index - 1] ?? "";
    });
    text = text.replace(/\\\\/g, "\\");
    return text;
  });
  void replaced;
  return h.str(result);
}
function stringSlice(runtime, h, ctx, self, args) {
  const text = self.value;
  if (args.length === 1 && args[0] instanceof PawRange) {
    const range = args[0];
    let begin = range.begin === null ? 0 : runtime.expectInteger(range.begin);
    let end = range.end === null ? text.length - 1 : runtime.expectInteger(range.end);
    if (begin < 0) begin += text.length;
    if (end < 0) end += text.length;
    if (range.excludeEnd) end -= 1;
    if (begin < 0 || begin > text.length) return null;
    if (end < begin) return h.str("");
    return h.str(text.slice(begin, end + 1));
  }
  if (args.length === 1 && args[0] instanceof PawRegexp) {
    const match = jsRegexpFor(args[0]).exec(text);
    if (!match) {
      setMatchData(ctx, runtime, args[0], text, null);
      return null;
    }
    setMatchData(ctx, runtime, args[0], text, match);
    return h.str(match[0]);
  }
  if (args.length === 2 && args[0] instanceof PawRegexp) {
    const match = jsRegexpFor(args[0]).exec(text);
    if (!match) return null;
    setMatchData(ctx, runtime, args[0], text, match);
    const index = typeof args[1] === "number" ? args[1] : null;
    if (index !== null) {
      const part = match[index < 0 ? match.length + index : index];
      return part === undefined ? null : h.str(part);
    }
    const name = stringArg(runtime, args[1]);
    const part = match.groups ? match.groups[name] : undefined;
    return part === undefined ? null : h.str(part);
  }
  if (args.length === 1 && args[0] instanceof PawString) {
    return text.includes(args[0].value) ? h.str(args[0].value) : null;
  }
  let index = runtime.expectInteger(args[0]);
  if (index < 0) index += text.length;
  if (args.length === 1) {
    if (index < 0 || index >= text.length) return null;
    return h.str(text[index]);
  }
  const length = runtime.expectInteger(args[1]);
  if (length < 0) return null;
  if (index < 0 || index > text.length) return null;
  return h.str(text.slice(index, index + length));
}
function stringAssign(runtime, h, ctx, self, args) {
  runtime.checkFrozen(self);
  const replacement = stringArg(runtime, args[args.length - 1]);
  const text = self.value;
  if (args.length === 2 && args[0] instanceof PawRange) {
    const range = args[0];
    let begin = range.begin === null ? 0 : runtime.expectInteger(range.begin);
    let end = range.end === null ? text.length - 1 : runtime.expectInteger(range.end);
    if (begin < 0) begin += text.length;
    if (end < 0) end += text.length;
    if (range.excludeEnd) end -= 1;
    self.value = text.slice(0, begin) + replacement + text.slice(end + 1);
    return args[args.length - 1];
  }
  if (args.length === 2 && (args[0] instanceof PawString || args[0] instanceof PawRegexp)) {
    const pattern = args[0] instanceof PawRegexp ? args[0] : runtime.makeRegexp(escapeRegexp(args[0].value), "");
    const match = jsRegexpFor(pattern).exec(text);
    if (!match) runtime.raise("IndexError", "string not matched");
    setMatchData(ctx, runtime, pattern, text, match);
    self.value = text.slice(0, match.index) + replacement + text.slice(match.index + match[0].length);
    return args[args.length - 1];
  }
  let index = runtime.expectInteger(args[0]);
  if (index < 0) index += text.length;
  if (args.length === 2) {
    if (index < 0 || index >= text.length) runtime.raise("IndexError", "index out of string");
    self.value = text.slice(0, index) + replacement + text.slice(index + 1);
    return args[args.length - 1];
  }
  const length = runtime.expectInteger(args[1]);
  if (index < 0 || index > text.length) runtime.raise("IndexError", "index out of string");
  self.value = text.slice(0, index) + replacement + text.slice(index + length);
  return args[args.length - 1];
}
export function succString(text) {
  if (text.length === 0) return text;
  const chars = [...text];
  let carry = true;
  for (let i = chars.length - 1; i >= 0 && carry; i -= 1) {
    const ch = chars[i];
    if (/[0-9]/.test(ch)) {
      if (ch === "9") chars[i] = "0";
      else {
        chars[i] = String(Number(ch) + 1);
        carry = false;
      }
    } else if (/[a-yA-Y]/.test(ch)) {
      chars[i] = String.fromCodePoint(ch.codePointAt(0) + 1);
      carry = false;
    } else if (ch === "z" || ch === "Z") {
      chars[i] = ch === "z" ? "a" : "A";
    } else if (/[a-zA-Z0-9]/.test(ch)) {
      carry = false;
    }
  }
  if (carry) {
    const firstAlnum = chars.find((ch) => /[a-zA-Z0-9]/.test(ch));
    let prefix = "1";
    if (firstAlnum && /[a-z]/.test(firstAlnum)) prefix = "a";
    if (firstAlnum && /[A-Z]/.test(firstAlnum)) prefix = "A";
    const insertAt = chars.findIndex((ch) => /[a-zA-Z0-9]/.test(ch));
    if (insertAt === -1) return `${text}${String.fromCodePoint(text.codePointAt(text.length - 1) + 1)}`;
    chars.splice(insertAt, 0, prefix);
  }
  return chars.join("");
}
function unpackString(runtime, h, text, format) {
  const bytes = new TextEncoder().encode(text);
  const out = [];
  let offset = 0;
  const tokens = format.match(/[A-Za-z*][0-9*]*/g) || [];
  for (const token of tokens) {
    const kind = token[0];
    const countText = token.slice(1);
    const count = countText === "*" ? Infinity : countText === "" ? 1 : Number(countText);
    if (kind === "C" || kind === "c") {
      const total = count === Infinity ? bytes.length - offset : count;
      for (let i = 0; i < total && offset < bytes.length; i += 1) {
        out.push(kind === "c" && bytes[offset] > 127 ? bytes[offset] - 256 : bytes[offset]);
        offset += 1;
      }
    } else if (kind === "A" || kind === "a" || kind === "Z") {
      const total = count === Infinity ? bytes.length - offset : count;
      let slice = new TextDecoder().decode(bytes.slice(offset, offset + total));
      offset += total;
      if (kind === "A") slice = slice.replace(/[\0 ]+$/, "");
      if (kind === "Z") slice = slice.split("\0")[0];
      out.push(h.str(slice));
    } else if (kind === "H" || kind === "h") {
      const total = count === Infinity ? (bytes.length - offset) * 2 : count;
      let hex = "";
      for (let i = 0; i < Math.ceil(total / 2) && offset < bytes.length; i += 1) {
        hex += bytes[offset].toString(16).padStart(2, "0");
        offset += 1;
      }
      out.push(h.str(hex.slice(0, total)));
    } else if (kind === "S" || kind === "s" || kind === "L" || kind === "l" || kind === "Q" || kind === "q") {
      const size = kind === "S" || kind === "s" ? 2 : kind === "L" || kind === "l" ? 4 : 8;
      const total = count === Infinity ? Math.floor((bytes.length - offset) / size) : count;
      for (let i = 0; i < total; i += 1) {
        let value = 0;
        for (let j = size - 1; j >= 0; j -= 1) {
          value = value * 256 + (bytes[offset + j] || 0);
        }
        offset += size;
        out.push(value);
      }
    } else if (kind === "U") {
      for (const ch of text.slice(offset)) {
        out.push(ch.codePointAt(0));
        if (count !== Infinity && out.length >= count) break;
      }
      offset = text.length;
    }
  }
  return h.arr(out);
}
