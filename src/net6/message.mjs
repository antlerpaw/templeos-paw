import { SipParseError, SipError } from "./errors.mjs";
import { parseSipUri } from "./uri.mjs";
import {
  Headers, canonicalHeaderName, parseNameAddr, parseViaList, parseCSeq,
  parseMaxForwards, parseAllow, NameAddr, Via, CSeq,
} from "./headers.mjs";
export const METHODS = [
  "INVITE", "ACK", "BYE", "CANCEL", "REGISTER", "OPTIONS",
  "SUBSCRIBE", "NOTIFY", "REFER", "MESSAGE", "INFO", "PRACK", "UPDATE", "PUBLISH",
];
export const STATUS_REASONS = {
  100: "Trying", 180: "Ringing", 181: "Call Is Being Forwarded",
  182: "Queued", 183: "Session Progress", 199: "Early Dialog Terminated",
  200: "OK", 202: "Accepted", 204: "No Notification",
  300: "Multiple Choices", 301: "Moved Permanently", 302: "Moved Temporarily",
  305: "Use Proxy", 380: "Alternative Service",
  400: "Bad Request", 401: "Unauthorized", 402: "Payment Required",
  403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed",
  406: "Not Acceptable", 407: "Proxy Authentication Required",
  408: "Request Timeout", 409: "Conflict", 410: "Gone",
  411: "Length Required", 413: "Request Entity Too Large",
  414: "Request-URI Too Long", 415: "Unsupported Media Type",
  416: "Unsupported URI Scheme", 417: "Unknown Resource-Priority",
  420: "Bad Extension", 421: "Extension Required",
  422: "Session Interval Too Small", 423: "Interval Too Brief",
  424: "Bad Location Information", 428: "Use Identity Header",
  429: "Provide Referrer Identity", 430: "Flow Failed",
  433: "Anonymity Disallowed", 436: "Bad Identity-Info",
  437: "Unsupported Certificate", 438: "Invalid Identity Header",
  439: "First Hop Lacks Outbound Support", 440: "Max-Breadth Exceeded",
  469: "Bad Info Package", 470: "Consent Needed",
  480: "Temporarily Unavailable", 481: "Call/Transaction Does Not Exist",
  482: "Loop Detected", 483: "Too Many Hops", 484: "Address Incomplete",
  485: "Ambiguous", 486: "Busy Here", 487: "Request Terminated",
  488: "Not Acceptable Here", 489: "Bad Event", 491: "Request Pending",
  493: "Undecipherable", 494: "Security Agreement Required",
  500: "Server Internal Error", 501: "Not Implemented",
  502: "Bad Gateway", 503: "Service Unavailable",
  504: "Server Time-out", 505: "Version Not Supported",
  513: "Message Too Large", 580: "Precondition Failure",
  600: "Busy Everywhere", 603: "Decline", 604: "Does Not Exist Anywhere",
  606: "Not Acceptable",
};
export function reasonFor(status) {
  return STATUS_REASONS[status] || "Unknown";
}
export function statusClass(status) {
  if (status < 100 || status > 699) throw new SipError(`invalid status ${status}`);
  return Math.floor(status / 100);
}
export function isProvisional(status) {
  return status >= 100 && status < 200;
}
export function isSuccess(status) {
  return status >= 200 && status < 300;
}
export function isRedirect(status) {
  return status >= 300 && status < 400;
}
export function isClientError(status) {
  return status >= 400 && status < 500;
}
export function isServerError(status) {
  return status >= 500 && status < 600;
}
export function isGlobalFailure(status) {
  return status >= 600 && status < 700;
}
export function isFinal(status) {
  return status >= 200;
}
export class SipMessage {
  constructor() {
    this.headers = new Headers();
    this.body = "";
  }
  get isRequest() {
    return false;
  }
  get isResponse() {
    return false;
  }
  get callId() {
    return this.headers.get("Call-ID");
  }
  get from() {
    const v = this.headers.get("From");
    return v ? parseNameAddr(v) : null;
  }
  get to() {
    const v = this.headers.get("To");
    return v ? parseNameAddr(v) : null;
  }
  get cseq() {
    const v = this.headers.get("CSeq");
    return v ? parseCSeq(v) : null;
  }
  get vias() {
    return parseViaList(this.headers);
  }
  get topVia() {
    const vias = this.vias;
    return vias.length ? vias[0] : null;
  }
  get contact() {
    const v = this.headers.get("Contact");
    if (!v || v.trim() === "*") return null;
    return parseNameAddr(v.split(",")[0].trim());
  }
  get contentType() {
    return this.headers.get("Content-Type");
  }
  get contentLength() {
    const v = this.headers.get("Content-Length");
    return v === null ? null : Number(v);
  }
  get maxForwards() {
    const v = this.headers.get("Max-Forwards");
    return v === null ? null : parseMaxForwards(v);
  }
  get allow() {
    return parseAllow(this.headers.get("Allow") || "");
  }
  get expires() {
    const v = this.headers.get("Expires");
    return v === null ? null : Number(v);
  }
  header(name) {
    return this.headers.get(name);
  }
  setHeader(name, value) {
    this.headers.set(name, value);
    return this;
  }
  addHeader(name, value) {
    this.headers.add(name, value);
    return this;
  }
  validate() {
    const problems = [];
    if (!this.callId) problems.push("missing Call-ID");
    if (!this.headers.get("From")) problems.push("missing From");
    if (!this.headers.get("To")) problems.push("missing To");
    if (!this.headers.get("CSeq")) problems.push("missing CSeq");
    if (this.vias.length === 0) problems.push("missing Via");
    else if (!this.topVia.branch) problems.push("top Via missing branch");
    try {
      const from = this.from;
      if (from && !from.tag && this.isRequest) problems.push("From missing tag");
    } catch (e) {
      problems.push(`bad From: ${e.message}`);
    }
    try {
      if (this.headers.get("CSeq")) parseCSeq(this.headers.get("CSeq"));
    } catch (e) {
      problems.push(`bad CSeq: ${e.message}`);
    }
    if (this.isRequest) {
      if (this.maxForwards === null) problems.push("missing Max-Forwards");
      if (this.method === "INVITE" && !this.headers.get("Contact")) {
        problems.push("INVITE missing Contact");
      }
    }
    return problems;
  }
  assertValid() {
    const problems = this.validate();
    if (problems.length) throw new SipParseError(problems.join("; "));
    return this;
  }
  serialize() {
    throw new Error("abstract");
  }
  toString() {
    return this.serialize();
  }
  clone() {
    throw new Error("abstract");
  }
}
function serializeWithBody(startLine, headers, body) {
  const copy = headers.clone();
  const bodyStr = body || "";
  const byteLen = new TextEncoder().encode(bodyStr).length;
  copy.set("Content-Length", String(byteLen));
  const lines = [startLine];
  for (const [name, value] of copy.entries()) lines.push(`${name}: ${value}`);
  lines.push("");
  lines.push(bodyStr);
  return lines.join("\r\n");
}
export class SipRequest extends SipMessage {
  constructor(method, uri, headers = new Headers(), body = "") {
    super();
    this.method = String(method).toUpperCase();
    if (!/^[A-Z][A-Z0-9_-]*$/.test(this.method)) {
      throw new SipParseError(`invalid method: ${method}`);
    }
    this.uri = typeof uri === "string" ? parseSipUri(uri) : uri;
    this.headers = headers instanceof Headers ? headers : new Headers(headers);
    this.body = body || "";
    this.version = "SIP/2.0";
  }
  get isRequest() {
    return true;
  }
  get requestUri() {
    return this.uri;
  }
  serialize() {
    return serializeWithBody(`${this.method} ${this.uri.toString()} SIP/2.0`, this.headers, this.body);
  }
  clone() {
    const copy = new SipRequest(this.method, this.uri.clone(), this.headers.clone(), this.body);
    return copy;
  }
  createResponse(status, reason = null, extraHeaders = {}) {
    const response = new SipResponse(status, reason || reasonFor(status));
    for (const via of this.headers.getAll("Via")) response.headers.add("Via", via);
    const from = this.headers.get("From");
    if (from) response.headers.set("From", from);
    let to = this.headers.get("To");
    if (to) response.headers.set("To", to);
    if (this.callId) response.headers.set("Call-ID", this.callId);
    const cseq = this.headers.get("CSeq");
    if (cseq) response.headers.set("CSeq", cseq);
    for (const [name, value] of Object.entries(extraHeaders)) {
      response.headers.set(name, value);
    }
    return response;
  }
  createAckFor2xx(contactUri, cseqSeq = null) {
    const ack = new SipRequest("ACK", contactUri || this.uri.clone());
    const via = this.headers.get("Via");
    if (via) ack.headers.add("Via", via);
    ack.headers.set("Max-Forwards", "70");
    if (this.headers.get("From")) ack.headers.set("From", this.headers.get("From"));
    if (this.headers.get("To")) ack.headers.set("To", this.headers.get("To"));
    if (this.callId) ack.headers.set("Call-ID", this.callId);
    const seq = cseqSeq !== null ? cseqSeq : this.cseq ? this.cseq.seq : 1;
    ack.headers.set("CSeq", `${seq} ACK`);
    return ack;
  }
  createCancel() {
    if (this.method !== "INVITE") throw new SipError("CANCEL only for INVITE");
    const cancel = new SipRequest("CANCEL", this.uri.clone());
    const via = this.headers.get("Via");
    if (via) cancel.headers.add("Via", via);
    cancel.headers.set("Max-Forwards", "70");
    if (this.headers.get("From")) cancel.headers.set("From", this.headers.get("From"));
    if (this.headers.get("To")) cancel.headers.set("To", this.headers.get("To"));
    if (this.callId) cancel.headers.set("Call-ID", this.callId);
    const seq = this.cseq ? this.cseq.seq : 1;
    cancel.headers.set("CSeq", `${seq} CANCEL`);
    const route = this.headers.getAll("Route");
    for (const r of route) cancel.headers.add("Route", r);
    return cancel;
  }
}
export class SipResponse extends SipMessage {
  constructor(status, reason = null, headers = new Headers(), body = "") {
    super();
    this.status = Number(status);
    if (!Number.isInteger(this.status) || this.status < 100 || this.status > 699) {
      throw new SipParseError(`invalid status code: ${status}`);
    }
    this.reason = reason || reasonFor(this.status);
    this.headers = headers instanceof Headers ? headers : new Headers(headers);
    this.body = body || "";
    this.version = "SIP/2.0";
  }
  get isResponse() {
    return true;
  }
  get statusCode() {
    return this.status;
  }
  serialize() {
    return serializeWithBody(`SIP/2.0 ${this.status} ${this.reason}`, this.headers, this.body);
  }
  clone() {
    return new SipResponse(this.status, this.reason, this.headers.clone(), this.body);
  }
  withToTag(tag) {
    const to = this.to;
    if (!to) return this;
    if (!to.tag) this.headers.set("To", to.withTag(tag).toString());
    return this;
  }
}
export function parseSipMessage(raw) {
  if (typeof raw !== "string") throw new SipParseError("message must be string");
  let text = raw;
  if (text.startsWith("\r\n")) text = text.slice(2);
  else if (text.startsWith("\n")) text = text.slice(1);
  const sepCrlf = text.indexOf("\r\n\r\n");
  const sepLf = text.indexOf("\n\n");
  let headPart;
  let bodyPart = "";
  if (sepCrlf >= 0 && (sepLf < 0 || sepCrlf <= sepLf)) {
    headPart = text.slice(0, sepCrlf);
    bodyPart = text.slice(sepCrlf + 4);
  } else if (sepLf >= 0) {
    headPart = text.slice(0, sepLf);
    bodyPart = text.slice(sepLf + 2);
  } else {
    headPart = text;
    bodyPart = "";
  }
  const rawLines = headPart.split(/\r\n|\n/);
  const lines = [];
  for (const line of rawLines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && lines.length > 0) {
      lines[lines.length - 1] += " " + line.trim();
    } else {
      lines.push(line);
    }
  }
  if (lines.length === 0 || !lines[0].trim()) throw new SipParseError("empty SIP message");
  const startLine = lines[0].trim();
  const headers = new Headers();
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const colon = line.indexOf(":");
    if (colon < 0) throw new SipParseError(`malformed header line: ${line}`, i + 1);
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (!name) throw new SipParseError(`empty header name on line ${i + 1}`, i + 1);
    headers.add(canonicalHeaderName(name), value);
  }
  const contentLengthRaw = headers.get("Content-Length");
  let body = bodyPart;
  if (contentLengthRaw !== null) {
    const cl = Number(contentLengthRaw);
    if (!Number.isInteger(cl) || cl < 0) {
      throw new SipParseError(`invalid Content-Length: ${contentLengthRaw}`);
    }
    const bytes = new TextEncoder().encode(bodyPart);
    if (bytes.length < cl) {
      throw new SipParseError(`body shorter than Content-Length ${cl}: got ${bytes.length}`);
    }
    body = new TextDecoder().decode(bytes.slice(0, cl));
  }
  if (startLine.startsWith("SIP/2.0")) {
    const match = startLine.match(/^SIP\/2\.0\s+(\d{3})(?:\s+(.*))?$/);
    if (!match) throw new SipParseError(`malformed status line: ${startLine}`);
    const status = Number(match[1]);
    const reason = (match[2] || reasonFor(status)).trim();
    return new SipResponse(status, reason, headers, body);
  }
  const match = startLine.match(/^([A-Za-z][A-Za-z0-9_-]*)\s+(\S+)\s+SIP\/2\.0$/);
  if (!match) throw new SipParseError(`malformed request line: ${startLine}`);
  const method = match[1].toUpperCase();
  const uri = parseSipUri(match[2]);
  return new SipRequest(method, uri, headers, body);
}
export function tryParseSipMessage(raw) {
  try {
    return { message: parseSipMessage(raw), error: null };
  } catch (error) {
    return { message: null, error };
  }
}
export class RequestBuilder {
  constructor(method, uri) {
    this.method = String(method).toUpperCase();
    this.uri = typeof uri === "string" ? parseSipUri(uri) : uri;
    this.headers = new Headers();
    this.body = "";
  }
  via(via) {
    this.headers.add("Via", via instanceof Via ? via.toString() : String(via));
    return this;
  }
  from(addr) {
    this.headers.set("From", addr instanceof NameAddr ? addr.toString() : String(addr));
    return this;
  }
  to(addr) {
    this.headers.set("To", addr instanceof NameAddr ? addr.toString() : String(addr));
    return this;
  }
  callId(id) {
    this.headers.set("Call-ID", id);
    return this;
  }
  cseq(seq, method = this.method) {
    this.headers.set("CSeq", new CSeq(seq, method).toString());
    return this;
  }
  contact(addr) {
    this.headers.set("Contact", addr instanceof NameAddr ? addr.toString() : String(addr));
    return this;
  }
  maxForwards(n = 70) {
    this.headers.set("Max-Forwards", String(n));
    return this;
  }
  allow(methods = METHODS.slice(0, 6)) {
    this.headers.set("Allow", methods.join(", "));
    return this;
  }
  header(name, value) {
    this.headers.set(name, value);
    return this;
  }
  addHeader(name, value) {
    this.headers.add(name, value);
    return this;
  }
  content(body, contentType = "application/sdp") {
    this.body = body;
    if (contentType) this.headers.set("Content-Type", contentType);
    return this;
  }
  build() {
    if (!this.headers.get("Max-Forwards")) this.headers.set("Max-Forwards", "70");
    return new SipRequest(this.method, this.uri.clone(), this.headers.clone(), this.body);
  }
}
export function buildRequest(opts) {
  const builder = new RequestBuilder(opts.method, opts.uri);
  if (opts.via) builder.via(opts.via);
  if (opts.from) builder.from(opts.from);
  if (opts.to) builder.to(opts.to);
  if (opts.callId) builder.callId(opts.callId);
  if (opts.cseq !== undefined) builder.cseq(opts.cseq, opts.cseqMethod || opts.method);
  if (opts.contact) builder.contact(opts.contact);
  if (opts.maxForwards !== undefined) builder.maxForwards(opts.maxForwards);
  if (opts.allow) builder.allow(opts.allow);
  if (opts.body) builder.content(opts.body, opts.contentType || "application/sdp");
  if (opts.headers) {
    for (const [k, v] of Object.entries(opts.headers)) builder.header(k, v);
  }
  return builder.build();
}
export function transactionId(message) {
  const via = message.topVia;
  const branch = via && via.branch ? via.branch : "";
  const cseq = message.cseq;
  const method = message.isRequest ? message.method : cseq ? cseq.method : "";
  const effectiveMethod = method === "ACK" ? "INVITE" : method;
  return `${branch}|${effectiveMethod}`;
}
export function dialogId(message, localTag = null, remoteTag = null) {
  const callId = message.callId || "";
  const fromTag = message.from ? message.from.tag : null;
  const toTag = message.to ? message.to.tag : null;
  if (localTag !== null || remoteTag !== null) {
    return `${callId}|${localTag || ""}|${remoteTag || ""}`;
  }
  return `${callId}|${fromTag || ""}|${toTag || ""}`;
}
