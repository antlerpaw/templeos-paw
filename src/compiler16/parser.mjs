import { charVector, emptyVector, scalar, vector } from "./array.mjs";
import { syntaxError } from "./errors.mjs";
import { describeToken, tokenize } from "./lexer.mjs";

// PawAPL parser. APL has no operator precedence: a phrase is a flat
// sequence of operands and functions evaluated right-to-left, so the
// parser keeps phrases flat (kind:'phrase', items:[...]) and the
// evaluator resolves name classes (array vs function) at run time.
// Operators bind to the function on their left at parse time and form
// derived-function items. / and \ after a name are ambiguous (reduce /
// scan vs replicate / expand) and are marked `ambiguous` for the
// evaluator to settle once it knows what the name holds.
const PHRASE_STOPS = new Set([
  "diamond", "semicolon", "rparen", "rbrace", "rbracket",
  "control", "colon", "eof", "assign",
]);

const POSTFIX_NO_RIGHT = new Set(["¨", "⍨", "⌿", "⍀"]);
const POSTFIX_WITH_RIGHT = new Set(["⍤", "⍣"]);

export class Parser {
  constructor(source) {
    this.source = String(source);
    this.tokens = tokenize(this.source);
    this.index = 0;
  }
  peek(n = 0) {
    return this.tokens[Math.min(this.index + n, this.tokens.length - 1)];
  }
  next() {
    const token = this.peek();
    if (this.index < this.tokens.length - 1) this.index += 1;
    return token;
  }
  at(type, value = undefined) {
    const token = this.peek();
    return token.type === type && (value === undefined || token.value === value);
  }
  expect(type, what) {
    const token = this.peek();
    if (token.type !== type) {
      throw syntaxError(
        "expected " + (what ?? type) + ", found " + describeToken(token),
        token.position,
      );
    }
    return this.next();
  }
  skipSeparators() {
    while (this.at("diamond") || this.at("semicolon")) this.next();
  }
  parseProgram() {
    const body = this.parseStatements(new Set(["eof"]));
    this.expect("eof");
    return { kind: "program", body, position: { offset: 0, line: 1, column: 1 } };
  }
  parseStatements(endTypes, endControls = new Set()) {
    const body = [];
    this.skipSeparators();
    while (true) {
      const token = this.peek();
      if (endTypes.has(token.type)) break;
      if (token.type === "control" && endControls.has(token.value)) break;
      if (token.type === "eof") break;
      body.push(this.parseStatement());
      const after = this.peek();
      if (
        after.type !== "diamond" && after.type !== "semicolon" &&
        !endTypes.has(after.type) &&
        !(after.type === "control" && endControls.has(after.value)) &&
        after.type !== "eof" && after.type !== "rbrace"
      ) {
        throw syntaxError(
          "expected ⋄ between statements, found " + describeToken(after),
          after.position,
        );
      }
      this.skipSeparators();
    }
    return body;
  }
  parseStatement() {
    const token = this.peek();
    if (token.type === "control") return this.parseControl();
    if (token.type === "goto") {
      this.next();
      if (PHRASE_STOPS.has(this.peek().type)) {
        return { kind: "goto", phrase: null, position: token.position };
      }
      return { kind: "goto", phrase: this.parsePhrase(), position: token.position };
    }
    if (token.type === "nabla" && this.looksLikeTradfn()) {
      return this.parseTradfn();
    }
    // Label: name ':' followed by a separator, the end of the body, or
    // an assignment/control/goto statement on the same segment. A name
    // followed by ':' and a value phrase stays a guard condition.
    if (token.type === "name" && this.peek(1).type === "colon") {
      const after = this.peek(2);
      if (["diamond", "semicolon", "eof", "rbrace"].includes(after.type)) {
        this.next();
        this.next();
        return { kind: "label", name: token.value, position: token.position };
      }
      const assignAhead =
        (after.type === "name" || after.type === "sysname") &&
        (this.peek(3).type === "assign" ||
          (this.peek(3).type === "glyph" && this.peek(4).type === "assign") ||
          this.peek(3).type === "lbracket");
      if (assignAhead || after.type === "control" || after.type === "goto") {
        this.next();
        this.next();
        const body = this.parseStatement();
        return { kind: "label", name: token.value, body, position: token.position };
      }
    }
    const assign = this.tryParseAssign();
    if (assign) return assign;
    const phrase = this.parsePhrase();
    if (this.at("colon")) {
      this.next();
      const body = this.parseStatement();
      return { kind: "guard", condition: phrase, body, position: phrase.position };
    }
    return { kind: "expr", phrase, position: phrase.position };
  }
  looksLikeTradfn() {
    // ∇ name ... or ∇ r←name ... at statement start, with a header
    // terminated by ⋄. A bare ∇ (recursion) is a phrase item instead.
    let j = 1;
    let sawName = false;
    while (true) {
      const t = this.peek(j);
      if (t.type === "name" || t.type === "assign" || t.type === "semicolon") {
        if (t.type === "name") sawName = true;
        j += 1;
        continue;
      }
      break;
    }
    return sawName && this.peek(j).type === "diamond";
  }
  parseTradfn() {
    const start = this.expect("nabla");
    const header = [];
    while (!this.at("diamond") && !this.at("eof")) header.push(this.next());
    this.skipSeparators();
    const body = [];
    while (!this.at("nabla") && !this.at("eof")) {
      body.push(this.parseStatement());
      this.skipSeparators();
    }
    this.expect("nabla", "closing ∇ of traditional function");
    // Header forms: [result←] name [right] | left name right, ;locals
    const semi = header.findIndex((t) => t.type === "semicolon");
    const main = semi === -1 ? header : header.slice(0, semi);
    const locals = (semi === -1 ? [] : header.slice(semi + 1))
      .filter((t) => t.type === "name")
      .map((t) => t.value);
    const arrow = main.findIndex((t) => t.type === "assign");
    let result = null;
    let rest = main;
    if (arrow !== -1) {
      if (arrow !== 1 || main[0].type !== "name") {
        throw syntaxError("bad traditional function header", start.position);
      }
      result = main[0].value;
      rest = main.slice(2);
    }
    const names = rest.filter((t) => t.type === "name").map((t) => t.value);
    if (names.length < 1 || names.length > 3 || names.length !== rest.length) {
      throw syntaxError("bad traditional function header", start.position);
    }
    let left = null;
    let name;
    let right = null;
    if (names.length === 1) {
      [name] = names;
    } else if (names.length === 2) {
      [name, right] = names;
    } else {
      [left, name, right] = names;
    }
    return {
      kind: "tradfn", name, result, left, right, locals, body,
      position: start.position,
    };
  }
  tryParseAssign() {
    const startIndex = this.index;
    const token = this.peek();
    // Strand assignment: (a b c)←phrase
    if (token.type === "lparen") {
      let j = 1;
      const names = [];
      while (this.peek(j).type === "name") {
        names.push(this.peek(j).value);
        j += 1;
      }
      if (names.length > 0 && this.peek(j).type === "rparen" &&
          this.peek(j + 1).type === "assign") {
        for (let k = 0; k < j + 2; k++) this.next();
        return {
          kind: "assign",
          target: { kind: "strand", names },
          phrase: this.parsePhrase(),
          position: token.position,
        };
      }
      return null;
    }
    if (token.type !== "name" && token.type !== "sysname") return null;
    // Modified assignment: name glyph←phrase  (PawAPL extension)
    if (
      token.type === "name" && this.peek(1).type === "glyph" &&
      this.peek(2).type === "assign"
    ) {
      const name = this.next().value;
      const glyph = this.next().value;
      this.next();
      return {
        kind: "assign",
        target: { kind: "name", name },
        modified: glyph,
        phrase: this.parsePhrase(),
        position: token.position,
      };
    }
    this.next();
    let target = token.type === "sysname"
      ? { kind: "sysname", name: token.value }
      : { kind: "name", name: token.value };
    if (this.at("lbracket")) {
      const indices = this.parseIndexList();
      target = { kind: "index", base: target, indices };
    }
    if (!this.at("assign")) {
      this.index = startIndex;
      return null;
    }
    this.next();
    return {
      kind: "assign",
      target,
      phrase: this.parsePhrase(),
      position: token.position,
    };
  }
  parseControl() {
    const token = this.next();
    const word = token.value;
    const position = token.position;
    switch (word) {
      case "if": {
        const branches = [];
        let condition = this.parsePhrase();
        let mode = "if";
        while (true) {
          this.skipSeparators();
          const body = this.parseStatements(
            new Set(["eof"]),
            new Set(["elseif", "else", "endif", "andif", "orif"]),
          );
          branches.push({ condition, mode, body });
          if (this.at("control", "andif") || this.at("control", "orif")) {
            mode = this.next().value;
            condition = this.parsePhrase();
            continue;
          }
          break;
        }
        let elseBody = null;
        while (this.at("control", "elseif")) {
          this.next();
          const cond = this.parsePhrase();
          this.skipSeparators();
          const body = this.parseStatements(
            new Set(["eof"]), new Set(["elseif", "else", "endif"]),
          );
          branches.push({ condition: cond, mode: "elseif", body });
        }
        if (this.at("control", "else")) {
          this.next();
          this.skipSeparators();
          elseBody = this.parseStatements(new Set(["eof"]), new Set(["endif"]));
        }
        this.expectControl("endif");
        return { kind: "if", branches, elseBody, position };
      }
      case "while": {
        const condition = this.parsePhrase();
        this.skipSeparators();
        const body = this.parseStatements(new Set(["eof"]), new Set(["endwhile"]));
        this.expectControl("endwhile");
        return { kind: "while", condition, body, position };
      }
      case "repeat": {
        this.skipSeparators();
        const body = this.parseStatements(new Set(["eof"]), new Set(["until"]));
        this.expectControl("until");
        const condition = this.parsePhrase();
        return { kind: "repeat", condition, body, position };
      }
      case "for": {
        const nameToken = this.expect("name", "loop variable after :For");
        this.expectControl("in");
        const phrase = this.parsePhrase();
        this.skipSeparators();
        const body = this.parseStatements(new Set(["eof"]), new Set(["endfor"]));
        this.expectControl("endfor");
        return { kind: "for", name: nameToken.value, phrase, body, position };
      }
      case "select": {
        const phrase = this.parsePhrase();
        const cases = [];
        let elseBody = null;
        this.skipSeparators();
        while (this.at("control", "case")) {
          this.next();
          const values = this.parsePhrase();
          this.skipSeparators();
          const body = this.parseStatements(
            new Set(["eof"]), new Set(["case", "else", "endselect"]),
          );
          cases.push({ values, body });
        }
        if (this.at("control", "else")) {
          this.next();
          this.skipSeparators();
          elseBody = this.parseStatements(new Set(["eof"]), new Set(["endselect"]));
        }
        this.expectControl("endselect");
        return { kind: "select", phrase, cases, elseBody, position };
      }
      case "try": {
        this.skipSeparators();
        const body = this.parseStatements(new Set(["eof"]), new Set(["catch", "endtry"]));
        let catchBody = null;
        if (this.at("control", "catch")) {
          this.next();
          this.skipSeparators();
          catchBody = this.parseStatements(new Set(["eof"]), new Set(["endtry"]));
        }
        this.expectControl("endtry");
        return { kind: "try", body, catchBody, position };
      }
      case "return": {
        if (PHRASE_STOPS.has(this.peek().type) || this.peek().type === "rbrace") {
          return { kind: "return", phrase: null, position };
        }
        return { kind: "return", phrase: this.parsePhrase(), position };
      }
      case "leave":
        return { kind: "leave", position };
      case "continue":
        return { kind: "continue", position };
      default:
        throw syntaxError("unexpected :" + word, position);
    }
  }
  expectControl(word) {
    const token = this.peek();
    if (token.type !== "control" || token.value !== word) {
      throw syntaxError(
        "expected :" + word + ", found " + describeToken(token), token.position,
      );
    }
    this.next();
  }
  parsePhrase() {
    const items = [];
    const first = this.peek();
    while (!PHRASE_STOPS.has(this.peek().type)) {
      items.push(this.parseItem());
    }
    if (items.length === 0) {
      throw syntaxError(
        "expected an expression, found " + describeToken(this.peek()),
        this.peek().position,
      );
    }
    return {
      kind: "phrase",
      items: mergeStrandLiterals(items),
      position: first.position,
    };
  }
  parseItem() {
    let item = this.parsePrimary();
    // Postfix: indexing / axis brackets and operators, left to right.
    while (true) {
      if (this.at("lbracket")) {
        const position = this.peek().position;
        const indices = this.parseIndexList();
        item = { kind: "index", base: item, indices, position };
        continue;
      }
      const token = this.peek();
      if (token.type !== "glyph") break;
      // Operators bind to a function on their left; a literal on the
      // left means the glyph starts the next phrase item (1 2∘.×3 4).
      if (item.kind === "literal") break;
      const glyph = token.value;
      if (POSTFIX_NO_RIGHT.has(glyph)) {
        this.next();
        item = {
          kind: "derived", op: glyph, left: item, right: null,
          position: token.position,
        };
        continue;
      }
      if (glyph === "/" || glyph === "\\") {
        this.next();
        item = {
          kind: "derived", op: glyph, left: item, right: null,
          ambiguous: item.kind === "name" || item.kind === "paren" ||
            item.kind === "index",
          position: token.position,
        };
        continue;
      }
      if (POSTFIX_WITH_RIGHT.has(glyph)) {
        this.next();
        const right = this.parsePrimary();
        item = {
          kind: "derived", op: glyph, left: item, right,
          position: token.position,
        };
        continue;
      }
      if (glyph === "∘") {
        // ∘.f is outer product: the item on its left is the left
        // operand array, not part of the derived function.
        if (this.peek(1).type === "glyph" && this.peek(1).value === ".") {
          break;
        }
        this.next();
        {
          const right = this.parseFunctionPrimary();
          item = {
            kind: "derived", op: "∘", left: item, right,
            position: token.position,
          };
        }
        continue;
      }
      if (glyph === ".") {
        this.next();
        const right = this.parseFunctionPrimary();
        item = {
          kind: "derived", op: ".", left: item, right,
          position: token.position,
        };
        continue;
      }
      if (glyph === "⍥" || glyph === "⍢") {
        this.next();
        const right = this.parseFunctionPrimary();
        item = {
          kind: "derived", op: glyph, left: item, right,
          position: token.position,
        };
        continue;
      }
      break;
    }
    return item;
  }
  parseFunctionPrimary() {
    const token = this.peek();
    if (
      token.type === "glyph" || token.type === "name" ||
      token.type === "lbrace" || token.type === "lparen" ||
      token.type === "nabla"
    ) {
      return this.parsePrimary();
    }
    throw syntaxError(
      "expected a function, found " + describeToken(token), token.position,
    );
  }
  parsePrimary() {
    const token = this.next();
    switch (token.type) {
      case "number":
        return { kind: "literal", value: scalar(token.value), position: token.position };
      case "string":
        return {
          kind: "literal",
          value: token.value.length === 1 ? scalar(token.value) : charVector(token.value),
          position: token.position,
        };
      case "zilde":
        return { kind: "literal", value: emptyVector(0), position: token.position, zilde: true };
      case "name":
        return { kind: "name", name: token.value, position: token.position };
      case "sysname":
        return { kind: "sysname", name: token.value, position: token.position };
      case "nabla":
        return { kind: "name", name: "∇", position: token.position };
      case "glyph": {
        // ∘.f is the outer-product operator: it has no left function.
        if (token.value === "∘" && this.at("glyph", ".")) {
          this.next();
          const right = this.parseFunctionPrimary();
          return {
            kind: "derived", op: "∘.", left: null, right,
            position: token.position,
          };
        }
        return { kind: "prim", glyph: token.value, position: token.position };
      }
      case "lparen": {
        const assign = this.tryParseAssign();
        if (assign) {
          this.expect("rparen", "closing parenthesis");
          return { kind: "parenAssign", statement: assign, position: token.position };
        }
        const phrase = this.parsePhrase();
        this.expect("rparen", "closing parenthesis");
        return { kind: "paren", phrase, position: token.position };
      }
      case "lbrace": {
        const body = this.parseStatements(new Set(["rbrace"]));
        this.expect("rbrace", "closing brace of dfn");
        return { kind: "dfn", body, position: token.position };
      }
      default:
        throw syntaxError(
          "expected an operand or function, found " + describeToken(token),
          token.position,
        );
    }
  }
  parseIndexList() {
    this.expect("lbracket");
    const indices = [];
    while (true) {
      if (this.at("semicolon") || this.at("rbracket")) {
        indices.push(null);
      } else {
        indices.push(this.parsePhrase());
      }
      if (this.at("semicolon")) {
        this.next();
        continue;
      }
      break;
    }
    this.expect("rbracket", "closing bracket");
    return indices;
  }
}

