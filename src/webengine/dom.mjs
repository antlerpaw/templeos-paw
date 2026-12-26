import {
  querySelectorAll as qsAll,
  querySelector as qsOne,
  matchesSelector,
  closest as closestImpl,
  escapeIdent,
} from "./selectors.mjs";
export const NODE_TYPES = Object.freeze({
  ELEMENT: 1,
  ATTRIBUTE: 2,
  TEXT: 3,
  CDATA: 4,
  PROCESSING_INSTRUCTION: 7,
  COMMENT: 8,
  DOCUMENT: 9,
  DOCUMENT_TYPE: 10,
  DOCUMENT_FRAGMENT: 11,
});
let nextNodeId = 1;
const mutationObservers = new Set();
let mutationScheduled = false;
function scheduleMutations() {
  if (mutationScheduled) return;
  mutationScheduled = true;
  queueMicrotask(() => {
    mutationScheduled = false;
    for (const observer of [...mutationObservers]) observer._deliver();
  });
}
export class MutationRecord {
  constructor(type, target, init = {}) {
    this.type = type;
    this.target = target;
    this.addedNodes = init.addedNodes || [];
    this.removedNodes = init.removedNodes || [];
    this.previousSibling = init.previousSibling || null;
    this.nextSibling = init.nextSibling || null;
    this.attributeName = init.attributeName || null;
    this.oldValue = init.oldValue ?? null;
  }
}
export class MutationObserver {
  constructor(callback) {
    if (typeof callback !== "function") throw new TypeError("callback required");
    this._callback = callback;
    this._records = [];
    this._targets = [];
  }
  observe(target, options = {}) {
    this.disconnectTarget(target);
    this._targets.push({ target, options });
    mutationObservers.add(this);
  }
  disconnectTarget(target) {
    this._targets = this._targets.filter((t) => t.target !== target);
  }
  disconnect() {
    this._targets = [];
    this._records = [];
    mutationObservers.delete(this);
  }
  takeRecords() {
    const records = this._records;
    this._records = [];
    return records;
  }
  _deliver() {
    if (!this._records.length) return;
    const records = this.takeRecords();
    this._callback(records, this);
  }
  _wants(record) {
    for (const { target, options } of this._targets) {
      const inScope = record.target === target ||
        (options.subtree && target.contains && target.contains(record.target));
      if (!inScope) continue;
      if (record.type === "childList" && options.childList) return true;
      if (record.type === "attributes" && options.attributes) {
        if (!options.attributeFilter ||
            options.attributeFilter.includes(record.attributeName)) return true;
      }
      if (record.type === "characterData" && options.characterData) return true;
    }
    return false;
  }
}
export function notifyMutation(record) {
  let any = false;
  for (const observer of mutationObservers) {
    if (observer._wants(record)) {
      observer._records.push(record);
      any = true;
    }
  }
  if (any) scheduleMutations();
}
export class Event {
  static NONE = 0;
  static CAPTURING_PHASE = 1;
  static AT_TARGET = 2;
  static BUBBLING_PHASE = 3;
  constructor(type, init = {}) {
    if (!type) throw new TypeError("event type required");
    this.type = String(type);
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
    this.composed = Boolean(init.composed);
    this.target = null;
    this.currentTarget = null;
    this.eventPhase = Event.NONE;
    this.defaultPrevented = false;
    this.timeStamp = Date.now();
    this.isTrusted = Boolean(init.isTrusted);
    this._stop = false;
    this._stopImmediate = false;
    this._path = [];
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this._stop = true;
  }
  stopImmediatePropagation() {
    this._stop = true;
    this._stopImmediate = true;
  }
  composedPath() {
    return [...this._path];
  }
}
export class CustomEvent extends Event {
  constructor(type, init = {}) {
    super(type, init);
    this.detail = init.detail ?? null;
  }
}
export class MouseEvent extends Event {
  constructor(type, init = {}) {
    super(type, init);
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
    this.pageX = init.pageX ?? this.clientX;
    this.pageY = init.pageY ?? this.clientY;
    this.screenX = init.screenX ?? this.clientX;
    this.screenY = init.screenY ?? this.clientY;
    this.offsetX = init.offsetX ?? 0;
    this.offsetY = init.offsetY ?? 0;
    this.button = init.button ?? 0;
    this.buttons = init.buttons ?? 0;
    this.altKey = Boolean(init.altKey);
    this.ctrlKey = Boolean(init.ctrlKey);
    this.metaKey = Boolean(init.metaKey);
    this.shiftKey = Boolean(init.shiftKey);
    this.relatedTarget = init.relatedTarget ?? null;
  }
  getModifierState(name) {
    const map = { Alt: this.altKey, Control: this.ctrlKey,
      Meta: this.metaKey, Shift: this.shiftKey };
    return Boolean(map[name]);
  }
}
export class KeyboardEvent extends Event {
  constructor(type, init = {}) {
    super(type, init);
    this.key = init.key ?? "";
    this.code = init.code ?? "";
    this.location = init.location ?? 0;
    this.repeat = Boolean(init.repeat);
    this.isComposing = Boolean(init.isComposing);
    this.altKey = Boolean(init.altKey);
    this.ctrlKey = Boolean(init.ctrlKey);
    this.metaKey = Boolean(init.metaKey);
    this.shiftKey = Boolean(init.shiftKey);
  }
  getModifierState(name) {
    const map = { Alt: this.altKey, Control: this.ctrlKey,
      Meta: this.metaKey, Shift: this.shiftKey };
    return Boolean(map[name]);
  }
}
export class InputEvent extends Event {
  constructor(type, init = {}) {
    super(type, init);
    this.data = init.data ?? null;
    this.inputType = init.inputType ?? "";
    this.isComposing = Boolean(init.isComposing);
  }
}
export class FocusEvent extends Event {
  constructor(type, init = {}) {
    super(type, init);
    this.relatedTarget = init.relatedTarget ?? null;
  }
}
export class EventTarget {
  constructor() {
    this._listeners = new Map();
  }
  addEventListener(type, listener, options = {}) {
    if (!listener) return;
    const opts = typeof options === "boolean" ?
      { capture: options } : options || {};
    const capture = Boolean(opts.capture);
    const list = this._listeners.get(type) || [];
    const dup = list.some((e) => e.listener === listener && e.capture === capture);
    if (dup) return;
    list.push({ listener, capture, once: Boolean(opts.once),
      passive: Boolean(opts.passive) });
    this._listeners.set(type, list);
  }
  removeEventListener(type, listener, options = {}) {
    const capture = typeof options === "boolean" ?
      options : Boolean(options?.capture);
    const list = this._listeners.get(type);
    if (!list) return;
    this._listeners.set(type,
      list.filter((e) => !(e.listener === listener && e.capture === capture)));
  }
  hasEventListener(type) {
    return (this._listeners.get(type) || []).length > 0;
  }
  _invoke(event, phase) {
    const list = [...(this._listeners.get(event.type) || [])];
    event.currentTarget = this;
    event.eventPhase = phase;
    for (const entry of list) {
      if (event._stopImmediate) break;
      if (phase === Event.CAPTURING_PHASE && !entry.capture) continue;
      if (phase === Event.BUBBLING_PHASE && entry.capture) continue;
      if (entry.once) {
        this.removeEventListener(event.type, entry.listener,
          { capture: entry.capture });
      }
      if (typeof entry.listener === "function") entry.listener.call(this, event);
      else if (entry.listener.handleEvent) entry.listener.handleEvent(event);
    }
  }
  dispatchEvent(event) {
    if (!(event instanceof Event)) throw new TypeError("expected Event");
    event.target = this;
    event._stop = false;
    event._stopImmediate = false;
    const path = [];
    let node = this;
    while (node) {
      path.push(node);
      node = node.parentNode || (node.nodeType === 9 ? node.defaultView : null);
    }
    event._path = path;
    const ancestors = path.slice(1).reverse();
    for (const anc of ancestors) {
      if (event._stop) break;
      if (typeof anc._invoke === "function") {
        anc._invoke(event, Event.CAPTURING_PHASE);
      }
    }
    if (!event._stop) this._invoke(event, Event.AT_TARGET);
    if (event.bubbles && !event._stop) {
      for (const anc of path.slice(1)) {
        if (event._stop) break;
        if (typeof anc._invoke === "function") {
          anc._invoke(event, Event.BUBBLING_PHASE);
        }
      }
    }
    event.currentTarget = null;
    event.eventPhase = Event.NONE;
    return !event.defaultPrevented;
  }
}
export class DOMTokenList {
  constructor(element, attr) {
    this._el = element;
    this._attr = attr;
  }
  _tokens() {
    const raw = this._el.getAttribute(this._attr) || "";
    return [...new Set(raw.split(/\s+/).filter(Boolean))];
  }
  _write(tokens) {
    if (tokens.length) this._el.setAttribute(this._attr, tokens.join(" "));
    else this._el.removeAttribute(this._attr);
  }
  get length() {
    return this._tokens().length;
  }
  get value() {
    return this._el.getAttribute(this._attr) || "";
  }
  set value(v) {
    this._el.setAttribute(this._attr, String(v));
  }
  item(index) {
    return this._tokens()[index] ?? null;
  }
  contains(token) {
    return this._tokens().includes(token);
  }
  add(...tokens) {
    const cur = this._tokens();
    for (const t of tokens) {
      if (!t || /\s/.test(t)) throw new SyntaxError(`invalid token ${t}`);
      if (!cur.includes(t)) cur.push(t);
    }
    this._write(cur);
  }
  remove(...tokens) {
    this._write(this._tokens().filter((t) => !tokens.includes(t)));
  }
  toggle(token, force) {
    const has = this.contains(token);
    const want = force === undefined ? !has : Boolean(force);
    if (want && !has) this.add(token);
    if (!want && has) this.remove(token);
    return want;
  }
  replace(oldToken, newToken) {
    const cur = this._tokens();
    const idx = cur.indexOf(oldToken);
    if (idx < 0) return false;
    if (cur.includes(newToken)) cur.splice(idx, 1);
    else cur[idx] = newToken;
    this._write(cur);
    return true;
  }
  [Symbol.iterator]() {
    return this._tokens()[Symbol.iterator]();
  }
  toString() {
    return this.value;
  }
}
let innerHTMLParser = null;
let fragmentSerializer = null;
export function registerHTMLHooks(parser, serializer) {
  innerHTMLParser = parser;
  fragmentSerializer = serializer;
}
export class Node extends EventTarget {
  static ELEMENT_NODE = 1;
  static TEXT_NODE = 3;
  static COMMENT_NODE = 8;
  static DOCUMENT_NODE = 9;
  static DOCUMENT_FRAGMENT_NODE = 11;
  constructor(nodeType, nodeName, ownerDocument = null) {
    super();
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this._id = nextNodeId++;
    this._pseudoState = new Set();
  }
  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return this.parentNode.childNodes[idx - 1] ?? null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return this.parentNode.childNodes[idx + 1] ?? null;
  }
  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node.nodeType === 9;
  }
  getRootNode() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node;
  }
  contains(other) {
    let node = other;
    while (node) {
      if (node === this) return true;
      node = node.parentNode;
    }
    return false;
  }
  hasChildNodes() {
    return this.childNodes.length > 0;
  }
  _assertCanInsert(child) {
    if (!(child instanceof Node)) throw new TypeError("expected Node");
    if (child === this || child.contains(this)) {
      throw new DOMException("cannot insert ancestor", "HierarchyRequestError");
    }
    if (child.nodeType === 9) {
      throw new DOMException("cannot insert document", "HierarchyRequestError");
    }
    if (this.nodeType === 3 || this.nodeType === 8) {
      throw new DOMException("leaf cannot have children", "HierarchyRequestError");
    }
  }
  _adopt(child) {
    const doc = this.nodeType === 9 ? this : this.ownerDocument;
    if (doc && child.ownerDocument !== doc) {
      const walk = (n) => {
        n.ownerDocument = doc;
        n.childNodes.forEach(walk);
      };
      walk(child);
    }
  }
  appendChild(child) {
    this._assertCanInsert(child);
    if (child.nodeType === 11) {
      const moved = [...child.childNodes];
      for (const n of moved) this.appendChild(n);
      return child;
    }
    const prev = child.previousSibling;
    if (child.parentNode) child.parentNode.removeChild(child);
    this._adopt(child);
    child.parentNode = this;
    this.childNodes.push(child);
    notifyMutation(new MutationRecord("childList", this, {
      addedNodes: [child], previousSibling: prev,
    }));
    this._invalidate();
    return child;
  }
  insertBefore(child, ref) {
    if (!ref) return this.appendChild(child);
    const idx = this.childNodes.indexOf(ref);
    if (idx < 0) throw new DOMException("reference not a child", "NotFoundError");
    this._assertCanInsert(child);
    if (child === ref) return child;
    if (child.nodeType === 11) {
      for (const n of [...child.childNodes]) this.insertBefore(n, ref);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    const at = this.childNodes.indexOf(ref);
    this._adopt(child);
    child.parentNode = this;
    this.childNodes.splice(at, 0, child);
    notifyMutation(new MutationRecord("childList", this, {
      addedNodes: [child], nextSibling: ref,
    }));
    this._invalidate();
    return child;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx < 0) throw new DOMException("not a child", "NotFoundError");
    const prev = child.previousSibling;
    const next = child.nextSibling;
    this.childNodes.splice(idx, 1);
    child.parentNode = null;
    notifyMutation(new MutationRecord("childList", this, {
      removedNodes: [child], previousSibling: prev, nextSibling: next,
    }));
    this._invalidate();
    return child;
  }
  replaceChild(newChild, oldChild) {
    const idx = this.childNodes.indexOf(oldChild);
    if (idx < 0) throw new DOMException("not a child", "NotFoundError");
    if (newChild === oldChild) return oldChild;
    this.insertBefore(newChild, oldChild);
    this.removeChild(oldChild);
    return oldChild;
  }
  append(...items) {
    for (const item of items) {
      this.appendChild(typeof item === "string" ?
        this._makeText(item) : item);
    }
  }
  prepend(...items) {
    const ref = this.firstChild;
    for (const item of items) {
      this.insertBefore(typeof item === "string" ?
        this._makeText(item) : item, ref);
    }
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  before(...items) {
    if (!this.parentNode) return;
    for (const item of items) {
      this.parentNode.insertBefore(typeof item === "string" ?
        this._makeText(item) : item, this);
    }
  }
  after(...items) {
    if (!this.parentNode) return;
    const ref = this.nextSibling;
    for (const item of items) {
      this.parentNode.insertBefore(typeof item === "string" ?
        this._makeText(item) : item, ref);
    }
  }
  replaceWith(...items) {
    if (!this.parentNode) return;
    this.before(...items);
    this.remove();
  }
  _makeText(text) {
    const doc = this.nodeType === 9 ? this : this.ownerDocument;
    if (doc) return doc.createTextNode(text);
    return new Text(text, null);
  }
  _invalidate() {
    const doc = this.nodeType === 9 ? this : this.ownerDocument;
    if (doc) doc._version = (doc._version || 0) + 1;
  }
  get textContent() {
    if (this.nodeType === 3 || this.nodeType === 8) return this.data;
    let out = "";
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.data;
        else if (c.nodeType === 1 || c.nodeType === 11) walk(c);
      }
    };
    walk(this);
    return out;
  }
  set textContent(value) {
    const text = value === null || value === undefined ? "" : String(value);
    if (this.nodeType === 3 || this.nodeType === 8) {
      const old = this.data;
      this.data = text;
      notifyMutation(new MutationRecord("characterData", this, { oldValue: old }));
      this._invalidate();
      return;
    }
    while (this.firstChild) this.removeChild(this.firstChild);
    if (text) this.appendChild(this._makeText(text));
  }
  cloneNode(deep = false) {
    let copy;
    if (this.nodeType === 1) {
      copy = new Element(this.localName, this.ownerDocument);
      for (const [name, value] of this._attrs) copy.setAttribute(name, value);
      copy._value = this._value;
      copy.checked = this.checked;
    } else if (this.nodeType === 3) {
      copy = new Text(this.data, this.ownerDocument);
    } else if (this.nodeType === 8) {
      copy = new Comment(this.data, this.ownerDocument);
    } else if (this.nodeType === 11) {
      copy = new DocumentFragment(this.ownerDocument);
    } else if (this.nodeType === 10) {
      copy = new DocumentType(this.name, this.publicId, this.systemId);
    } else {
      throw new DOMException("cannot clone", "NotSupportedError");
    }
    if (deep) {
      for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
    }
    return copy;
  }
  compareDocumentPosition(other) {
    if (this === other) return 0;
    if (this.contains(other)) return 16 | 4;
    if (other.contains(this)) return 8 | 2;
    const rootA = this.getRootNode();
    const rootB = other.getRootNode();
    if (rootA !== rootB) return 1;
    const order = [];
    const walk = (n) => {
      order.push(n);
      n.childNodes.forEach(walk);
    };
    walk(rootA);
    return order.indexOf(this) < order.indexOf(other) ? 4 : 2;
  }
  normalize() {
    const walk = (node) => {
      let i = 0;
      while (i < node.childNodes.length) {
        const child = node.childNodes[i];
        if (child.nodeType === 3) {
          if (child.data === "") {
            node.removeChild(child);
            continue;
          }
          const next = node.childNodes[i + 1];
          if (next && next.nodeType === 3) {
            child.data += next.data;
            node.removeChild(next);
            continue;
          }
        } else {
          walk(child);
        }
        i++;
      }
    };
    walk(this);
  }
}
export class DOMException extends Error {
  constructor(message, name = "Error") {
    super(message);
    this.name = name;
  }
}
export class CharacterData extends Node {
  constructor(nodeType, nodeName, data, ownerDocument) {
    super(nodeType, nodeName, ownerDocument);
    this._data = String(data);
  }
  get data() {
    return this._data;
  }
  set data(value) {
    const old = this._data;
    this._data = String(value);
    notifyMutation(new MutationRecord("characterData", this, { oldValue: old }));
    this._invalidate();
  }
  get length() {
    return this._data.length;
  }
  get nodeValue() {
    return this._data;
  }
  set nodeValue(value) {
    this.data = value ?? "";
  }
  substringData(offset, count) {
    return this._data.slice(offset, offset + count);
  }
  appendData(text) {
    this.data += String(text);
  }
  insertData(offset, text) {
    this.data = this._data.slice(0, offset) + text + this._data.slice(offset);
  }
  deleteData(offset, count) {
    this.data = this._data.slice(0, offset) + this._data.slice(offset + count);
  }
  replaceData(offset, count, text) {
    this.data = this._data.slice(0, offset) + text +
      this._data.slice(offset + count);
  }
}
export class Text extends CharacterData {
  constructor(data = "", ownerDocument = null) {
    super(3, "#text", data, ownerDocument);
  }
  splitText(offset) {
    if (offset < 0 || offset > this.data.length) {
      throw new DOMException("offset out of range", "IndexSizeError");
    }
    const rest = new Text(this.data.slice(offset), this.ownerDocument);
    this.data = this.data.slice(0, offset);
    if (this.parentNode) this.parentNode.insertBefore(rest, this.nextSibling);
    return rest;
  }
  get wholeText() {
    let out = "";
    let node = this;
    while (node.previousSibling?.nodeType === 3) node = node.previousSibling;
    while (node && node.nodeType === 3) {
      out += node.data;
      node = node.nextSibling;
    }
    return out;
  }
}
export class Comment extends CharacterData {
  constructor(data = "", ownerDocument = null) {
    super(8, "#comment", data, ownerDocument);
  }
}
export class DocumentType extends Node {
  constructor(name, publicId = "", systemId = "") {
    super(10, name, null);
    this.name = name;
    this.publicId = publicId;
    this.systemId = systemId;
  }
}
export class DocumentFragment extends Node {
  constructor(ownerDocument = null) {
    super(11, "#document-fragment", ownerDocument);
  }
  querySelector(selector) {
    return qsOne(this, selector);
  }
  querySelectorAll(selector) {
    return qsAll(this, selector);
  }
  getElementById(id) {
    return qsAll(this, `#${escapeIdent(id)}`)[0] ?? null;
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get innerHTML() {
    if (!fragmentSerializer) throw new Error("html module not loaded");
    return this.childNodes.map((n) => fragmentSerializer(n)).join("");
  }
  set innerHTML(html) {
    if (!innerHTMLParser) throw new Error("html module not loaded");
    while (this.firstChild) this.removeChild(this.firstChild);
    for (const node of innerHTMLParser(String(html), this.ownerDocument, "div")) {
      this.appendChild(node);
    }
  }
}
const BOOLEAN_ATTRS = new Set(["checked", "disabled", "selected", "readonly",
  "required", "multiple", "hidden", "open", "controls", "autoplay", "loop",
  "muted", "autofocus", "novalidate", "formnovalidate", "ismap", "defer",
  "async", "reversed", "autoplay", "playsinline"]);
export class Element extends Node {
  constructor(localName, ownerDocument = null) {
    const name = String(localName).toLowerCase();
    super(1, name.toUpperCase(), ownerDocument);
    this.localName = name;
    this._attrs = new Map();
    this._value = undefined;
    this.checked = false;
    this._layoutBox = null;
    this._computedStyle = null;
    this._visited = false;
  }
  get tagName() {
    return this.localName.toUpperCase();
  }
  get attributes() {
    return [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
  }
  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    if (!/^[^\s\/>=\0"']+$/.test(key)) {
      throw new DOMException(`invalid attribute ${name}`, "InvalidCharacterError");
    }
    const old = this.getAttribute(key);
    this._attrs.set(key, String(value));
    if (key === "checked") this.checked = true;
    if (key === "value" && this._value === undefined) this._value = String(value);
    notifyMutation(new MutationRecord("attributes", this, {
      attributeName: key, oldValue: old,
    }));
    this._invalidate();
  }
  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    const old = this.getAttribute(key);
    if (old === null) return;
    this._attrs.delete(key);
    if (key === "checked") this.checked = false;
    notifyMutation(new MutationRecord("attributes", this, {
      attributeName: key, oldValue: old,
    }));
    this._invalidate();
  }
  toggleAttribute(name, force) {
    const has = this.hasAttribute(name);
    const want = force === undefined ? !has : Boolean(force);
    if (want && !has) this.setAttribute(name, "");
    if (!want && has) this.removeAttribute(name);
    return want;
  }
  getAttributeNames() {
    return [...this._attrs.keys()];
  }
  get id() {
    return this.getAttribute("id") || "";
  }
  set id(value) {
    this.setAttribute("id", value);
  }
  get className() {
    return this.getAttribute("class") || "";
  }
  set className(value) {
    this.setAttribute("class", value);
  }
  get classList() {
    return new DOMTokenList(this, "class");
  }
  get dataset() {
    const el = this;
    const toAttr = (prop) => "data-" +
      String(prop).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
    const toProp = (attr) => attr.slice(5)
      .replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    return new Proxy({}, {
      get(_, prop) {
        if (typeof prop !== "string") return undefined;
        const value = el.getAttribute(toAttr(prop));
        return value === null ? undefined : value;
      },
      set(_, prop, value) {
        el.setAttribute(toAttr(prop), String(value));
        return true;
      },
      deleteProperty(_, prop) {
        el.removeAttribute(toAttr(prop));
        return true;
      },
      has(_, prop) {
        return el.hasAttribute(toAttr(prop));
      },
      ownKeys() {
        return el.getAttributeNames()
          .filter((n) => n.startsWith("data-")).map(toProp);
      },
      getOwnPropertyDescriptor(_, prop) {
        const value = el.getAttribute(toAttr(prop));
        if (value === null) return undefined;
        return { enumerable: true, configurable: true, value };
      },
    });
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get childElementCount() {
    return this.children.length;
  }
  get previousElementSibling() {
    let n = this.previousSibling;
    while (n && n.nodeType !== 1) n = n.previousSibling;
    return n;
  }
  get nextElementSibling() {
    let n = this.nextSibling;
    while (n && n.nodeType !== 1) n = n.nextSibling;
    return n;
  }
  get hidden() {
    return this.hasAttribute("hidden");
  }
  set hidden(value) {
    this.toggleAttribute("hidden", Boolean(value));
  }
  get title() {
    return this.getAttribute("title") || "";
  }
  set title(value) {
    this.setAttribute("title", value);
  }
  get lang() {
    return this.getAttribute("lang") || "";
  }
  set lang(value) {
    this.setAttribute("lang", value);
  }
  get dir() {
    return this.getAttribute("dir") || "";
  }
  set dir(value) {
    this.setAttribute("dir", value);
  }
  get tabIndex() {
    const raw = this.getAttribute("tabindex");
    if (raw !== null) {
      const n = parseInt(raw, 10);
      return Number.isNaN(n) ? -1 : n;
    }
    return ["a", "button", "input", "select", "textarea"].includes(this.localName) &&
      !this.hasAttribute("disabled") ? 0 : -1;
  }
  set tabIndex(value) {
    this.setAttribute("tabindex", String(value));
  }
  get value() {
    if (this.localName === "textarea" && this._value === undefined) {
      return this.textContent;
    }
    if (this.localName === "select") {
      const selected = this.querySelectorAll("option")
        .filter((o) => o.selected || o.hasAttribute("selected"));
      const opt = selected[0] || this.querySelector("option");
      return opt ? (opt.getAttribute("value") ?? opt.textContent.trim()) : "";
    }
    if (this._value !== undefined) return this._value;
    const attr = this.getAttribute("value");
    if (attr !== null) return attr;
    if (this.localName === "input" &&
        (this.type === "checkbox" || this.type === "radio")) return "on";
    return "";
  }
  set value(v) {
    this._value = String(v);
    if (this.localName === "select") {
      for (const opt of this.querySelectorAll("option")) {
        opt.selected = (opt.getAttribute("value") ?? opt.textContent.trim()) ===
          this._value;
      }
    }
    this._invalidate();
  }
  get defaultValue() {
    if (this.localName === "textarea") return this.textContent;
    return this.getAttribute("value") ?? "";
  }
  get disabled() {
    return this.hasAttribute("disabled");
  }
  set disabled(value) {
    this.toggleAttribute("disabled", Boolean(value));
  }
  get readOnly() {
    return this.hasAttribute("readonly");
  }
  set readOnly(value) {
    this.toggleAttribute("readonly", Boolean(value));
  }
  get required() {
    return this.hasAttribute("required");
  }
  set required(value) {
    this.toggleAttribute("required", Boolean(value));
  }
  get selected() {
    return this._selected ?? this.hasAttribute("selected");
  }
  set selected(value) {
    this._selected = Boolean(value);
    this.toggleAttribute("selected", Boolean(value));
  }
  get href() {
    return this.getAttribute("href") || "";
  }
  set href(value) {
    this.setAttribute("href", value);
  }
  get src() {
    return this.getAttribute("src") || "";
  }
  set src(value) {
    this.setAttribute("src", value);
  }
  get type() {
    if (this.localName === "input") return (this.getAttribute("type") || "text").toLowerCase();
    if (this.localName === "button") return (this.getAttribute("type") || "submit").toLowerCase();
    return this.getAttribute("type") || "";
  }
  set type(value) {
    this.setAttribute("type", value);
  }
  get name() {
    return this.getAttribute("name") || "";
  }
  set name(value) {
    this.setAttribute("name", value);
  }
  get placeholder() {
    return this.getAttribute("placeholder") || "";
  }
  set placeholder(value) {
    this.setAttribute("placeholder", value);
  }
  get form() {
    const formId = this.getAttribute("form");
    if (formId && this.ownerDocument) {
      const byId = this.ownerDocument.getElementById(formId);
      if (byId?.localName === "form") return byId;
    }
    return this.closest("form");
  }
  get innerHTML() {
    if (!fragmentSerializer) throw new Error("html module not loaded");
    return this.childNodes.map((n) => fragmentSerializer(n)).join("");
  }
  set innerHTML(html) {
    if (!innerHTMLParser) throw new Error("html module not loaded");
    while (this.firstChild) this.removeChild(this.firstChild);
    for (const node of innerHTMLParser(String(html), this.ownerDocument,
      this.localName)) {
      this.appendChild(node);
    }
  }
  get outerHTML() {
    if (!fragmentSerializer) throw new Error("html module not loaded");
    return fragmentSerializer(this);
  }
  set outerHTML(html) {
    if (!this.parentNode) return;
    if (!innerHTMLParser) throw new Error("html module not loaded");
    const nodes = innerHTMLParser(String(html), this.ownerDocument, "div");
    for (const node of nodes) this.parentNode.insertBefore(node, this);
    this.remove();
  }
  insertAdjacentHTML(position, html) {
    if (!innerHTMLParser) throw new Error("html module not loaded");
    const nodes = innerHTMLParser(String(html), this.ownerDocument, this.localName);
    if (position === "beforebegin") this.before(...nodes);
    else if (position === "afterbegin") this.prepend(...nodes);
    else if (position === "beforeend") this.append(...nodes);
    else if (position === "afterend") this.after(...nodes);
    else throw new SyntaxError(`bad position ${position}`);
  }
  querySelector(selector) {
    return qsOne(this, selector);
  }
  querySelectorAll(selector) {
    return qsAll(this, selector);
  }
  getElementsByTagName(tag) {
    const name = String(tag).toLowerCase();
    return qsAll(this, "*").filter((el) => name === "*" || el.localName === name);
  }
  getElementsByClassName(names) {
    const wanted = String(names).split(/\s+/).filter(Boolean);
    return qsAll(this, "*").filter((el) =>
      wanted.every((c) => el.classList.contains(c)));
  }
  matches(selector) {
    return matchesSelector(this, selector, this);
  }
  closest(selector) {
    return closestImpl(this, selector);
  }
  focus() {
    const doc = this.ownerDocument;
    if (doc && doc.activeElement && doc.activeElement !== this) {
      doc.activeElement._pseudoState.delete("focus");
      doc.activeElement.dispatchEvent(new FocusEvent("blur",
        { relatedTarget: this }));
      doc.activeElement.dispatchEvent(new FocusEvent("focusout",
        { bubbles: true, relatedTarget: this }));
    }
    if (doc) doc.activeElement = this;
    this._pseudoState.add("focus");
    this.dispatchEvent(new FocusEvent("focus"));
    this.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  }
  blur() {
    const doc = this.ownerDocument;
    this._pseudoState.delete("focus");
    if (doc && doc.activeElement === this) doc.activeElement = doc.body;
    this.dispatchEvent(new FocusEvent("blur"));
    this.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  }
  click() {
    if (this.disabled) return;
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    const proceed = this.dispatchEvent(event);
    if (!proceed) return;
    if (this.ownerDocument?._activationBehavior) {
      this.ownerDocument._activationBehavior(this, event);
    }
  }
  checkValidity() {
    if (this.ownerDocument?._checkValidity) {
      return this.ownerDocument._checkValidity(this);
    }
    return true;
  }
  getBoundingClientRect() {
    const box = this._layoutBox;
    if (!box) return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0,
      width: 0, height: 0 };
    return { x: box.x, y: box.y, top: box.y, left: box.x,
      right: box.x + box.width, bottom: box.y + box.height,
      width: box.width, height: box.height };
  }
  get offsetWidth() {
    return this._layoutBox ? Math.round(this._layoutBox.width) : 0;
  }
  get offsetHeight() {
    return this._layoutBox ? Math.round(this._layoutBox.height) : 0;
  }
  get offsetLeft() {
    return this._layoutBox ? Math.round(this._layoutBox.x) : 0;
  }
  get offsetTop() {
    return this._layoutBox ? Math.round(this._layoutBox.y) : 0;
  }
  scrollIntoView() {
    this._scrolledIntoView = true;
  }
  setPseudoState(name, on = true) {
    if (on) this._pseudoState.add(name);
    else this._pseudoState.delete(name);
  }
}
export class Document extends Node {
  constructor() {
    super(9, "#document", null);
    this.ownerDocument = null;
    this._version = 0;
    this.activeElement = null;
    this.defaultView = null;
    this.URL = "about:blank";
    this.referrer = "";
    this.readyState = "complete";
    this.cookieJar = null;
    this._activationBehavior = null;
    this._checkValidity = null;
  }
  get documentElement() {
    return this.childNodes.find((n) => n.nodeType === 1) ?? null;
  }
  get head() {
    return this.documentElement?.children
      .find((el) => el.localName === "head") ?? null;
  }
  get body() {
    return this.documentElement?.children
      .find((el) => el.localName === "body") ?? null;
  }
  get doctype() {
    return this.childNodes.find((n) => n.nodeType === 10) ?? null;
  }
  get title() {
    const titleEl = this.querySelector("title");
    return titleEl ? titleEl.textContent.trim() : "";
  }
  set title(value) {
    let titleEl = this.querySelector("title");
    if (!titleEl) {
      titleEl = this.createElement("title");
      if (this.head) this.head.appendChild(titleEl);
    }
    titleEl.textContent = String(value);
  }
  createElement(tagName) {
    const name = String(tagName).toLowerCase();
    if (!/^[a-z][a-z0-9-]*$/.test(name)) {
      throw new DOMException(`invalid tag ${tagName}`, "InvalidCharacterError");
    }
    return new Element(name, this);
  }
  createTextNode(data) {
    return new Text(String(data), this);
  }
  createComment(data) {
    return new Comment(String(data), this);
  }
  createDocumentFragment() {
    return new DocumentFragment(this);
  }
  createEvent(type) {
    const map = { Event, MouseEvent, KeyboardEvent, CustomEvent, FocusEvent };
    const Ctor = map[type] || Event;
    const event = new Ctor("");
    event.type = "";
    event.initEvent = (t, bubbles, cancelable) => {
      event.type = t;
      event.bubbles = Boolean(bubbles);
      event.cancelable = Boolean(cancelable);
    };
    return event;
  }
  getElementById(id) {
    if (!id) return null;
    return qsAll(this, "*").find((el) => el.getAttribute("id") === id) ?? null;
  }
  querySelector(selector) {
    return qsOne(this, selector);
  }
  querySelectorAll(selector) {
    return qsAll(this, selector);
  }
  getElementsByTagName(tag) {
    const name = String(tag).toLowerCase();
    return qsAll(this, "*").filter((el) => name === "*" || el.localName === name);
  }
  getElementsByClassName(names) {
    const wanted = String(names).split(/\s+/).filter(Boolean);
    return qsAll(this, "*").filter((el) =>
      wanted.every((c) => el.classList.contains(c)));
  }
  adoptNode(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    const walk = (n) => {
      n.ownerDocument = this;
      n.childNodes.forEach(walk);
    };
    walk(node);
    return node;
  }
  importNode(node, deep = false) {
    const copy = node.cloneNode(deep);
    const walk = (n) => {
      n.ownerDocument = this;
      n.childNodes.forEach(walk);
    };
    walk(copy);
    return copy;
  }
  get cookie() {
    return this.cookieJar ? this.cookieJar.getCookieHeader(this.URL) : "";
  }
  set cookie(value) {
    if (this.cookieJar) this.cookieJar.setCookie(String(value), this.URL);
  }
  get forms() {
    return this.getElementsByTagName("form");
  }
  get links() {
    return qsAll(this, "a[href], area[href]");
  }
  get images() {
    return this.getElementsByTagName("img");
  }
  get scripts() {
    return this.getElementsByTagName("script");
  }
  get styleSheets() {
    return this._styleSheets || [];
  }
}
export function isBooleanAttribute(name) {
  return BOOLEAN_ATTRS.has(String(name).toLowerCase());
}
export function walkTree(root, visitor) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    const result = visitor(node);
    if (result === false) continue;
    for (let i = node.childNodes.length - 1; i >= 0; i--) {
      stack.push(node.childNodes[i]);
    }
  }
}
export function treeOrder(root) {
  const out = [];
  walkTree(root, (n) => out.push(n));
  return out;
}
