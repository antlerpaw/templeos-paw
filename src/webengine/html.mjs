import {
  Document, Element, Text, Comment, DocumentType, registerHTMLHooks,
} from "./dom.mjs";
export const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00A0",
  copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»",
  deg: "°", plusmn: "±", times: "×", divide: "÷", frac12: "½", frac14: "¼",
  frac34: "¾", sup1: "¹", sup2: "²", sup3: "³", micro: "µ", para: "¶",
  middot: "·", bull: "•", dagger: "†", Dagger: "‡", permil: "‰",
  prime: "′", Prime: "″", euro: "€", pound: "£", yen: "¥", cent: "¢",
  curren: "¤", brvbar: "¦", sect: "§", uml: "¨", ordf: "ª", ordm: "º",
  iexcl: "¡", iquest: "¿", szlig: "ß", agrave: "à", aacute: "á", acirc: "â",
  atilde: "ã", auml: "ä", aring: "å", aelig: "æ", ccedil: "ç", egrave: "è",
  eacute: "é", ecirc: "ê", euml: "ë", igrave: "ì", iacute: "í", icirc: "î",
  iuml: "ï", ntilde: "ñ", ograve: "ò", oacute: "ó", ocirc: "ô", otilde: "õ",
  ouml: "ö", oslash: "ø", ugrave: "ù", uacute: "ú", ucirc: "û", uuml: "ü",
  yacute: "ý", yuml: "ÿ", Agrave: "À", Aacute: "Á", Acirc: "Â", Atilde: "Ã",
  Auml: "Ä", Aring: "Å", AElig: "Æ", Ccedil: "Ç", Egrave: "È", Eacute: "É",
  Ecirc: "Ê", Euml: "Ë", Igrave: "Ì", Iacute: "Í", Icirc: "Î", Iuml: "Ï",
  Ntilde: "Ñ", Ograve: "Ò", Oacute: "Ó", Ocirc: "Ô", Otilde: "Õ", Ouml: "Ö",
  Oslash: "Ø", Ugrave: "Ù", Uacute: "Ú", Ucirc: "Û", Uuml: "Ü", Yacute: "Ý",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", zeta: "ζ",
  eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ",
  nu: "ν", xi: "ξ", omicron: "ο", pi: "π", rho: "ρ", sigma: "σ", tau: "τ",
  upsilon: "υ", phi: "φ", chi: "χ", psi: "ψ", omega: "ω", Alpha: "Α",
  Beta: "Β", Gamma: "Γ", Delta: "Δ", Epsilon: "Ε", Zeta: "Ζ", Eta: "Η",
  Theta: "Θ", Iota: "Ι", Kappa: "Κ", Lambda: "Λ", Mu: "Μ", Nu: "Ν",
  Xi: "Ξ", Omicron: "Ο", Pi: "Π", Rho: "Ρ", Sigma: "Σ", Tau: "Τ",
  Upsilon: "Υ", Phi: "Φ", Chi: "Χ", Psi: "Ψ", Omega: "Ω", infin: "∞",
  ne: "≠", le: "≤", ge: "≥", minus: "−", lowast: "∗", radic: "√",
  prop: "∝", part: "∂", int: "∫", sum: "∑", prod: "∏", asymp: "≈",
  equiv: "≡", isin: "∈", notin: "∉", ni: "∋", empty: "∅", nabla: "∇",
  and: "∧", or: "∨", not: "¬", cap: "∩", cup: "∪", sub: "⊂", sup: "⊃",
  nsub: "⊄", sube: "⊆", supe: "⊇", oplus: "⊕", otimes: "⊗", perp: "⊥",
  sdot: "⋅", larr: "←", uarr: "↑", rarr: "→", darr: "↓", harr: "↔",
  crarr: "↵", lArr: "⇐", uArr: "⇑", rArr: "⇒", dArr: "⇓", hArr: "⇔",
  spades: "♠", clubs: "♣", hearts: "♥", diams: "♦", loz: "◊",
  check: "✓", cross: "✗", star: "★", phone: "☎", female: "♀", male: "♂",
  music: "♪", snowman: "☃", sun: "☀", cloud: "☁", umbrella: "☂",
  aogon: "ą", Aogon: "Ą", cacute: "ć", Cacute: "Ć", eogon: "ę", Eogon: "Ę",
  lstrok: "ł", Lstrok: "Ł", nacute: "ń", Nacute: "Ń", sacute: "ś",
  Sacute: "Ś", zacute: "ź", Zacute: "Ź", zdot: "ż", Zdot: "Ż",
  Tab: "\t", NewLine: "\n", excl: "!", num: "#", dollar: "$", percnt: "%",
  lpar: "(", rpar: ")", ast: "*", plus: "+", comma: ",", period: ".",
  sol: "/", colon: ":", semi: ";", equals: "=", quest: "?", commat: "@",
  lsqb: "[", rsqb: "]", Hat: "^", lowbar: "_", grave: "`", lcub: "{",
  verbar: "|", rcub: "}", shy: "\u00AD", macr: "¯", acute: "´",
  cedil: "¸", thorn: "þ", Thorn: "Þ", eth: "ð", ETH: "Ð",
};
const LEGACY_ENTITIES = new Set(["amp", "lt", "gt", "quot", "copy", "reg",
  "nbsp", "not", "deg", "plusmn", "times", "divide", "para", "middot",
  "pound", "yen", "cent", "sect", "uml", "ordf", "ordm", "iexcl", "iquest",
  "laquo", "raquo", "frac12", "frac14", "frac34", "sup1", "sup2", "sup3",
  "micro", "curren", "brvbar", "shy", "macr", "acute", "cedil"]);
