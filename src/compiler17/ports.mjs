// Ports: string ports, bytevector ports, a null sink and virtual-file
// ports backed by the interpreter's in-memory file system. Input ports
// support read-char / peek-char / read-line / read (datum) with pushback.
import {
  Port, SchemeString, charOf, EOF_OBJ, SchemeError, writeDatum, Bytevector,
} from "./values.mjs";
import { Reader } from "./reader.mjs";
export class StringInputPort extends Port {
  constructor(text, name = "string-input") {
    super("input", name);
    this.text = text;
    this.pos = 0;
    this.pushback = [];
  }
  remaining() {
    return this.text.slice(this.pos);
  }
  atEof() {
    return this.pushback.length === 0 && this.pos >= this.text.length;
  }
  readChar() {
    if (!this.open) throw new SchemeError("read-char: port is closed", [this]);
    if (this.pushback.length > 0) return this.pushback.pop();
    if (this.pos >= this.text.length) return EOF_OBJ;
    const ch = String.fromCodePoint(this.text.codePointAt(this.pos));
    this.pos += ch.length;
    return charOf(ch);
  }
  peekChar() {
    const ch = this.readChar();
    if (ch !== EOF_OBJ) {
      this.pushback.push(ch);
    }
    return ch;
  }
  unreadChar(ch) {
    this.pushback.push(ch);
  }
  readLine() {
    if (!this.open) throw new SchemeError("read-line: port is closed", [this]);
    if (this.atEof()) return EOF_OBJ;
    let out = "";
    for (;;) {
      const ch = this.readChar();
      if (ch === EOF_OBJ) break;
      if (ch.ch === "\n") break;
      if (ch.ch === "\r") {
        const next = this.peekChar();
        if (next !== EOF_OBJ && next.ch === "\n") this.readChar();
        break;
      }
      out += ch.ch;
    }
    return new SchemeString(out);
  }
  readDatum() {
    if (!this.open) throw new SchemeError("read: port is closed", [this]);
    let prefix = "";
    while (this.pushback.length > 0) {
      prefix += this.pushback.pop().ch;
    }
    const source = prefix + this.remaining();
    const reader = new Reader(source);
    const datum = reader.readDatum();
    const consumed = reader.pos - prefix.length;
    this.pos += Math.max(0, consumed);
    return datum;
  }
  readAllText() {
    let out = "";
    while (this.pushback.length > 0) {
      out += this.pushback.pop().ch;
    }
    out += this.remaining();
    this.pos = this.text.length;
    return out;
  }
}
export class StringOutputPort extends Port {
  constructor(name = "string-output") {
    super("output", name);
    this.chunks = [];
  }
  writeString(text) {
    if (!this.open) throw new SchemeError("write: port is closed", [this]);
    this.chunks.push(text);
  }
  writeChar(ch) {
    this.writeString(ch);
  }
  getString() {
    return this.chunks.join("");
  }
  flush() {}
}
export class NullOutputPort extends Port {
  constructor() {
    super("output", "null");
    this.count = 0;
  }
  writeString(text) {
    this.count += text.length;
  }
  writeChar() {
    this.count++;
  }
  flush() {}
}
export class BytevectorInputPort extends Port {
  constructor(bytes) {
    super("input", "bytevector-input");
    this.bytes = bytes instanceof Bytevector ? bytes.bytes : Uint8Array.from(bytes);
    this.pos = 0;
    this.pushback = [];
  }
  readU8() {
    if (this.pushback.length > 0) return this.pushback.pop();
    if (this.pos >= this.bytes.length) return EOF_OBJ;
    return this.bytes[this.pos++];
  }
  peekU8() {
    const b = this.readU8();
    if (b !== EOF_OBJ) this.pushback.push(b);
    return b;
  }
  readBytevector(n) {
    const out = [];
    while (out.length < n) {
      const b = this.readU8();
      if (b === EOF_OBJ) break;
      out.push(b);
    }
    return out.length === 0 ? EOF_OBJ : new Bytevector(out);
  }
  readChar() {
    const b = this.readU8();
    return b === EOF_OBJ ? EOF_OBJ : charOf(String.fromCharCode(b));
  }
  peekChar() {
    const b = this.peekU8();
    return b === EOF_OBJ ? EOF_OBJ : charOf(String.fromCharCode(b));
  }
}
export class BytevectorOutputPort extends Port {
  constructor() {
    super("output", "bytevector-output");
    this.bytes = [];
  }
  writeU8(b) {
    this.bytes.push(b & 0xff);
  }
  writeBytevector(bv, start = 0, end = bv.bytes.length) {
    for (let i = start; i < end; i++) {
      this.bytes.push(bv.bytes[i]);
    }
  }
  writeString(text) {
    for (const byte of new TextEncoder().encode(text)) {
      this.bytes.push(byte);
    }
  }
  writeChar(ch) {
    this.writeString(ch);
  }
  getBytevector() {
    return new Bytevector(this.bytes);
  }
  flush() {}
}
export class VirtualFileInputPort extends StringInputPort {
  constructor(fs, path) {
    if (!fs.has(path)) {
      const err = new SchemeError(`open-input-file: no such file: ${path}`, []);
      err.kind = "file";
      throw err;
    }
    super(fs.get(path), path);
    this.path = path;
  }
}
export class VirtualFileOutputPort extends StringOutputPort {
  constructor(fs, path) {
    super(path);
    this.fs = fs;
    this.path = path;
  }
  flush() {
    this.fs.set(this.path, this.getString());
  }
  close() {
    this.flush();
    super.close();
  }
}
export function isInputPort(v) {
  return v instanceof Port && v.kind === "input";
}
export function isOutputPort(v) {
  return v instanceof Port && v.kind === "output";
}
export function isTextualPort(v) {
  return v instanceof StringInputPort || v instanceof StringOutputPort ||
    v instanceof NullOutputPort;
}
export function isBinaryPort(v) {
  return v instanceof BytevectorInputPort || v instanceof BytevectorOutputPort;
}
export function writeToPort(port, text) {
  if (!isOutputPort(port)) {
    throw new SchemeError("not an output port", [port]);
  }
  port.writeString(text);
}
export function displayValue(port, value) {
  writeToPort(port, writeDatum(value, { display: true }));
}
export function writeValue(port, value, shared = false) {
  writeToPort(port, writeDatum(value, { shared }));
}
export function portReady(port) {
  if (port instanceof StringInputPort) return !port.atEof();
  if (port instanceof BytevectorInputPort) return port.pos < port.bytes.length;
  return true;
}