// Adjacent scalar literals form a strand: 1 2 3, 'a' 'b' 'c', 1 'x' 2.
// Adjacent non-scalar literals (character vectors) strand as nested.
export function mergeStrandLiterals(items) {
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length === 1) {
      out.push(run[0]);
    } else if (run.length > 1) {
      const values = run.map((item) => item.value);
      const allScalar = values.every((v) => v.isScalar);
      const merged = allScalar
        ? vector(values.map((v) => v.data[0]))
        : vector(values);
      out.push({ kind: "literal", value: merged, position: run[0].position });
    }
    run = [];
  };
  for (const item of items) {
    if (item.kind === "literal" && !item.zilde) {
      run.push(item);
    } else {
      flush();
      out.push(item);
    }
  }
  flush();
  return out;
}

export function parse(source) {
  return new Parser(source).parseProgram();
}

export function parsePhraseSource(source) {
  const parser = new Parser(source);
  const phrase = parser.parsePhrase();
  parser.skipSeparators();
  parser.expect("eof");
  return phrase;
}

// True when the source looks like a complete unit (for REPL continuation).
export function isCompleteSource(source) {
  let tokens;
  try {
    tokens = tokenize(source);
  } catch {
    return true; // let the parser report the error
  }
  let depth = 0;
  let tradfnOpen = false;
  for (const token of tokens) {
    if (token.type === "lbrace" || token.type === "lparen" || token.type === "lbracket") {
      depth += 1;
    } else if (token.type === "rbrace" || token.type === "rparen" || token.type === "rbracket") {
      depth -= 1;
    } else if (token.type === "nabla") {
      tradfnOpen = !tradfnOpen;
    }
  }
  return depth <= 0 && !tradfnOpen;
}

