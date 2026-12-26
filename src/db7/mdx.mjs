import { nameKey, evaluateArithmetic } from "./schema.mjs";
import { sortRows, compareValues } from "./cube.mjs";
export class MdxError extends Error {
  constructor(message, position = null) {
    super(position === null ? message : `${message} at ${position}`);
    this.name = "MdxError";
    this.position = position;
  }
}
export function tokenizeMdx(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "-" && text[i + 1] === "-") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 2;
      continue;
    }
    if (ch === "[") {
      let j = i + 1;
      let name = "";
      while (j < text.length) {
        if (text[j] === "]") {
          if (text[j + 1] === "]") {
            name += "]";
            j += 2;
            continue;
          }
          break;
        }
        name += text[j];
        j++;
      }
      if (j >= text.length) throw new MdxError("unterminated bracket identifier", i);
      tokens.push({ type: "ident", value: name, bracketed: true, pos: i });
      i = j + 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      let value = "";
      while (j < text.length && text[j] !== ch) {
        if (text[j] === "\\") j++;
        value += text[j];
        j++;
      }
      tokens.push({ type: "string", value, pos: i });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(text[i + 1] || ""))) {
      let j = i;
      while (j < text.length && /[0-9.]/.test(text[j])) j++;
      tokens.push({ type: "number", value: Number(text.slice(i, j)), pos: i });
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j++;
      tokens.push({ type: "word", value: text.slice(i, j), pos: i });
      i = j;
      continue;
    }
    if ("{}(),.:+-*/%".includes(ch)) {
      tokens.push({ type: "punct", value: ch, pos: i });
      i++;
      continue;
    }
    throw new MdxError(`unexpected character ${ch}`, i);
  }
  tokens.push({ type: "eof", value: null, pos: text.length });
  return tokens;
}
const MDX_KEYWORDS = new Set([
  "SELECT", "FROM", "WHERE", "ON", "COLUMNS", "ROWS", "PAGES", "WITH", "MEMBER", "AS", "NON", "EMPTY",
  "CROSSJOIN", "ORDER", "TOPCOUNT", "BOTTOMCOUNT", "FILTER", "DESC", "ASC", "BDESC", "BASC", "MEMBERS",
  "CHILDREN", "PARENT", "ALLMEMBERS", "SET", "AXIS",
]);
export class MdxParser {
  constructor(text) {
    this.text = text;
    this.tokens = tokenizeMdx(text);
    this.pos = 0;
  }
  peek() {
    return this.tokens[this.pos];
  }
  next() {
    return this.tokens[this.pos++];
  }
  isWord(word) {
    const token = this.peek();
    return token.type === "word" && token.value.toUpperCase() === word;
  }
  acceptWord(word) {
    if (this.isWord(word)) {
      this.pos++;
      return true;
    }
    return false;
  }
  expectWord(word) {
    if (!this.acceptWord(word)) {
      throw new MdxError(`expected ${word}, got ${this.describe(this.peek())}`, this.peek().pos);
    }
  }
  isPunct(punct) {
    const token = this.peek();
    return token.type === "punct" && token.value === punct;
  }
  acceptPunct(punct) {
    if (this.isPunct(punct)) {
      this.pos++;
      return true;
    }
    return false;
  }
  expectPunct(punct) {
    if (!this.acceptPunct(punct)) {
      throw new MdxError(`expected '${punct}', got ${this.describe(this.peek())}`, this.peek().pos);
    }
  }
  describe(token) {
    return token.type === "eof" ? "end of input" : `${token.type} ${JSON.stringify(token.value)}`;
  }
  parse() {
    const calculatedMembers = [];
    const namedSets = new Map();
    if (this.acceptWord("WITH")) {
      while (this.isWord("MEMBER") || this.isWord("SET")) {
        if (this.acceptWord("MEMBER")) {
          const namePath = this.parseMemberPath();
          this.expectWord("AS");
          const expression = this.parseExpressionText();
          let format = null;
          if (this.acceptPunct(",")) {
            this.expectWord("FORMAT_STRING");
            this.expectPunct("=");
            format = this.next().value;
          }
          calculatedMembers.push({ name: namePath.at(-1), path: namePath, expression, format });
        } else {
          this.expectWord("SET");
          const namePath = this.parseMemberPath();
          this.expectWord("AS");
          const set = this.parseSetExpression();
          namedSets.set(nameKey(namePath.at(-1)), set);
        }
      }
    }
    this.expectWord("SELECT");
    const axes = [];
    while (!this.isWord("FROM")) {
      const nonEmpty = this.acceptWord("NON") ? (this.expectWord("EMPTY"), true) : false;
      const set = this.parseSetExpression(namedSets);
      this.expectWord("ON");
      let axisName;
      if (this.acceptWord("COLUMNS")) axisName = "COLUMNS";
      else if (this.acceptWord("ROWS")) axisName = "ROWS";
      else if (this.acceptWord("PAGES")) axisName = "PAGES";
      else if (this.acceptWord("AXIS")) {
        this.expectPunct("(");
        const num = this.next();
        axisName = ["COLUMNS", "ROWS", "PAGES"][num.value] || `AXIS${num.value}`;
        this.expectPunct(")");
      } else {
        throw new MdxError(`expected axis name, got ${this.describe(this.peek())}`, this.peek().pos);
      }
      axes.push({ axis: axisName, nonEmpty, set });
      if (!this.acceptPunct(",")) break;
    }
    this.expectWord("FROM");
    const cubePath = this.parseMemberPath();
    let slicer = null;
    if (this.acceptWord("WHERE")) {
      slicer = this.parseSlicer();
    }
    if (this.peek().type !== "eof") {
      throw new MdxError(`trailing input ${this.describe(this.peek())}`, this.peek().pos);
    }
    return { type: "select", calculatedMembers, namedSets, axes, cube: cubePath.at(-1), slicer };
  }
  parseMemberPath() {
    const parts = [];
    const first = this.next();
    if (first.type !== "ident" && first.type !== "word") {
      throw new MdxError(`expected identifier, got ${this.describe(first)}`, first.pos);
    }
    parts.push(first.value);
    while (this.isPunct(".")) {
      this.next();
      if (this.isWord("MEMBERS") || this.isWord("ALLMEMBERS") || this.isWord("CHILDREN") || this.isWord("PARENT")) {
        parts.push(this.next().value.toUpperCase());
        break;
      }
      const part = this.next();
      if (part.type !== "ident" && part.type !== "word" && part.type !== "number") {
        throw new MdxError(`expected path part, got ${this.describe(part)}`, part.pos);
      }
      parts.push(part.value);
    }
    return parts;
  }
  parseSetExpression(namedSets = new Map()) {
    if (this.isWord("CROSSJOIN")) {
      this.next();
      this.expectPunct("(");
      const left = this.parseSetExpression(namedSets);
      this.expectPunct(",");
      const right = this.parseSetExpression(namedSets);
      this.expectPunct(")");
      return { kind: "crossjoin", left, right };
    }
    if (this.isWord("ORDER")) {
      this.next();
      this.expectPunct("(");
      const set = this.parseSetExpression(namedSets);
      this.expectPunct(",");
      const measurePath = this.parseMemberPath();
      let direction = "ASC";
      if (this.acceptPunct(",")) {
        const dir = this.next();
        direction = String(dir.value).toUpperCase();
      }
      this.expectPunct(")");
      return { kind: "order", set, measure: measurePath.at(-1), direction };
    }
    if (this.isWord("TOPCOUNT") || this.isWord("BOTTOMCOUNT")) {
      const kind = this.next().value.toLowerCase();
      this.expectPunct("(");
      const set = this.parseSetExpression(namedSets);
      this.expectPunct(",");
      const countToken = this.next();
      if (countToken.type !== "number") throw new MdxError("TOPCOUNT count must be number", countToken.pos);
      this.expectPunct(",");
      const measurePath = this.parseMemberPath();
      this.expectPunct(")");
      return { kind, set, count: countToken.value, measure: measurePath.at(-1) };
    }
    if (this.isWord("FILTER")) {
      this.next();
      this.expectPunct("(");
      const set = this.parseSetExpression(namedSets);
      this.expectPunct(",");
      const measurePath = this.parseMemberPath();
      const op = this.parseComparisonOperator();
      const valueToken = this.next();
      this.expectPunct(")");
      return { kind: "filter", set, measure: measurePath.at(-1), op, value: valueToken.value };
    }
    if (this.acceptPunct("{")) {
      const members = [];
      if (!this.isPunct("}")) {
        members.push(this.parseTupleOrMember(namedSets));
        while (this.acceptPunct(",")) {
          members.push(this.parseTupleOrMember(namedSets));
        }
      }
      this.expectPunct("}");
      if (members.length === 1 && members[0].kind === "members") return members[0];
      return { kind: "set", members };
    }
    if (this.acceptPunct("(")) {
      const inner = this.parseSetExpression(namedSets);
      this.expectPunct(")");
      return inner;
    }
    const path = this.parseMemberPath();
    const last = String(path.at(-1)).toUpperCase();
    if (last === "MEMBERS" || last === "ALLMEMBERS") {
      return { kind: "members", path: path.slice(0, -1) };
    }
    if (last === "CHILDREN") {
      return { kind: "children", path: path.slice(0, -1) };
    }
    if (path.length === 1 && namedSets.has(nameKey(path[0]))) {
      return namedSets.get(nameKey(path[0]));
    }
    return { kind: "set", members: [{ kind: "member", path }] };
  }
  parseTupleOrMember(namedSets) {
    if (this.acceptPunct("(")) {
      const parts = [this.parseMemberPath()];
      while (this.acceptPunct(",")) {
        parts.push(this.parseMemberPath());
      }
      this.expectPunct(")");
      return { kind: "tuple", parts };
    }
    if (this.isWord("CROSSJOIN") || this.isWord("ORDER") || this.isWord("TOPCOUNT")) {
      return this.parseSetExpression(namedSets);
    }
    const path = this.parseMemberPath();
    const last = String(path.at(-1)).toUpperCase();
    if (last === "MEMBERS" || last === "ALLMEMBERS") {
      return { kind: "members", path: path.slice(0, -1) };
    }
    if (last === "CHILDREN") {
      return { kind: "children", path: path.slice(0, -1) };
    }
    return { kind: "member", path };
  }
  parseComparisonOperator() {
    const token = this.peek();
    if (token.type === "punct" && ["=", ">", "<"].includes(token.value)) {
      this.next();
      if ((token.value === ">" || token.value === "<") && this.isPunct("=")) {
        this.next();
        return token.value + "=";
      }
      if (token.value === "<" && this.isPunct(">")) {
        this.next();
        return "<>";
      }
      return token.value;
    }
    throw new MdxError(`expected comparison operator, got ${this.describe(token)}`, token.pos);
  }
  parseSlicer() {
    if (this.acceptPunct("(")) {
      const parts = [this.parseMemberPath()];
      while (this.acceptPunct(",")) {
        parts.push(this.parseMemberPath());
      }
      this.expectPunct(")");
      return parts;
    }
    return [this.parseMemberPath()];
  }
  parseExpressionText() {
    const parts = [];
    let depth = 0;
    while (true) {
      const token = this.peek();
      if (token.type === "eof") break;
      if (depth === 0 && token.type === "word" && token.value.toUpperCase() === "SELECT") break;
      if (depth === 0 && token.type === "word" && ["MEMBER", "SET"].includes(token.value.toUpperCase()) && parts.length > 0) break;
      if (depth === 0 && token.type === "punct" && token.value === "," && parts.length > 0) {
        const lookahead = this.tokens[this.pos + 1];
        if (lookahead && lookahead.type === "word" && lookahead.value.toUpperCase() === "FORMAT_STRING") break;
      }
      if (token.type === "punct" && token.value === "(") depth++;
      if (token.type === "punct" && token.value === ")") depth--;
      const consumed = this.next();
      if (consumed.type === "ident") parts.push(`[${consumed.value}]`);
      else if (consumed.type === "number") parts.push(String(consumed.value));
      else parts.push(String(consumed.value));
    }
    return parts.join(" ").replace(/\s*\.\s*/g, ".").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")");
  }
}
export function parseMdx(text) {
  return new MdxParser(text).parse();
}
function isMeasurePath(path) {
  return nameKey(path[0]) === "measures";
}
function memberPathToFilter(cube, path) {
  if (isMeasurePath(path)) return null;
  if (path.length >= 3) {
    const dimension = cube.schema.dimension(path[0]);
    if (dimension) {
      const level = dimension.level(path[1]) || dimension.levels().at(-1);
      const value = coerceMemberValue(level, path.at(-1));
      return { dimension: dimension.name, level: level.name, op: "=", value };
    }
  }
  if (path.length === 2) {
    const dimension = cube.schema.dimension(path[0]);
    if (dimension) {
      const level = dimension.levels().at(-1);
      return { dimension: dimension.name, level: level.name, op: "=", value: coerceMemberValue(level, path[1]) };
    }
    const level = cube.schema.resolveLevel(path[0]);
    return { dimension: level.dimensionName, level: level.name, op: "=", value: coerceMemberValue(level, path[1]) };
  }
  return null;
}
function coerceMemberValue(level, raw) {
  const members = level.memberValues();
  const match = members.find((m) => String(m) === String(raw));
  return match !== undefined ? match : raw;
}
function expandSet(cube, set, context) {
  switch (set.kind) {
    case "members": {
      const path = set.path;
      if (isMeasurePath(path)) {
        return cube.schema.measureNames().map((name) => [{ type: "measure", name }]);
      }
      const dimension = cube.schema.dimension(path[0]);
      if (!dimension) throw new MdxError(`unknown dimension ${path[0]}`);
      const level = path.length >= 2 ? dimension.level(path[1]) : dimension.levels().at(-1);
      if (!level) throw new MdxError(`unknown level ${path.join(".")}`);
      return level.memberValues().map((value) => [
        { type: "member", dimension: dimension.name, level: level.name, value },
      ]);
    }
    case "children": {
      const path = set.path;
      const dimension = cube.schema.dimension(path[0]);
      if (!dimension) throw new MdxError(`unknown dimension ${path[0]}`);
      const parentLevel = dimension.level(path[1]);
      const parentValue = coerceMemberValue(parentLevel, path.at(-1));
      const childLevel = dimension.defaultHierarchy.childLevel(parentLevel.name);
      if (!childLevel) return [];
      return childLevel.children(parentValue).map((value) => [
        { type: "member", dimension: dimension.name, level: childLevel.name, value },
      ]);
    }
    case "set": {
      const tuples = [];
      for (const member of set.members) {
        if (member.kind === "member") {
          if (isMeasurePath(member.path)) {
            tuples.push([{ type: "measure", name: member.path.at(-1) }]);
          } else {
            const filter = memberPathToFilter(cube, member.path);
            if (!filter) throw new MdxError(`cannot resolve member ${member.path.join(".")}`);
            tuples.push([{ type: "member", dimension: filter.dimension, level: filter.level, value: filter.value }]);
          }
        } else if (member.kind === "tuple") {
          const tuple = [];
          for (const part of member.parts) {
            if (isMeasurePath(part)) {
              tuple.push({ type: "measure", name: part.at(-1) });
            } else {
              const filter = memberPathToFilter(cube, part);
              tuple.push({ type: "member", dimension: filter.dimension, level: filter.level, value: filter.value });
            }
          }
          tuples.push(tuple);
        } else {
          tuples.push(...expandSet(cube, member, context));
        }
      }
      return tuples;
    }
    case "crossjoin": {
      const left = expandSet(cube, set.left, context);
      const right = expandSet(cube, set.right, context);
      const tuples = [];
      for (const l of left) {
        for (const r of right) tuples.push([...l, ...r]);
      }
      return tuples;
    }
    case "order": {
      const tuples = expandSet(cube, set.set, context);
      const scored = tuples.map((tuple) => ({
        tuple,
        value: cellValue(cube, tuple, set.measure, context),
      }));
      const direction = set.direction.startsWith("B") ? set.direction.slice(1) : set.direction;
      scored.sort((a, b) => compareValues(a.value, b.value) * (direction === "DESC" ? -1 : 1));
      return scored.map((s) => s.tuple);
    }
    case "topcount":
    case "bottomcount": {
      const tuples = expandSet(cube, set.set, context);
      const scored = tuples.map((tuple) => ({
        tuple,
        value: cellValue(cube, tuple, set.measure, context),
      }));
      scored.sort((a, b) => compareValues(a.value, b.value) * (set.kind === "topcount" ? -1 : 1));
      return scored.slice(0, set.count).map((s) => s.tuple);
    }
    case "filter": {
      const tuples = expandSet(cube, set.set, context);
      return tuples.filter((tuple) => {
        const value = cellValue(cube, tuple, set.measure, context);
        switch (set.op) {
          case ">": return value > set.value;
          case ">=": return value >= set.value;
          case "<": return value < set.value;
          case "<=": return value <= set.value;
          case "=": return value === set.value;
          case "<>": return value !== set.value;
          default: return false;
        }
      });
    }
    default:
      throw new MdxError(`unsupported set kind ${set.kind}`);
  }
}
function tupleFilters(tuple) {
  return tuple
    .filter((part) => part.type === "member")
    .map((part) => ({ dimension: part.dimension, level: part.level, op: "=", value: part.value }));
}
function cellValue(cube, tuple, measureName, context) {
  const filters = [...tupleFilters(tuple), ...context.slicerFilters];
  const calc = context.calculated.get(nameKey(measureName)) || cube.schema.calculatedMember(measureName);
  const aggregate = cube.aggregate({ measures: calc ? undefined : [measureName], filters });
  if (calc) return evaluateArithmetic(calc.expression, aggregate);
  const measure = cube.schema.measure(measureName);
  return aggregate[measure ? measure.name : measureName] ?? null;
}
export function executeMdx(cube, textOrAst) {
  const ast = typeof textOrAst === "string" ? parseMdx(textOrAst) : textOrAst;
  const calculated = new Map();
  for (const member of ast.calculatedMembers || []) {
    calculated.set(nameKey(member.name), member);
  }
  const slicerFilters = [];
  let slicerMeasure = null;
  for (const path of ast.slicer || []) {
    if (isMeasurePath(path)) {
      slicerMeasure = path.at(-1);
    } else {
      const filter = memberPathToFilter(cube, path);
      if (filter) slicerFilters.push(filter);
    }
  }
  const context = { calculated, slicerFilters };
  const columnsAxis = ast.axes.find((a) => a.axis === "COLUMNS");
  const rowsAxis = ast.axes.find((a) => a.axis === "ROWS");
  let columnTuples = columnsAxis ? expandSet(cube, columnsAxis.set, context) : [[{ type: "measure", name: slicerMeasure || cube.schema.measureNames()[0] }]];
  let rowTuples = rowsAxis ? expandSet(cube, rowsAxis.set, context) : [[]];
  const measureNames = new Set();
  for (const tuple of [...columnTuples, ...rowTuples]) {
    for (const part of tuple) {
      if (part.type === "measure") measureNames.add(part.name);
    }
  }
  if (measureNames.size === 0) measureNames.add(slicerMeasure || cube.schema.measureNames()[0]);
  const cells = [];
  const rowResults = rowTuples.map((rowTuple) => {
    const values = {};
    const cellRow = [];
    for (const columnTuple of columnTuples) {
      const combined = [...rowTuple, ...columnTuple];
      const measurePart = combined.find((p) => p.type === "measure");
      const measureName = measurePart ? measurePart.name : [...measureNames][0];
      const value = cellValue(cube, combined, measureName, context);
      cellRow.push(value);
      const columnLabel = columnTuple.map(tuplePartLabel).join(" / ") || measureName;
      values[columnLabel] = value;
      if (measurePart) values[measurePart.name] = value;
    }
    cells.push(cellRow);
    return {
      tuple: rowTuple.map(tuplePartLabel),
      members: rowTuple,
      values,
    };
  });
  let filteredRows = rowResults;
  let filteredCells = cells;
  if (rowsAxis && rowsAxis.nonEmpty) {
    const keep = rowResults.map((row, i) => (cells[i].some((v) => v !== null && v !== 0) ? i : -1)).filter((i) => i >= 0);
    filteredRows = keep.map((i) => rowResults[i]);
    filteredCells = keep.map((i) => cells[i]);
  }
  if (columnsAxis && columnsAxis.nonEmpty && filteredCells.length > 0) {
    const keepColumns = columnTuples
      .map((_, colIndex) => (filteredCells.some((row) => row[colIndex] !== null && row[colIndex] !== 0) ? colIndex : -1))
      .filter((i) => i >= 0);
    columnTuples = keepColumns.map((i) => columnTuples[i]);
    filteredCells = filteredCells.map((row) => keepColumns.map((i) => row[i]));
  }
  return {
    cube: ast.cube,
    columns: columnTuples.map((tuple) => tuple.map(tuplePartLabel)),
    columnTuples,
    rows: filteredRows,
    cells: filteredCells,
    slicer: ast.slicer,
    measures: [...measureNames],
  };
}
function tuplePartLabel(part) {
  if (part.type === "measure") return part.name;
  return String(part.value);
}
export function mdxToRows(result) {
  return result.rows.map((row, i) => {
    const out = {};
    row.members.forEach((member, index) => {
      if (member.type === "member") out[member.level] = member.value;
      else out[`axis_${index}`] = member.name;
    });
    result.columns.forEach((column, colIndex) => {
      out[column.join(" / ")] = result.cells[i][colIndex];
    });
    return out;
  });
}
export function buildMdx({ measures, rowLevel, cubeName, slicer, nonEmpty = false, topCount = null }) {
  const measureSet = measures.map((m) => `[Measures].[${m}]`).join(", ");
  let rowSet = `{[${rowLevel.split(".").join("].[")}].Members}`;
  if (topCount) {
    rowSet = `TOPCOUNT(${rowSet}, ${topCount.count}, [Measures].[${topCount.measure}])`;
  }
  const lines = [
    "SELECT",
    `  {${measureSet}} ON COLUMNS,`,
    `  ${nonEmpty ? "NON EMPTY " : ""}${rowSet} ON ROWS`,
    `FROM [${cubeName}]`,
  ];
  if (slicer) lines.push(`WHERE (${slicer})`);
  return lines.join("\n");
}
export { sortRows };
