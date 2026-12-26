export class SchemaError extends Error {
  constructor(message, code = "SCHEMA_ERROR") {
    super(message);
    this.name = "SchemaError";
    this.code = code;
  }
}
export function assert(condition, message, code) {
  if (!condition) {
    throw new SchemaError(message, code);
  }
  return true;
}
export function normalizeName(name) {
  assert(typeof name === "string" && name.trim().length > 0, "name must be non-empty string");
  return name.trim();
}
export function nameKey(name) {
  return String(name).trim().toLowerCase();
}
export class Level {
  constructor(spec, dimensionName, hierarchyName, ordinal) {
    if (typeof spec === "string") {
      spec = { name: spec };
    }
    assert(spec && typeof spec === "object", "level spec must be object or string");
    this.name = normalizeName(spec.name);
    this.attribute = spec.attribute ? normalizeName(spec.attribute) : this.name;
    this.captionAttribute = spec.captionAttribute || null;
    this.keyAttribute = spec.keyAttribute || this.attribute;
    this.dimensionName = dimensionName;
    this.hierarchyName = hierarchyName;
    this.ordinal = ordinal;
    this.type = spec.type || "string";
    this.uniqueMembers = spec.uniqueMembers !== false;
    this.members = new Map();
    this.memberOrder = [];
    this.parentOf = new Map();
    this.childrenOf = new Map();
  }
  qualifiedName() {
    return `${this.dimensionName}.${this.name}`;
  }
  registerMember(value, parentValue = null, caption = null) {
    const key = memberKey(value);
    if (!this.members.has(key)) {
      const member = {
        value,
        key,
        caption: caption ?? String(value),
        level: this.name,
        dimension: this.dimensionName,
        ordinal: this.memberOrder.length,
        parent: parentValue,
      };
      this.members.set(key, member);
      this.memberOrder.push(member);
    } else if (parentValue !== null && parentValue !== undefined) {
      const existing = this.members.get(key);
      if (existing.parent === null || existing.parent === undefined) {
        existing.parent = parentValue;
      }
    }
    if (parentValue !== null && parentValue !== undefined) {
      this.parentOf.set(key, parentValue);
      const parentKey = memberKey(parentValue);
      if (!this.childrenOf.has(parentKey)) {
        this.childrenOf.set(parentKey, new Set());
      }
      this.childrenOf.get(parentKey).add(value);
    }
    return this.members.get(key);
  }
  hasMember(value) {
    return this.members.has(memberKey(value));
  }
  getMember(value) {
    return this.members.get(memberKey(value)) || null;
  }
  memberValues() {
    return this.memberOrder.map((m) => m.value);
  }
  cardinality() {
    return this.members.size;
  }
  children(parentValue) {
    const set = this.childrenOf.get(memberKey(parentValue));
    return set ? [...set] : [];
  }
  parent(value) {
    const key = memberKey(value);
    if (this.parentOf.has(key)) {
      return this.parentOf.get(key);
    }
    const member = this.members.get(key);
    return member ? member.parent : null;
  }
  clearMembers() {
    this.members.clear();
    this.memberOrder = [];
    this.parentOf.clear();
    this.childrenOf.clear();
  }
  toJSON() {
    return {
      name: this.name,
      attribute: this.attribute,
      dimension: this.dimensionName,
      hierarchy: this.hierarchyName,
      ordinal: this.ordinal,
      type: this.type,
      cardinality: this.cardinality(),
      members: this.memberValues(),
    };
  }
}
export function memberKey(value) {
  if (value === null) return "null:";
  if (value === undefined) return "undefined:";
  return `${typeof value}:${String(value)}`;
}
export class Hierarchy {
  constructor(spec, dimensionName) {
    if (Array.isArray(spec)) {
      spec = { name: dimensionName, levels: spec };
    }
    assert(spec && typeof spec === "object", "hierarchy spec required");
    this.name = normalizeName(spec.name || dimensionName);
    this.dimensionName = dimensionName;
    assert(Array.isArray(spec.levels) && spec.levels.length > 0, `hierarchy ${this.name} needs levels`);
    this.levels = spec.levels.map((l, i) => new Level(l, dimensionName, this.name, i));
    const seen = new Set();
    for (const level of this.levels) {
      const key = nameKey(level.name);
      assert(!seen.has(key), `duplicate level ${level.name} in ${dimensionName}`);
      seen.add(key);
    }
    this.allMemberName = spec.allMemberName || `All ${dimensionName}`;
    this.hasAll = spec.hasAll !== false;
  }
  level(name) {
    const key = nameKey(name);
    return this.levels.find((l) => nameKey(l.name) === key) || null;
  }
  levelIndex(name) {
    const key = nameKey(name);
    return this.levels.findIndex((l) => nameKey(l.name) === key);
  }
  coarserThan(name) {
    const idx = this.levelIndex(name);
    assert(idx >= 0, `unknown level ${name}`);
    return this.levels.slice(0, idx);
  }
  finerThan(name) {
    const idx = this.levelIndex(name);
    assert(idx >= 0, `unknown level ${name}`);
    return this.levels.slice(idx + 1);
  }
  parentLevel(name) {
    const idx = this.levelIndex(name);
    return idx > 0 ? this.levels[idx - 1] : null;
  }
  childLevel(name) {
    const idx = this.levelIndex(name);
    return idx >= 0 && idx < this.levels.length - 1 ? this.levels[idx + 1] : null;
  }
  registerRow(row) {
    let parent = null;
    for (const level of this.levels) {
      const value = row[level.attribute];
      if (value === undefined || value === null) {
        parent = null;
        continue;
      }
      const caption = level.captionAttribute ? row[level.captionAttribute] : null;
      level.registerMember(value, parent, caption);
      parent = value;
    }
  }
  ancestorsOf(levelName, value) {
    const idx = this.levelIndex(levelName);
    assert(idx >= 0, `unknown level ${levelName}`);
    const result = [];
    let current = value;
    for (let i = idx; i > 0; i--) {
      const parent = this.levels[i].parent(current);
      if (parent === null || parent === undefined) break;
      result.push({ level: this.levels[i - 1].name, value: parent });
      current = parent;
    }
    return result;
  }
  descendantsOf(levelName, value, targetLevelName = null) {
    const idx = this.levelIndex(levelName);
    assert(idx >= 0, `unknown level ${levelName}`);
    const targetIdx = targetLevelName ? this.levelIndex(targetLevelName) : this.levels.length - 1;
    assert(targetIdx >= idx, "target level must be same or finer");
    let frontier = [value];
    for (let i = idx; i < targetIdx; i++) {
      const next = [];
      for (const item of frontier) {
        for (const child of this.levels[i + 1].children(item)) {
          next.push(child);
        }
      }
      frontier = next;
    }
    return frontier;
  }
  isAncestor(ancestorLevel, ancestorValue, descendantLevel, descendantValue) {
    if (nameKey(ancestorLevel) === nameKey(descendantLevel)) {
      return memberKey(ancestorValue) === memberKey(descendantValue);
    }
    const ancestors = this.ancestorsOf(descendantLevel, descendantValue);
    return ancestors.some(
      (a) => nameKey(a.level) === nameKey(ancestorLevel) && memberKey(a.value) === memberKey(ancestorValue),
    );
  }
  clearMembers() {
    for (const level of this.levels) level.clearMembers();
  }
  toJSON() {
    return {
      name: this.name,
      dimension: this.dimensionName,
      allMemberName: this.allMemberName,
      levels: this.levels.map((l) => l.toJSON()),
    };
  }
}
export class Dimension {
  constructor(spec) {
    if (typeof spec === "string") spec = { name: spec, levels: [spec] };
    assert(spec && typeof spec === "object", "dimension spec required");
    this.name = normalizeName(spec.name);
    this.type = spec.type || "standard";
    this.slowlyChanging = spec.slowlyChanging || null;
    let hierarchies = spec.hierarchies;
    if (!hierarchies) {
      const levels = spec.levels || spec.attributes || [this.name];
      hierarchies = [{ name: spec.hierarchyName || this.name, levels }];
    }
    assert(Array.isArray(hierarchies) && hierarchies.length > 0, `dimension ${this.name} needs hierarchy`);
    this.hierarchies = hierarchies.map((h) => new Hierarchy(h, this.name));
    this.defaultHierarchy = this.hierarchies[0];
    this.attributes = new Map();
    for (const hierarchy of this.hierarchies) {
      for (const level of hierarchy.levels) {
        this.attributes.set(nameKey(level.name), level);
        this.attributes.set(nameKey(level.attribute), level);
      }
    }
    if (Array.isArray(spec.attributes)) {
      for (const attr of spec.attributes) {
        const attrName = typeof attr === "string" ? attr : attr.name;
        if (!this.attributes.has(nameKey(attrName))) {
          const level = new Level(attr, this.name, this.defaultHierarchy.name, this.attributes.size);
          this.attributes.set(nameKey(attrName), level);
        }
      }
    }
  }
  hierarchy(name) {
    if (!name) return this.defaultHierarchy;
    const key = nameKey(name);
    return this.hierarchies.find((h) => nameKey(h.name) === key) || null;
  }
  level(name) {
    for (const hierarchy of this.hierarchies) {
      const found = hierarchy.level(name);
      if (found) return found;
    }
    return this.attributes.get(nameKey(name)) || null;
  }
  levels() {
    const seen = new Set();
    const out = [];
    for (const hierarchy of this.hierarchies) {
      for (const level of hierarchy.levels) {
        const key = nameKey(level.name);
        if (!seen.has(key)) {
          seen.add(key);
          out.push(level);
        }
      }
    }
    return out;
  }
  registerRow(row) {
    for (const hierarchy of this.hierarchies) {
      hierarchy.registerRow(row);
    }
  }
  clearMembers() {
    for (const hierarchy of this.hierarchies) hierarchy.clearMembers();
  }
  cardinality(levelName) {
    const level = levelName ? this.level(levelName) : this.levels().at(-1);
    return level ? level.cardinality() : 0;
  }
  toJSON() {
    return {
      name: this.name,
      type: this.type,
      hierarchies: this.hierarchies.map((h) => h.toJSON()),
    };
  }
}
export const AGGREGATIONS = ["sum", "count", "avg", "min", "max", "distinct", "approxDistinct", "variance", "stddev", "first", "last", "medianApprox"];
export class Measure {
  constructor(spec) {
    if (typeof spec === "string") spec = { name: spec };
    assert(spec && typeof spec === "object", "measure spec required");
    this.name = normalizeName(spec.name);
    this.column = spec.column || spec.attribute || this.name;
    this.aggregation = spec.aggregation || spec.agg || "sum";
    assert(AGGREGATIONS.includes(this.aggregation), `unsupported aggregation ${this.aggregation}`);
    this.format = spec.format || null;
    this.expression = spec.expression || null;
    this.visible = spec.visible !== false;
    this.dataType = spec.dataType || "number";
  }
  isAdditive() {
    return ["sum", "count", "min", "max"].includes(this.aggregation);
  }
  isSemiAdditive() {
    return ["avg", "variance", "stddev"].includes(this.aggregation);
  }
  isNonAdditive() {
    return ["distinct", "approxDistinct", "medianApprox"].includes(this.aggregation);
  }
  toJSON() {
    return {
      name: this.name,
      column: this.column,
      aggregation: this.aggregation,
      format: this.format,
      expression: this.expression,
      additive: this.isAdditive(),
    };
  }
}
export class CalculatedMember {
  constructor(name, expression, format = null) {
    this.name = normalizeName(name);
    assert(typeof expression === "string" && expression.length > 0, "calculated member needs expression");
    this.expression = expression;
    this.format = format;
  }
  evaluate(values) {
    return evaluateArithmetic(this.expression, values);
  }
  toJSON() {
    return { name: this.name, expression: this.expression, format: this.format, calculated: true };
  }
}
export function evaluateArithmetic(expression, values) {
  const tokens = tokenizeArithmetic(expression);
  let pos = 0;
  function peek() {
    return tokens[pos];
  }
  function consume(expected) {
    const token = tokens[pos];
    if (expected && token !== expected) {
      throw new SchemaError(`expected ${expected} got ${token} in ${expression}`);
    }
    pos++;
    return token;
  }
  function parseExpression() {
    let left = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }
  function parseTerm() {
    let left = parseFactor();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = consume();
      const right = parseFactor();
      if (op === "*") left = left * right;
      else if (op === "/") left = right === 0 ? null : left / right;
      else left = right === 0 ? null : left % right;
      if (left === null) {
        while (peek() && peek() !== ")") pos++;
        return null;
      }
    }
    return left;
  }
  function parseFactor() {
    const token = peek();
    if (token === "-") {
      consume();
      return -parseFactor();
    }
    if (token === "+") {
      consume();
      return parseFactor();
    }
    if (token === "(") {
      consume("(");
      const value = parseExpression();
      consume(")");
      return value;
    }
    consume();
    if (typeof token === "number") return token;
    if (typeof token === "string" && token.startsWith("[")) {
      const name = token.slice(1, -1).split("].[").at(-1);
      const value = lookupMeasureValue(values, name);
      return value === null || value === undefined ? 0 : Number(value);
    }
    if (typeof token === "string") {
      const value = lookupMeasureValue(values, token);
      return value === null || value === undefined ? 0 : Number(value);
    }
    throw new SchemaError(`unexpected token ${token} in ${expression}`);
  }
  const result = parseExpression();
  if (pos < tokens.length) {
    throw new SchemaError(`trailing tokens in expression ${expression}`);
  }
  return result;
}
export function lookupMeasureValue(values, name) {
  if (values instanceof Map) {
    if (values.has(name)) return values.get(name);
    for (const [key, value] of values) {
      if (nameKey(key) === nameKey(name)) return value;
    }
    return null;
  }
  if (values && typeof values === "object") {
    if (Object.hasOwn(values, name)) return values[name];
    for (const key of Object.keys(values)) {
      if (nameKey(key) === nameKey(name)) return values[key];
    }
  }
  return null;
}
export function tokenizeArithmetic(expression) {
  const tokens = [];
  let i = 0;
  while (i < expression.length) {
    const ch = expression[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if ("+-*/%()".includes(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    if (ch === "[") {
      let j = i;
      let depth = 0;
      while (j < expression.length) {
        if (expression[j] === "[") depth++;
        if (expression[j] === "]") {
          depth--;
          if (depth === 0) {
            if (expression[j + 1] === "." && expression[j + 2] === "[") {
              j += 2;
              depth = 1;
            } else {
              break;
            }
          }
        }
        j++;
      }
      tokens.push(expression.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < expression.length && /[0-9.eE+-]/.test(expression[j])) {
        if ((expression[j] === "+" || expression[j] === "-") && !/[eE]/.test(expression[j - 1] || "")) break;
        j++;
      }
      tokens.push(Number(expression.slice(i, j)));
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < expression.length && /[A-Za-z0-9_]/.test(expression[j])) j++;
      tokens.push(expression.slice(i, j));
      i = j;
      continue;
    }
    throw new SchemaError(`unexpected character ${ch} in expression`);
  }
  return tokens;
}
export class StarSchema {
  constructor(spec = {}) {
    this.name = spec.name || "Cube";
    this.factTable = spec.factTable || "facts";
    this.dimensions = new Map();
    this.measures = new Map();
    this.calculatedMembers = new Map();
    this.degenerateDimensions = spec.degenerateDimensions || [];
    for (const dim of spec.dimensions || []) this.addDimension(dim);
    for (const measure of spec.measures || []) this.addMeasure(measure);
    for (const calc of spec.calculatedMembers || []) {
      this.addCalculatedMember(calc.name, calc.expression, calc.format);
    }
  }
  addDimension(spec) {
    const dimension = spec instanceof Dimension ? spec : new Dimension(spec);
    const key = nameKey(dimension.name);
    assert(!this.dimensions.has(key), `duplicate dimension ${dimension.name}`);
    this.dimensions.set(key, dimension);
    return dimension;
  }
  addMeasure(spec) {
    const measure = spec instanceof Measure ? spec : new Measure(spec);
    const key = nameKey(measure.name);
    assert(!this.measures.has(key), `duplicate measure ${measure.name}`);
    this.measures.set(key, measure);
    return measure;
  }
  addCalculatedMember(name, expression, format = null) {
    const member = new CalculatedMember(name, expression, format);
    this.calculatedMembers.set(nameKey(member.name), member);
    return member;
  }
  dimension(name) {
    return this.dimensions.get(nameKey(name)) || null;
  }
  measure(name) {
    return this.measures.get(nameKey(name)) || null;
  }
  calculatedMember(name) {
    return this.calculatedMembers.get(nameKey(name)) || null;
  }
  dimensionNames() {
    return [...this.dimensions.values()].map((d) => d.name);
  }
  measureNames() {
    return [...this.measures.values()].map((m) => m.name);
  }
  allLevels() {
    const out = [];
    for (const dimension of this.dimensions.values()) {
      for (const level of dimension.levels()) out.push(level);
    }
    return out;
  }
  resolveLevel(reference) {
    assert(typeof reference === "string" && reference.length > 0, "level reference required");
    const clean = reference.replace(/^\[|\]$/g, "");
    const parts = clean.split(".").map((p) => p.replace(/^\[|\]$/g, "").trim());
    if (parts.length >= 2) {
      const dimension = this.dimension(parts[0]);
      if (dimension) {
        const levelName = parts.at(-1);
        const level = dimension.level(levelName);
        if (level) return level;
        if (parts.length === 2 && nameKey(parts[1]) === nameKey(dimension.name)) {
          return dimension.levels().at(-1);
        }
        throw new SchemaError(`unknown level ${reference}`, "UNKNOWN_LEVEL");
      }
    }
    const matches = this.allLevels().filter((l) => nameKey(l.name) === nameKey(parts[0]) || nameKey(l.attribute) === nameKey(parts[0]));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new SchemaError(`ambiguous level ${reference}: ${matches.map((m) => m.qualifiedName()).join(", ")}`, "AMBIGUOUS_LEVEL");
    }
    const dimension = this.dimension(parts[0]);
    if (dimension) return dimension.levels().at(-1);
    throw new SchemaError(`unknown level ${reference}`, "UNKNOWN_LEVEL");
  }
  resolveMeasure(reference) {
    const clean = String(reference).replace(/^\[|\]$/g, "");
    const parts = clean.split(".").map((p) => p.replace(/^\[|\]$/g, "").trim());
    const name = parts.at(-1);
    const measure = this.measure(name);
    if (measure) return measure;
    const calc = this.calculatedMember(name);
    if (calc) return calc;
    throw new SchemaError(`unknown measure ${reference}`, "UNKNOWN_MEASURE");
  }
  registerRow(row) {
    for (const dimension of this.dimensions.values()) {
      dimension.registerRow(row);
    }
  }
  clearMembers() {
    for (const dimension of this.dimensions.values()) dimension.clearMembers();
  }
  validateRow(row, index = 0) {
    const errors = [];
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      return [`row ${index}: not an object`];
    }
    for (const dimension of this.dimensions.values()) {
      for (const level of dimension.levels()) {
        if (row[level.attribute] === undefined) {
          errors.push(`row ${index}: missing ${dimension.name}.${level.name} (${level.attribute})`);
        }
      }
    }
    for (const measure of this.measures.values()) {
      if (measure.aggregation === "count" && measure.column === "*") continue;
      const value = row[measure.column];
      if (value === undefined || value === null) continue;
      if (["sum", "avg", "min", "max", "variance", "stddev"].includes(measure.aggregation) && typeof value !== "number") {
        errors.push(`row ${index}: measure ${measure.name} must be numeric`);
      }
      if (typeof value === "number" && !Number.isFinite(value)) {
        errors.push(`row ${index}: measure ${measure.name} is not finite`);
      }
    }
    return errors;
  }
  validateRows(rows) {
    const errors = [];
    rows.forEach((row, i) => errors.push(...this.validateRow(row, i)));
    return { valid: errors.length === 0, errors };
  }
  inferFromRows(rows, measureColumns = []) {
    for (const row of rows) this.registerRow(row);
    if (measureColumns.length === 0) {
      const numeric = new Set();
      for (const row of rows.slice(0, 100)) {
        for (const [key, value] of Object.entries(row)) {
          if (typeof value === "number") numeric.add(key);
        }
      }
      const dimensionAttrs = new Set(this.allLevels().map((l) => l.attribute));
      for (const column of numeric) {
        if (!dimensionAttrs.has(column) && !this.measure(column)) {
          this.addMeasure({ name: column, column, aggregation: "sum" });
        }
      }
    }
    return this;
  }
  snowflakeJoinPlan() {
    const joins = [];
    for (const dimension of this.dimensions.values()) {
      const levels = dimension.levels();
      for (let i = 1; i < levels.length; i++) {
        joins.push({
          dimension: dimension.name,
          from: `${dimension.name}_${levels[i].name}`,
          to: `${dimension.name}_${levels[i - 1].name}`,
          on: `${levels[i].attribute}_parent = ${levels[i - 1].attribute}`,
          type: "snowflake",
        });
      }
      joins.push({
        dimension: dimension.name,
        from: this.factTable,
        to: `${dimension.name}_${levels.at(-1).name}`,
        on: `${this.factTable}.${levels.at(-1).attribute} = ${dimension.name}_${levels.at(-1).name}.${levels.at(-1).attribute}`,
        type: "star",
      });
    }
    return joins;
  }
  toJSON() {
    return {
      name: this.name,
      factTable: this.factTable,
      dimensions: [...this.dimensions.values()].map((d) => d.toJSON()),
      measures: [...this.measures.values()].map((m) => m.toJSON()),
      calculatedMembers: [...this.calculatedMembers.values()].map((c) => c.toJSON()),
    };
  }
  static fromJSON(json) {
    const schema = new StarSchema({ name: json.name, factTable: json.factTable });
    for (const dim of json.dimensions || []) {
      const hierarchies = (dim.hierarchies || []).map((h) => ({
        name: h.name,
        levels: h.levels.map((l) => ({ name: l.name, attribute: l.attribute, type: l.type })),
      }));
      schema.addDimension({ name: dim.name, type: dim.type, hierarchies });
    }
    for (const measure of json.measures || []) {
      schema.addMeasure({ name: measure.name, column: measure.column, aggregation: measure.aggregation, format: measure.format });
    }
    for (const calc of json.calculatedMembers || []) {
      schema.addCalculatedMember(calc.name, calc.expression, calc.format);
    }
    return schema;
  }
}
export function defineSchema(spec) {
  return new StarSchema(spec);
}
export function dateHierarchy(name = "Time", levels = ["Year", "Quarter", "Month", "Day"]) {
  return { name, type: "time", levels };
}
export function expandDateRow(row, dateAttribute = "Date") {
  const raw = row[dateAttribute];
  const date = raw instanceof Date ? raw : new Date(raw);
  assert(!Number.isNaN(date.getTime()), `invalid date ${raw}`);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const quarter = Math.floor((month - 1) / 3) + 1;
  return {
    ...row,
    Year: year,
    Quarter: `Q${quarter}`,
    Month: month,
    MonthName: date.toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
    Day: date.getUTCDate(),
    Week: isoWeek(date),
    DayOfWeek: date.getUTCDay(),
    YearMonth: `${year}-${String(month).padStart(2, "0")}`,
    YearQuarter: `${year}-Q${quarter}`,
  };
}
export function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
}
export class DictionaryEncoder {
  constructor() {
    this.values = [];
    this.codes = new Map();
  }
  encode(value) {
    const key = memberKey(value);
    if (!this.codes.has(key)) {
      this.codes.set(key, this.values.length);
      this.values.push(value);
    }
    return this.codes.get(key);
  }
  decode(code) {
    assert(code >= 0 && code < this.values.length, `invalid dictionary code ${code}`);
    return this.values[code];
  }
  encodeAll(values) {
    return values.map((v) => this.encode(v));
  }
  decodeAll(codes) {
    return codes.map((c) => this.decode(c));
  }
  cardinality() {
    return this.values.length;
  }
  bitsNeeded() {
    return Math.max(1, Math.ceil(Math.log2(Math.max(2, this.values.length))));
  }
  toJSON() {
    return { values: this.values };
  }
  static fromJSON(json) {
    const encoder = new DictionaryEncoder();
    for (const value of json.values || []) encoder.encode(value);
    return encoder;
  }
}
export class SurrogateKeyGenerator {
  constructor(start = 1) {
    this.next = start;
    this.keys = new Map();
  }
  keyFor(naturalKey) {
    const key = memberKey(naturalKey);
    if (!this.keys.has(key)) {
      this.keys.set(key, this.next++);
    }
    return this.keys.get(key);
  }
  lookup(naturalKey) {
    return this.keys.get(memberKey(naturalKey)) ?? null;
  }
  size() {
    return this.keys.size;
  }
}
