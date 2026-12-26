export class XmlError extends Error {
  constructor(message, position = -1) {
    super(position >= 0 ? `${message} at ${position}` : message);
    this.name = "XmlError";
    this.position = position;
  }
}
const NAMED_ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);
export function decodeEntities(text, basePosition = 0) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const amp = text.indexOf("&", i);
    if (amp === -1) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, amp);
    const semi = text.indexOf(";", amp + 1);
    if (semi === -1 || semi - amp > 12) {
      throw new XmlError("unterminated entity reference", basePosition + amp);
    }
    const body = text.slice(amp + 1, semi);
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      out += codePointToString(code, basePosition + amp);
    } else if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      out += codePointToString(code, basePosition + amp);
    } else if (NAMED_ENTITIES.has(body)) {
      out += NAMED_ENTITIES.get(body);
    } else {
      throw new XmlError(`unknown entity &${body};`, basePosition + amp);
    }
    i = semi + 1;
  }
  return out;
}
function codePointToString(code, position) {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) {
    throw new XmlError("invalid character reference", position);
  }
  if (code === 0 || (code >= 0xd800 && code <= 0xdfff)) {
    throw new XmlError("forbidden XML character", position);
  }
  return String.fromCodePoint(code);
}
export function escapeXmlText(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;");
}
export function escapeXmlAttr(text) {
  return escapeXmlText(text)
    .replaceAll('"', "&quot;")
    .replaceAll("\n", "&#10;")
    .replaceAll("\t", "&#9;");
}
export function isValidXmlName(name) {
  return /^[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?$/.test(name);
}
export function splitQName(qname) {
  const colon = qname.indexOf(":");
  if (colon === -1) return { prefix: "", local: qname };
  return { prefix: qname.slice(0, colon), local: qname.slice(colon + 1) };
}
export class XmlElement {
  constructor(name, attrs = {}, children = []) {
    if (!isValidXmlName(name)) throw new XmlError(`invalid element name ${name}`);
    const parts = splitQName(name);
    this.name = name;
    this.prefix = parts.prefix;
    this.local = parts.local;
    this.ns = "";
    this.attrs = new Map();
    this.children = [];
    this.parent = null;
    for (const [key, value] of Object.entries(attrs)) this.setAttr(key, value);
    for (const child of children) this.append(child);
  }
  getAttr(name, fallback = undefined) {
    return this.attrs.has(name) ? this.attrs.get(name) : fallback;
  }
  hasAttr(name) {
    return this.attrs.has(name);
  }
  setAttr(name, value) {
    if (value === undefined || value === null) {
      this.attrs.delete(name);
      return this;
    }
    if (!isValidXmlName(name) && name !== "xml:lang") {
      throw new XmlError(`invalid attribute name ${name}`);
    }
    this.attrs.set(name, String(value));
    return this;
  }
  removeAttr(name) {
    this.attrs.delete(name);
    return this;
  }
  append(child) {
    if (child === null || child === undefined) return this;
    if (typeof child === "number" || typeof child === "boolean") child = String(child);
    if (child instanceof XmlElement) child.parent = this;
    this.children.push(child);
    return this;
  }
  prepend(child) {
    if (child instanceof XmlElement) child.parent = this;
    this.children.unshift(child);
    return this;
  }
  elementChildren() {
    return this.children.filter((child) => child instanceof XmlElement);
  }
  child(name, ns = undefined) {
    return this.elementChildren().find((el) => matches(el, name, ns)) ?? null;
  }
  childrenNamed(name, ns = undefined) {
    return this.elementChildren().filter((el) => matches(el, name, ns));
  }
  findPath(path) {
    let node = this;
    for (const step of path) {
      if (!node) return null;
      node = node.child(step);
    }
    return node;
  }
  findAll(name, ns = undefined, out = []) {
    for (const el of this.elementChildren()) {
      if (matches(el, name, ns)) out.push(el);
      el.findAll(name, ns, out);
    }
    return out;
  }
  get text() {
    let out = "";
    for (const child of this.children) {
      if (typeof child === "string") out += child;
      else out += child.text;
    }
    return out;
  }
  set text(value) {
    this.children = value === "" || value === null ? [] : [String(value)];
  }
  directText() {
    return this.children.filter((c) => typeof c === "string").join("");
  }
  clone() {
    const copy = new XmlElement(this.name);
    copy.ns = this.ns;
    for (const [key, value] of this.attrs) copy.attrs.set(key, value);
    for (const child of this.children) {
      copy.append(child instanceof XmlElement ? child.clone() : child);
    }
    return copy;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    return index >= 0;
  }
  toString() {
    return serializeXml(this);
  }
}
function matches(el, name, ns) {
  const nameOk = el.name === name || el.local === name;
  const nsOk = ns === undefined || el.ns === ns || el.getAttr("xmlns") === ns;
  return nameOk && nsOk;
}
export function el(name, attrs = {}, children = []) {
  const node = new XmlElement(name, attrs);
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) node.append(child);
  return node;
}
export function serializeXml(node) {
  if (typeof node === "string") return escapeXmlText(node);
  let out = `<${node.name}`;
  for (const [key, value] of node.attrs) {
    out += ` ${key}="${escapeXmlAttr(value)}"`;
  }
  if (node.children.length === 0) return `${out}/>`;
  out += ">";
  for (const child of node.children) out += serializeXml(child);
  out += `</${node.name}>`;
  return out;
}
export function serializeXmlPretty(node, indent = "  ", depth = 0) {
  const pad = indent.repeat(depth);
  if (typeof node === "string") return pad + escapeXmlText(node.trim());
  const attrs = [...node.attrs].map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`).join("");
  const kids = node.elementChildren();
  if (kids.length === 0) {
    const text = node.directText();
    if (text === "") return `${pad}<${node.name}${attrs}/>`;
    return `${pad}<${node.name}${attrs}>${escapeXmlText(text)}</${node.name}>`;
  }
  const lines = [`${pad}<${node.name}${attrs}>`];
  for (const child of node.children) {
    if (typeof child === "string") {
      if (child.trim() !== "") lines.push(pad + indent + escapeXmlText(child.trim()));
    } else {
      lines.push(serializeXmlPretty(child, indent, depth + 1));
    }
  }
  lines.push(`${pad}</${node.name}>`);
  return lines.join("\n");
}
function parseAttributes(source, start, element, position) {
  let i = start;
  const seen = new Set();
  while (i < source.length) {
    while (i < source.length && /\s/.test(source[i])) i++;
    if (source.startsWith("/>", i)) return { end: i + 2, selfClosing: true };
    if (source[i] === ">") return { end: i + 1, selfClosing: false };
    const nameStart = i;
    while (i < source.length && !/[\s=/>]/.test(source[i])) i++;
    const attrName = source.slice(nameStart, i);
    if (!isValidXmlName(attrName)) {
      throw new XmlError(`invalid attribute ${attrName}`, position + nameStart);
    }
    if (seen.has(attrName)) throw new XmlError(`duplicate attribute ${attrName}`, position + nameStart);
    seen.add(attrName);
    while (i < source.length && /\s/.test(source[i])) i++;
    if (source[i] !== "=") throw new XmlError("expected = after attribute", position + i);
    i++;
    while (i < source.length && /\s/.test(source[i])) i++;
    const quote = source[i];
    if (quote !== '"' && quote !== "'") throw new XmlError("attribute value must be quoted", position + i);
    const valueStart = i + 1;
    const valueEnd = source.indexOf(quote, valueStart);
    if (valueEnd === -1) return null;
    const raw = source.slice(valueStart, valueEnd);
    if (raw.includes("<")) throw new XmlError("< in attribute value", position + valueStart);
    element.setAttr(attrName, decodeEntities(raw, position + valueStart));
    i = valueEnd + 1;
  }
  return null;
}
export class XmlStreamParser {
  constructor(options = {}) {
    this.buffer = "";
    this.stack = [];
    this.nsStack = [new Map([["xml", "http://www.w3.org/XML/1998/namespace"]])];
    this.streamMode = options.streamMode ?? false;
    this.streamOpen = false;
    this.position = 0;
    this.maxDepth = options.maxDepth ?? 64;
    this.maxBuffer = options.maxBuffer ?? 1048576;
  }
  reset() {
    this.buffer = "";
    this.stack = [];
    this.nsStack = [new Map([["xml", "http://www.w3.org/XML/1998/namespace"]])];
    this.streamOpen = false;
  }
  feed(chunk) {
    this.buffer += typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
    if (this.buffer.length > this.maxBuffer) throw new XmlError("xml buffer limit exceeded");
    const events = [];
    for (;;) {
      const step = this.consumeOne(events);
      if (!step) break;
    }
    return events;
  }
  elements(chunk) {
    return this.feed(chunk).filter((e) => e.type === "element").map((e) => e.element);
  }
  consumeOne(events) {
    const buf = this.buffer;
    if (buf.length === 0) return false;
    if (buf[0] !== "<") return this.consumeText(events);
    if (buf.startsWith("<?")) return this.consumeDelimited(events, "?>", "pi");
    if (buf.startsWith("<!--")) return this.consumeDelimited(events, "-->", "comment");
    if (buf.startsWith("<![CDATA[")) return this.consumeCdata(events);
    if (buf.startsWith("<!DOCTYPE")) return this.consumeDelimited(events, ">", "doctype");
    if (buf.startsWith("<!")) {
      if (buf.length < 9) return false;
      throw new XmlError("unsupported markup declaration", this.position);
    }
    if (buf.startsWith("</")) return this.consumeEndTag(events);
    return this.consumeStartTag(events);
  }
  advance(count) {
    this.position += count;
    this.buffer = this.buffer.slice(count);
  }
  consumeDelimited(events, terminator, type) {
    const end = this.buffer.indexOf(terminator);
    if (end === -1) return false;
    const raw = this.buffer.slice(0, end + terminator.length);
    if (type === "comment" && raw.slice(4, -3).includes("--")) {
      throw new XmlError("-- inside comment", this.position);
    }
    events.push({ type, raw });
    this.advance(raw.length);
    return true;
  }
  consumeCdata(events) {
    const end = this.buffer.indexOf("]]>");
    if (end === -1) return false;
    const text = this.buffer.slice(9, end);
    this.appendText(text, events, true);
    this.advance(end + 3);
    return true;
  }
  consumeText(events) {
    const lt = this.buffer.indexOf("<");
    if (lt === -1) {
      if (this.stack.length === 0 && this.buffer.trim() === "") {
        this.advance(this.buffer.length);
        return true;
      }
      return false;
    }
    const raw = this.buffer.slice(0, lt);
    const text = decodeEntities(raw, this.position);
    this.appendText(text, events, false);
    this.advance(lt);
    return true;
  }
  appendText(text, events, isCdata) {
    if (this.stack.length === 0) {
      if (text.trim() !== "") throw new XmlError("text outside root element", this.position);
      return;
    }
    this.stack[this.stack.length - 1].append(text);
    if (isCdata) events.push({ type: "cdata", text });
  }
  consumeStartTag(events) {
    const buf = this.buffer;
    let i = 1;
    let quote = "";
    while (i < buf.length) {
      const ch = buf[i];
      if (quote) {
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ">") break;
      i++;
    }
    if (i >= buf.length) return false;
    const tagSource = buf.slice(0, i + 1);
    let nameEnd = 1;
    while (nameEnd < tagSource.length && !/[\s/>]/.test(tagSource[nameEnd])) nameEnd++;
    const qname = tagSource.slice(1, nameEnd);
    if (!isValidXmlName(qname)) throw new XmlError(`invalid element name ${qname}`, this.position);
    const element = new XmlElement(qname);
    const parsed = parseAttributes(tagSource, nameEnd, element, this.position);
    if (!parsed) return false;
    const parentNs = this.nsStack[this.nsStack.length - 1];
    const scope = new Map(parentNs);
    for (const [key, value] of element.attrs) {
      if (key === "xmlns") scope.set("", value);
      else if (key.startsWith("xmlns:")) scope.set(key.slice(6), value);
    }
    element.ns = scope.get(element.prefix) ?? "";
    if (element.prefix && !element.ns && element.prefix !== "xml") {
      throw new XmlError(`unbound namespace prefix ${element.prefix}`, this.position);
    }
    this.advance(tagSource.length);
    const isStreamRoot = this.streamMode && this.stack.length === 0 && element.local === "stream";
    if (isStreamRoot && !parsed.selfClosing) {
      this.streamOpen = true;
      this.nsStack.push(scope);
      element.streamOpen = true;
      events.push({ type: "stream-start", element });
      return true;
    }
    if (this.stack.length >= this.maxDepth) throw new XmlError("xml nesting too deep", this.position);
    if (parsed.selfClosing) {
      this.attach(element, events);
      return true;
    }
    if (this.stack.length > 0) this.stack[this.stack.length - 1].append(element);
    this.stack.push(element);
    this.nsStack.push(scope);
    return true;
  }
  consumeEndTag(events) {
    const end = this.buffer.indexOf(">");
    if (end === -1) return false;
    const raw = this.buffer.slice(2, end).trim();
    if (!isValidXmlName(raw)) throw new XmlError(`invalid end tag ${raw}`, this.position);
    this.advance(end + 1);
    if (this.streamMode && this.streamOpen && this.stack.length === 0 && splitQName(raw).local === "stream") {
      this.streamOpen = false;
      this.nsStack.pop();
      events.push({ type: "stream-end", name: raw });
      return true;
    }
    const open = this.stack.pop();
    this.nsStack.pop();
    if (!open) throw new XmlError(`unexpected end tag ${raw}`, this.position);
    if (open.name !== raw) {
      throw new XmlError(`mismatched end tag ${raw}, expected ${open.name}`, this.position);
    }
    if (this.stack.length === 0) events.push({ type: "element", element: open });
    return true;
  }
  attach(element, events) {
    if (this.stack.length > 0) this.stack[this.stack.length - 1].append(element);
    else events.push({ type: "element", element });
  }
  end() {
    if (this.buffer.trim() !== "") throw new XmlError("truncated xml", this.position);
    if (this.stack.length > 0) {
      throw new XmlError(`unclosed element ${this.stack[this.stack.length - 1].name}`);
    }
    if (this.streamMode && this.streamOpen) throw new XmlError("unclosed stream");
  }
}
export function parseXml(source) {
  const parser = new XmlStreamParser();
  const found = parser.elements(source);
  parser.end();
  if (found.length !== 1) throw new XmlError(`expected one root element, got ${found.length}`);
  return found[0];
}
export function parseXmlFragment(source) {
  const parser = new XmlStreamParser({ streamMode: true });
  const events = parser.feed(source);
  return events;
}
export function canonicalizeForCaps(element) {
  const attrs = [...element.attrs].sort(([a], [b]) => (a < b ? -1 : 1));
  const attrText = attrs.map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`).join("");
  const kids = element.children.map((c) => (typeof c === "string" ? escapeXmlText(c) : canonicalizeForCaps(c)));
  return `<${element.name}${attrText}>${kids.join("")}</${element.name}>`;
}
export function xmlEqual(a, b) {
  if (a.name !== b.name || a.ns !== b.ns) return false;
  if (a.attrs.size !== b.attrs.size) return false;
  for (const [key, value] of a.attrs) if (b.getAttr(key) !== value) return false;
  if (a.children.length !== b.children.length) return false;
  for (let i = 0; i < a.children.length; i++) {
    const left = a.children[i];
    const right = b.children[i];
    if (typeof left === "string" || typeof right === "string") {
      if (left !== right) return false;
    } else if (!xmlEqual(left, right)) return false;
  }
  return true;
}