export function itemToString(item) {
  switch (item.kind) {
    case "literal":
      return item.zilde ? "⍬" : literalToString(item.value);
    case "name":
    case "sysname":
      return item.name;
    case "prim":
      return item.glyph;
    case "paren":
      return "(" + phraseToString(item.phrase) + ")";
    case "parenAssign":
      return "(" + statementToString(item.statement) + ")";
    case "dfn":
      return "{" + item.body.map(statementToString).join(" ⋄ ") + "}";
    case "derived": {
      const left = item.left ? itemToString(item.left) : "";
      const right = item.right ? itemToString(item.right) : "";
      return left + item.op + right;
    }
    case "index": {
      const parts = item.indices.map((idx) => (idx ? phraseToString(idx) : ""));
      return itemToString(item.base) + "[" + parts.join(";") + "]";
    }
    default:
      return "?";
  }
}

export function literalToString(value) {
  if (value.isChar) {
    const text = value.data.join("");
    return "'" + text.replaceAll("'", "''") + "'";
  }
  if (value.isScalar) return numberToString(value.data[0]);
  return value.data.map((x) => numberToString(x)).join(" ");
}

export function numberToString(x) {
  if (typeof x !== "number") return String(x);
  if (Number.isNaN(x)) return "NaN";
  if (x === Infinity) return "∞";
  if (x === -Infinity) return "¯∞";
  const text = String(x);
  return text.startsWith("-") ? "¯" + text.slice(1) : text;
}

