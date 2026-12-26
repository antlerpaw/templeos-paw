export const ParserState = Object.freeze({
  GROUND: "ground",
  ESCAPE: "escape",
  ESCAPE_INTERMEDIATE: "escapeIntermediate",
  CSI_ENTRY: "csiEntry",
  CSI_PARAM: "csiParam",
  CSI_INTERMEDIATE: "csiIntermediate",
  CSI_IGNORE: "csiIgnore",
  OSC_STRING: "oscString",
  DCS_ENTRY: "dcsEntry",
  DCS_PARAM: "dcsParam",
  DCS_INTERMEDIATE: "dcsIntermediate",
  DCS_PASSTHROUGH: "dcsPassthrough",
  DCS_IGNORE: "dcsIgnore",
  SOS_PM_APC_STRING: "sosPmApcString",
  CHARSET: "charset",
});
const ESC = 0x1b;
const BEL = 0x07;
const CAN = 0x18;
const SUB = 0x1a;
const DEL = 0x7f;
export function parseParams(raw) {
  if (raw === "" || raw === undefined || raw === null) return [];
  const parts = String(raw).split(";");
  const params = [];
  for (const part of parts) {
    if (part.includes(":")) {
      const subs = part.split(":").map((s) => (s === "" ? null : parseInt(s, 10)));
      params.push(subs);
    } else if (part === "") {
      params.push(null);
    } else {
      params.push(parseInt(part, 10));
    }
  }
  return params;
}
export function paramValue(params, index, fallback = 0) {
  if (!params || index >= params.length) return fallback;
  const value = params[index];
  if (value === null || value === undefined) return fallback;
  if (Array.isArray(value)) {
    return value[0] === null || value[0] === undefined ? fallback : value[0];
  }
  return value;
}
export function paramOrOne(params, index) {
  const value = paramValue(params, index, 1);
  return value === 0 ? 1 : value;
}
export function flattenParamList(params) {
  const out = [];
  for (const p of params ?? []) {
    if (Array.isArray(p)) out.push(...p);
    else out.push(p);
  }
  return out;
}
export class VtParser {
  constructor(handler = {}) {
    this.handler = handler;
    this.state = ParserState.GROUND;
    this.resetSequence();
    this.decoder = new TextDecoder("utf-8", { fatal: false });
    this.printBuffer = "";
    this.stringKind = null;
    this.stringBuffer = "";
    this.charsetTarget = null;
    this.maxStringLength = handler.maxStringLength ?? 1024 * 1024;
  }
  resetSequence() {
    this.paramsRaw = "";
    this.intermediates = "";
    this.privateMarker = "";
    this.dcsParamsRaw = "";
    this.dcsIntermediates = "";
    this.dcsPrivateMarker = "";
  }
  reset() {
    this.state = ParserState.GROUND;
    this.resetSequence();
    this.printBuffer = "";
    this.stringBuffer = "";
    this.stringKind = null;
    this.decoder = new TextDecoder("utf-8", { fatal: false });
  }
  setHandler(handler) {
    this.handler = handler ?? {};
  }
  flushPrint() {
    if (this.printBuffer.length > 0) {
      const text = this.printBuffer;
      this.printBuffer = "";
      this.handler.print?.(text);
    }
  }
  feed(input) {
    let text;
    if (typeof input === "string") text = input;
    else if (input instanceof Uint8Array) text = this.decoder.decode(input, { stream: true });
    else if (input instanceof ArrayBuffer) {
      text = this.decoder.decode(new Uint8Array(input), { stream: true });
    } else if (Array.isArray(input)) {
      text = this.decoder.decode(new Uint8Array(input), { stream: true });
    } else {
      text = String(input ?? "");
    }
    for (const ch of text) this.consume(ch);
    this.flushPrint();
    return this;
  }
  feedBytes(bytes) {
    return this.feed(bytes);
  }
  end() {
    const rest = this.decoder.decode();
    for (const ch of rest) this.consume(ch);
    this.flushPrint();
    return this;
  }
  consume(ch) {
    const code = ch.codePointAt(0);
    if (code === CAN || code === SUB) {
      this.flushPrint();
      this.state = ParserState.GROUND;
      this.resetSequence();
      this.stringBuffer = "";
      this.handler.execute?.(code);
      return;
    }
    switch (this.state) {
      case ParserState.GROUND:
        this.consumeGround(ch, code);
        break;
      case ParserState.ESCAPE:
        this.consumeEscape(ch, code);
        break;
      case ParserState.ESCAPE_INTERMEDIATE:
        this.consumeEscapeIntermediate(ch, code);
        break;
      case ParserState.CSI_ENTRY:
      case ParserState.CSI_PARAM:
      case ParserState.CSI_INTERMEDIATE:
      case ParserState.CSI_IGNORE:
        this.consumeCsi(ch, code);
        break;
      case ParserState.OSC_STRING:
        this.consumeOsc(ch, code);
        break;
      case ParserState.DCS_ENTRY:
      case ParserState.DCS_PARAM:
      case ParserState.DCS_INTERMEDIATE:
      case ParserState.DCS_PASSTHROUGH:
      case ParserState.DCS_IGNORE:
        this.consumeDcs(ch, code);
        break;
      case ParserState.SOS_PM_APC_STRING:
        this.consumeString(ch, code);
        break;
      case ParserState.CHARSET:
        this.consumeCharset(ch, code);
        break;
      default:
        this.state = ParserState.GROUND;
        this.consumeGround(ch, code);
        break;
    }
  }
  consumeGround(ch, code) {
    if (code === ESC) {
      this.flushPrint();
      this.state = ParserState.ESCAPE;
      this.resetSequence();
      return;
    }
    if (code < 0x20 || code === DEL) {
      this.flushPrint();
      if (code !== DEL) this.handler.execute?.(code);
      return;
    }
    if (code >= 0x80 && code <= 0x9f) {
      this.flushPrint();
      this.consumeC1(code);
      return;
    }
    this.printBuffer += ch;
    if (this.printBuffer.length >= 4096) this.flushPrint();
  }
  consumeC1(code) {
    switch (code) {
      case 0x84:
        this.handler.escDispatch?.("", "D");
        break;
      case 0x85:
        this.handler.escDispatch?.("", "E");
        break;
      case 0x88:
        this.handler.escDispatch?.("", "H");
        break;
      case 0x8d:
        this.handler.escDispatch?.("", "M");
        break;
      case 0x8e:
        this.handler.escDispatch?.("", "N");
        break;
      case 0x8f:
        this.handler.escDispatch?.("", "O");
        break;
      case 0x90:
        this.beginDcs();
        break;
      case 0x98:
        this.beginString("sos");
        break;
      case 0x9b:
        this.beginCsi();
        break;
      case 0x9c:
        break;
      case 0x9d:
        this.beginOsc();
        break;
      case 0x9e:
        this.beginString("pm");
        break;
      case 0x9f:
        this.beginString("apc");
        break;
      default:
        this.handler.execute?.(code);
        break;
    }
  }
  beginCsi() {
    this.resetSequence();
    this.state = ParserState.CSI_ENTRY;
  }
  beginOsc() {
    this.stringBuffer = "";
    this.stringKind = "osc";
    this.state = ParserState.OSC_STRING;
  }
  beginDcs() {
    this.resetSequence();
    this.stringBuffer = "";
    this.stringKind = "dcs";
    this.state = ParserState.DCS_ENTRY;
  }
  beginString(kind) {
    this.stringBuffer = "";
    this.stringKind = kind;
    this.state = ParserState.SOS_PM_APC_STRING;
  }
  consumeEscape(ch, code) {
    if (code >= 0x20 && code <= 0x2f) {
      if (ch === "(" || ch === ")" || ch === "*" || ch === "+" || ch === "-" || ch === "." || ch === "/") {
        this.charsetTarget = ch;
        this.state = ParserState.CHARSET;
        return;
      }
      this.intermediates += ch;
      this.state = ParserState.ESCAPE_INTERMEDIATE;
      return;
    }
    if (code === ESC) {
      this.resetSequence();
      return;
    }
    if (code < 0x20) {
      this.handler.execute?.(code);
      return;
    }
    this.state = ParserState.GROUND;
    switch (ch) {
      case "[":
        this.beginCsi();
        return;
      case "]":
        this.beginOsc();
        return;
      case "P":
        this.beginDcs();
        return;
      case "X":
        this.beginString("sos");
        return;
      case "^":
        this.beginString("pm");
        return;
      case "_":
        this.beginString("apc");
        return;
      default:
        if (code >= 0x30 && code <= 0x7e) {
          this.handler.escDispatch?.("", ch);
        }
        return;
    }
  }
  consumeEscapeIntermediate(ch, code) {
    if (code >= 0x20 && code <= 0x2f) {
      this.intermediates += ch;
      return;
    }
    if (code < 0x20) {
      this.handler.execute?.(code);
      return;
    }
    if (code >= 0x30 && code <= 0x7e) {
      const intermediates = this.intermediates;
      this.state = ParserState.GROUND;
      this.resetSequence();
      this.handler.escDispatch?.(intermediates, ch);
      return;
    }
    this.state = ParserState.GROUND;
  }
  consumeCharset(ch, code) {
    const target = this.charsetTarget;
    this.charsetTarget = null;
    this.state = ParserState.GROUND;
    if (code >= 0x20 && code <= 0x7e) {
      this.handler.charsetDesignate?.(target, ch);
    }
  }
  consumeCsi(ch, code) {
    if (code === ESC) {
      this.state = ParserState.ESCAPE;
      this.resetSequence();
      return;
    }
    if (code < 0x20) {
      this.handler.execute?.(code);
      return;
    }
    if (this.state === ParserState.CSI_IGNORE) {
      if (code >= 0x40 && code <= 0x7e) {
        this.state = ParserState.GROUND;
        this.resetSequence();
      }
      return;
    }
    if (code >= 0x3c && code <= 0x3f) {
      if (this.state === ParserState.CSI_ENTRY && this.privateMarker === "") {
        this.privateMarker = ch;
        this.state = ParserState.CSI_PARAM;
        return;
      }
      this.state = ParserState.CSI_IGNORE;
      return;
    }
    if ((code >= 0x30 && code <= 0x39) || ch === ";" || ch === ":") {
      if (this.state === ParserState.CSI_INTERMEDIATE) {
        this.state = ParserState.CSI_IGNORE;
        return;
      }
      this.paramsRaw += ch;
      this.state = ParserState.CSI_PARAM;
      return;
    }
    if (code >= 0x20 && code <= 0x2f) {
      this.intermediates += ch;
      this.state = ParserState.CSI_INTERMEDIATE;
      return;
    }
    if (code >= 0x40 && code <= 0x7e) {
      const params = parseParams(this.paramsRaw);
      const intermediates = this.intermediates;
      const privateMarker = this.privateMarker;
      const raw = this.paramsRaw;
      this.state = ParserState.GROUND;
      this.resetSequence();
      this.handler.csiDispatch?.(params, intermediates, ch, privateMarker, raw);
      return;
    }
    if (code === DEL) return;
    this.state = ParserState.CSI_IGNORE;
  }
  consumeOsc(ch, code) {
    if (code === BEL) {
      this.finishOsc();
      return;
    }
    if (code === ESC) {
      this.state = ParserState.ESCAPE;
      this.pendingStringFinish = "osc";
      return;
    }
    if (code === 0x9c) {
      this.finishOsc();
      return;
    }
    if (code < 0x20) return;
    if (this.stringBuffer.length < this.maxStringLength) {
      this.stringBuffer += ch;
    }
  }
  finishOsc() {
    const payload = this.stringBuffer;
    this.stringBuffer = "";
    this.stringKind = null;
    this.state = ParserState.GROUND;
    this.handler.oscDispatch?.(payload);
  }
  consumeString(ch, code) {
    if (code === ESC) {
      this.state = ParserState.ESCAPE;
      this.pendingStringFinish = this.stringKind;
      return;
    }
    if (code === 0x9c) {
      this.finishString();
      return;
    }
    if (code === BEL && this.stringKind === "apc") {
      this.finishString();
      return;
    }
    if (this.stringBuffer.length < this.maxStringLength) {
      this.stringBuffer += ch;
    }
  }
  finishString() {
    const payload = this.stringBuffer;
    const kind = this.stringKind;
    this.stringBuffer = "";
    this.stringKind = null;
    this.state = ParserState.GROUND;
    if (kind === "apc") this.handler.apcDispatch?.(payload);
    else if (kind === "pm") this.handler.pmDispatch?.(payload);
    else if (kind === "sos") this.handler.sosDispatch?.(payload);
  }
  consumeDcs(ch, code) {
    if (this.state === ParserState.DCS_PASSTHROUGH || this.state === ParserState.DCS_IGNORE) {
      if (code === ESC) {
        this.state = ParserState.ESCAPE;
        this.pendingStringFinish = "dcs";
        return;
      }
      if (code === 0x9c) {
        this.finishDcs();
        return;
      }
      if (this.state === ParserState.DCS_PASSTHROUGH) {
        if (this.stringBuffer.length < this.maxStringLength) {
          this.stringBuffer += ch;
        }
      }
      return;
    }
    if (code === ESC) {
      this.state = ParserState.ESCAPE;
      this.resetSequence();
      return;
    }
    if (code < 0x20) return;
    if (code >= 0x3c && code <= 0x3f) {
      if (this.state === ParserState.DCS_ENTRY && this.dcsPrivateMarker === "") {
        this.dcsPrivateMarker = ch;
        this.state = ParserState.DCS_PARAM;
        return;
      }
      this.state = ParserState.DCS_IGNORE;
      return;
    }
    if ((code >= 0x30 && code <= 0x39) || ch === ";" || ch === ":") {
      if (this.state === ParserState.DCS_INTERMEDIATE) {
        this.state = ParserState.DCS_IGNORE;
        return;
      }
      this.dcsParamsRaw += ch;
      this.state = ParserState.DCS_PARAM;
      return;
    }
    if (code >= 0x20 && code <= 0x2f) {
      this.dcsIntermediates += ch;
      this.state = ParserState.DCS_INTERMEDIATE;
      return;
    }
    if (code >= 0x40 && code <= 0x7e) {
      this.dcsFinal = ch;
      this.stringBuffer = "";
      this.state = ParserState.DCS_PASSTHROUGH;
      return;
    }
    this.state = ParserState.DCS_IGNORE;
  }
  finishDcs() {
    const params = parseParams(this.dcsParamsRaw);
    const intermediates = this.dcsIntermediates;
    const privateMarker = this.dcsPrivateMarker;
    const final = this.dcsFinal ?? "";
    const payload = this.stringBuffer;
    this.stringBuffer = "";
    this.stringKind = null;
    this.state = ParserState.GROUND;
    this.resetSequence();
    this.dcsFinal = null;
    if (this.state !== ParserState.DCS_IGNORE) {
      this.handler.dcsDispatch?.(params, intermediates, final, payload, privateMarker);
    }
  }
}
const originalConsumeEscape = VtParser.prototype.consumeEscape;
VtParser.prototype.consumeEscape = function consumeEscapeWithStringTerminator(ch, code) {
  if (this.pendingStringFinish) {
    const kind = this.pendingStringFinish;
    this.pendingStringFinish = null;
    if (ch === "\\") {
      if (kind === "osc") this.finishOsc();
      else if (kind === "dcs") this.finishDcs();
      else this.finishString();
      return;
    }
    if (kind === "osc") this.finishOsc();
    else if (kind === "dcs") this.finishDcs();
    else this.finishString();
    this.state = ParserState.ESCAPE;
    this.resetSequence();
  }
  return originalConsumeEscape.call(this, ch, code);
};
export function createParser(handler) {
  return new VtParser(handler);
}
export function stripAnsi(text) {
  let out = "";
  const parser = new VtParser({
    print: (t) => {
      out += t;
    },
    execute: (code) => {
      if (code === 0x0a || code === 0x09 || code === 0x0d) out += String.fromCharCode(code);
    },
  });
  parser.feed(String(text ?? ""));
  return out;
}
export function collectSequences(text) {
  const events = [];
  const parser = new VtParser({
    print: (t) => events.push({ type: "print", text: t }),
    execute: (code) => events.push({ type: "execute", code }),
    escDispatch: (intermediates, final) => events.push({ type: "esc", intermediates, final }),
    csiDispatch: (params, intermediates, final, privateMarker) =>
      events.push({ type: "csi", params, intermediates, final, privateMarker }),
    oscDispatch: (payload) => events.push({ type: "osc", payload }),
    dcsDispatch: (params, intermediates, final, payload, privateMarker) =>
      events.push({ type: "dcs", params, intermediates, final, payload, privateMarker }),
    apcDispatch: (payload) => events.push({ type: "apc", payload }),
    charsetDesignate: (target, charset) => events.push({ type: "charset", target, charset }),
  });
  parser.feed(String(text ?? ""));
  return events;
}
