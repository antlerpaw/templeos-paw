import {
  PawArray, PawClass, PawHash, PawMatch, PawObject, PawProc, PawRange,
  PawRegexp, PawString, PawSymbol, PawFloat, BreakSignal, NextSignal, isTruthy, unwrapNumber,
  structuralEqual, eqlValue, inspectBasic, hashKey, PawThrow,
} from "./values.mjs";
import {
  enumValues, sortValues, stringArg, regexpArg, jsRegexpFor, setMatchData,
  escapeRegexp,
} from "./stdlib_collections.mjs";
export function installCollections2(runtime, h, interpreter, shared) {
  installArray(runtime, h, shared);
  installHash(runtime, h, shared);
  installSymbol(runtime, h);
  installRange(runtime, h, shared);
  installRegexp(runtime, h, shared);
  installProcMethod(runtime, h, shared);
  installNilTrueFalse(runtime, h);
  installEnumerator(runtime, h, shared);
  void interpreter;
}
function normalizeIndex(runtime, index, length, allowEnd = false) {
  let normalized = index;
  if (normalized < 0) normalized += length;
  const max = allowEnd ? length : length - 1;
  if (normalized < 0 || normalized > max) return null;
  return normalized;
}
function installArray(runtime, h, shared) {
  const arrayClass = h.cls("Array");
  arrayClass.includedModules.push(h.cls("Enumerable"));
  h.defClass(arrayClass, "new", (ctx, self, args, kwargs, block) => {
    const array = h.arr([]);
    array.klass = self;
    if (args.length === 1 && args[0] instanceof PawArray) {
      array.items.push(...args[0].items);
      return array;
    }
    const size = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
    if (size < 0) runtime.raise("ArgumentError", "negative array size");
    for (let i = 0; i < size; i += 1) {
      if (block) array.items.push(ctx.callProc(block, [i]));
      else if (args.length > 1) array.items.push(args[1]);
      else array.items.push(null);
    }
    void kwargs;
    return array;
  });
  h.defClass(arrayClass, "[]", (ctx, self, args) => {
    const array = h.arr([...args]);
    array.klass = self;
    return array;
  });
  h.defClass(arrayClass, "try_convert", (ctx, self, args) => {
    if (args[0] instanceof PawArray) return args[0];
    const converted = runtime.tryConvert(args[0], "to_ary");
    return converted instanceof PawArray ? converted : null;
  });
  const table = {
    length: (ctx, self) => self.items.length,
    size: (ctx, self) => self.items.length,
    "empty?": (ctx, self) => self.items.length === 0,
    to_a: (ctx, self) => (runtime.classOf(self) === arrayClass ? self : h.arr([...self.items])),
    to_ary: (ctx, self) => self,
    inspect: (ctx, self) => h.str(runtime.inspectStructural(self, new Set())),
    to_s: (ctx, self) => h.str(runtime.inspectStructural(self, new Set())),
    each: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.items.map((item) => [item]), self, "each");
      for (const item of [...self.items]) {
        try {
          ctx.callProc(block, [item]);
        } catch (error) {
          if (error instanceof BreakSignal) return error.value;
          if (error instanceof NextSignal) continue;
          throw error;
        }
      }
      return self;
    },
    each_index: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.items.map((item, index) => [index]), self, "each_index");
      for (let i = 0; i < self.items.length; i += 1) ctx.callProc(block, [i]);
      return self;
    },
    reverse_each: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => [...self.items].reverse().map((item) => [item]), self, "reverse_each");
      for (const item of [...self.items].reverse()) ctx.callProc(block, [item]);
      return self;
    },
    "[]": (ctx, self, args) => arraySlice(runtime, h, self, args),
    slice: (ctx, self, args) => arraySlice(runtime, h, self, args),
    "[]=": (ctx, self, args) => arrayAssign(runtime, h, self, args),
    at: (ctx, self, args) => {
      const index = normalizeIndex(runtime, runtime.expectInteger(args[0]), self.items.length);
      return index === null ? null : self.items[index];
    },
    fetch: (ctx, self, args, kwargs, block) => {
      const index = normalizeIndex(runtime, runtime.expectInteger(args[0]), self.items.length);
      if (index !== null) return self.items[index];
      if (block) return ctx.callProc(block, [args[0]]);
      if (args.length > 1) return args[1];
      runtime.raise("IndexError", `index ${args[0]} outside of array bounds: ${-self.items.length}...${self.items.length}`);
      return null;
    },
    first: (ctx, self, args) => {
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        if (count < 0) runtime.raise("ArgumentError", "negative array size");
        return h.arr(self.items.slice(0, count));
      }
      return self.items.length > 0 ? self.items[0] : null;
    },
    last: (ctx, self, args) => {
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        if (count < 0) runtime.raise("ArgumentError", "negative array size");
        return h.arr(self.items.slice(Math.max(0, self.items.length - count)));
      }
      return self.items.length > 0 ? self.items[self.items.length - 1] : null;
    },
    take: (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      if (count < 0) runtime.raise("ArgumentError", "attempt to take negative size");
      return h.arr(self.items.slice(0, count));
    },
    drop: (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      if (count < 0) runtime.raise("ArgumentError", "attempt to drop negative size");
      return h.arr(self.items.slice(count));
    },
    push: (ctx, self, args) => {
      runtime.checkFrozen(self);
      self.items.push(...args);
      return self;
    },
    append: (ctx, self, args) => ctx.call(self, "push", args),
    "<<": (ctx, self, args) => {
      runtime.checkFrozen(self);
      self.items.push(args[0]);
      return self;
    },
    pop: (ctx, self, args) => {
      runtime.checkFrozen(self);
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        if (count < 0) runtime.raise("ArgumentError", "negative array size");
        const start = Math.max(0, self.items.length - count);
        return h.arr(self.items.splice(start, count));
      }
      return self.items.length > 0 ? self.items.pop() : null;
    },
    shift: (ctx, self, args) => {
      runtime.checkFrozen(self);
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        if (count < 0) runtime.raise("ArgumentError", "negative array size");
        return h.arr(self.items.splice(0, count));
      }
      return self.items.length > 0 ? self.items.shift() : null;
    },
    unshift: (ctx, self, args) => {
      runtime.checkFrozen(self);
      self.items.unshift(...args);
      return self;
    },
    prepend: (ctx, self, args) => ctx.call(self, "unshift", args),
    insert: (ctx, self, args) => {
      runtime.checkFrozen(self);
      let index = runtime.expectInteger(args[0]);
      if (index < 0) index = self.items.length + index + 1;
      if (index < 0) runtime.raise("IndexError", `index ${args[0]} outside of array bounds`);
      while (self.items.length < index) self.items.push(null);
      self.items.splice(index, 0, ...args.slice(1));
      return self;
    },
    delete: (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      const before = self.items.length;
      self.items = self.items.filter((item) => !runtime.equals(item, args[0]));
      if (self.items.length === before) {
        if (block) return ctx.callProc(block, []);
        return null;
      }
      return args[0];
    },
    delete_at: (ctx, self, args) => {
      runtime.checkFrozen(self);
      const index = normalizeIndex(runtime, runtime.expectInteger(args[0]), self.items.length);
      if (index === null) return null;
      return self.items.splice(index, 1)[0];
    },
    delete_if: (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      if (!block) return shared.makeEnumerator(runtime, () => self.items.map((item) => [item]), self, "delete_if");
      self.items = self.items.filter((item) => !isTruthy(ctx.callProc(block, [item])));
      return self;
    },
    keep_if: (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      if (!block) return shared.makeEnumerator(runtime, () => self.items.map((item) => [item]), self, "keep_if");
      self.items = self.items.filter((item) => isTruthy(ctx.callProc(block, [item])));
      return self;
    },
    "reject!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      if (!block) return shared.makeEnumerator(runtime, () => self.items.map((item) => [item]), self, "reject!");
      const before = self.items.length;
      self.items = self.items.filter((item) => !isTruthy(ctx.callProc(block, [item])));
      return self.items.length === before ? null : self;
    },
    "select!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      if (!block) return shared.makeEnumerator(runtime, () => self.items.map((item) => [item]), self, "select!");
      const before = self.items.length;
      self.items = self.items.filter((item) => isTruthy(ctx.callProc(block, [item])));
      return self.items.length === before ? null : self;
    },
    "filter!": (ctx, self, args, kwargs, block) => ctx.call(self, "select!", args, kwargs, block),
    clear: (ctx, self) => {
      runtime.checkFrozen(self);
      self.items = [];
      return self;
    },
    concat: (ctx, self, args) => {
      runtime.checkFrozen(self);
      for (const arg of args) {
        self.items.push(...runtime.expectArray(arg));
      }
      return self;
    },
    replace: (ctx, self, args) => {
      runtime.checkFrozen(self);
      self.items = [...runtime.expectArray(args[0])];
      return self;
    },
    fill: (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      let value = block ? null : args[0];
      let start = 0;
      let length = self.items.length;
      if (args.length >= 2 && args[1] instanceof PawRange) {
        start = args[1].begin === null ? 0 : runtime.expectInteger(args[1].begin);
        const end = args[1].end === null ? self.items.length - 1 : runtime.expectInteger(args[1].end);
        length = end - start + (args[1].excludeEnd ? 0 : 1);
      } else if (args.length >= 2) {
        start = runtime.expectInteger(block ? args[0] : args[1]);
        if (args.length >= 3) length = runtime.expectInteger(args[2]);
        else length = self.items.length - start;
      }
      if (start < 0) start += self.items.length;
      for (let i = 0; i < length; i += 1) {
        const index = start + i;
        if (index < 0) continue;
        while (self.items.length <= index) self.items.push(null);
        self.items[index] = block ? ctx.callProc(block, [index]) : value;
      }
      return self;
    },
    "+": (ctx, self, args) => h.arr([...self.items, ...runtime.expectArray(args[0])]),
    "-": (ctx, self, args) => {
      const other = runtime.expectArray(args[0]);
      return h.arr(self.items.filter((item) => !other.some((candidate) => runtime.equals(item, candidate))));
    },
    "*": (ctx, self, args) => {
      if (args[0] instanceof PawString) {
        return ctx.call(self, "join", args);
      }
      const count = runtime.expectInteger(args[0]);
      if (count < 0) runtime.raise("ArgumentError", "negative argument");
      const out = [];
      for (let i = 0; i < count; i += 1) out.push(...self.items);
      return h.arr(out);
    },
    "&": (ctx, self, args) => {
      const other = runtime.expectArray(args[0]);
      const out = [];
      for (const item of self.items) {
        if (other.some((candidate) => runtime.equals(item, candidate))
          && !out.some((candidate) => runtime.equals(item, candidate))) {
          out.push(item);
        }
      }
      return h.arr(out);
    },
    "|": (ctx, self, args) => {
      const out = [];
      for (const item of [...self.items, ...runtime.expectArray(args[0])]) {
        if (!out.some((candidate) => runtime.equals(item, candidate))) out.push(item);
      }
      return h.arr(out);
    },
    "==": (ctx, self, args) => {
      if (!(args[0] instanceof PawArray)) return false;
      if (self.items.length !== args[0].items.length) return false;
      return self.items.every((item, index) => runtime.equals(item, args[0].items[index]));
    },
    "eql?": (ctx, self, args) => {
      if (!(args[0] instanceof PawArray)) return false;
      if (self.items.length !== args[0].items.length) return false;
      return self.items.every((item, index) => eqlValue(item, args[0].items[index]));
    },
    "<=>": (ctx, self, args) => {
      if (!(args[0] instanceof PawArray)) return null;
      const sharedLength = Math.min(self.items.length, args[0].items.length);
      for (let i = 0; i < sharedLength; i += 1) {
        const result = runtime.compare(self.items[i], args[0].items[i]);
        if (result === null) return null;
        if (result !== 0) return result;
      }
      if (self.items.length < args[0].items.length) return -1;
      if (self.items.length > args[0].items.length) return 1;
      return 0;
    },
    join: (ctx, self, args) => {
      let separator = "";
      if (args.length > 0 && args[0] !== null) {
        separator = stringArg(runtime, args[0]);
      } else {
        const global = runtime.globals.get("$,");
        if (global instanceof PawString) separator = global.value;
      }
      const parts = self.items.map((item) => {
        if (item instanceof PawArray) return ctx.call(item, "join", [h.str(separator)]).value;
        if (item === null) return "";
        return runtime.toString(item);
      });
      return h.str(parts.join(separator));
    },
    "include?": (ctx, self, args) => self.items.some((item) => runtime.equals(item, args[0])),
    index: (ctx, self, args, kwargs, block) => {
      if (!block && args.length === 0) {
        return shared.makeEnumerator(runtime, () => self.items.map((item) => [item]), self, "index");
      }
      for (let i = 0; i < self.items.length; i += 1) {
        const matched = block ? isTruthy(ctx.callProc(block, [self.items[i]])) : runtime.equals(self.items[i], args[0]);
        if (matched) return i;
      }
      return null;
    },
    rindex: (ctx, self, args, kwargs, block) => {
      for (let i = self.items.length - 1; i >= 0; i -= 1) {
        const matched = block ? isTruthy(ctx.callProc(block, [self.items[i]])) : runtime.equals(self.items[i], args[0]);
        if (matched) return i;
      }
      return null;
    },
    count: (ctx, self, args, kwargs, block) => {
      if (block) return self.items.filter((item) => isTruthy(ctx.callProc(block, [item]))).length;
      if (args.length > 0) return self.items.filter((item) => runtime.equals(item, args[0])).length;
      return self.items.length;
    },
    reverse: (ctx, self) => h.arr([...self.items].reverse()),
    "reverse!": (ctx, self) => {
      runtime.checkFrozen(self);
      self.items.reverse();
      return self;
    },
    sort: (ctx, self, args, kwargs, block) => h.arr(sortValues(runtime, ctx, [...self.items], block)),
    "sort!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      self.items = sortValues(runtime, ctx, [...self.items], block);
      return self;
    },
    sort_by: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.items.map((item) => [item]), self, "sort_by");
      const keyed = self.items.map((item, index) => ({ item, index, key: ctx.callProc(block, [item]) }));
      keyed.sort((a, b) => {
        const result = runtime.compare(a.key, b.key);
        if (result === null) runtime.raise("ArgumentError", "comparison of keys failed");
        return result === 0 ? a.index - b.index : result;
      });
      return h.arr(keyed.map((entry) => entry.item));
    },
    "sort_by!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      const sorted = ctx.call(self, "sort_by", args, kwargs, block);
      self.items = sorted.items;
      return self;
    },
    shuffle: (ctx, self, args, kwargs) => {
      const out = [...self.items];
      const random = kwargs && kwargs.has("random") ? kwargs.get("random") : null;
      for (let i = out.length - 1; i > 0; i -= 1) {
        const roll = random ? ctx.call(random, "rand", [i + 1]) : Math.floor(runtime.nextRandom() * (i + 1));
        const j = typeof roll === "number" ? Math.floor(roll) : 0;
        [out[i], out[j]] = [out[j], out[i]];
      }
      return h.arr(out);
    },
    "shuffle!": (ctx, self, args, kwargs) => {
      runtime.checkFrozen(self);
      self.items = ctx.call(self, "shuffle", args, kwargs).items;
      return self;
    },
    sample: (ctx, self, args, kwargs) => {
      if (self.items.length === 0) return args.length > 0 ? h.arr([]) : null;
      const shuffled = ctx.call(self, "shuffle", [], kwargs).items;
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        return h.arr(shuffled.slice(0, count));
      }
      return shuffled[0];
    },
    rotate: (ctx, self, args) => {
      if (self.items.length === 0) return h.arr([]);
      let count = args.length > 0 ? runtime.expectInteger(args[0]) : 1;
      count = ((count % self.items.length) + self.items.length) % self.items.length;
      return h.arr([...self.items.slice(count), ...self.items.slice(0, count)]);
    },
    "rotate!": (ctx, self, args) => {
      runtime.checkFrozen(self);
      self.items = ctx.call(self, "rotate", args).items;
      return self;
    },
    flatten: (ctx, self, args) => {
      const depth = args.length > 0 ? runtime.expectInteger(args[0]) : -1;
      return h.arr(flattenItems(runtime, self.items, depth, new Set()));
    },
    "flatten!": (ctx, self, args) => {
      runtime.checkFrozen(self);
      const flat = ctx.call(self, "flatten", args);
      if (flat.items.length === self.items.length
        && flat.items.every((item, index) => item === self.items[index])) {
        return null;
      }
      self.items = flat.items;
      return self;
    },
    compact: (ctx, self) => h.arr(self.items.filter((item) => item !== null)),
    "compact!": (ctx, self) => {
      runtime.checkFrozen(self);
      const before = self.items.length;
      self.items = self.items.filter((item) => item !== null);
      return self.items.length === before ? null : self;
    },
    uniq: (ctx, self, args, kwargs, block) => {
      const seen = new Set();
      const out = [];
      for (const item of self.items) {
        const keyValue = block ? ctx.callProc(block, [item]) : item;
        const key = hashKey(keyValue);
        if (!seen.has(key)) {
          seen.add(key);
          out.push(item);
        }
      }
      return h.arr(out);
    },
    "uniq!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      const unique = ctx.call(self, "uniq", args, kwargs, block);
      if (unique.items.length === self.items.length) return null;
      self.items = unique.items;
      return self;
    },
    "map!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      if (!block) return shared.makeEnumerator(runtime, () => self.items.map((item) => [item]), self, "map!");
      self.items = self.items.map((item) => ctx.callProc(block, [item]));
      return self;
    },
    "collect!": (ctx, self, args, kwargs, block) => ctx.call(self, "map!", args, kwargs, block),
    zip: (ctx, self, args, kwargs, block) => {
      const columns = [self.items];
      for (const arg of args) columns.push(runtime.expectArray(arg));
      const rows = self.items.map((item, index) => {
        void item;
        return h.arr(columns.map((column) => (index < column.length ? column[index] : null)));
      });
      if (block) {
        for (const row of rows) ctx.callProc(block, [row]);
        return null;
      }
      return h.arr(rows);
    },
    transpose: (ctx, self) => {
      if (self.items.length === 0) return h.arr([]);
      const rows = self.items.map((item) => runtime.expectArray(item));
      const width = rows[0].length;
      for (const row of rows) {
        if (row.length !== width) runtime.raise("IndexError", "element size differs");
      }
      const out = [];
      for (let column = 0; column < width; column += 1) {
        out.push(h.arr(rows.map((row) => row[column])));
      }
      return h.arr(out);
    },
    product: (ctx, self, args, kwargs, block) => {
      let combinations = self.items.map((item) => [item]);
      for (const arg of args) {
        const other = runtime.expectArray(arg);
        const next = [];
        for (const combo of combinations) {
          for (const item of other) next.push([...combo, item]);
        }
        combinations = next;
      }
      const out = combinations.map((combo) => h.arr(combo));
      if (block) {
        for (const item of out) ctx.callProc(block, [item]);
        return self;
      }
      return h.arr(out);
    },
    combination: (ctx, self, args, kwargs, block) => {
      const size = runtime.expectInteger(args[0]);
      const combos = combinationsOf(self.items, size);
      if (!block) return shared.makeEnumerator(runtime, () => combos.map((combo) => [h.arr(combo)]), self, "combination");
      for (const combo of combos) ctx.callProc(block, [h.arr(combo)]);
      return self;
    },
    permutation: (ctx, self, args, kwargs, block) => {
      const size = args.length > 0 ? runtime.expectInteger(args[0]) : self.items.length;
      const perms = permutationsOf(self.items, size);
      if (!block) return shared.makeEnumerator(runtime, () => perms.map((perm) => [h.arr(perm)]), self, "permutation");
      for (const perm of perms) ctx.callProc(block, [h.arr(perm)]);
      return self;
    },
    repeated_combination: (ctx, self, args, kwargs, block) => {
      const size = runtime.expectInteger(args[0]);
      const combos = repeatedCombinationsOf(self.items, size);
      if (!block) return shared.makeEnumerator(runtime, () => combos.map((combo) => [h.arr(combo)]), self, "repeated_combination");
      for (const combo of combos) ctx.callProc(block, [h.arr(combo)]);
      return self;
    },
    repeated_permutation: (ctx, self, args, kwargs, block) => {
      const size = runtime.expectInteger(args[0]);
      const perms = repeatedPermutationsOf(self.items, size);
      if (!block) return shared.makeEnumerator(runtime, () => perms.map((perm) => [h.arr(perm)]), self, "repeated_permutation");
      for (const perm of perms) ctx.callProc(block, [h.arr(perm)]);
      return self;
    },
    dig: (ctx, self, args) => digValue(runtime, ctx, self, args),
    values_at: (ctx, self, args) => {
      const out = [];
      for (const arg of args) {
        if (arg instanceof PawRange) {
          const slice = arraySlice(runtime, h, self, [arg]);
          if (slice) out.push(...slice.items);
        } else {
          const index = normalizeIndex(runtime, runtime.expectInteger(arg), self.items.length);
          out.push(index === null ? null : self.items[index]);
        }
      }
      return h.arr(out);
    },
    assoc: (ctx, self, args) => {
      for (const item of self.items) {
        if (item instanceof PawArray && item.items.length > 0 && runtime.equals(item.items[0], args[0])) {
          return item;
        }
      }
      return null;
    },
    rassoc: (ctx, self, args) => {
      for (const item of self.items) {
        if (item instanceof PawArray && item.items.length > 1 && runtime.equals(item.items[1], args[0])) {
          return item;
        }
      }
      return null;
    },
    to_h: (ctx, self, args, kwargs, block) => {
      const hash = h.hash();
      for (const item of self.items) {
        let pair = item;
        if (block) pair = ctx.callProc(block, [item]);
        if (pair instanceof PawArray && pair.items.length >= 2) {
          hash.set(pair.items[0], pair.items[1]);
        } else {
          runtime.raise("ArgumentError", "wrong array length (expected 2)");
        }
      }
      return hash;
    },
    pack: (ctx, self, args) => packArray(runtime, h, self.items, stringArg(runtime, args[0])),
    sum: (ctx, self, args, kwargs, block) => {
      let total = args.length > 0 ? args[0] : 0;
      for (const item of self.items) {
        const value = block ? ctx.callProc(block, [item]) : item;
        total = ctx.call(total, "+", [value]);
      }
      return total;
    },
    min: (ctx, self, args, kwargs, block) => arrayMinMax(runtime, h, ctx, self, args, block, -1),
    max: (ctx, self, args, kwargs, block) => arrayMinMax(runtime, h, ctx, self, args, block, 1),
    bsearch: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.items.map((item) => [item]), self, "bsearch");
      for (const item of self.items) {
        const result = ctx.callProc(block, [item]);
        if (result === true) return item;
        if (typeof result === "number" && result === 0) return item;
      }
      return null;
    },
    bsearch_index: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.items.map((item) => [item]), self, "bsearch_index");
      for (let i = 0; i < self.items.length; i += 1) {
        const result = ctx.callProc(block, [self.items[i]]);
        if (result === true) return i;
        if (typeof result === "number" && result === 0) return i;
      }
      return null;
    },
    "any?": (ctx, self, args, kwargs, block) => arrayPredicate(runtime, ctx, self, args, block, "any"),
    "all?": (ctx, self, args, kwargs, block) => arrayPredicate(runtime, ctx, self, args, block, "all"),
    "none?": (ctx, self, args, kwargs, block) => arrayPredicate(runtime, ctx, self, args, block, "none"),
    "one?": (ctx, self, args, kwargs, block) => arrayPredicate(runtime, ctx, self, args, block, "one"),
  };
  h.defAll(arrayClass, table);
}
function arrayPredicate(runtime, ctx, self, args, block, kind) {
  let matches = 0;
  for (const item of self.items) {
    let result;
    if (block) result = isTruthy(ctx.callProc(block, [item]));
    else if (args.length > 0) result = runtime.caseEquals(args[0], item);
    else result = isTruthy(item);
    if (result) matches += 1;
  }
  if (kind === "any") return matches > 0;
  if (kind === "all") return matches === self.items.length;
  if (kind === "none") return matches === 0;
  return matches === 1;
}
function arrayMinMax(runtime, h, ctx, self, args, block, direction) {
  const sorted = sortValues(runtime, ctx, [...self.items], block);
  if (args.length > 0) {
    const count = runtime.expectInteger(args[0]);
    if (direction < 0) return h.arr(sorted.slice(0, count));
    return h.arr(sorted.slice(Math.max(0, sorted.length - count)).reverse());
  }
  if (sorted.length === 0) return null;
  return direction < 0 ? sorted[0] : sorted[sorted.length - 1];
}
export function arraySlice(runtime, h, self, args) {
  const items = self.items;
  if (args.length === 1 && args[0] instanceof PawRange) {
    const range = args[0];
    let begin = range.begin === null ? 0 : runtime.expectInteger(range.begin);
    let end = range.end === null ? items.length - 1 : runtime.expectInteger(range.end);
    if (begin < 0) begin += items.length;
    if (end < 0) end += items.length;
    if (range.excludeEnd) end -= 1;
    if (begin < 0 || begin > items.length) return null;
    if (end < begin) return h.arr([]);
    return h.arr(items.slice(begin, end + 1));
  }
  let index = runtime.expectInteger(args[0]);
  if (index < 0) index += items.length;
  if (args.length === 1) {
    if (index < 0 || index >= items.length) return null;
    return items[index];
  }
  const length = runtime.expectInteger(args[1]);
  if (length < 0) return null;
  if (index < 0 || index > items.length) return null;
  return h.arr(items.slice(index, index + length));
}
function arrayAssign(runtime, h, self, args) {
  runtime.checkFrozen(self);
  const value = args[args.length - 1];
  if (args.length === 2 && args[0] instanceof PawRange) {
    const range = args[0];
    let begin = range.begin === null ? 0 : runtime.expectInteger(range.begin);
    let end = range.end === null ? self.items.length - 1 : runtime.expectInteger(range.end);
    if (begin < 0) begin += self.items.length;
    if (end < 0) end += self.items.length;
    if (range.excludeEnd) end -= 1;
    if (begin < 0 || begin > self.items.length) runtime.raise("RangeError", `${runtime.inspect(range)} out of range`);
    const replacement = value === null ? [] : value instanceof PawArray ? value.items : [value];
    const deleteCount = Math.max(0, end - begin + 1);
    self.items.splice(begin, deleteCount, ...replacement);
    return value;
  }
  let index = runtime.expectInteger(args[0]);
  if (index < 0) index += self.items.length;
  if (args.length === 2) {
    if (index < 0) runtime.raise("IndexError", `index ${args[0]} outside of array bounds`);
    while (self.items.length < index) self.items.push(null);
    if (index === self.items.length) self.items.push(value);
    else self.items[index] = value;
    return value;
  }
  const length = runtime.expectInteger(args[1]);
  if (index < 0 || index > self.items.length) runtime.raise("IndexError", `index ${args[0]} outside of array bounds`);
  const replacement = value === null ? [] : value instanceof PawArray ? value.items : [value];
  self.items.splice(index, length, ...replacement);
  void h;
  return value;
}
export function flattenItems(runtime, items, depth, seen) {
  const out = [];
  for (const item of items) {
    let array = null;
    if (item instanceof PawArray) array = item;
    else {
      const converted = runtime.tryConvert(item, "to_ary");
      if (converted instanceof PawArray) array = converted;
    }
    if (array && depth !== 0) {
      if (seen.has(array)) runtime.raise("ArgumentError", "tried to flatten recursive array");
      seen.add(array);
      out.push(...flattenItems(runtime, array.items, depth < 0 ? -1 : depth - 1, seen));
      seen.delete(array);
    } else {
      out.push(item);
    }
  }
  return out;
}
export function combinationsOf(items, size) {
  if (size < 0) return [];
  if (size === 0) return [[]];
  if (items.length === 0) return [];
  const [first, ...rest] = items;
  const withFirst = combinationsOf(rest, size - 1).map((combo) => [first, ...combo]);
  const withoutFirst = combinationsOf(rest, size);
  return [...withFirst, ...withoutFirst];
}
export function permutationsOf(items, size) {
  if (size < 0 || size > items.length) return [];
  if (size === 0) return [[]];
  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const perm of permutationsOf(rest, size - 1)) {
      out.push([items[i], ...perm]);
    }
  }
  return out;
}
export function repeatedCombinationsOf(items, size) {
  if (size === 0) return [[]];
  if (items.length === 0) return [];
  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    for (const combo of repeatedCombinationsOf(items.slice(i), size - 1)) {
      out.push([items[i], ...combo]);
    }
  }
  return out;
}
export function repeatedPermutationsOf(items, size) {
  if (size === 0) return [[]];
  const out = [];
  for (const item of items) {
    for (const perm of repeatedPermutationsOf(items, size - 1)) {
      out.push([item, ...perm]);
    }
  }
  return out;
}
export function digValue(runtime, ctx, self, args) {
  if (args.length === 0) runtime.raise("ArgumentError", "wrong number of arguments (given 0, expected 1+)");
  let current = ctx.call(self, "[]", [args[0]]);
  for (let i = 1; i < args.length; i += 1) {
    if (current === null) return null;
    const found = runtime.lookupMethod(current, "dig");
    if (!found) {
      runtime.raise("TypeError", `${runtime.typeName(current)} does not have #dig method`);
    }
    return ctx.call(current, "dig", args.slice(i));
  }
  return current;
}
function packArray(runtime, h, items, format) {
  const tokens = format.match(/[A-Za-z*][0-9*]*/g) || [];
  let index = 0;
  let out = "";
  for (const token of tokens) {
    const kind = token[0];
    const countText = token.slice(1);
    const count = countText === "*" ? Infinity : countText === "" ? 1 : Number(countText);
    if (kind === "C" || kind === "c") {
      const total = count === Infinity ? items.length - index : count;
      for (let i = 0; i < total; i += 1) {
        const value = items[index] === undefined ? 0 : runtime.expectInteger(items[index]);
        index += 1;
        out += String.fromCharCode(value & 0xff);
      }
    } else if (kind === "A" || kind === "a" || kind === "Z") {
      const value = items[index] === undefined ? "" : stringArg(runtime, items[index]);
      index += 1;
      if (count === Infinity) out += value;
      else if (kind === "A") out += value.slice(0, count).padEnd(count, " ");
      else if (kind === "a") out += value.slice(0, count).padEnd(count, "\0");
      else out += `${value.slice(0, Math.max(0, count - 1))}\0`.padEnd(count, "\0");
    } else if (kind === "H" || kind === "h") {
      const value = items[index] === undefined ? "" : stringArg(runtime, items[index]);
      index += 1;
      const hex = count === Infinity ? value : value.slice(0, count).padEnd(count, "0");
      for (let i = 0; i < hex.length; i += 2) {
        out += String.fromCharCode(parseInt(hex.slice(i, i + 2).padEnd(2, "0"), 16));
      }
    } else if (kind === "U") {
      const total = count === Infinity ? items.length - index : count;
      for (let i = 0; i < total && index < items.length; i += 1) {
        out += String.fromCodePoint(runtime.expectInteger(items[index]));
        index += 1;
      }
    } else if (kind === "S" || kind === "s" || kind === "L" || kind === "l" || kind === "Q" || kind === "q") {
      const size = kind === "S" || kind === "s" ? 2 : kind === "L" || kind === "l" ? 4 : 8;
      const total = count === Infinity ? items.length - index : count;
      for (let i = 0; i < total; i += 1) {
        let value = items[index] === undefined ? 0 : runtime.expectInteger(items[index]);
        index += 1;
        for (let j = 0; j < size; j += 1) {
          out += String.fromCharCode(value & 0xff);
          value = Math.floor(value / 256);
        }
      }
    }
  }
  return h.str(out);
}
function installHash(runtime, h, shared) {
  const hashClass = h.cls("Hash");
  hashClass.includedModules.push(h.cls("Enumerable"));
  h.defClass(hashClass, "new", (ctx, self, args, kwargs, block) => {
    const hash = h.hash();
    hash.klass = self;
    if (block) hash.defaultProc = block;
    else if (args.length > 0) hash.defaultValue = args[0];
    void kwargs;
    return hash;
  });
  h.defClass(hashClass, "[]", (ctx, self, args) => {
    const hash = h.hash();
    hash.klass = self;
    if (args.length === 1 && args[0] instanceof PawArray) {
      for (const pair of args[0].items) {
        if (pair instanceof PawArray && pair.items.length >= 2) hash.set(pair.items[0], pair.items[1]);
      }
      return hash;
    }
    if (args.length % 2 !== 0) runtime.raise("ArgumentError", "odd number of arguments for Hash");
    for (let i = 0; i < args.length; i += 2) {
      hash.set(args[i], args[i + 1]);
    }
    return hash;
  });
  h.defClass(hashClass, "try_convert", (ctx, self, args) => {
    if (args[0] instanceof PawHash) return args[0];
    const converted = runtime.tryConvert(args[0], "to_hash");
    return converted instanceof PawHash ? converted : null;
  });
  const table = {
    length: (ctx, self) => self.size,
    size: (ctx, self) => self.size,
    "empty?": (ctx, self) => self.size === 0,
    to_h: (ctx, self, args, kwargs, block) => {
      if (!block) return runtime.classOf(self) === hashClass ? self : copyHash(runtime, h, self);
      const hash = h.hash();
      for (const [key, value] of self.pairs()) {
        const pair = ctx.callProc(block, [key, value]);
        if (pair instanceof PawArray && pair.items.length >= 2) hash.set(pair.items[0], pair.items[1]);
        else runtime.raise("ArgumentError", "wrong array length (expected 2)");
      }
      return hash;
    },
    to_hash: (ctx, self) => self,
    to_a: (ctx, self) => h.arr(self.pairs().map(([key, value]) => h.arr([key, value]))),
    inspect: (ctx, self) => h.str(runtime.inspectStructural(self, new Set())),
    to_s: (ctx, self) => h.str(runtime.inspectStructural(self, new Set())),
    each: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.pairs().map(([k, v]) => [h.arr([k, v])]), self, "each");
      for (const [key, value] of self.pairs()) {
        try {
          ctx.callProc(block, [key, value]);
        } catch (error) {
          if (error instanceof BreakSignal) return error.value;
          if (error instanceof NextSignal) continue;
          throw error;
        }
      }
      return self;
    },
    each_pair: (ctx, self, args, kwargs, block) => ctx.call(self, "each", args, kwargs, block),
    each_key: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.keys().map((key) => [key]), self, "each_key");
      for (const key of self.keys()) ctx.callProc(block, [key]);
      return self;
    },
    each_value: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.values().map((value) => [value]), self, "each_value");
      for (const value of self.values()) ctx.callProc(block, [value]);
      return self;
    },
    keys: (ctx, self) => h.arr(self.keys()),
    values: (ctx, self) => h.arr(self.values()),
    "[]": (ctx, self, args) => {
      const entry = self.getEntry(args[0]);
      if (entry) return entry.value;
      if (self.defaultProc) return ctx.callProc(self.defaultProc, [self, args[0]]);
      return self.defaultValue;
    },
    "[]=": (ctx, self, args) => {
      runtime.checkFrozen(self);
      self.set(args[0], args[1]);
      return args[1];
    },
    store: (ctx, self, args) => ctx.call(self, "[]=", args),
    fetch: (ctx, self, args, kwargs, block) => {
      const entry = self.getEntry(args[0]);
      if (entry) return entry.value;
      if (block) return ctx.callProc(block, [args[0]]);
      if (args.length > 1) return args[1];
      const error = runtime.makeException("KeyError", `key not found: ${runtime.inspect(args[0])}`);
      error.ivars.set("@key", args[0]);
      error.ivars.set("@receiver", self);
      throw new PawThrow(error, ctx.node);
    },
    dig: (ctx, self, args) => digValue(runtime, ctx, self, args),
    "key?": (ctx, self, args) => self.has(args[0]),
    "has_key?": (ctx, self, args) => self.has(args[0]),
    "include?": (ctx, self, args) => self.has(args[0]),
    "member?": (ctx, self, args) => self.has(args[0]),
    "value?": (ctx, self, args) => self.values().some((value) => runtime.equals(value, args[0])),
    "has_value?": (ctx, self, args) => ctx.call(self, "value?", args),
    key: (ctx, self, args) => {
      for (const [key, value] of self.pairs()) {
        if (runtime.equals(value, args[0])) return key;
      }
      return null;
    },
    values_at: (ctx, self, args) => h.arr(args.map((key) => ctx.call(self, "[]", [key]))),
    fetch_values: (ctx, self, args, kwargs, block) => {
      return h.arr(args.map((key) => {
        const entry = self.getEntry(key);
        if (entry) return entry.value;
        if (block) return ctx.callProc(block, [key]);
        runtime.raise("KeyError", `key not found: ${runtime.inspect(key)}`);
        return null;
      }));
    },
    delete: (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      const entry = self.delete(args[0]);
      if (entry) return entry.value;
      if (block) return ctx.callProc(block, [args[0]]);
      return null;
    },
    delete_if: (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      if (!block) return shared.makeEnumerator(runtime, () => self.pairs().map(([k, v]) => [k, v]), self, "delete_if");
      for (const [key, value] of self.pairs()) {
        if (isTruthy(ctx.callProc(block, [key, value]))) self.delete(key);
      }
      return self;
    },
    keep_if: (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      if (!block) return shared.makeEnumerator(runtime, () => self.pairs().map(([k, v]) => [k, v]), self, "keep_if");
      for (const [key, value] of self.pairs()) {
        if (!isTruthy(ctx.callProc(block, [key, value]))) self.delete(key);
      }
      return self;
    },
    "reject!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      if (!block) return shared.makeEnumerator(runtime, () => self.pairs().map(([k, v]) => [k, v]), self, "reject!");
      const before = self.size;
      ctx.call(self, "delete_if", [], new Map(), block);
      return self.size === before ? null : self;
    },
    "select!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      if (!block) return shared.makeEnumerator(runtime, () => self.pairs().map(([k, v]) => [k, v]), self, "select!");
      const before = self.size;
      ctx.call(self, "keep_if", [], new Map(), block);
      return self.size === before ? null : self;
    },
    "filter!": (ctx, self, args, kwargs, block) => ctx.call(self, "select!", args, kwargs, block),
    clear: (ctx, self) => {
      runtime.checkFrozen(self);
      self.entries.clear();
      return self;
    },
    merge: (ctx, self, args, kwargs, block) => {
      const result = copyHash(runtime, h, self);
      for (const arg of args) {
        const other = arg instanceof PawHash ? arg : runtime.tryConvert(arg, "to_hash");
        if (!(other instanceof PawHash)) runtime.raise("TypeError", `no implicit conversion of ${runtime.typeName(arg)} into Hash`);
        for (const [key, value] of other.pairs()) {
          const existing = result.getEntry(key);
          if (existing && block) {
            result.set(key, ctx.callProc(block, [key, existing.value, value]));
          } else {
            result.set(key, value);
          }
        }
      }
      if (kwargs && kwargs.size > 0) {
        for (const [key, value] of kwargs.entries()) {
          result.set(h.sym(key), value);
        }
      }
      return result;
    },
    "merge!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      const merged = ctx.call(self, "merge", args, kwargs, block);
      self.entries = merged.entries;
      return self;
    },
    update: (ctx, self, args, kwargs, block) => ctx.call(self, "merge!", args, kwargs, block),
    select: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.pairs().map(([k, v]) => [k, v]), self, "select");
      const hash = h.hash();
      for (const [key, value] of self.pairs()) {
        if (isTruthy(ctx.callProc(block, [key, value]))) hash.set(key, value);
      }
      return hash;
    },
    filter: (ctx, self, args, kwargs, block) => ctx.call(self, "select", args, kwargs, block),
    reject: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.pairs().map(([k, v]) => [k, v]), self, "reject");
      const hash = h.hash();
      for (const [key, value] of self.pairs()) {
        if (!isTruthy(ctx.callProc(block, [key, value]))) hash.set(key, value);
      }
      return hash;
    },
    transform_values: (ctx, self, args, kwargs, block) => {
      if (!block) return shared.makeEnumerator(runtime, () => self.values().map((value) => [value]), self, "transform_values");
      const hash = h.hash();
      for (const [key, value] of self.pairs()) {
        hash.set(key, ctx.callProc(block, [value]));
      }
      return hash;
    },
    "transform_values!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      if (!block) return shared.makeEnumerator(runtime, () => self.values().map((value) => [value]), self, "transform_values!");
      for (const [key, value] of self.pairs()) {
        self.set(key, ctx.callProc(block, [value]));
      }
      return self;
    },
    transform_keys: (ctx, self, args, kwargs, block) => {
      const hash = h.hash();
      const mapping = args[0] instanceof PawHash ? args[0] : null;
      for (const [key, value] of self.pairs()) {
        let newKey = key;
        if (block) newKey = ctx.callProc(block, [key]);
        else if (mapping) {
          const entry = mapping.getEntry(key);
          if (entry) newKey = entry.value;
        }
        hash.set(newKey, value);
      }
      return hash;
    },
    "transform_keys!": (ctx, self, args, kwargs, block) => {
      runtime.checkFrozen(self);
      const transformed = ctx.call(self, "transform_keys", args, kwargs, block);
      self.entries = transformed.entries;
      return self;
    },
    invert: (ctx, self) => {
      const hash = h.hash();
      for (const [key, value] of self.pairs()) hash.set(value, key);
      return hash;
    },
    slice: (ctx, self, args) => {
      const hash = h.hash();
      for (const key of args) {
        const entry = self.getEntry(key);
        if (entry) hash.set(entry.key, entry.value);
      }
      return hash;
    },
    except: (ctx, self, args) => {
      const hash = h.hash();
      for (const [key, value] of self.pairs()) {
        if (!args.some((candidate) => runtime.equals(key, candidate))) hash.set(key, value);
      }
      return hash;
    },
    compact: (ctx, self) => {
      const hash = h.hash();
      for (const [key, value] of self.pairs()) {
        if (value !== null) hash.set(key, value);
      }
      return hash;
    },
    "compact!": (ctx, self) => {
      runtime.checkFrozen(self);
      const before = self.size;
      for (const [key, value] of self.pairs()) {
        if (value === null) self.delete(key);
      }
      return self.size === before ? null : self;
    },
    assoc: (ctx, self, args) => {
      const entry = self.getEntry(args[0]);
      return entry ? h.arr([entry.key, entry.value]) : null;
    },
    rassoc: (ctx, self, args) => {
      for (const [key, value] of self.pairs()) {
        if (runtime.equals(value, args[0])) return h.arr([key, value]);
      }
      return null;
    },
    shift: (ctx, self) => {
      runtime.checkFrozen(self);
      const first = self.pairs()[0];
      if (!first) {
        if (self.defaultProc) return ctx.callProc(self.defaultProc, [self, null]);
        return self.defaultValue;
      }
      self.delete(first[0]);
      return h.arr([first[0], first[1]]);
    },
    first: (ctx, self, args) => {
      const pairs = self.pairs();
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        return h.arr(pairs.slice(0, count).map(([k, v]) => h.arr([k, v])));
      }
      return pairs.length > 0 ? h.arr([pairs[0][0], pairs[0][1]]) : null;
    },
    default: (ctx, self, args) => {
      if (self.defaultProc && args.length > 0) return ctx.callProc(self.defaultProc, [self, args[0]]);
      return self.defaultValue;
    },
    "default=": (ctx, self, args) => {
      runtime.checkFrozen(self);
      self.defaultValue = args[0];
      self.defaultProc = null;
      return args[0];
    },
    default_proc: (ctx, self) => self.defaultProc || null,
    "default_proc=": (ctx, self, args) => {
      runtime.checkFrozen(self);
      self.defaultProc = args[0] instanceof PawProc ? args[0] : null;
      return args[0];
    },
    "compare_by_identity?": (ctx, self) => Boolean(self.compareByIdentity),
    compare_by_identity: (ctx, self) => {
      runtime.checkFrozen(self);
      const pairs = self.pairs();
      self.entries.clear();
      self.compareByIdentity = true;
      for (const [key, value] of pairs) self.set(key, value);
      return self;
    },
    replace: (ctx, self, args) => {
      runtime.checkFrozen(self);
      const other = args[0] instanceof PawHash ? args[0] : runtime.tryConvert(args[0], "to_hash");
      if (!(other instanceof PawHash)) runtime.raise("TypeError", "no implicit conversion into Hash");
      self.entries.clear();
      for (const [key, value] of other.pairs()) self.set(key, value);
      self.defaultValue = other.defaultValue;
      self.defaultProc = other.defaultProc;
      return self;
    },
    rehash: (ctx, self) => self,
    "==": (ctx, self, args) => {
      if (!(args[0] instanceof PawHash)) return false;
      if (self.size !== args[0].size) return false;
      for (const [key, value] of self.pairs()) {
        const entry = args[0].getEntry(key);
        if (!entry || !runtime.equals(value, entry.value)) return false;
      }
      return true;
    },
    "eql?": (ctx, self, args) => {
      if (!(args[0] instanceof PawHash)) return false;
      if (self.size !== args[0].size) return false;
      for (const [key, value] of self.pairs()) {
        const entry = args[0].getEntry(key);
        if (!entry || !eqlValue(value, entry.value)) return false;
      }
      return true;
    },
    "<": (ctx, self, args) => hashSubset(runtime, self, args[0], true),
    "<=": (ctx, self, args) => hashSubset(runtime, self, args[0], false),
    ">": (ctx, self, args) => hashSubset(runtime, args[0], self, true),
    ">=": (ctx, self, args) => hashSubset(runtime, args[0], self, false),
    flatten: (ctx, self, args) => {
      const depth = args.length > 0 ? runtime.expectInteger(args[0]) : 1;
      const flat = [];
      for (const [key, value] of self.pairs()) {
        flat.push(key);
        if (value instanceof PawArray && depth !== 0) {
          flat.push(...flattenItems(runtime, value.items, depth < 0 ? -1 : depth - 1, new Set()));
        } else {
          flat.push(value);
        }
      }
      return h.arr(flat);
    },
    to_proc: (ctx, self) => {
      return runtime.makeProc({
        isLambda: true,
        builtin: (innerCtx, callArgs) => ctx.call(self, "[]", [callArgs[0]]),
      });
    },
    deconstruct_keys: (ctx, self, args) => {
      if (args[0] === null) return copyHash(runtime, h, self);
      const hash = h.hash();
      for (const key of args[0].items) {
        const entry = self.getEntry(key);
        if (entry) hash.set(entry.key, entry.value);
      }
      return hash;
    },
  };
  h.defAll(hashClass, table);
}
export function copyHash(runtime, h, self) {
  const hash = h.hash();
  hash.klass = self.klass;
  for (const [key, value] of self.pairs()) hash.set(key, value);
  hash.defaultValue = self.defaultValue;
  hash.defaultProc = self.defaultProc;
  hash.compareByIdentity = self.compareByIdentity;
  if (self.compareByIdentity) {
    const pairs = hash.pairs();
    hash.entries.clear();
    for (const [key, value] of pairs) hash.set(key, value);
  }
  return hash;
}
function hashSubset(runtime, left, right, strict) {
  if (!(right instanceof PawHash)) {
    runtime.raise("TypeError", `no implicit conversion of ${runtime.typeName(right)} into Hash`);
  }
  if (strict && left.size >= right.size) return false;
  for (const [key, value] of left.pairs()) {
    const entry = right.getEntry(key);
    if (!entry || !runtime.equals(value, entry.value)) return false;
  }
  return true;
}
function installSymbol(runtime, h) {
  const symbolClass = h.cls("Symbol");
  symbolClass.includedModules.push(h.cls("Comparable"));
  const table = {
    to_s: (ctx, self) => h.str(self.name),
    id2name: (ctx, self) => h.str(self.name),
    name: (ctx, self) => {
      const value = h.str(self.name);
      value.frozen = true;
      return value;
    },
    inspect: (ctx, self) => h.str(inspectBasic(self)),
    to_sym: (ctx, self) => self,
    length: (ctx, self) => [...self.name].length,
    size: (ctx, self) => [...self.name].length,
    "empty?": (ctx, self) => self.name.length === 0,
    upcase: (ctx, self) => h.sym(self.name.toUpperCase()),
    downcase: (ctx, self) => h.sym(self.name.toLowerCase()),
    capitalize: (ctx, self) => h.sym(self.name.charAt(0).toUpperCase() + self.name.slice(1).toLowerCase()),
    swapcase: (ctx, self) => h.sym(Array.from(self.name, (ch) => (ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase())).join("")),
    "<=>": (ctx, self, args) => {
      if (!(args[0] instanceof PawSymbol)) return null;
      if (self.name < args[0].name) return -1;
      if (self.name > args[0].name) return 1;
      return 0;
    },
    "==": (ctx, self, args) => args[0] instanceof PawSymbol && self.name === args[0].name,
    "===": (ctx, self, args) => args[0] instanceof PawSymbol && self.name === args[0].name,
    "eql?": (ctx, self, args) => args[0] instanceof PawSymbol && self.name === args[0].name,
    "[]": (ctx, self, args) => ctx.call(h.str(self.name), "[]", args),
    slice: (ctx, self, args) => ctx.call(h.str(self.name), "slice", args),
    succ: (ctx, self) => h.sym(ctx.call(h.str(self.name), "succ", []).value),
    next: (ctx, self) => h.sym(ctx.call(h.str(self.name), "succ", []).value),
    to_proc: (ctx, self) => {
      const name = self.name;
      return runtime.makeProc({
        isLambda: true,
        builtin: (innerCtx, args, kwargs, block) => {
          if (args.length === 0) runtime.raise("ArgumentError", "no receiver given");
          const [receiver, ...rest] = args;
          return runtime.callMethod(receiver, name, rest, kwargs, block, {
            frame: ctx.frame,
            bypassVisibility: true,
          });
        },
      });
    },
    encoding: () => {
      const object = new PawObject(h.cls("Encoding"));
      object.data = { name: "UTF-8", inspectText: "#<Encoding:UTF-8>" };
      return object;
    },
    "match?": (ctx, self, args) => ctx.call(h.str(self.name), "match?", args),
    match: (ctx, self, args, kwargs, block) => ctx.call(h.str(self.name), "match", args, kwargs, block),
    "=~": (ctx, self, args) => ctx.call(h.str(self.name), "=~", args),
    "start_with?": (ctx, self, args) => args.some((arg) => self.name.startsWith(stringArg(runtime, arg))),
    "end_with?": (ctx, self, args) => args.some((arg) => self.name.endsWith(stringArg(runtime, arg))),
  };
  h.defAll(symbolClass, table);
  h.defClass(symbolClass, "all_symbols", () => {
    return h.arr([]);
  });
}
function installRange(runtime, h, shared) {
  const rangeClass = h.cls("Range");
  rangeClass.includedModules.push(h.cls("Enumerable"));
  h.defClass(rangeClass, "new", (ctx, self, args) => {
    const begin = args.length > 0 ? args[0] : null;
    const end = args.length > 1 ? args[1] : null;
    const exclude = isTruthy(args[2]);
    const range = runtime.makeRange(begin, end, exclude);
    range.klass = self;
    return range;
  });
  const rangeValues = (ctx, self, limit = 1000000) => {
    const values = [];
    const begin = self.begin;
    const end = self.end;
    if (unwrapNumber(begin) !== null) {
      if (end !== null && unwrapNumber(end) === null) {
        runtime.raise("ArgumentError", "bad value for range");
      }
      const beginValue = unwrapNumber(begin);
      const endValue = end === null ? null : unwrapNumber(end);
      let current = beginValue;
      while (values.length < limit) {
        if (endValue !== null) {
          if (self.excludeEnd ? current >= endValue : current > endValue) break;
        }
        values.push(begin instanceof PawFloat ? runtime.makeFloat(current) : current);
        current += 1;
        if (endValue === null && values.length >= 10000) break;
      }
      return values;
    }
    if (begin instanceof PawString) {
      let current = begin.value;
      const limitText = end instanceof PawString ? end.value : null;
      while (values.length < limit) {
        if (limitText !== null) {
          if (self.excludeEnd ? current >= limitText : current > limitText) break;
          if (current.length > limitText.length) break;
        }
        values.push(h.str(current));
        if (limitText !== null && current === limitText) break;
        current = ctx.call(h.str(current), "succ", []).value;
        if (limitText === null && values.length >= 10000) break;
      }
      return values;
    }
    if (begin === null) {
      runtime.raise("TypeError", "can't iterate from NilClass");
    }
    let current = begin;
    while (values.length < limit) {
      if (end !== null) {
        const cmp = runtime.compare(current, end);
        if (cmp === null) break;
        if (self.excludeEnd ? cmp >= 0 : cmp > 0) break;
      }
      values.push(current);
      current = ctx.call(current, "succ", []);
      if (end === null && values.length >= 10000) break;
    }
    return values;
  };
  const table = {
    begin: (ctx, self) => self.begin,
    first: (ctx, self, args) => {
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        return h.arr(rangeValues(ctx, self, count).slice(0, count));
      }
      return self.begin;
    },
    end: (ctx, self) => self.end,
    last: (ctx, self, args) => {
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        const values = rangeValues(ctx, self);
        return h.arr(values.slice(Math.max(0, values.length - count)));
      }
      if (self.end === null) runtime.raise("RangeError", "cannot get the last element of endless range");
      if (!self.excludeEnd) return self.end;
      if (typeof self.end === "number" && typeof self.begin === "number") {
        return Number.isInteger(self.end) ? self.end - 1 : self.end;
      }
      const values = rangeValues(ctx, self);
      return values.length > 0 ? values[values.length - 1] : null;
    },
    min: (ctx, self, args, kwargs, block) => {
      if (block || args.length > 0) {
        const values = rangeValues(ctx, self);
        const sorted = sortValues(runtime, ctx, values, block);
        if (args.length > 0) return h.arr(sorted.slice(0, runtime.expectInteger(args[0])));
        return sorted.length > 0 ? sorted[0] : null;
      }
      return self.begin;
    },
    max: (ctx, self, args, kwargs, block) => {
      if (self.end === null && !block) runtime.raise("RangeError", "cannot get the maximum of endless range");
      const values = rangeValues(ctx, self);
      const sorted = sortValues(runtime, ctx, values, block);
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        return h.arr(sorted.slice(Math.max(0, sorted.length - count)).reverse());
      }
      return sorted.length > 0 ? sorted[sorted.length - 1] : null;
    },
    "exclude_end?": (ctx, self) => Boolean(self.excludeEnd),
    each: (ctx, self, args, kwargs, block) => {
      const values = rangeValues(ctx, self);
      if (!block) return shared.makeEnumerator(runtime, () => values.map((value) => [value]), self, "each");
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
    step: (ctx, self, args, kwargs, block) => {
      const step = args.length > 0 ? runtime.expectNumber(args[0]) : 1;
      if (step === 0) runtime.raise("ArgumentError", "step can't be 0");
      const values = [];
      if (typeof self.begin === "number") {
        let current = self.begin;
        let guard = 0;
        while (guard < 1000000) {
          if (self.end !== null) {
            if (step > 0 && (self.excludeEnd ? current >= self.end : current > self.end)) break;
            if (step < 0 && current < self.end) break;
          }
          values.push(current);
          current += step;
          guard += 1;
          if (self.end === null && values.length >= 10000) break;
        }
      } else {
        const all = rangeValues(ctx, self);
        for (let i = 0; i < all.length; i += Math.max(1, Math.trunc(step))) values.push(all[i]);
      }
      if (!block) return shared.makeEnumerator(runtime, () => values.map((value) => [value]), self, "step");
      for (const value of values) ctx.callProc(block, [value]);
      return self;
    },
    to_a: (ctx, self) => {
      if (self.end === null) runtime.raise("RangeError", "cannot convert endless range to an array");
      return h.arr(rangeValues(ctx, self));
    },
    entries: (ctx, self) => ctx.call(self, "to_a", []),
    size: (ctx, self) => {
      if (typeof self.begin === "number" && typeof self.end === "number") {
        const diff = self.end - self.begin;
        if (Number.isInteger(self.begin) && Number.isInteger(self.end)) {
          const size = diff + (self.excludeEnd ? 0 : 1);
          return size < 0 ? 0 : size;
        }
        return null;
      }
      if (self.end === null) return Infinity;
      try {
        return rangeValues(ctx, self).length;
      } catch (error) {
        return null;
      }
    },
    count: (ctx, self, args, kwargs, block) => {
      if (!block && args.length === 0 && typeof self.begin === "number" && typeof self.end === "number") {
        const size = ctx.call(self, "size", []);
        if (typeof size === "number") return size;
      }
      const values = rangeValues(ctx, self);
      if (block) return values.filter((value) => isTruthy(ctx.callProc(block, [value]))).length;
      if (args.length > 0) return values.filter((value) => runtime.equals(value, args[0])).length;
      return values.length;
    },
    "include?": (ctx, self, args) => {
      if (typeof self.begin === "number" && typeof args[0] === "number") {
        return runtime.rangeInclude(self, args[0], false)
          && (Number.isInteger(self.begin) && Number.isInteger(args[0]) ? true : true);
      }
      const values = rangeValues(ctx, self);
      return values.some((value) => runtime.equals(value, args[0]));
    },
    "member?": (ctx, self, args) => ctx.call(self, "include?", args),
    "cover?": (ctx, self, args) => {
      if (args[0] instanceof PawRange) {
        const other = args[0];
        const beginOk = other.begin === null || runtime.rangeInclude(self, other.begin, true);
        const endOk = other.end === null || runtime.rangeInclude(self, other.end, true);
        return beginOk && endOk;
      }
      return runtime.rangeInclude(self, args[0], true);
    },
    "===": (ctx, self, args) => runtime.rangeInclude(self, args[0], true),
    inspect: (ctx, self) => h.str(inspectBasic(self)),
    to_s: (ctx, self) => h.str(inspectBasic(self)),
    "==": (ctx, self, args) => args[0] instanceof PawRange
      && runtime.equals(self.begin, args[0].begin)
      && runtime.equals(self.end, args[0].end)
      && self.excludeEnd === args[0].excludeEnd,
    "eql?": (ctx, self, args) => ctx.call(self, "==", args),
    hash: (ctx, self) => {
      const text = inspectBasic(self);
      let hash = 0;
      for (const ch of text) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
      return Math.abs(hash);
    },
    bsearch: (ctx, self, args, kwargs, block) => {
      const values = rangeValues(ctx, self);
      for (const value of values) {
        const result = ctx.callProc(block, [value]);
        if (result === true) return value;
        if (typeof result === "number" && result === 0) return value;
      }
      return null;
    },
    lazy: (ctx, self) => {
      return shared.makeLazyEnumerator(runtime, function* generator() {
        const begin = self.begin;
        const end = self.end;
        if (unwrapNumber(begin) !== null) {
          let current = unwrapNumber(begin);
          const endValue = end === null ? null : unwrapNumber(end);
          while (true) {
            if (endValue !== null && (self.excludeEnd ? current >= endValue : current > endValue)) break;
            yield begin instanceof PawFloat ? runtime.makeFloat(current) : current;
            current += 1;
          }
          return;
        }
        for (const value of rangeValues(ctx, self)) yield value;
      }, self);
    },
    reverse_each: (ctx, self, args, kwargs, block) => {
      const values = rangeValues(ctx, self).reverse();
      if (!block) return shared.makeEnumerator(runtime, () => values.map((value) => [value]), self, "reverse_each");
      for (const value of values) ctx.callProc(block, [value]);
      return self;
    },
  };
  h.defAll(rangeClass, table);
}
function installRegexp(runtime, h, shared) {
  const regexpClass = h.cls("Regexp");
  h.defClass(regexpClass, "new", (ctx, self, args) => {
    let source;
    let flags = "";
    if (args[0] instanceof PawRegexp) {
      source = args[0].source;
      flags = args[0].flags;
    } else {
      source = stringArg(runtime, args[0]);
    }
    if (args.length > 1) {
      if (typeof args[1] === "number") {
        if (args[1] & 1) flags += "i";
        if (args[1] & 2) flags += "x";
        if (args[1] & 4) flags += "m";
      } else if (args[1] instanceof PawString) {
        flags += args[1].value;
      }
    }
    const value = runtime.makeRegexp(source, flags);
    value.klass = self;
    return value;
  });
  h.defClass(regexpClass, "compile", (ctx, self, args) => ctx.call(self, "new", args));
  h.defClass(regexpClass, "escape", (ctx, self, args) => h.str(escapeRegexp(stringArg(runtime, args[0]))));
  h.defClass(regexpClass, "quote", (ctx, self, args) => h.str(escapeRegexp(stringArg(runtime, args[0]))));
  h.defClass(regexpClass, "union", (ctx, self, args) => {
    const flat = args.length === 1 && args[0] instanceof PawArray ? args[0].items : args;
    const parts = flat.map((item) => {
      if (item instanceof PawRegexp) return item.source;
      return escapeRegexp(stringArg(runtime, item));
    });
    return runtime.makeRegexp(parts.join("|"), "");
  });
  h.defClass(regexpClass, "last_match", (ctx, self, args) => {
    const match = ctx.frame ? ctx.frame.matchData : null;
    if (!match) return null;
    if (args.length > 0) return match.group(runtime.expectInteger(args[0]));
    return match;
  });
  const table = {
    source: (ctx, self) => h.str(self.source),
    inspect: (ctx, self) => h.str(inspectBasic(self)),
    to_s: (ctx, self) => {
      const flags = self.flags ? `(?${self.flags}:${self.source})` : `(?-mix:${self.source})`;
      return h.str(flags);
    },
    options: (ctx, self) => {
      let value = 0;
      if (self.flags.includes("i")) value |= 1;
      if (self.flags.includes("x")) value |= 2;
      if (self.flags.includes("m")) value |= 4;
      return value;
    },
    "casefold?": (ctx, self) => self.flags.includes("i"),
    names: (ctx, self) => {
      const names = [];
      const pattern = /\(\?<([A-Za-z_]\w*)>/g;
      let match;
      while ((match = pattern.exec(self.source)) !== null) names.push(h.str(match[1]));
      return h.arr(names);
    },
    named_captures: (ctx, self) => {
      const hash = h.hash();
      for (const name of ctx.call(self, "names", []).items) {
        hash.set(name, h.arr([]));
      }
      return hash;
    },
    match: (ctx, self, args, kwargs, block) => {
      if (args[0] === null) return null;
      const text = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      const offset = args.length > 1 ? runtime.expectInteger(args[1]) : 0;
      const start = offset < 0 ? Math.max(0, text.length + offset) : offset;
      const match = jsRegexpFor(self).exec(text.slice(start));
      if (!match) {
        setMatchData(ctx, runtime, self, text, null);
        return null;
      }
      const adjusted = [...match];
      adjusted.index = match.index + start;
      adjusted.input = text;
      adjusted.groups = match.groups;
      const matchData = setMatchData(ctx, runtime, self, text, adjusted);
      if (block) return ctx.callProc(block, [matchData]);
      return matchData;
    },
    "match?": (ctx, self, args) => {
      if (args[0] === null) return false;
      const text = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      const offset = args.length > 1 ? runtime.expectInteger(args[1]) : 0;
      return jsRegexpFor(self).test(text.slice(offset));
    },
    "=~": (ctx, self, args) => {
      if (args[0] === null) return null;
      const text = args[0] instanceof PawSymbol ? args[0].name : stringArg(runtime, args[0]);
      const match = jsRegexpFor(self).exec(text);
      if (!match) {
        setMatchData(ctx, runtime, self, text, null);
        return null;
      }
      setMatchData(ctx, runtime, self, text, match);
      return match.index;
    },
    "===": (ctx, self, args) => {
      if (!(args[0] instanceof PawString) && !(args[0] instanceof PawSymbol)) return false;
      const text = args[0] instanceof PawSymbol ? args[0].name : args[0].value;
      const match = jsRegexpFor(self).exec(text);
      setMatchData(ctx, runtime, self, text, match);
      return match !== null;
    },
    "~": (ctx, self) => {
      const last = runtime.globals.get("$_");
      if (!(last instanceof PawString)) return null;
      return ctx.call(self, "=~", [last]);
    },
    "==": (ctx, self, args) => args[0] instanceof PawRegexp && self.source === args[0].source && self.flags === args[0].flags,
    "eql?": (ctx, self, args) => ctx.call(self, "==", args),
    hash: (ctx, self) => {
      let hash = 0;
      for (const ch of `${self.source}/${self.flags}`) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
      return Math.abs(hash);
    },
    encoding: () => {
      const object = new PawObject(h.cls("Encoding"));
      object.data = { name: "UTF-8", inspectText: "#<Encoding:UTF-8>" };
      return object;
    },
    "fixed_encoding?": () => false,
  };
  h.defAll(regexpClass, table);
  regexpClass.constants.set("IGNORECASE", 1);
  regexpClass.constants.set("EXTENDED", 2);
  regexpClass.constants.set("MULTILINE", 4);
  const matchClass = h.cls("MatchData");
  const matchTable = {
    "[]": (ctx, self, args) => {
      if (args.length === 1 && typeof args[0] === "number") {
        const index = args[0] < 0 ? self.jsMatch.length + args[0] : args[0];
        return self.group(index);
      }
      if (args.length === 1) {
        const name = stringArg(runtime, args[0]);
        return self.named(name);
      }
      const values = self.toArray();
      const slice = arraySlice(runtime, h, h.arr(values), args);
      return slice;
    },
    captures: (ctx, self) => h.arr(self.captures()),
    to_a: (ctx, self) => h.arr(self.toArray()),
    to_s: (ctx, self) => self.group(0) || h.str(""),
    inspect: (ctx, self) => {
      const parts = [`#<MatchData ${runtime.inspect(self.group(0))}`];
      const names = self.names();
      for (let i = 1; i < self.jsMatch.length; i += 1) {
        const label = names[i - 1] ? `${names[i - 1]}:` : `${i}:`;
        parts.push(`${label}${runtime.inspect(self.group(i))}`);
      }
      return h.str(`${parts.join(" ")}>`);
    },
    length: (ctx, self) => self.jsMatch.length,
    size: (ctx, self) => self.jsMatch.length,
    begin: (ctx, self, args) => {
      const index = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      if (self.jsMatch[index] === undefined) return null;
      if (index === 0) return self.jsMatch.index;
      const indices = self.jsMatch.indices;
      if (indices && indices[index]) return indices[index][0];
      return self.stringValue.indexOf(self.jsMatch[index], self.jsMatch.index);
    },
    end: (ctx, self, args) => {
      const index = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      if (self.jsMatch[index] === undefined) return null;
      const begin = ctx.call(self, "begin", [index]);
      return begin + self.jsMatch[index].length;
    },
    offset: (ctx, self, args) => {
      const index = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      return h.arr([ctx.call(self, "begin", [index]), ctx.call(self, "end", [index])]);
    },
    pre_match: (ctx, self) => h.str(self.preMatch()),
    post_match: (ctx, self) => h.str(self.postMatch()),
    names: (ctx, self) => h.arr(self.names().map((name) => h.str(name))),
    named_captures: (ctx, self, args, kwargs) => {
      const symbolize = kwargs && kwargs.has("symbolize_names") && isTruthy(kwargs.get("symbolize_names"));
      const hash = h.hash();
      for (const name of self.names()) {
        hash.set(symbolize ? h.sym(name) : h.str(name), self.named(name));
      }
      return hash;
    },
    values_at: (ctx, self, args) => {
      const values = self.toArray();
      return h.arr(args.map((arg) => {
        if (typeof arg === "number") return values[arg < 0 ? values.length + arg : arg] ?? null;
        return self.named(stringArg(runtime, arg));
      }));
    },
    deconstruct: (ctx, self) => h.arr(self.captures()),
    deconstruct_keys: (ctx, self, args) => {
      const hash = h.hash();
      const names = args[0] === null ? self.names() : args[0].items.map((item) => item instanceof PawSymbol ? item.name : stringArg(runtime, item));
      for (const name of names) {
        hash.set(h.sym(name), self.named(name));
      }
      return hash;
    },
    regexp: (ctx, self) => self.regexp,
    string: (ctx, self) => {
      const value = h.str(self.stringValue);
      value.frozen = true;
      return value;
    },
    "==": (ctx, self, args) => args[0] instanceof PawMatch
      && self.stringValue === args[0].stringValue
      && self.jsMatch[0] === args[0].jsMatch[0]
      && self.jsMatch.index === args[0].jsMatch.index,
  };
  h.defAll(matchClass, matchTable);
  void shared;
}
function installProcMethod(runtime, h, shared) {
  const procClass = h.cls("Proc");
  h.defClass(procClass, "new", (ctx, self, args, kwargs, block) => {
    if (args[0] instanceof PawProc) return args[0];
    if (!block) {
      if (ctx.frame && ctx.frame.block) {
        const copy = shared.cloneProcWithSelf(runtime, ctx.frame.block, ctx.frame.block.selfValue, null);
        copy.isLambda = false;
        copy.klass = self;
        return copy;
      }
      runtime.raise("ArgumentError", "tried to create Proc object without a block");
    }
    const copy = shared.cloneProcWithSelf(runtime, block, block.selfValue, null);
    copy.isLambda = false;
    copy.klass = self;
    return copy;
  });
  const procTable = {
    call: (ctx, self, args, kwargs, block) => runtime.callProc(self, args, kwargs, block, ctx.frame),
    "[]": (ctx, self, args, kwargs, block) => runtime.callProc(self, args, kwargs, block, ctx.frame),
    "===": (ctx, self, args, kwargs, block) => runtime.callProc(self, args, kwargs, block, ctx.frame),
    yield: (ctx, self, args, kwargs, block) => runtime.callProc(self, args, kwargs, block, ctx.frame),
    "lambda?": (ctx, self) => Boolean(self.isLambda),
    arity: (ctx, self) => self.arity(),
    parameters: (ctx, self) => parametersArray(runtime, h, self.params),
    source_location: (ctx, self) => {
      if (!self.sourceLocation) return null;
      return h.arr([h.str("(pawruby)"), self.sourceLocation[0]]);
    },
    inspect: (ctx, self) => h.str(inspectBasic(self)),
    to_s: (ctx, self) => h.str(inspectBasic(self)),
    to_proc: (ctx, self) => self,
    curry: (ctx, self, args) => {
      const arity = args.length > 0 ? runtime.expectInteger(args[0]) : Math.abs(self.arity());
      const collect = (collected) => {
        return runtime.makeProc({
          isLambda: true,
          builtin: (innerCtx, callArgs, kwargs, block) => {
            const all = [...collected, ...callArgs];
            if (all.length >= arity) {
              return runtime.callProc(self, all, kwargs, block, ctx.frame);
            }
            return collect(all);
          },
        });
      };
      return collect([]);
    },
    "<<": (ctx, self, args) => {
      const other = args[0] instanceof PawProc ? args[0] : runtime.tryConvert(args[0], "to_proc");
      return runtime.makeProc({
        isLambda: true,
        builtin: (innerCtx, callArgs, kwargs, block) => {
          const inner = runtime.callProc(other, callArgs, kwargs, block, ctx.frame);
          return runtime.callProc(self, [inner], new Map(), null, ctx.frame);
        },
      });
    },
    ">>": (ctx, self, args) => {
      const other = args[0] instanceof PawProc ? args[0] : runtime.tryConvert(args[0], "to_proc");
      return runtime.makeProc({
        isLambda: true,
        builtin: (innerCtx, callArgs, kwargs, block) => {
          const inner = runtime.callProc(self, callArgs, kwargs, block, ctx.frame);
          return runtime.callProc(other, [inner], new Map(), null, ctx.frame);
        },
      });
    },
    binding: (ctx, self) => {
      const object = new PawObject(h.cls("Binding"));
      object.data = {
        frame: {
          selfValue: self.selfValue,
          cref: self.cref,
          crefStack: self.crefStack,
          env: self.env,
          block: self.capturedBlock || null,
          methodName: self.capturedMethodName || null,
          derive(options) {
            return { ...this, ...options };
          },
        },
      };
      return object;
    },
  };
  h.defAll(procClass, procTable);
  const methodClass = h.cls("Method");
  const methodTable = {
    call: (ctx, self, args, kwargs, block) => {
      return runtime.callMethod(self.data.receiver, self.data.name, args, kwargs, block, {
        frame: ctx.frame,
        bypassVisibility: true,
      });
    },
    "[]": (ctx, self, args, kwargs, block) => ctx.call(self, "call", args, kwargs, block),
    "===": (ctx, self, args, kwargs, block) => ctx.call(self, "call", args, kwargs, block),
    name: (ctx, self) => h.sym(self.data.name),
    original_name: (ctx, self) => h.sym(self.data.entry ? self.data.entry.originalName : self.data.name),
    owner: (ctx, self) => self.data.owner,
    receiver: (ctx, self) => self.data.receiver,
    arity: (ctx, self) => methodArity(self.data.entry),
    parameters: (ctx, self) => {
      if (!self.data.entry || !self.data.entry.params) return h.arr([h.arr([h.sym("rest")])]);
      return parametersArray(runtime, h, self.data.entry.params);
    },
    source_location: (ctx, self) => {
      if (!self.data.entry || !self.data.entry.sourceLocation) return null;
      return h.arr([h.str("(pawruby)"), self.data.entry.sourceLocation[0]]);
    },
    inspect: (ctx, self) => {
      const ownerName = self.data.owner && self.data.owner.name ? self.data.owner.name : "Object";
      return h.str(`#<Method: ${ownerName}#${self.data.name}>`);
    },
    to_s: (ctx, self) => ctx.call(self, "inspect", []),
    to_proc: (ctx, self) => {
      return runtime.makeProc({
        isLambda: true,
        boundMethod: { receiver: self.data.receiver, name: self.data.name },
      });
    },
    curry: (ctx, self, args) => ctx.call(ctx.call(self, "to_proc", []), "curry", args),
    unbind: (ctx, self) => {
      const object = new PawObject(h.cls("UnboundMethod"));
      object.data = {
        ownerClass: runtime.classOf(self.data.receiver),
        name: self.data.name,
        entry: self.data.entry,
        owner: self.data.owner,
      };
      return object;
    },
    "==": (ctx, self, args) => args[0] instanceof PawObject
      && args[0].data
      && args[0].data.receiver === self.data.receiver
      && args[0].data.name === self.data.name,
    super_method: (ctx, self) => {
      const found = runtime.lookupMethod(self.data.receiver, self.data.name, self.data.owner);
      if (!found) return null;
      const object = new PawObject(methodClass);
      object.data = { receiver: self.data.receiver, name: self.data.name, entry: found.entry, owner: found.owner };
      return object;
    },
  };
  h.defAll(methodClass, methodTable);
  const unboundClass = h.cls("UnboundMethod");
  const unboundTable = {
    name: (ctx, self) => h.sym(self.data.name),
    original_name: (ctx, self) => h.sym(self.data.entry ? self.data.entry.originalName : self.data.name),
    owner: (ctx, self) => self.data.owner,
    arity: (ctx, self) => methodArity(self.data.entry),
    parameters: (ctx, self) => {
      if (!self.data.entry || !self.data.entry.params) return h.arr([h.arr([h.sym("rest")])]);
      return parametersArray(runtime, h, self.data.entry.params);
    },
    source_location: (ctx, self) => {
      if (!self.data.entry || !self.data.entry.sourceLocation) return null;
      return h.arr([h.str("(pawruby)"), self.data.entry.sourceLocation[0]]);
    },
    inspect: (ctx, self) => {
      const ownerName = self.data.owner && self.data.owner.name ? self.data.owner.name : "Object";
      return h.str(`#<UnboundMethod: ${ownerName}#${self.data.name}>`);
    },
    to_s: (ctx, self) => ctx.call(self, "inspect", []),
    bind: (ctx, self, args) => {
      const receiver = args[0];
      if (!runtime.isKindOf(receiver, self.data.ownerClass) && !(receiver instanceof PawClass && runtime.ancestorsOf(receiver).includes(self.data.ownerClass))) {
        const singleton = runtime.singletonClassOf(receiver, false);
        if (!singleton || !runtime.ancestorsOf(singleton).includes(self.data.owner)) {
          runtime.raise("TypeError", `bind argument must be an instance of ${self.data.ownerClass.name || "Object"}`);
        }
      }
      const object = new PawObject(methodClass);
      object.data = { receiver, name: self.data.name, entry: self.data.entry, owner: self.data.owner };
      return object;
    },
    bind_call: (ctx, self, args, kwargs, block) => {
      const bound = ctx.call(self, "bind", [args[0]]);
      return ctx.call(bound, "call", args.slice(1), kwargs, block);
    },
    super_method: (ctx, self) => {
      const chain = runtime.ancestorsOf(self.data.ownerClass);
      const start = chain.indexOf(self.data.owner);
      for (let i = start + 1; i < chain.length; i += 1) {
        const entry = chain[i].methods.get(self.data.name);
        if (entry) {
          const object = new PawObject(unboundClass);
          object.data = { ownerClass: self.data.ownerClass, name: self.data.name, entry, owner: chain[i] };
          return object;
        }
      }
      return null;
    },
  };
  h.defAll(unboundClass, unboundTable);
}
export function methodArity(entry) {
  if (!entry) return -1;
  if (entry.kind === "builtin") return -1;
  const params = entry.params;
  const required = params.required.length + params.post.length;
  if (params.optional.length === 0 && !params.rest) return required;
  return -(required + 1);
}
export function parametersArray(runtime, h, params) {
  if (!params) return h.arr([]);
  const out = [];
  for (const name of params.required) {
    out.push(h.arr([h.sym("req"), h.sym(typeof name === "string" ? name : name.names[0] || "arg")]));
  }
  for (const item of params.optional) {
    out.push(h.arr([h.sym("opt"), h.sym(item.name)]));
  }
  if (params.rest) {
    out.push(params.rest === "*" ? h.arr([h.sym("rest")]) : h.arr([h.sym("rest"), h.sym(params.rest)]));
  }
  for (const name of params.post) {
    out.push(h.arr([h.sym("req"), h.sym(typeof name === "string" ? name : name.names[0] || "arg")]));
  }
  for (const item of params.keywords) {
    out.push(h.arr([h.sym(item.default ? "key" : "keyreq"), h.sym(item.name)]));
  }
  if (params.keywordRest) {
    out.push(params.keywordRest === "**" ? h.arr([h.sym("keyrest")]) : h.arr([h.sym("keyrest"), h.sym(params.keywordRest)]));
  }
  if (params.noKeywords) out.push(h.arr([h.sym("nokey")]));
  if (params.block) {
    out.push(params.block === "&" ? h.arr([h.sym("block")]) : h.arr([h.sym("block"), h.sym(params.block)]));
  }
  void runtime;
  return h.arr(out);
}
function installNilTrueFalse(runtime, h) {
  const nilClass = h.cls("NilClass");
  h.defAll(nilClass, {
    to_s: () => h.str(""),
    inspect: () => h.str("nil"),
    "nil?": () => true,
    to_i: () => 0,
    to_f: () => 0.0,
    to_a: () => h.arr([]),
    to_h: () => h.hash(),
    to_c: () => {
      const object = new PawObject(h.cls("Complex"));
      object.data = { real: 0, imaginary: 0 };
      return object;
    },
    to_r: () => {
      const object = new PawObject(h.cls("Rational"));
      object.data = { numerator: 0, denominator: 1 };
      return object;
    },
    "&": (ctx, self, args) => false,
    "|": (ctx, self, args) => isTruthy(args[0]),
    "^": (ctx, self, args) => isTruthy(args[0]),
    "==": (ctx, self, args) => args[0] === null,
    "===": (ctx, self, args) => args[0] === null,
    "=~": () => null,
    "empty?": () => true,
  });
  const trueClass = h.cls("TrueClass");
  h.defAll(trueClass, {
    to_s: () => h.str("true"),
    inspect: () => h.str("true"),
    "&": (ctx, self, args) => isTruthy(args[0]),
    "|": () => true,
    "^": (ctx, self, args) => !isTruthy(args[0]),
    "==": (ctx, self, args) => args[0] === true,
    "===": (ctx, self, args) => args[0] === true,
  });
  const falseClass = h.cls("FalseClass");
  h.defAll(falseClass, {
    to_s: () => h.str("false"),
    inspect: () => h.str("false"),
    "&": () => false,
    "|": (ctx, self, args) => isTruthy(args[0]),
    "^": (ctx, self, args) => isTruthy(args[0]),
    "==": (ctx, self, args) => args[0] === false,
    "===": (ctx, self, args) => args[0] === false,
  });
  void runtime;
}
function installEnumerator(runtime, h, shared) {
  const enumeratorClass = h.cls("Enumerator");
  enumeratorClass.includedModules.push(h.cls("Enumerable"));
  h.defClass(enumeratorClass, "new", (ctx, self, args, kwargs, block) => {
    const size = args.length > 0 ? args[0] : null;
    void size;
    const object = shared.makeEnumerator(runtime, () => {
      const out = [];
      if (block) {
        const yielder = makeYielder(runtime, h, out);
        ctx.callProc(block, [yielder]);
      }
      return out;
    }, null, "new");
    object.klass = self;
    return object;
  });
  const enumeratorValues = (ctx, self) => {
    if (self.data.lazy) {
      return Array.from(self.data.generatorFactory());
    }
    if (!self.data.cache) {
      self.data.cache = self.data.produce();
    }
    return self.data.cache.map((args) => (args.length === 1 ? args[0] : h.arr(args)));
  };
  const table = {
    each: (ctx, self, args, kwargs, block) => {
      if (self.data.lazy) {
        const values = Array.from(self.data.generatorFactory());
        if (!block) return shared.makeEnumerator(runtime, () => values.map((value) => [value]), self, "each");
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
      }
      if (!self.data.cache) self.data.cache = self.data.produce();
      if (!block) return self;
      for (const callArgs of self.data.cache) {
        try {
          ctx.callProc(block, callArgs);
        } catch (error) {
          if (error instanceof BreakSignal) return error.value;
          if (error instanceof NextSignal) continue;
          throw error;
        }
      }
      return self;
    },
    each_with_index: (ctx, self, args, kwargs, block) => {
      const values = enumeratorValues(ctx, self);
      if (!block) {
        return shared.makeEnumerator(runtime, () => values.map((value, index) => [value, index]), self, "each_with_index");
      }
      values.forEach((value, index) => ctx.callProc(block, [value, index]));
      return self;
    },
    with_index: (ctx, self, args, kwargs, block) => {
      const offset = args.length > 0 ? runtime.expectInteger(args[0]) : 0;
      if (block && self.data.transform) {
        const transform = self.data.transform;
        let index = offset;
        const proc = runtime.makeProc({
          builtin: (innerCtx, callArgs) => {
            const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
            const result = ctx.callProc(block, [value, index]);
            index += 1;
            return result;
          },
        });
        return ctx.call(transform.receiver, transform.name, transform.args, new Map(), proc);
      }
      const values = enumeratorValues(ctx, self);
      if (!block) {
        return shared.makeEnumerator(runtime, () => values.map((value, index) => [value, index + offset]), self, "with_index");
      }
      values.forEach((value, index) => ctx.callProc(block, [value, index + offset]));
      return self;
    },
    with_object: (ctx, self, args, kwargs, block) => {
      const memo = args[0];
      if (block && self.data.transform) {
        const transform = self.data.transform;
        const proc = runtime.makeProc({
          builtin: (innerCtx, callArgs) => {
            const value = callArgs.length === 1 ? callArgs[0] : h.arr(callArgs);
            return ctx.callProc(block, [value, memo]);
          },
        });
        ctx.call(transform.receiver, transform.name, transform.args, new Map(), proc);
        return memo;
      }
      const values = enumeratorValues(ctx, self);
      if (!block) {
        return shared.makeEnumerator(runtime, () => values.map((value) => [value, memo]), self, "with_object");
      }
      for (const value of values) ctx.callProc(block, [value, memo]);
      return memo;
    },
    next: (ctx, self) => {
      const values = enumeratorValues(ctx, self);
      const index = self.data.index || 0;
      if (index >= values.length) {
        const error = runtime.makeException("StopIteration", "iteration reached an end");
        error.ivars.set("@result", self.data.source || null);
        throw new PawThrow(error, ctx.node);
      }
      self.data.index = index + 1;
      return values[index];
    },
    peek: (ctx, self) => {
      const values = enumeratorValues(ctx, self);
      const index = self.data.index || 0;
      if (index >= values.length) runtime.raise("StopIteration", "iteration reached an end");
      return values[index];
    },
    rewind: (ctx, self) => {
      self.data.index = 0;
      return self;
    },
    next_values: (ctx, self) => h.arr([ctx.call(self, "next", [])]),
    peek_values: (ctx, self) => h.arr([ctx.call(self, "peek", [])]),
    inspect: (ctx, self) => {
      const source = self.data.source ? runtime.inspect(self.data.source) : "Enumerator";
      return h.str(`#<Enumerator: ${source}:${self.data.description || "each"}>`);
    },
    size: (ctx, self) => {
      try {
        return enumeratorValues(ctx, self).length;
      } catch (error) {
        return null;
      }
    },
    to_a: (ctx, self, args, kwargs, block) => {
      const values = enumeratorValues(ctx, self);
      if (block) return h.arr(values.map((value) => ctx.callProc(block, [value])));
      return h.arr(values);
    },
    force: (ctx, self) => ctx.call(self, "to_a", []),
    lazy: (ctx, self) => {
      if (self.data.lazy) return self;
      return shared.makeLazyEnumerator(runtime, function* generator() {
        for (const value of enumeratorValues(ctx, self)) yield value;
      }, self);
    },
    feed: (ctx, self, args) => {
      self.data.feedValue = args[0];
      return null;
    },
  };
  h.defAll(enumeratorClass, table);
  const lazyClass = runtime.classes.get("Enumerator::Lazy");
  const lazyTransform = (self, factory) => shared.makeLazyEnumerator(runtime, factory, self);
  const lazyTable = {
    map: (ctx, self, args, kwargs, block) => {
      if (!block) return self;
      return lazyTransform(self, function* generator() {
        for (const value of self.data.generatorFactory()) {
          yield ctx.callProc(block, [value]);
        }
      });
    },
    collect: (ctx, self, args, kwargs, block) => ctx.call(self, "map", args, kwargs, block),
    select: (ctx, self, args, kwargs, block) => {
      if (!block) return self;
      return lazyTransform(self, function* generator() {
        for (const value of self.data.generatorFactory()) {
          if (isTruthy(ctx.callProc(block, [value]))) yield value;
        }
      });
    },
    filter: (ctx, self, args, kwargs, block) => ctx.call(self, "select", args, kwargs, block),
    reject: (ctx, self, args, kwargs, block) => {
      if (!block) return self;
      return lazyTransform(self, function* generator() {
        for (const value of self.data.generatorFactory()) {
          if (!isTruthy(ctx.callProc(block, [value]))) yield value;
        }
      });
    },
    take: (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      return lazyTransform(self, function* generator() {
        let taken = 0;
        for (const value of self.data.generatorFactory()) {
          if (taken >= count) break;
          yield value;
          taken += 1;
        }
      });
    },
    take_while: (ctx, self, args, kwargs, block) => {
      return lazyTransform(self, function* generator() {
        for (const value of self.data.generatorFactory()) {
          if (!isTruthy(ctx.callProc(block, [value]))) break;
          yield value;
        }
      });
    },
    drop: (ctx, self, args) => {
      const count = runtime.expectInteger(args[0]);
      return lazyTransform(self, function* generator() {
        let skipped = 0;
        for (const value of self.data.generatorFactory()) {
          if (skipped < count) {
            skipped += 1;
            continue;
          }
          yield value;
        }
      });
    },
    drop_while: (ctx, self, args, kwargs, block) => {
      return lazyTransform(self, function* generator() {
        let dropping = true;
        for (const value of self.data.generatorFactory()) {
          if (dropping && isTruthy(ctx.callProc(block, [value]))) continue;
          dropping = false;
          yield value;
        }
      });
    },
    flat_map: (ctx, self, args, kwargs, block) => {
      return lazyTransform(self, function* generator() {
        for (const value of self.data.generatorFactory()) {
          const result = ctx.callProc(block, [value]);
          if (result instanceof PawArray) {
            for (const item of result.items) yield item;
          } else {
            yield result;
          }
        }
      });
    },
    collect_concat: (ctx, self, args, kwargs, block) => ctx.call(self, "flat_map", args, kwargs, block),
    zip: (ctx, self, args) => {
      const columns = args.map((arg) => enumValues(h, ctx, arg));
      return lazyTransform(self, function* generator() {
        let index = 0;
        for (const value of self.data.generatorFactory()) {
          yield h.arr([value, ...columns.map((column) => (index < column.length ? column[index] : null))]);
          index += 1;
        }
      });
    },
    each_with_index: (ctx, self, args, kwargs, block) => {
      const lazy = lazyTransform(self, function* generator() {
        let index = 0;
        for (const value of self.data.generatorFactory()) {
          yield h.arr([value, index]);
          index += 1;
        }
      });
      if (!block) return lazy;
      for (const pair of lazy.data.generatorFactory()) {
        ctx.callProc(block, [pair.items[0], pair.items[1]]);
      }
      return self;
    },
    force: (ctx, self) => h.arr(Array.from(self.data.generatorFactory())),
    to_a: (ctx, self) => h.arr(Array.from(self.data.generatorFactory())),
    first: (ctx, self, args) => {
      const iterator = self.data.generatorFactory();
      if (args.length > 0) {
        const count = runtime.expectInteger(args[0]);
        const out = [];
        for (const value of iterator) {
          if (out.length >= count) break;
          out.push(value);
        }
        return h.arr(out);
      }
      const next = iterator.next();
      return next.done ? null : next.value;
    },
    inspect: (ctx, self) => h.str("#<Enumerator::Lazy>"),
  };
  h.defAll(lazyClass, lazyTable);
}
export function makeYielder(runtime, h, out) {
  const object = new PawObject(runtime.classes.get("Object"));
  const singleton = runtime.singletonClassOf(object);
  const table = {
    "<<": (ctx, self, args) => {
      out.push([args[0]]);
      return self;
    },
    yield: (ctx, self, args) => {
      out.push(args.length === 1 ? [args[0]] : [h.arr(args)]);
      return null;
    },
    to_proc: (ctx, self) => runtime.makeProc({
      builtin: (innerCtx, args) => {
        out.push(args.length === 1 ? [args[0]] : [h.arr(args)]);
        return null;
      },
    }),
  };
  for (const [name, fn] of Object.entries(table)) {
    runtime.defineBuiltin(singleton, name, fn);
  }
  return object;
}