export function phraseToString(phrase) {
  return phrase.items.map(itemToString).join(" ");
}

export function statementToString(stmt) {
  switch (stmt.kind) {
    case "expr":
      return phraseToString(stmt.phrase);
    case "assign": {
      const target = stmt.target.kind === "strand"
        ? "(" + stmt.target.names.join(" ") + ")"
        : stmt.target.kind === "index"
          ? itemToString({ kind: "index", base: { kind: "name", name: stmt.target.base.name }, indices: stmt.target.indices })
          : stmt.target.name;
      const modified = stmt.modified ?? "";
      return target + modified + "←" + phraseToString(stmt.phrase);
    }
    case "guard":
      return phraseToString(stmt.condition) + ": " + statementToString(stmt.body);
    case "label":
      return stmt.name + ":";
    case "goto":
      return "→" + (stmt.phrase ? phraseToString(stmt.phrase) : "");
    case "return":
      return ":Return " + (stmt.phrase ? phraseToString(stmt.phrase) : "");
    case "if":
      return ":If " + phraseToString(stmt.branches[0].condition) + " ... :EndIf";
    case "while":
      return ":While " + phraseToString(stmt.condition) + " ... :EndWhile";
    case "for":
      return ":For " + stmt.name + " :In " + phraseToString(stmt.phrase) + " ... :EndFor";
    case "repeat":
      return ":Repeat ... :Until " + phraseToString(stmt.condition);
    case "select":
      return ":Select " + phraseToString(stmt.phrase) + " ... :EndSelect";
    case "try":
      return ":Try ... :EndTry";
    case "tradfn":
      return "∇ " + stmt.name + " ... ∇";
    case "leave":
      return ":Leave";
    case "continue":
      return ":Continue";
    default:
      return stmt.kind;
  }
}

export function programToString(program) {
  return program.body.map(statementToString).join("\n");
}
