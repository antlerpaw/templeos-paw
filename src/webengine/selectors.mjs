export class SelectorSyntaxError extends SyntaxError {
  constructor(message, position) {
    super(`${message} at ${position}`);
    this.name = "SelectorSyntaxError";
    this.position = position;
  }
}
const IDENT_START = /[A-Za-z_\u00A0-\uFFFF-]/;
const IDENT_CHAR = /[A-Za-z0-9_\u00A0-\uFFFF-]/;
export function isIdentStart(ch) {
  return ch !== undefined && IDENT_START.test(ch);
}
export function isIdentChar(ch) {
  return ch !== undefined && IDENT_CHAR.test(ch);
}
export function escapeIdent(value) {
  const text = String(value);
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = ch.codePointAt(0);
    if (code === 0) {
      out += "\uFFFD";
    } else if (code >= 1 && code <= 31 || code === 127) {
      out += `\\${code.toString(16)} `;
    } else if (i === 0 && code >= 48 && code <= 57) {
      out += `\\${code.toString(16)} `;
    } else if (i === 1 && text[0] === "-" && code >= 48 && code <= 57) {
      out += `\\${code.toString(16)} `;
    } else if (i === 0 && ch === "-" && text.length === 1) {
      out += "\\-";
    } else if (code >= 128 || ch === "-" || ch === "_" || /[A-Za-z0-9]/.test(ch)) {
      out += ch;
    } else {
      out += `\\${ch}`;
    }
  }
  return out;
}
export function parseNth(expr, position = 0) {
  const s = String(expr).trim().toLowerCase().replace(/\s+/g, "");
  if (s === "odd") return { a: 2, b: 1 };
  if (s === "even") return { a: 2, b: 0 };
  if (/^[+-]?\d+$/.test(s)) return { a: 0, b: parseInt(s, 10) };
  const m = /^([+-]?\d*)n([+-]\d+)?$/.exec(s);
  if (!m) throw new SelectorSyntaxError(`invalid An+B expression ${expr}`, position);
  let a;
  if (m[1] === "" || m[1] === "+") a = 1;
  else if (m[1] === "-") a = -1;
  else a = parseInt(m[1], 10);
  const b = m[2] ? parseInt(m[2], 10) : 0;
  return { a, b };
}
export function nthMatches(index, nth) {
  const { a, b } = nth;
  if (a === 0) return index === b;
  const diff = index - b;
  if (a > 0 && diff < 0) return false;
  if (a < 0 && diff > 0) return false;
  return diff % a === 0;
}
class SelectorParser {
  constructor(input) {
    this.s = String(input);
    this.i = 0;
  }
  get eof() {
    return this.i >= this.s.length;
  }
  peek(offset = 0) {
    return this.s[this.i + offset];
  }
  error(message) {
    throw new SelectorSyntaxError(message, this.i);
  }
  skipWs() {
    let saw = false;
    while (!this.eof && /[ \t\n\r\f]/.test(this.peek())) {
      this.i++;
      saw = true;
    }
    return saw;
  }
  expect(ch) {
    if (this.peek() !== ch) this.error(`expected ${ch}`);
    this.i++;
  }
  parseIdent() {
    let out = "";
    if (this.peek() === "-") {
      out += "-";
      this.i++;
    }
    if (this.eof) this.error("expected identifier");
    while (!this.eof) {
      const ch = this.peek();
      if (ch === "\\") {
        this.i++;
        if (this.eof) this.error("trailing escape");
        const hex = /^[0-9A-Fa-f]{1,6}/.exec(this.s.slice(this.i));
        if (hex && /[0-9A-Fa-f]/.test(this.peek())) {
          const code = parseInt(hex[0], 16);
          this.i += hex[0].length;
          if (/[ \t\n\r\f]/.test(this.peek() || "")) this.i++;
          out += code === 0 || code > 0x10FFFF ? "\uFFFD" : String.fromCodePoint(code);
        } else {
          out += this.peek();
          this.i++;
        }
      } else if (isIdentChar(ch)) {
        out += ch;
        this.i++;
      } else {
        break;
      }
    }
    if (out === "" || out === "-") this.error("expected identifier");
    return out;
  }
  parseString() {
    const quote = this.peek();
    if (quote !== '"' && quote !== "'") this.error("expected string");
    this.i++;
    let out = "";
    while (!this.eof && this.peek() !== quote) {
      const ch = this.peek();
      if (ch === "\n" || ch === "\r") this.error("newline in string");
      if (ch === "\\") {
        this.i++;
        if (this.eof) break;
        if (this.peek() === "\n") {
          this.i++;
          continue;
        }
        const hex = /^[0-9A-Fa-f]{1,6}/.exec(this.s.slice(this.i));
        if (hex) {
          const code = parseInt(hex[0], 16);
          this.i += hex[0].length;
          if (/[ \t\n\r\f]/.test(this.peek() || "")) this.i++;
          out += code === 0 || code > 0x10FFFF ? "\uFFFD" : String.fromCodePoint(code);
        } else {
          out += this.peek();
          this.i++;
        }
      } else {
        out += ch;
        this.i++;
      }
    }
    this.expect(quote);
    return out;
  }
  parseAttribute() {
    this.expect("[");
    this.skipWs();
    const name = this.parseIdent().toLowerCase();
    this.skipWs();
    if (this.peek() === "]") {
      this.i++;
      return { kind: "attr", name, op: null, value: null, modifier: null };
    }
    let op = "";
    if ("~|^$*".includes(this.peek() || "") && this.peek(1) === "=") {
      op = this.peek() + "=";
      this.i += 2;
    } else if (this.peek() === "=") {
      op = "=";
      this.i++;
    } else {
      this.error("expected attribute operator");
    }
    this.skipWs();
    let value;
    if (this.peek() === '"' || this.peek() === "'") value = this.parseString();
    else value = this.parseIdent();
    this.skipWs();
    let modifier = null;
    if (this.peek() !== "]") {
      modifier = this.parseIdent().toLowerCase();
      if (modifier !== "i" && modifier !== "s") this.error("bad attribute modifier");
      this.skipWs();
    }
    this.expect("]");
    return { kind: "attr", name, op, value, modifier };
  }
  readParenBody() {
    this.expect("(");
    const start = this.i;
    let depth = 1;
    let quote = null;
    while (!this.eof) {
      const ch = this.peek();
      if (quote) {
        if (ch === "\\") this.i++;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "(") {
        depth++;
      } else if (ch === ")") {
        depth--;
        if (depth === 0) {
          const body = this.s.slice(start, this.i);
          this.i++;
          return body;
        }
      }
      this.i++;
    }
    this.error("unclosed parenthesis");
  }
  parsePseudo() {
    this.expect(":");
    let pseudoElement = false;
    if (this.peek() === ":") {
      pseudoElement = true;
      this.i++;
    }
    const name = this.parseIdent().toLowerCase();
    let arg = null;
    let selectors = null;
    let nth = null;
    if (this.peek() === "(") {
      const body = this.readParenBody();
      arg = body.trim();
      if (["not", "is", "where", "has", "matches"].includes(name)) {
        selectors = parseSelectorList(body, name === "has");
      } else if (name.startsWith("nth-")) {
        const ofAt = arg.toLowerCase().lastIndexOf(" of ");
        if (ofAt >= 0) {
          nth = parseNth(arg.slice(0, ofAt), this.i);
          selectors = parseSelectorList(arg.slice(ofAt + 4));
        } else {
          nth = parseNth(arg, this.i);
        }
      }
    }
    return { kind: "pseudo", name, arg, selectors, nth, pseudoElement };
  }
  parseCompound() {
    const simples = [];
    while (!this.eof) {
      const ch = this.peek();
      if (ch === "*") {
        simples.push({ kind: "universal" });
        this.i++;
      } else if (ch === "#") {
        this.i++;
        simples.push({ kind: "id", value: this.parseIdent() });
      } else if (ch === ".") {
        this.i++;
        simples.push({ kind: "class", value: this.parseIdent() });
      } else if (ch === "[") {
        simples.push(this.parseAttribute());
      } else if (ch === ":") {
        simples.push(this.parsePseudo());
      } else if (isIdentStart(ch) || ch === "\\") {
        if (simples.length > 0) this.error("type selector must come first");
        simples.push({ kind: "type", value: this.parseIdent().toLowerCase() });
      } else {
        break;
      }
    }
    if (simples.length === 0) this.error("expected selector");
    return { simples };
  }
  parseComplex(allowLeadingCombinator = false) {
    const parts = [];
    this.skipWs();
    let combinator = null;
    if (allowLeadingCombinator && ">+~".includes(this.peek() || "")) {
      combinator = this.peek();
      this.i++;
      this.skipWs();
    }
    parts.push({ combinator, compound: this.parseCompound() });
    while (true) {
      const sawWs = this.skipWs();
      if (this.eof || this.peek() === "," || this.peek() === ")") break;
      let next = null;
      if (">+~".includes(this.peek())) {
        next = this.peek();
        this.i++;
        this.skipWs();
      } else if (sawWs) {
        next = " ";
      } else {
        this.error(`unexpected ${this.peek()}`);
      }
      parts.push({ combinator: next, compound: this.parseCompound() });
    }
    return { parts };
  }
  parseList(allowLeadingCombinator = false) {
    const list = [];
    this.skipWs();
    if (this.eof) this.error("empty selector");
    while (true) {
      list.push(this.parseComplex(allowLeadingCombinator));
      this.skipWs();
      if (this.eof) break;
      if (this.peek() === ",") {
        this.i++;
        this.skipWs();
        if (this.eof) this.error("trailing comma");
        continue;
      }
      this.error(`unexpected ${this.peek()}`);
    }
    return list;
  }
}
export function parseSelectorList(input, allowLeadingCombinator = false) {
  return new SelectorParser(input).parseList(allowLeadingCombinator);
}
export function parseSelector(input) {
  const list = parseSelectorList(input);
  if (list.length !== 1) throw new SelectorSyntaxError("expected one selector", 0);
  return list[0];
}
export function specificityOfCompound(compound) {
  let a = 0;
  let b = 0;
  let c = 0;
  for (const s of compound.simples) {
    if (s.kind === "id") a++;
    else if (s.kind === "class" || s.kind === "attr") b++;
    else if (s.kind === "type") c++;
    else if (s.kind === "pseudo") {
      if (s.pseudoElement) {
        c++;
      } else if (s.name === "where") {
        continue;
      } else if (["not", "is", "has", "matches"].includes(s.name) && s.selectors) {
        const best = s.selectors.map(specificityOfComplex)
          .sort(compareSpecificity).at(-1) || [0, 0, 0];
        a += best[0];
        b += best[1];
        c += best[2];
      } else if (s.name.startsWith("nth-")) {
        b++;
        if (s.selectors) {
          const best = s.selectors.map(specificityOfComplex)
            .sort(compareSpecificity).at(-1) || [0, 0, 0];
          a += best[0];
          b += best[1];
          c += best[2];
        }
      } else {
        b++;
      }
    }
  }
  return [a, b, c];
}
export function specificityOfComplex(complex) {
  const total = [0, 0, 0];
  for (const part of complex.parts) {
    const s = specificityOfCompound(part.compound);
    total[0] += s[0];
    total[1] += s[1];
    total[2] += s[2];
  }
  return total;
}
export function compareSpecificity(x, y) {
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] - y[i];
  }
  return 0;
}
function elementSiblings(el) {
  if (!el.parentNode) return [el];
  return el.parentNode.childNodes.filter((n) => n.nodeType === 1);
}
function prevElementSibling(el) {
  let n = el.previousSibling;
  while (n && n.nodeType !== 1) n = n.previousSibling;
  return n;
}
function nextElementSibling(el) {
  let n = el.nextSibling;
  while (n && n.nodeType !== 1) n = n.nextSibling;
  return n;
}
function matchAttr(el, s) {
  if (!el.hasAttribute(s.name)) return false;
  if (s.op === null) return true;
  let actual = el.getAttribute(s.name) ?? "";
  let expected = s.value;
  if (s.modifier === "i") {
    actual = actual.toLowerCase();
    expected = expected.toLowerCase();
  }
  if (s.op === "=") return actual === expected;
  if (s.op === "~=") {
    if (expected === "" || /\s/.test(expected)) return false;
    return actual.split(/\s+/).filter(Boolean).includes(expected);
  }
  if (s.op === "|=") return actual === expected || actual.startsWith(expected + "-");
  if (s.op === "^=") return expected !== "" && actual.startsWith(expected);
  if (s.op === "$=") return expected !== "" && actual.endsWith(expected);
  if (s.op === "*=") return expected !== "" && actual.includes(expected);
  return false;
}
function matchPseudo(el, s, scope) {
  const name = s.name;
  if (s.pseudoElement) return false;
  if (name === "root") return el.ownerDocument?.documentElement === el;
  if (name === "scope") return el === scope;
  if (name === "empty") {
    return el.childNodes.every((n) => n.nodeType !== 1 &&
      !(n.nodeType === 3 && n.data.length > 0));
  }
  if (name === "first-child") return elementSiblings(el)[0] === el;
  if (name === "last-child") return elementSiblings(el).at(-1) === el;
  if (name === "only-child") return elementSiblings(el).length === 1;
  if (name === "first-of-type") {
    return elementSiblings(el).find((x) => x.localName === el.localName) === el;
  }
  if (name === "last-of-type") {
    return elementSiblings(el).filter((x) => x.localName === el.localName).at(-1) === el;
  }
  if (name === "only-of-type") {
    return elementSiblings(el).filter((x) => x.localName === el.localName).length === 1;
  }
  if (name.startsWith("nth-")) {
    let sibs = elementSiblings(el);
    if (s.selectors) sibs = sibs.filter((x) => matchesAny(x, s.selectors, scope));
    if (name.includes("of-type")) sibs = sibs.filter((x) => x.localName === el.localName);
    let index = sibs.indexOf(el) + 1;
    if (index === 0) return false;
    if (name.includes("last")) index = sibs.length - index + 1;
    return nthMatches(index, s.nth);
  }
  if (name === "not") return !matchesAny(el, s.selectors, scope);
  if (name === "is" || name === "where" || name === "matches") {
    return matchesAny(el, s.selectors, scope);
  }
  if (name === "has") {
    const related = (node, combinator) => {
      if (combinator === ">") return node.children;
      if (combinator === "+") {
        return [nextElementSibling(node)].filter(Boolean);
      }
      if (combinator === "~") {
        const out = [];
        let n = nextElementSibling(node);
        while (n) {
          out.push(n);
          n = nextElementSibling(n);
        }
        return out;
      }
      return descendants(node);
    };
    for (const complex of s.selectors) {
      let current = related(el, complex.parts[0].combinator)
        .filter((cand) => matchesCompound(cand, complex.parts[0].compound, scope));
      for (let idx = 1; idx < complex.parts.length && current.length; idx++) {
        const part = complex.parts[idx];
        const next = [];
        for (const node of current) {
          for (const cand of related(node, part.combinator)) {
            if (matchesCompound(cand, part.compound, scope) &&
                !next.includes(cand)) next.push(cand);
          }
        }
        current = next;
      }
      if (current.length) return true;
    }
    return false;
  }
  if (name === "checked") return el.checked === true || el.hasAttribute("checked");
  if (name === "disabled") return el.disabled === true || el.hasAttribute("disabled");
  if (name === "enabled") {
    return ["button", "input", "select", "textarea", "option"].includes(el.localName) &&
      !el.hasAttribute("disabled");
  }
  if (name === "required") return el.hasAttribute("required");
  if (name === "optional") return !el.hasAttribute("required");
  if (name === "read-only") return el.hasAttribute("readonly") || el.hasAttribute("disabled");
  if (name === "read-write") return !el.hasAttribute("readonly") && !el.hasAttribute("disabled");
  if (name === "link" || name === "any-link") {
    return (el.localName === "a" || el.localName === "area") && el.hasAttribute("href");
  }
  if (name === "visited") return el._visited === true;
  if (name === "hover" || name === "focus" || name === "active" ||
      name === "focus-visible" || name === "focus-within" || name === "target") {
    if (name === "focus-within") {
      if (el._pseudoState?.has("focus")) return true;
      return descendants(el).some((d) => d._pseudoState?.has("focus"));
    }
    return el._pseudoState?.has(name) === true;
  }
  if (name === "lang") {
    let node = el;
    while (node && node.nodeType === 1) {
      const lang = node.getAttribute("lang");
      if (lang) return lang.toLowerCase() === s.arg.toLowerCase() ||
        lang.toLowerCase().startsWith(s.arg.toLowerCase() + "-");
      node = node.parentNode;
    }
    return false;
  }
  if (name === "dir") {
    let node = el;
    while (node && node.nodeType === 1) {
      const dir = node.getAttribute("dir");
      if (dir) return dir.toLowerCase() === s.arg.toLowerCase();
      node = node.parentNode;
    }
    return s.arg.toLowerCase() === "ltr";
  }
  if (name === "defined") return true;
  if (name === "placeholder-shown") {
    return el.hasAttribute("placeholder") && (el.value ?? "") === "";
  }
  if (name === "valid" || name === "invalid") {
    if (typeof el.checkValidity !== "function") return false;
    return name === "valid" ? el.checkValidity() : !el.checkValidity();
  }
  return false;
}
export function matchesCompound(el, compound, scope = null) {
  if (!el || el.nodeType !== 1) return false;
  for (const s of compound.simples) {
    if (s.kind === "universal") continue;
    if (s.kind === "type" && el.localName !== s.value) return false;
    if (s.kind === "id" && el.getAttribute("id") !== s.value) return false;
    if (s.kind === "class") {
      const classes = (el.getAttribute("class") || "").split(/\s+/).filter(Boolean);
      if (!classes.includes(s.value)) return false;
    }
    if (s.kind === "attr" && !matchAttr(el, s)) return false;
    if (s.kind === "pseudo" && !matchPseudo(el, s, scope)) return false;
  }
  return true;
}
export function matchComplex(el, complex, scope = null) {
  const parts = complex.parts;
  function matchFrom(node, idx) {
    if (!node || node.nodeType !== 1) return false;
    if (!matchesCompound(node, parts[idx].compound, scope)) return false;
    if (idx === 0) return true;
    const combinator = parts[idx].combinator;
    if (combinator === ">") return matchFrom(node.parentNode, idx - 1);
    if (combinator === "+") return matchFrom(prevElementSibling(node), idx - 1);
    if (combinator === "~") {
      let sib = prevElementSibling(node);
      while (sib) {
        if (matchFrom(sib, idx - 1)) return true;
        sib = prevElementSibling(sib);
      }
      return false;
    }
    let anc = node.parentNode;
    while (anc) {
      if (anc.nodeType === 1 && matchFrom(anc, idx - 1)) return true;
      anc = anc.parentNode;
    }
    return false;
  }
  return matchFrom(el, parts.length - 1);
}
export function matchesAny(el, list, scope = null) {
  return list.some((complex) => matchComplex(el, complex, scope));
}
export function matchesSelector(el, selector, scope = null) {
  const list = typeof selector === "string" ? parseSelectorList(selector) : selector;
  return matchesAny(el, Array.isArray(list) ? list : [list], scope);
}
export function descendants(root) {
  const out = [];
  const stack = [...root.childNodes].reverse();
  while (stack.length) {
    const node = stack.pop();
    if (node.nodeType === 1) out.push(node);
    for (let i = node.childNodes.length - 1; i >= 0; i--) {
      stack.push(node.childNodes[i]);
    }
  }
  return out;
}
export function querySelectorAll(root, selector) {
  const list = typeof selector === "string" ? parseSelectorList(selector) : selector;
  const scope = root.nodeType === 1 ? root : root.documentElement || null;
  return descendants(root).filter((el) => matchesAny(el, list, scope));
}
export function querySelector(root, selector) {
  return querySelectorAll(root, selector)[0] ?? null;
}
export function closest(el, selector) {
  const list = typeof selector === "string" ? parseSelectorList(selector) : selector;
  let node = el;
  while (node) {
    if (node.nodeType === 1 && matchesAny(node, list, el)) return node;
    node = node.parentNode;
  }
  return null;
}
export function serializeCompound(compound) {
  let out = "";
  for (const s of compound.simples) {
    if (s.kind === "universal") out += "*";
    else if (s.kind === "type") out += s.value;
    else if (s.kind === "id") out += "#" + escapeIdent(s.value);
    else if (s.kind === "class") out += "." + escapeIdent(s.value);
    else if (s.kind === "attr") {
      out += "[" + s.name;
      if (s.op) out += s.op + JSON.stringify(s.value);
      if (s.modifier) out += " " + s.modifier;
      out += "]";
    } else if (s.kind === "pseudo") {
      out += (s.pseudoElement ? "::" : ":") + s.name;
      if (s.arg !== null) out += "(" + s.arg + ")";
    }
  }
  return out;
}
export function serializeComplex(complex) {
  return complex.parts.map((part, idx) => {
    const body = serializeCompound(part.compound);
    if (idx === 0) return (part.combinator && part.combinator !== " " ?
      part.combinator + " " : "") + body;
    if (part.combinator === " ") return " " + body;
    return ` ${part.combinator} ${body}`;
  }).join("");
}
export function serializeSelectorList(list) {
  return list.map(serializeComplex).join(", ");
}