export function decodeEntities(text, inAttribute = false) {
  const input = String(text);
  let out = "";
  let i = 0;
  while (i < input.length) {
    const amp = input.indexOf("&", i);
    if (amp < 0) {
      out += input.slice(i);
      break;
    }
    out += input.slice(i, amp);
    const rest = input.slice(amp);
    const numeric = /^&#(?:x([0-9A-Fa-f]+)|(\d+));?/.exec(rest);
    if (numeric) {
      let code = numeric[1] !== undefined ?
        parseInt(numeric[1], 16) : parseInt(numeric[2], 10);
      if (code === 0 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) {
        code = 0xFFFD;
      }
      const remapped = WINDOWS_1252_REMAP[code];
      out += String.fromCodePoint(remapped ?? code);
      i = amp + numeric[0].length;
      continue;
    }
    const named = /^&([A-Za-z][A-Za-z0-9]+);/.exec(rest);
    if (named && NAMED_ENTITIES[named[1]] !== undefined) {
      out += NAMED_ENTITIES[named[1]];
      i = amp + named[0].length;
      continue;
    }
    const legacy = /^&([A-Za-z]+)/.exec(rest);
    if (legacy) {
      let matched = null;
      for (let len = legacy[1].length; len >= 2; len--) {
        const candidate = legacy[1].slice(0, len);
        if (LEGACY_ENTITIES.has(candidate)) {
          matched = candidate;
          break;
        }
      }
      if (matched) {
        const after = rest[1 + matched.length];
        const blocked = inAttribute && after !== undefined &&
          /[A-Za-z0-9=]/.test(after);
        if (!blocked) {
          out += NAMED_ENTITIES[matched];
          i = amp + 1 + matched.length;
          continue;
        }
      }
    }
    out += "&";
    i = amp + 1;
  }
  return out;
}
const WINDOWS_1252_REMAP = {
  0x80: 0x20AC, 0x82: 0x201A, 0x83: 0x0192, 0x84: 0x201E, 0x85: 0x2026,
  0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02C6, 0x89: 0x2030, 0x8A: 0x0160,
  0x8B: 0x2039, 0x8C: 0x0152, 0x8E: 0x017D, 0x91: 0x2018, 0x92: 0x2019,
  0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014,
  0x98: 0x02DC, 0x99: 0x2122, 0x9A: 0x0161, 0x9B: 0x203A, 0x9C: 0x0153,
  0x9E: 0x017E, 0x9F: 0x0178,
};
export function encodeText(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/\u00A0/g, "&nbsp;");
}
export function encodeAttribute(text) {
  return String(text).replace(/&/g, "&amp;").replace(/"/g, "&quot;")
    .replace(/\u00A0/g, "&nbsp;");
}
export const VOID_ELEMENTS = new Set(["area", "base", "br", "col", "embed",
  "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
export const RAW_TEXT_ELEMENTS = new Set(["script", "style", "xmp",
  "iframe", "noembed", "noframes"]);
export const RCDATA_ELEMENTS = new Set(["title", "textarea"]);
const HEAD_ELEMENTS = new Set(["base", "link", "meta", "title", "style",
  "script", "noscript", "template"]);
const P_CLOSERS = new Set(["address", "article", "aside", "blockquote",
  "details", "div", "dl", "fieldset", "figcaption", "figure", "footer",
  "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr",
  "main", "menu", "nav", "ol", "p", "pre", "section", "table", "ul"]);
const IMPLIED_END = {
  li: new Set(["li"]),
  dt: new Set(["dt", "dd"]),
  dd: new Set(["dt", "dd"]),
  option: new Set(["option", "optgroup"]),
  optgroup: new Set(["optgroup"]),
  tr: new Set(["tr", "td", "th"]),
  td: new Set(["td", "th"]),
  th: new Set(["td", "th"]),
  thead: new Set(["tbody", "tfoot"]),
  tbody: new Set(["tbody", "tfoot"]),
  rt: new Set(["rt", "rp"]),
  rp: new Set(["rt", "rp"]),
};
const FORMATTING_ELEMENTS = new Set(["a", "b", "big", "code", "em", "font",
  "i", "nobr", "s", "small", "strike", "strong", "tt", "u"]);
export class Token {
  constructor(type, data = {}) {
    this.type = type;
    Object.assign(this, data);
  }
}
export function tokenizeHTML(input) {
  const s = String(input).replace(/\r\n?/g, "\n");
  const tokens = [];
  let i = 0;
  let textBuffer = "";
  const flushText = () => {
    if (textBuffer) {
      tokens.push(new Token("text", { data: decodeEntities(textBuffer) }));
      textBuffer = "";
    }
  };
  while (i < s.length) {
    if (s[i] !== "<") {
      const next = s.indexOf("<", i);
      const end = next < 0 ? s.length : next;
      textBuffer += s.slice(i, end).replace(/\0/g, "\uFFFD");
      i = end;
      continue;
    }
    if (s.startsWith("<!--", i)) {
      flushText();
      if (s.startsWith("<!-->", i)) {
        tokens.push(new Token("comment", { data: "" }));
        i += 5;
        continue;
      }
      if (s.startsWith("<!--->", i)) {
        tokens.push(new Token("comment", { data: "" }));
        i += 6;
        continue;
      }
      const end = s.indexOf("-->", i + 4);
      const bangEnd = s.indexOf("--!>", i + 4);
      let close = -1;
      let closeLen = 3;
      if (bangEnd >= 0 && (end < 0 || bangEnd < end)) {
        close = bangEnd;
        closeLen = 4;
      } else {
        close = end;
      }
      if (close < 0) {
        tokens.push(new Token("comment", { data: s.slice(i + 4) }));
        i = s.length;
      } else {
        tokens.push(new Token("comment", { data: s.slice(i + 4, close) }));
        i = close + closeLen;
      }
      continue;
    }
    if (/^<!doctype/i.test(s.slice(i, i + 9))) {
      flushText();
      const end = s.indexOf(">", i);
      const inner = s.slice(i + 9, end < 0 ? s.length : end).trim();
      const parts = inner.match(/"[^"]*"|'[^']*'|\S+/g) || [];
      const name = (parts[0] || "html").toLowerCase();
      let publicId = "";
      let systemId = "";
      const upper = parts.map((p) => p.toUpperCase());
      const pubAt = upper.indexOf("PUBLIC");
      const sysAt = upper.indexOf("SYSTEM");
      const unquote = (v) => (v || "").replace(/^["']|["']$/g, "");
      if (pubAt >= 0) {
        publicId = unquote(parts[pubAt + 1]);
        systemId = unquote(parts[pubAt + 2]);
      } else if (sysAt >= 0) {
        systemId = unquote(parts[sysAt + 1]);
      }
      tokens.push(new Token("doctype", { name, publicId, systemId }));
      i = end < 0 ? s.length : end + 1;
      continue;
    }
    if (s.startsWith("<![CDATA[", i)) {
      flushText();
      const end = s.indexOf("]]>", i + 9);
      const data = end < 0 ? s.slice(i + 9) : s.slice(i + 9, end);
      tokens.push(new Token("text", { data }));
      i = end < 0 ? s.length : end + 3;
      continue;
    }
    if (s.startsWith("<!", i) || s.startsWith("<?", i)) {
      flushText();
      const end = s.indexOf(">", i);
      tokens.push(new Token("comment", {
        data: s.slice(i + 2, end < 0 ? s.length : end),
      }));
      i = end < 0 ? s.length : end + 1;
      continue;
    }
    if (s.startsWith("</", i)) {
      const after = s[i + 2];
      if (after === ">") {
        i += 3;
        continue;
      }
      if (!after || !/[A-Za-z]/.test(after)) {
        flushText();
        const end = s.indexOf(">", i);
        tokens.push(new Token("comment", {
          data: s.slice(i + 2, end < 0 ? s.length : end),
        }));
        i = end < 0 ? s.length : end + 1;
        continue;
      }
      flushText();
      let j = i + 2;
      while (j < s.length && !/[\s/>]/.test(s[j])) j++;
      const name = s.slice(i + 2, j).toLowerCase();
      const end = s.indexOf(">", j);
      tokens.push(new Token("endTag", { name }));
      i = end < 0 ? s.length : end + 1;
      continue;
    }
    const nextCh = s[i + 1];
    if (!nextCh || !/[A-Za-z]/.test(nextCh)) {
      textBuffer += "<";
      i++;
      continue;
    }
    flushText();
    let j = i + 1;
    while (j < s.length && !/[\s/>]/.test(s[j])) j++;
    const name = s.slice(i + 1, j).toLowerCase();
    const attrs = [];
    const seenAttrs = new Set();
    let selfClosing = false;
    let closed = false;
    while (j < s.length) {
      while (j < s.length && /[ \t\n\f]/.test(s[j])) j++;
      if (j >= s.length) break;
      if (s[j] === ">") {
        j++;
        closed = true;
        break;
      }
      if (s[j] === "/" && s[j + 1] === ">") {
        selfClosing = true;
        j += 2;
        closed = true;
        break;
      }
      if (s[j] === "/") {
        j++;
        continue;
      }
      const attrStart = j;
      while (j < s.length && !/[\s/>=]/.test(s[j])) j++;
      if (j === attrStart) {
        j++;
        continue;
      }
      const attrName = s.slice(attrStart, j).toLowerCase()
        .replace(/\0/g, "\uFFFD");
      while (j < s.length && /[ \t\n\f]/.test(s[j])) j++;
      let attrValue = "";
      if (s[j] === "=") {
        j++;
        while (j < s.length && /[ \t\n\f]/.test(s[j])) j++;
        const quote = s[j];
        if (quote === '"' || quote === "'") {
          j++;
          const endQuote = s.indexOf(quote, j);
          if (endQuote < 0) {
            attrValue = s.slice(j);
            j = s.length;
          } else {
            attrValue = s.slice(j, endQuote);
            j = endQuote + 1;
          }
        } else if (j < s.length && s[j] !== ">") {
          const valueStart = j;
          while (j < s.length && !/[\s>]/.test(s[j])) j++;
          attrValue = s.slice(valueStart, j);
        }
      }
      if (!seenAttrs.has(attrName)) {
        seenAttrs.add(attrName);
        attrs.push([attrName, decodeEntities(attrValue, true)]);
      }
    }
    if (!closed && j >= s.length && attrs.length === 0 && name === "") {
      break;
    }
    tokens.push(new Token("startTag", { name, attrs, selfClosing }));
    i = j;
    if (RAW_TEXT_ELEMENTS.has(name) || RCDATA_ELEMENTS.has(name) ||
        name === "plaintext") {
      if (name === "plaintext") {
        if (i < s.length) tokens.push(new Token("text", { data: s.slice(i) }));
        i = s.length;
        continue;
      }
      const closeRe = new RegExp(`</${name}(?=[\\s/>])`, "i");
      const match = closeRe.exec(s.slice(i));
      const rawEnd = match ? i + match.index : s.length;
      let raw = s.slice(i, rawEnd);
      if (RCDATA_ELEMENTS.has(name)) raw = decodeEntities(raw);
      if (name === "textarea" && raw.startsWith("\n")) raw = raw.slice(1);
      if (raw) tokens.push(new Token("text", { data: raw }));
      i = rawEnd;
    }
  }
  flushText();
  tokens.push(new Token("eof"));
  return tokens;
}
export class HTMLParser {
  constructor(document = new Document()) {
    this.document = document;
    this.stack = [];
    this.errors = [];
    this.formElement = null;
    this.headElement = null;
    this.bodyElement = null;
    this.htmlElement = null;
    this.fragment = false;
    this.contextTag = null;
    this.activeFormatting = [];
  }
  current() {
    return this.stack.at(-1) || this.document;
  }
  error(message) {
    this.errors.push(message);
  }
  ensureHtml(attrs = []) {
    if (!this.htmlElement) {
      this.htmlElement = new Element("html", this.document);
      for (const [k, v] of attrs) this.htmlElement.setAttribute(k, v);
      this.document.appendChild(this.htmlElement);
      this.stack.push(this.htmlElement);
    } else {
      for (const [k, v] of attrs) {
        if (!this.htmlElement.hasAttribute(k)) this.htmlElement.setAttribute(k, v);
      }
    }
    return this.htmlElement;
  }
  ensureHead(attrs = []) {
    this.ensureHtml();
    if (!this.headElement) {
      this.headElement = new Element("head", this.document);
      for (const [k, v] of attrs) this.headElement.setAttribute(k, v);
      this.htmlElement.appendChild(this.headElement);
    }
    return this.headElement;
  }
  openHead(attrs = []) {
    this.ensureHead(attrs);
    if (!this.stack.includes(this.headElement) && !this.bodyElement) {
      this.stack.push(this.headElement);
    }
  }
  closeHead() {
    const idx = this.stack.indexOf(this.headElement);
    if (idx >= 0) this.stack.length = idx;
  }
  ensureBody(attrs = []) {
    this.ensureHtml();
    this.ensureHead();
    this.closeHead();
    if (!this.bodyElement) {
      this.bodyElement = new Element("body", this.document);
      for (const [k, v] of attrs) this.bodyElement.setAttribute(k, v);
      this.htmlElement.appendChild(this.bodyElement);
    } else {
      for (const [k, v] of attrs) {
        if (!this.bodyElement.hasAttribute(k)) this.bodyElement.setAttribute(k, v);
      }
    }
    if (!this.stack.includes(this.bodyElement)) {
      this.stack = [this.htmlElement, this.bodyElement];
    }
    return this.bodyElement;
  }
  insertText(data) {
    if (!data) return;
    const parent = this.current();
    const last = parent.lastChild;
    if (last && last.nodeType === 3) last.data += data;
    else parent.appendChild(new Text(data, this.document));
  }
  insertComment(data) {
    this.current().appendChild(new Comment(data, this.document));
  }
  hasOpen(tag, boundaryTags = null) {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const el = this.stack[i];
      if (el.localName === tag) return el;
      if (boundaryTags && boundaryTags.has(el.localName)) return null;
    }
    return null;
  }
  closeElement(tag) {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      if (this.stack[i].localName === tag) {
        const closed = this.stack.splice(i);
        for (const el of closed) {
          const at = this.activeFormatting.indexOf(el);
          if (at >= 0) this.activeFormatting.splice(at, 1);
        }
        return true;
      }
    }
    return false;
  }
  generateImpliedEnd(except = null) {
    const implied = new Set(["dd", "dt", "li", "option", "optgroup", "p",
      "rb", "rp", "rt", "rtc", "td", "th", "tr"]);
    while (this.stack.length) {
      const top = this.stack.at(-1).localName;
      if (implied.has(top) && top !== except) this.stack.pop();
      else break;
    }
  }
  reconstructFormatting() {
    if (!this.activeFormatting.length) return;
    let i = this.activeFormatting.length - 1;
    if (this.stack.includes(this.activeFormatting[i])) return;
    while (i > 0 && !this.stack.includes(this.activeFormatting[i - 1])) i--;
    for (; i < this.activeFormatting.length; i++) {
      const original = this.activeFormatting[i];
      const clone = original.cloneNode(false);
      this.current().appendChild(clone);
      this.stack.push(clone);
      this.activeFormatting[i] = clone;
    }
  }
  applyStartTag(token) {
    const { name, attrs } = token;
    if (this.fragment) {
      this.insertElement(token);
      return;
    }
    if (name === "html") {
      this.ensureHtml(attrs);
      return;
    }
    if (!this.bodyElement && HEAD_ELEMENTS.has(name)) {
      this.openHead();
      this.insertElement(token, this.headElement);
      return;
    }
    if (name === "head") {
      if (!this.bodyElement) this.openHead(attrs);
      return;
    }
    if (name === "body") {
      this.ensureBody(attrs);
      return;
    }
    if (name === "frameset") {
      this.ensureHtml();
      this.ensureHead();
      this.closeHead();
      this.insertElement(token, this.htmlElement);
      return;
    }
    this.ensureBody();
    this.insertElement(token);
  }
  insertElement(token, parentOverride = null) {
    const { name, attrs } = token;
    if (P_CLOSERS.has(name) && this.hasOpen("p",
        new Set(["button", "table", "td", "th", "caption", "object"]))) {
      this.closeElement("p");
    }
    if (IMPLIED_END[name]) {
      for (const tag of IMPLIED_END[name]) {
        if (this.stack.at(-1)?.localName === tag) this.stack.pop();
      }
      if (name === "li") {
        const open = this.hasOpen("li", new Set(["ul", "ol"]));
        if (open) this.closeElement("li");
      }
      if (name === "tr") {
        if (this.hasOpen("tr", new Set(["table"]))) this.closeElement("tr");
      }
    }
    if (/^h[1-6]$/.test(name) && /^h[1-6]$/.test(this.stack.at(-1)?.localName || "")) {
      this.stack.pop();
    }
    if (name === "a") {
      const open = this.activeFormatting.find((el) => el.localName === "a");
      if (open) {
        this.closeElement("a");
        const at = this.activeFormatting.indexOf(open);
        if (at >= 0) this.activeFormatting.splice(at, 1);
      }
    }
    if (name === "button" && this.hasOpen("button")) this.closeElement("button");
    if (name === "form") {
      if (this.formElement && !this.fragment) {
        this.error("nested form ignored");
        return null;
      }
    }
    if (name === "table" && this.hasOpen("table") &&
        !this.hasOpen("td") && !this.hasOpen("th")) {
      this.closeElement("table");
    }
    const tableContext = ["tr", "td", "th", "thead", "tbody", "tfoot",
      "caption", "colgroup"];
    if (tableContext.includes(name) && !this.hasOpen("table") && !this.fragment) {
      this.error(`${name} outside table dropped`);
      return null;
    }
    if (name === "tr" && this.stack.at(-1)?.localName === "table") {
      const tbody = new Element("tbody", this.document);
      this.current().appendChild(tbody);
      this.stack.push(tbody);
    }
    if ((name === "td" || name === "th") &&
        this.stack.at(-1)?.localName === "table") {
      const tbody = new Element("tbody", this.document);
      this.current().appendChild(tbody);
      this.stack.push(tbody);
      const tr = new Element("tr", this.document);
      this.current().appendChild(tr);
      this.stack.push(tr);
    }
    if (!parentOverride && !RAW_TEXT_ELEMENTS.has(name) &&
        !["table", "tbody", "thead", "tfoot", "tr"].includes(name)) {
      this.reconstructFormatting();
    }
    const el = new Element(name, this.document);
    for (const [k, v] of attrs) el.setAttribute(k, v);
    const parent = parentOverride || this.current();
    parent.appendChild(el);
    if (name === "form") this.formElement = el;
    if (FORMATTING_ELEMENTS.has(name)) {
      let same = 0;
      for (let i = this.activeFormatting.length - 1; i >= 0; i--) {
        const f = this.activeFormatting[i];
        if (f.localName === name &&
            JSON.stringify(f.attributes) === JSON.stringify(el.attributes)) {
          same++;
          if (same >= 3) this.activeFormatting.splice(i, 1);
        }
      }
      this.activeFormatting.push(el);
    }
    if (!VOID_ELEMENTS.has(name) && !(token.selfClosing &&
        (name.includes("-") || parentOverride))) {
      if (!parentOverride || !VOID_ELEMENTS.has(name)) {
        if (parentOverride && this.bodyElement) {
          // head content after body: do not push onto body stack
        } else {
          this.stack.push(el);
        }
      }
    }
    if (name === "input" && el.getAttribute("type")?.toLowerCase() === "checkbox" ||
        name === "input" && el.getAttribute("type")?.toLowerCase() === "radio") {
      el.checked = el.hasAttribute("checked");
    }
    if (name === "option" && el.hasAttribute("selected")) el.selected = true;
    return el;
  }
  applyEndTag(token) {
    const { name } = token;
    if (name === "br") {
      this.applyStartTag({ name: "br", attrs: [], selfClosing: false });
      return;
    }
    if (VOID_ELEMENTS.has(name)) return;
    if (name === "body" || name === "html") {
      if (this.bodyElement) this.stack = [this.htmlElement, this.bodyElement];
      return;
    }
    if (name === "head") {
      this.closeHead();
      return;
    }
    if (name === "form") {
      const form = this.formElement;
      this.formElement = null;
      if (form && this.stack.includes(form)) {
        this.generateImpliedEnd();
        this.closeElement("form");
      }
      return;
    }
    if (name === "p" && !this.hasOpen("p")) {
      this.ensureBody();
      const p = new Element("p", this.document);
      this.current().appendChild(p);
      return;
    }
    if (FORMATTING_ELEMENTS.has(name)) {
      if (this.closeElement(name)) return;
      const at = this.activeFormatting.findIndex((el) => el.localName === name);
      if (at >= 0) this.activeFormatting.splice(at, 1);
      return;
    }
    if (["li", "dt", "dd", "option", "optgroup", "tr", "td", "th",
        "thead", "tbody", "tfoot", "table", "select", "button"].includes(name)) {
      this.generateImpliedEnd(name);
      this.closeElement(name);
      return;
    }
    if (!this.closeElement(name)) this.error(`stray end tag ${name}`);
  }
  parse(input) {
    const tokens = tokenizeHTML(input);
    for (const token of tokens) {
      if (token.type === "doctype") {
        if (!this.fragment && !this.document.doctype) {
          const dt = new DocumentType(token.name, token.publicId, token.systemId);
          dt.ownerDocument = this.document;
          this.document.appendChild(dt);
        }
      } else if (token.type === "comment") {
        if (!this.fragment && !this.htmlElement) {
          this.document.appendChild(new Comment(token.data, this.document));
        } else if (!this.fragment && !this.bodyElement &&
            this.stack.length <= 1) {
          this.ensureHtml();
          this.htmlElement.appendChild(new Comment(token.data, this.document));
        } else {
          if (!this.fragment) this.ensureBody();
          this.insertComment(token.data);
        }
      } else if (token.type === "text") {
        if (this.fragment) {
          this.insertText(token.data);
        } else if (!this.bodyElement &&
            !this.stack.some((el) => RAW_TEXT_ELEMENTS.has(el.localName) ||
              RCDATA_ELEMENTS.has(el.localName) || el.localName === "title")) {
          if (/^\s*$/.test(token.data)) {
            if (this.headElement && this.stack.includes(this.headElement)) {
              this.insertText(token.data);
            }
            continue;
          }
          this.ensureBody();
          this.insertText(token.data);
        } else {
          this.insertText(token.data);
        }
      } else if (token.type === "startTag") {
        this.applyStartTag(token);
      } else if (token.type === "endTag") {
        if (this.fragment) this.applyEndTag(token);
        else if (token.name === "head" || token.name === "body" ||
            token.name === "html" || this.bodyElement ||
            this.stack.length > 1) this.applyEndTag(token);
        else if (["title", "style", "script", "noscript"].includes(token.name)) {
          this.applyEndTag(token);
        }
      }
    }
    if (!this.fragment) {
      this.ensureHtml();
      this.ensureHead();
      if (!this.bodyElement) this.ensureBody();
      this.stack = [];
    }
    return this.document;
  }
  parseFragment(input, contextTag = "div") {
    this.fragment = true;
    this.contextTag = contextTag;
    const root = new Element(contextTag || "div", this.document);
    this.stack = [root];
    if (RAW_TEXT_ELEMENTS.has(contextTag) || RCDATA_ELEMENTS.has(contextTag)) {
      const data = RCDATA_ELEMENTS.has(contextTag) ?
        decodeEntities(input) : String(input);
      if (data) root.appendChild(new Text(data, this.document));
      return [...root.childNodes];
    }
    const tokens = tokenizeHTML(input);
    for (const token of tokens) {
      if (token.type === "text") this.insertText(token.data);
      else if (token.type === "comment") this.insertComment(token.data);
      else if (token.type === "startTag") this.insertElement(token);
      else if (token.type === "endTag") this.applyEndTag(token);
    }
    const nodes = [...root.childNodes];
    for (const node of nodes) root.removeChild(node);
    return nodes;
  }
}
export function parseHTML(input, url = "about:blank") {
  const document = new Document();
  document.URL = url;
  const parser = new HTMLParser(document);
  parser.parse(input);
  document._parseErrors = parser.errors;
  if (document.body) document.activeElement = document.body;
  return document;
}
export function parseFragment(html, ownerDocument, contextTag = "div") {
  const doc = ownerDocument || new Document();
  return new HTMLParser(doc).parseFragment(html, contextTag);
}
export function serializeNode(node) {
  if (node.nodeType === 3) {
    const parent = node.parentNode;
    if (parent && RAW_TEXT_ELEMENTS.has(parent.localName)) return node.data;
    return encodeText(node.data);
  }
  if (node.nodeType === 8) return `<!--${node.data}-->`;
  if (node.nodeType === 10) {
    let out = `<!DOCTYPE ${node.name}`;
    if (node.publicId) out += ` PUBLIC "${node.publicId}" "${node.systemId}"`;
    else if (node.systemId) out += ` SYSTEM "${node.systemId}"`;
    return out + ">";
  }
  if (node.nodeType === 9 || node.nodeType === 11) {
    return node.childNodes.map(serializeNode).join("");
  }
  if (node.nodeType === 1) {
    const tag = node.localName;
    let attrs = "";
    for (const [name, value] of node._attrs) {
      attrs += ` ${name}="${encodeAttribute(value)}"`;
    }
    if (VOID_ELEMENTS.has(tag)) return `<${tag}${attrs}>`;
    const inner = node.childNodes.map(serializeNode).join("");
    return `<${tag}${attrs}>${inner}</${tag}>`;
  }
  return "";
}
export function serializeDocument(document) {
  return document.childNodes.map(serializeNode).join("");
}
registerHTMLHooks(parseFragment, serializeNode);
