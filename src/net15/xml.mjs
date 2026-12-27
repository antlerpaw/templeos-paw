export class XmlError extends Error {
  constructor(message, position = -1) {
    super(message);
    this.name = "XmlError";
    this.position = position;
  }
}
export function escapeXmlText(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
export function escapeXmlAttr(value) {
  return escapeXmlText(value)
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;")
    .replaceAll("\n", "&#10;")
    .replaceAll("\r", "&#13;")
    .replaceAll("\t", "&#9;");
}
const NAMED_ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);
export function decodeEntities(value) {
  return String(value).replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, body) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      if (Number.isNaN(code) || code < 0 || code > 0x10ffff) {
        throw new XmlError("invalid character reference " + whole);
      }
      return String.fromCodePoint(code);
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      if (Number.isNaN(code) || code < 0 || code > 0x10ffff) {
        throw new XmlError("invalid character reference " + whole);
      }
      return String.fromCodePoint(code);
    }
    const named = NAMED_ENTITIES.get(body);
    if (named === undefined) {
      throw new XmlError("unknown entity " + whole);
    }
    return named;
  });
}
export function isValidXmlName(name) {
  return /^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(name);
}
export class XmlElement {
  constructor(name, attrs = {}, children = [], text = "") {
    if (!isValidXmlName(name)) {
      throw new XmlError("invalid element name " + name);
    }
    this.name = name;
    this.attrs = {};
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) {
        continue;
      }
      this.attrs[key] = value === true ? "true" : String(value);
    }
    this.children = [];
    this.text = text === null || text === undefined ? "" : String(text);
    for (const child of children) {
      this.append(child);
    }
  }
  append(child) {
    if (child === null || child === undefined || child === false) {
      return this;
    }
    if (typeof child === "string" || typeof child === "number") {
      this.text += String(child);
      return this;
    }
    if (Array.isArray(child)) {
      for (const item of child) {
        this.append(item);
      }
      return this;
    }
    if (child instanceof XmlElement) {
      this.children.push(child);
      return this;
    }
    throw new XmlError("cannot append " + typeof child + " to element");
  }
  setAttr(name, value) {
    if (value === null || value === undefined) {
      delete this.attrs[name];
    } else {
      this.attrs[name] = String(value);
    }
    return this;
  }
  getAttr(name, fallback = null) {
    const value = this.attrs[name];
    return value === undefined ? fallback : value;
  }
  hasAttr(name) {
    return Object.hasOwn(this.attrs, name);
  }
  removeAttr(name) {
    delete this.attrs[name];
    return this;
  }
  get xmlns() {
    return this.attrs.xmlns ?? null;
  }
  child(name, xmlns = null) {
    for (const item of this.children) {
      if (item.name !== name) {
        continue;
      }
      if (xmlns !== null && item.xmlns !== xmlns) {
        continue;
      }
      return item;
    }
    return null;
  }
  childrenNamed(name, xmlns = null) {
    const out = [];
    for (const item of this.children) {
      if (item.name !== name) {
        continue;
      }
      if (xmlns !== null && item.xmlns !== xmlns) {
        continue;
      }
      out.push(item);
    }
    return out;
  }
  hasChild(name, xmlns = null) {
    return this.child(name, xmlns) !== null;
  }
  childText(name, fallback = null) {
    const found = this.child(name);
    if (found === null) {
      return fallback;
    }
    return found.textContent();
  }
  textContent() {
    let out = this.text;
    for (const item of this.children) {
      out += item.textContent();
    }
    return out;
  }
  setText(value) {
    this.text = String(value);
    this.children = [];
    return this;
  }
  findPath(path) {
    let current = this;
    for (const step of path) {
      if (current === null) {
        return null;
      }
      current = current.child(step);
    }
    return current;
  }
  findAll(name, out = []) {
    for (const item of this.children) {
      if (item.name === name) {
        out.push(item);
      }
      item.findAll(name, out);
    }
    return out;
  }
  findFirst(name) {
    for (const item of this.children) {
      if (item.name === name) {
        return item;
      }
      const nested = item.findFirst(name);
      if (nested !== null) {
        return nested;
      }
    }
    return null;
  }
  walk(visitor, depth = 0) {
    visitor(this, depth);
    for (const item of this.children) {
      item.walk(visitor, depth + 1);
    }
    return this;
  }
  clone() {
    const copy = new XmlElement(this.name, { ...this.attrs }, [], this.text);
    for (const item of this.children) {
      copy.children.push(item.clone());
    }
    return copy;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index !== -1) {
      this.children.splice(index, 1);
    }
    return this;
  }
  removeChildrenNamed(name) {
    this.children = this.children.filter((item) => item.name !== name);
    return this;
  }
  replaceChild(oldChild, newChild) {
    const index = this.children.indexOf(oldChild);
    if (index === -1) {
      this.children.push(newChild);
    } else {
      this.children[index] = newChild;
    }
    return this;
  }
  toXml() {
    const attrParts = [];
    for (const [key, value] of Object.entries(this.attrs)) {
      attrParts.push(key + '="' + escapeXmlAttr(value) + '"');
    }
    const open = attrParts.length > 0 ? this.name + " " + attrParts.join(" ") : this.name;
    if (this.children.length === 0 && this.text === "") {
      return "<" + open + "/>";
    }
    let inner = escapeXmlText(this.text);
    for (const item of this.children) {
      inner += item.toXml();
    }
    return "<" + open + ">" + inner + "</" + this.name + ">";
  }
  toString() {
    return this.toXml();
  }
  toJSON() {
    return {
      name: this.name,
      attrs: { ...this.attrs },
      text: this.text,
      children: this.children.map((item) => item.toJSON()),
    };
  }
  static fromJSON(data) {
    const element = new XmlElement(data.name, data.attrs ?? {}, [], data.text ?? "");
    for (const child of data.children ?? []) {
      element.children.push(XmlElement.fromJSON(child));
    }
    return element;
  }
  equals(other) {
    if (!(other instanceof XmlElement)) {
      return false;
    }
    return this.toXml() === other.toXml();
  }
  depth() {
    let max = 0;
    for (const item of this.children) {
      max = Math.max(max, item.depth());
    }
    return max + 1;
  }
  countNodes() {
    let total = 1;
    for (const item of this.children) {
      total += item.countNodes();
    }
    return total;
  }
}
export function el(name, attrs = {}, children = [], text = "") {
  return new XmlElement(name, attrs, children, text);
}
export function textElement(name, text, attrs = {}) {
  return new XmlElement(name, attrs, [], text);
}
export function serialize(element) {
  if (element instanceof XmlElement) {
    return element.toXml();
  }
  throw new XmlError("serialize expects XmlElement");
}
export function parseXmlDocument(source) {
  const parser = new XmlPullParser();
  const elements = parser.push(source);
  parser.finish();
  const roots = elements.filter((item) => item.kind === "element");
  if (roots.length !== 1) {
    throw new XmlError("document must contain exactly one root, got " + roots.length);
  }
  return roots[0].element;
}
export function parseXmlFragment(source) {
  const parser = new XmlPullParser();
  const elements = parser.push(source);
  parser.finish();
  return elements.filter((item) => item.kind === "element").map((item) => item.element);
}
export class XmlPullParser {
  constructor(options = {}) {
    this.buffer = "";
    this.stack = [];
    this.maxDepth = options.maxDepth ?? 64;
    this.maxElementBytes = options.maxElementBytes ?? 1048576;
    this.streamName = options.streamName ?? null;
    this.finished = false;
    this.bytesSeen = 0;
  }
  push(chunk) {
    if (this.finished) {
      throw new XmlError("parser already finished");
    }
    const text = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
    this.bytesSeen += text.length;
    this.buffer += text;
    return this.drain(false);
  }
  finish() {
    this.finished = true;
    const events = this.drain(true);
    const open = this.stack.filter((item) => !item.isStream);
    if (open.length > 0) {
      throw new XmlError("unclosed element " + open[open.length - 1].element.name);
    }
    if (this.buffer.trim().length > 0) {
      throw new XmlError("trailing data after document: " + this.buffer.slice(0, 40));
    }
    return events;
  }
  drain(final) {
    const events = [];
    for (;;) {
      if (this.buffer.length === 0) {
        break;
      }
      if (this.buffer.startsWith("<?")) {
        const end = this.buffer.indexOf("?>");
        if (end === -1) {
          if (final) throw new XmlError("unterminated processing instruction");
          break;
        }
        this.buffer = this.buffer.slice(end + 2);
        continue;
      }
      if (this.buffer.startsWith("<!--")) {
        const end = this.buffer.indexOf("-->");
        if (end === -1) {
          if (final) throw new XmlError("unterminated comment");
          break;
        }
        this.buffer = this.buffer.slice(end + 3);
        continue;
      }
      if (this.buffer.startsWith("<![CDATA[")) {
        const end = this.buffer.indexOf("]]>");
        if (end === -1) {
          if (final) throw new XmlError("unterminated CDATA");
          break;
        }
        const content = this.buffer.slice(9, end);
        this.buffer = this.buffer.slice(end + 3);
        this.addText(content);
        continue;
      }
      if (this.buffer.startsWith("<!")) {
        const end = this.buffer.indexOf(">");
        if (end === -1) {
          if (final) throw new XmlError("unterminated declaration");
          break;
        }
        this.buffer = this.buffer.slice(end + 1);
        continue;
      }
      if (this.buffer[0] === "<") {
        const tagEnd = this.findTagEnd(this.buffer);
        if (tagEnd === -1) {
          if (final) throw new XmlError("unterminated tag");
          break;
        }
        const raw = this.buffer.slice(1, tagEnd);
        this.buffer = this.buffer.slice(tagEnd + 1);
        this.handleTag(raw, events);
        continue;
      }
      const nextTag = this.buffer.indexOf("<");
      if (nextTag === -1) {
        if (!final && this.stack.length > 0) {
          const safe = this.safeTextLength(this.buffer);
          if (safe === 0) {
            break;
          }
          const chunk = this.buffer.slice(0, safe);
          this.buffer = this.buffer.slice(safe);
          this.addText(decodeEntities(chunk));
          continue;
        }
        const chunk = this.buffer;
        this.buffer = "";
        this.addText(decodeEntities(chunk));
        continue;
      }
      const chunk = this.buffer.slice(0, nextTag);
      this.buffer = this.buffer.slice(nextTag);
      this.addText(decodeEntities(chunk));
    }
    return events;
  }
  safeTextLength(text) {
    const amp = text.lastIndexOf("&");
    if (amp !== -1 && !text.slice(amp).includes(";")) {
      return amp;
    }
    return text.length;
  }
  findTagEnd(text) {
    let quote = null;
    for (let i = 1; i < text.length; i += 1) {
      const ch = text[i];
      if (quote !== null) {
        if (ch === quote) {
          quote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === ">") {
        return i;
      }
    }
    return -1;
  }
  addText(text) {
    if (text.length === 0) {
      return;
    }
    if (this.stack.length === 0) {
      if (text.trim().length === 0) {
        return;
      }
      throw new XmlError("text outside root element");
    }
    const top = this.stack[this.stack.length - 1];
    if (top.isStream && text.trim().length === 0) {
      return;
    }
    top.element.text += text;
  }
  handleTag(raw, events) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("/")) {
      const name = trimmed.slice(1).trim();
      this.closeTag(name, events);
      return;
    }
    const selfClosing = trimmed.endsWith("/");
    const body = selfClosing ? trimmed.slice(0, -1).trim() : trimmed;
    const spaceAt = body.search(/\s/);
    const name = spaceAt === -1 ? body : body.slice(0, spaceAt);
    const attrSource = spaceAt === -1 ? "" : body.slice(spaceAt + 1);
    if (!isValidXmlName(name)) {
      throw new XmlError("invalid element name " + name);
    }
    const attrs = this.parseAttrs(attrSource);
    const element = new XmlElement(name, attrs);
    const isStream = this.streamName !== null && name === this.streamName && this.stack.length === 0;
    if (this.stack.length >= this.maxDepth) {
      throw new XmlError("element nesting too deep");
    }
    if (isStream && !selfClosing) {
      this.stack.push({ element, isStream: true });
      events.push({ kind: "stream-open", element });
      return;
    }
    if (selfClosing) {
      this.attach(element, events);
      return;
    }
    this.stack.push({ element, isStream: false });
  }
  parseAttrs(source) {
    const attrs = {};
    let rest = source.trim();
    while (rest.length > 0) {
      const match = /^([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/.exec(rest);
      if (match === null) {
        throw new XmlError("malformed attributes: " + rest.slice(0, 40));
      }
      const name = match[1];
      const value = match[3] !== undefined ? match[3] : match[4];
      if (Object.hasOwn(attrs, name)) {
        throw new XmlError("duplicate attribute " + name);
      }
      attrs[name] = decodeEntities(value);
      rest = rest.slice(match[0].length).trim();
    }
    return attrs;
  }
  attach(element, events) {
    if (this.stack.length === 0) {
      events.push({ kind: "element", element });
      return;
    }
    const top = this.stack[this.stack.length - 1];
    if (top.isStream) {
      events.push({ kind: "element", element });
      return;
    }
    top.element.children.push(element);
  }
  closeTag(name, events) {
    if (this.stack.length === 0) {
      throw new XmlError("closing tag without open: " + name);
    }
    const top = this.stack[this.stack.length - 1];
    if (top.element.name !== name) {
      throw new XmlError("mismatched closing tag " + name + " for " + top.element.name);
    }
    this.stack.pop();
    if (top.isStream) {
      events.push({ kind: "stream-close", element: top.element });
      return;
    }
    this.attach(top.element, events);
  }
  get openDepth() {
    return this.stack.length;
  }
  get bufferedBytes() {
    return this.buffer.length;
  }
  reset() {
    this.buffer = "";
    this.stack = [];
    this.finished = false;
  }
}
export function prettyPrint(element, indent = "  ") {
  const lines = [];
  const render = (node, depth) => {
    const pad = indent.repeat(depth);
    const attrs = Object.entries(node.attrs).map(([k, v]) => k + '="' + escapeXmlAttr(v) + '"');
    const open = attrs.length ? node.name + " " + attrs.join(" ") : node.name;
    if (node.children.length === 0) {
      if (node.text === "") {
        lines.push(pad + "<" + open + "/>");
      } else {
        lines.push(pad + "<" + open + ">" + escapeXmlText(node.text) + "</" + node.name + ">");
      }
      return;
    }
    lines.push(pad + "<" + open + ">");
    if (node.text.trim().length > 0) {
      lines.push(pad + indent + escapeXmlText(node.text.trim()));
    }
    for (const child of node.children) {
      render(child, depth + 1);
    }
    lines.push(pad + "</" + node.name + ">");
  };
  render(element, 0);
  return lines.join("\n");
}
export function canonicalize(element) {
  const attrs = Object.entries(element.attrs).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const attrText = attrs.map(([k, v]) => " " + k + '="' + escapeXmlAttr(v) + '"').join("");
  const inner = escapeXmlText(element.text) + element.children.map((c) => canonicalize(c)).join("");
  return "<" + element.name + attrText + ">" + inner + "</" + element.name + ">";
}
