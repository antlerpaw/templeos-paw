import { createHash, createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
export const SASL_MECHANISMS = Object.freeze([
  "SCRAM-SHA-256-PLUS",
  "SCRAM-SHA-256",
  "SCRAM-SHA-1-PLUS",
  "SCRAM-SHA-1",
  "PLAIN",
  "ANONYMOUS",
  "EXTERNAL",
]);
export const SASL_FAILURES = Object.freeze([
  "aborted",
  "account-disabled",
  "credentials-expired",
  "encryption-required",
  "incorrect-encoding",
  "invalid-authzid",
  "invalid-mechanism",
  "malformed-request",
  "mechanism-too-weak",
  "not-authorized",
  "temporary-auth-failure",
]);
export function base64Encode(value) {
  if (Buffer.isBuffer(value)) {
    return value.toString("base64");
  }
  return Buffer.from(String(value), "utf8").toString("base64");
}
export function base64Decode(value) {
  if (value === "=") {
    return Buffer.alloc(0);
  }
  return Buffer.from(String(value), "base64");
}
export function base64DecodeText(value) {
  return base64Decode(value).toString("utf8");
}
export function buildAuth(mechanism, initialResponse = null) {
  const text = initialResponse === null ? "" : base64Encode(initialResponse);
  return el("auth", { xmlns: NS.SASL, mechanism }, [], text);
}
export function buildChallenge(data) {
  return el("challenge", { xmlns: NS.SASL }, [], base64Encode(data));
}
export function buildResponse(data) {
  if (data === null || data === undefined || data === "") {
    return el("response", { xmlns: NS.SASL }, [], "=");
  }
  return el("response", { xmlns: NS.SASL }, [], base64Encode(data));
}
export function buildSuccess(data = null) {
  if (data === null) {
    return el("success", { xmlns: NS.SASL });
  }
  return el("success", { xmlns: NS.SASL }, [], base64Encode(data));
}
export function buildFailure(condition, text = null) {
  if (!SASL_FAILURES.includes(condition)) {
    throw new Error("unknown SASL failure " + condition);
  }
  const children = [el(condition)];
  if (text) {
    children.push(el("text", {}, [], text));
  }
  return el("failure", { xmlns: NS.SASL }, children);
}
export function parseFailure(element) {
  if (!element || element.name !== "failure") {
    return null;
  }
  let condition = "not-authorized";
  for (const child of element.children) {
    if (SASL_FAILURES.includes(child.name)) {
      condition = child.name;
    }
  }
  return { condition, text: element.childText("text") };
}
export function encodePlain(authcid, password, authzid = "") {
  return authzid + "\0" + authcid + "\0" + password;
}
export function decodePlain(data) {
  const text = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
  const parts = text.split("\0");
  if (parts.length !== 3) {
    throw new Error("malformed PLAIN response");
  }
  return { authzid: parts[0], authcid: parts[1], password: parts[2] };
}
export function chooseMechanism(offered, preferences = SASL_MECHANISMS) {
  for (const preferred of preferences) {
    if (offered.includes(preferred)) {
      return preferred;
    }
  }
  return null;
}
export function isScramMechanism(mechanism) {
  return mechanism.startsWith("SCRAM-");
}
export function scramHashName(mechanism) {
  if (mechanism.includes("SHA-256")) return "sha256";
  if (mechanism.includes("SHA-1")) return "sha1";
  throw new Error("unsupported SCRAM mechanism " + mechanism);
}
function hmac(hashName, key, data) {
  return createHmac(hashName, key).update(data).digest();
}
function xorBuffers(a, b) {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i += 1) {
    out[i] = a[i] ^ b[i];
  }
  return out;
}
export function scramEscape(value) {
  return String(value).replaceAll("=", "=3D").replaceAll(",", "=2C");
}
export function scramUnescape(value) {
  return String(value).replaceAll("=2C", ",").replaceAll("=3D", "=");
}
export function parseScramAttributes(text) {
  const attrs = {};
  for (const part of String(text).split(",")) {
    const eq = part.indexOf("=");
    if (eq === -1) {
      continue;
    }
    attrs[part.slice(0, eq)] = part.slice(eq + 1);
  }
  return attrs;
}
export class ScramClient {
  constructor(options) {
    this.mechanism = options.mechanism ?? "SCRAM-SHA-256";
    this.hashName = scramHashName(this.mechanism);
    this.username = options.username;
    this.password = options.password;
    this.clientNonce = options.clientNonce ?? randomBytes(18).toString("base64");
    this.channelBinding = options.channelBinding ?? "biws";
    this.clientFirstBare = null;
    this.serverFirst = null;
    this.authMessage = null;
    this.serverSignature = null;
    this.state = "new";
  }
  clientFirst() {
    this.clientFirstBare = "n=" + scramEscape(this.username) + ",r=" + this.clientNonce;
    this.state = "awaiting-server-first";
    return "n,," + this.clientFirstBare;
  }
  clientFinal(serverFirst) {
    if (this.state !== "awaiting-server-first") {
      throw new Error("SCRAM client out of order");
    }
    this.serverFirst = serverFirst;
    const attrs = parseScramAttributes(serverFirst);
    const serverNonce = attrs.r;
    const salt = base64Decode(attrs.s);
    const iterations = Number.parseInt(attrs.i, 10);
    if (!serverNonce || !serverNonce.startsWith(this.clientNonce)) {
      throw new Error("SCRAM server nonce does not extend client nonce");
    }
    if (!Number.isInteger(iterations) || iterations < 1) {
      throw new Error("SCRAM iteration count invalid");
    }
    const salted = pbkdf2Sync(this.password, salt, iterations, this.hashName === "sha256" ? 32 : 20, this.hashName);
    const clientKey = hmac(this.hashName, salted, "Client Key");
    const storedKeyReal = hashDigest(this.hashName, clientKey);
    const clientFinalWithoutProof = "c=" + this.channelBinding + ",r=" + serverNonce;
    this.authMessage = this.clientFirstBare + "," + serverFirst + "," + clientFinalWithoutProof;
    const clientSignature = hmac(this.hashName, storedKeyReal, this.authMessage);
    const proof = xorBuffers(clientKey, clientSignature);
    const serverKey = hmac(this.hashName, salted, "Server Key");
    this.serverSignature = hmac(this.hashName, serverKey, this.authMessage);
    this.state = "awaiting-server-final";
    return clientFinalWithoutProof + ",p=" + proof.toString("base64");
  }
  verifyServerFinal(serverFinal) {
    const attrs = parseScramAttributes(serverFinal);
    if (attrs.e) {
      throw new Error("SCRAM server error " + attrs.e);
    }
    const verifier = base64Decode(attrs.v ?? "");
    if (verifier.length !== this.serverSignature.length) {
      throw new Error("SCRAM server signature length mismatch");
    }
    if (!timingSafeEqual(verifier, this.serverSignature)) {
      throw new Error("SCRAM server signature mismatch");
    }
    this.state = "done";
    return true;
  }
}
export function hashDigest(hashName, data) {
  return createHash(hashName).update(data).digest();
}
export class ScramServer {
  constructor(options) {
    this.mechanism = options.mechanism ?? "SCRAM-SHA-256";
    this.hashName = scramHashName(this.mechanism);
    this.lookup = options.lookup;
    this.iterations = options.iterations ?? 4096;
    this.serverNonceSuffix = options.serverNonceSuffix ?? randomBytes(18).toString("base64");
    this.saltFor = options.saltFor ?? null;
    this.state = "new";
    this.username = null;
    this.clientFirstBare = null;
    this.serverFirst = null;
    this.saltedPassword = null;
    this.storedKey = null;
    this.serverKey = null;
  }
  handleClientFirst(clientFirst) {
    const text = String(clientFirst);
    let bare = text;
    if (text.startsWith("n,,")) {
      bare = text.slice(3);
    } else if (text.startsWith("y,,")) {
      bare = text.slice(3);
    } else if (text.startsWith("p=")) {
      const comma = text.indexOf(",,");
      bare = text.slice(comma + 2);
    }
    const attrs = parseScramAttributes(bare);
    this.username = scramUnescape(attrs.n ?? "");
    const clientNonce = attrs.r;
    if (!this.username || !clientNonce) {
      throw new Error("malformed SCRAM client-first");
    }
    const record = this.lookup(this.username);
    if (!record) {
      throw new Error("unknown user");
    }
    const salt = record.salt ? base64Decode(record.salt) : (this.saltFor ? this.saltFor(this.username) : randomBytes(16));
    const iterations = record.iterations ?? this.iterations;
    if (record.storedKey && record.serverKey) {
      this.storedKey = base64Decode(record.storedKey);
      this.serverKey = base64Decode(record.serverKey);
    } else {
      this.saltedPassword = pbkdf2Sync(record.password, salt, iterations, this.hashName === "sha256" ? 32 : 20, this.hashName);
      const clientKey = hmac(this.hashName, this.saltedPassword, "Client Key");
      this.storedKey = hashDigest(this.hashName, clientKey);
      this.serverKey = hmac(this.hashName, this.saltedPassword, "Server Key");
    }
    const serverNonce = clientNonce + this.serverNonceSuffix;
    this.clientFirstBare = bare;
    this.serverFirst = "r=" + serverNonce + ",s=" + salt.toString("base64") + ",i=" + iterations;
    this.serverNonce = serverNonce;
    this.state = "awaiting-client-final";
    return this.serverFirst;
  }
  handleClientFinal(clientFinal) {
    if (this.state !== "awaiting-client-final") {
      throw new Error("SCRAM server out of order");
    }
    const text = String(clientFinal);
    const proofMarker = ",p=";
    const proofAt = text.lastIndexOf(proofMarker);
    if (proofAt === -1) {
      throw new Error("SCRAM client-final missing proof");
    }
    const withoutProof = text.slice(0, proofAt);
    const proof = base64Decode(text.slice(proofAt + proofMarker.length));
    const attrs = parseScramAttributes(withoutProof);
    if (attrs.r !== this.serverNonce) {
      throw new Error("SCRAM nonce mismatch");
    }
    const authMessage = this.clientFirstBare + "," + this.serverFirst + "," + withoutProof;
    const clientSignature = hmac(this.hashName, this.storedKey, authMessage);
    const clientKey = xorBuffers(proof, clientSignature);
    const recoveredStored = hashDigest(this.hashName, clientKey);
    if (recoveredStored.length !== this.storedKey.length || !timingSafeEqual(recoveredStored, this.storedKey)) {
      throw new Error("SCRAM proof verification failed");
    }
    const serverSignature = hmac(this.hashName, this.serverKey, authMessage);
    this.state = "done";
    return "v=" + serverSignature.toString("base64");
  }
}
export function deriveScramRecord(password, options = {}) {
  const mechanism = options.mechanism ?? "SCRAM-SHA-256";
  const hashName = scramHashName(mechanism);
  const salt = options.salt ?? randomBytes(16);
  const iterations = options.iterations ?? 4096;
  const keyLength = hashName === "sha256" ? 32 : 20;
  const salted = pbkdf2Sync(password, salt, iterations, keyLength, hashName);
  const clientKey = hmac(hashName, salted, "Client Key");
  const storedKey = hashDigest(hashName, clientKey);
  const serverKey = hmac(hashName, salted, "Server Key");
  return {
    mechanism,
    salt: salt.toString("base64"),
    iterations,
    storedKey: storedKey.toString("base64"),
    serverKey: serverKey.toString("base64"),
  };
}
export class SaslServerSession {
  constructor(options) {
    this.accounts = options.accounts;
    this.mechanisms = options.mechanisms ?? ["SCRAM-SHA-256", "PLAIN", "ANONYMOUS"];
    this.allowAnonymous = options.allowAnonymous ?? false;
    this.mechanism = null;
    this.scram = null;
    this.authenticatedUser = null;
    this.anonymous = false;
  }
  handleAuth(element) {
    const mechanism = element.getAttr("mechanism");
    if (!this.mechanisms.includes(mechanism)) {
      return { element: buildFailure("invalid-mechanism"), done: false };
    }
    this.mechanism = mechanism;
    const initial = element.textContent().trim();
    if (mechanism === "PLAIN") {
      return this.handlePlain(initial ? base64DecodeText(initial) : "");
    }
    if (mechanism === "ANONYMOUS") {
      if (!this.allowAnonymous) {
        return { element: buildFailure("not-authorized"), done: false };
      }
      this.authenticatedUser = "anonymous-" + randomBytes(4).toString("hex");
      this.anonymous = true;
      return { element: buildSuccess(), done: true, user: this.authenticatedUser };
    }
    if (isScramMechanism(mechanism)) {
      this.scram = new ScramServer({
        mechanism,
        lookup: (username) => this.lookupAccount(username, mechanism),
      });
      try {
        const serverFirst = this.scram.handleClientFirst(base64DecodeText(initial));
        return { element: buildChallenge(serverFirst), done: false };
      } catch {
        return { element: buildFailure("not-authorized"), done: false };
      }
    }
    return { element: buildFailure("invalid-mechanism"), done: false };
  }
  lookupAccount(username, mechanism) {
    const account = this.accounts.get ? this.accounts.get(username) : this.accounts[username];
    if (!account) {
      return null;
    }
    if (account.scram && account.scram.mechanism === mechanism) {
      return account.scram;
    }
    return { password: account.password };
  }
  handlePlain(text) {
    let decoded;
    try {
      decoded = decodePlain(text);
    } catch {
      return { element: buildFailure("malformed-request"), done: false };
    }
    const account = this.accounts.get ? this.accounts.get(decoded.authcid) : this.accounts[decoded.authcid];
    if (!account || account.password !== decoded.password) {
      return { element: buildFailure("not-authorized"), done: false };
    }
    if (decoded.authzid && decoded.authzid !== decoded.authcid) {
      return { element: buildFailure("invalid-authzid"), done: false };
    }
    this.authenticatedUser = decoded.authcid;
    return { element: buildSuccess(), done: true, user: decoded.authcid };
  }
  handleResponse(element) {
    const data = base64DecodeText(element.textContent().trim());
    if (this.scram && this.scram.state === "awaiting-client-final") {
      try {
        const serverFinal = this.scram.handleClientFinal(data);
        this.authenticatedUser = this.scram.username;
        return { element: buildSuccess(serverFinal), done: true, user: this.authenticatedUser };
      } catch {
        return { element: buildFailure("not-authorized"), done: false };
      }
    }
    return { element: buildFailure("malformed-request"), done: false };
  }
  handleAbort() {
    return { element: buildFailure("aborted"), done: false };
  }
}
export class SaslClientSession {
  constructor(options) {
    this.username = options.username;
    this.password = options.password;
    this.mechanism = options.mechanism ?? "SCRAM-SHA-256";
    this.scram = null;
    this.state = "new";
  }
  start() {
    if (this.mechanism === "PLAIN") {
      this.state = "awaiting-success";
      return buildAuth("PLAIN", encodePlain(this.username, this.password));
    }
    if (this.mechanism === "ANONYMOUS") {
      this.state = "awaiting-success";
      return buildAuth("ANONYMOUS", this.username ?? "");
    }
    if (isScramMechanism(this.mechanism)) {
      this.scram = new ScramClient({
        mechanism: this.mechanism,
        username: this.username,
        password: this.password,
      });
      this.state = "awaiting-challenge";
      return buildAuth(this.mechanism, this.scram.clientFirst());
    }
    throw new Error("unsupported mechanism " + this.mechanism);
  }
  handleChallenge(element) {
    const data = base64DecodeText(element.textContent().trim());
    if (!this.scram) {
      throw new Error("unexpected SASL challenge");
    }
    const clientFinal = this.scram.clientFinal(data);
    this.state = "awaiting-success";
    return buildResponse(clientFinal);
  }
  handleSuccess(element) {
    const data = element.textContent().trim();
    if (this.scram && data) {
      this.scram.verifyServerFinal(base64DecodeText(data));
    }
    this.state = "done";
    return true;
  }
  handleFailure(element) {
    const failure = parseFailure(element);
    this.state = "failed";
    throw new Error("SASL failure: " + (failure ? failure.condition : "unknown"));
  }
}
