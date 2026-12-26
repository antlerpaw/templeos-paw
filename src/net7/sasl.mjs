import { el } from "./xml.mjs";
import { NS } from "./stanza.mjs";
import {
  base64ToBytes,
  bytesToBase64,
  fromUtf8,
  hmacSha1,
  pbkdf2Sha1,
  randomBytes,
  sha1,
  timingSafeEqual,
  utf8,
  xorBytes,
} from "./crypto.mjs";
export class SaslError extends Error {
  constructor(condition, message = condition) {
    super(message);
    this.name = "SaslError";
    this.condition = condition;
  }
}
export function plainInitialResponse(authzid, authcid, password) {
  const payload = `${authzid ?? ""}\0${authcid}\0${password}`;
  return bytesToBase64(utf8(payload));
}
export function parsePlainResponse(encoded) {
  const decoded = fromUtf8(base64ToBytes(encoded ?? ""));
  const parts = decoded.split("\0");
  if (parts.length !== 3) throw new SaslError("malformed-request", "PLAIN response must have 3 fields");
  return { authzid: parts[0], authcid: parts[1], password: parts[2] };
}
export function escapeSaslName(name) {
  return String(name).replaceAll("=", "=3D").replaceAll(",", "=2C");
}
export function unescapeSaslName(name) {
  return String(name).replaceAll("=2C", ",").replaceAll("=3D", "=");
}
export function parseScramAttributes(text) {
  const attrs = new Map();
  const order = [];
  for (const part of String(text).split(",")) {
    if (part === "") continue;
    const eq = part.indexOf("=");
    if (eq === -1) {
      attrs.set(part, "");
      order.push([part, ""]);
    } else {
      const key = part.slice(0, eq);
      const value = part.slice(eq + 1);
      attrs.set(key, value);
      order.push([key, value]);
    }
  }
  return { attrs, order };
}
export function scramSaltedPassword(password, salt, iterations) {
  return pbkdf2Sha1(password, salt, iterations, 20);
}
export function scramClientProof(password, salt, iterations, authMessage) {
  const salted = scramSaltedPassword(password, salt, iterations);
  const clientKey = hmacSha1(salted, "Client Key");
  const storedKey = sha1(clientKey);
  const clientSignature = hmacSha1(storedKey, authMessage);
  return { salted, clientKey, storedKey, proof: xorBytes(clientKey, clientSignature) };
}
export function scramServerSignature(saltedPassword, authMessage) {
  const serverKey = hmacSha1(saltedPassword, "Server Key");
  return hmacSha1(serverKey, authMessage);
}
export class ScramSha1Client {
  constructor(username, password, clientNonce = null) {
    this.username = username;
    this.password = password;
    this.clientNonce = clientNonce ?? bytesToBase64(randomBytes(18));
    this.clientFirstBare = "";
    this.serverFirst = "";
    this.saltedPassword = null;
    this.authMessage = "";
    this.state = "new";
  }
  clientFirst() {
    this.clientFirstBare = `n=${escapeSaslName(this.username)},r=${this.clientNonce}`;
    this.state = "client-first-sent";
    return bytesToBase64(utf8(`n,,${this.clientFirstBare}`));
  }
  clientFinal(serverFirstEncoded) {
    if (this.state !== "client-first-sent") throw new SaslError("not-authorized", "SCRAM out of order");
    this.serverFirst = fromUtf8(base64ToBytes(serverFirstEncoded));
    const { attrs } = parseScramAttributes(this.serverFirst);
    const serverNonce = attrs.get("r") ?? "";
    if (!serverNonce.startsWith(this.clientNonce)) {
      throw new SaslError("not-authorized", "SCRAM server nonce does not extend client nonce");
    }
    const salt = base64ToBytes(attrs.get("s") ?? "");
    const iterations = Number.parseInt(attrs.get("i") ?? "0", 10);
    if (!iterations || iterations < 1 || iterations > 1000000) {
      throw new SaslError("malformed-request", "bad SCRAM iteration count");
    }
    const channelBinding = bytesToBase64(utf8("n,,"));
    const clientFinalWithoutProof = `c=${channelBinding},r=${serverNonce}`;
    this.authMessage = `${this.clientFirstBare},${this.serverFirst},${clientFinalWithoutProof}`;
    const material = scramClientProof(this.password, salt, iterations, this.authMessage);
    this.saltedPassword = material.salted;
    this.state = "client-final-sent";
    return bytesToBase64(utf8(`${clientFinalWithoutProof},p=${bytesToBase64(material.proof)}`));
  }
  verifyServerFinal(serverFinalEncoded) {
    if (!serverFinalEncoded) {
      this.state = "done";
      return true;
    }
    const text = fromUtf8(base64ToBytes(serverFinalEncoded));
    const { attrs } = parseScramAttributes(text);
    if (attrs.has("e")) throw new SaslError("not-authorized", `SCRAM server error ${attrs.get("e")}`);
    const expected = scramServerSignature(this.saltedPassword, this.authMessage);
    const actual = base64ToBytes(attrs.get("v") ?? "");
    if (!timingSafeEqual(expected, actual)) {
      throw new SaslError("not-authorized", "SCRAM server signature mismatch");
    }
    this.state = "done";
    return true;
  }
}
export class ScramSha1Server {
  constructor(lookupCredentials, serverNonceSuffix = null) {
    this.lookupCredentials = lookupCredentials;
    this.serverNonceSuffix = serverNonceSuffix ?? bytesToBase64(randomBytes(18));
    this.username = "";
    this.clientFirstBare = "";
    this.serverFirstMessage = "";
    this.credentials = null;
    this.state = "new";
  }
  serverFirst(clientFirstEncoded) {
    const decoded = fromUtf8(base64ToBytes(clientFirstEncoded ?? ""));
    if (!decoded.startsWith("n,,")) throw new SaslError("malformed-request", "unsupported GS2 header");
    this.clientFirstBare = decoded.slice(3);
    const { attrs } = parseScramAttributes(this.clientFirstBare);
    this.username = unescapeSaslName(attrs.get("n") ?? "");
    const clientNonce = attrs.get("r") ?? "";
    if (!this.username || !clientNonce) throw new SaslError("malformed-request", "missing SCRAM n/r");
    this.credentials = this.lookupCredentials(this.username);
    if (!this.credentials) throw new SaslError("not-authorized", "unknown user");
    const salt = this.credentials.salt;
    const iterations = this.credentials.iterations ?? 4096;
    this.serverNonce = clientNonce + this.serverNonceSuffix;
    this.serverFirstMessage = `r=${this.serverNonce},s=${bytesToBase64(salt)},i=${iterations}`;
    this.state = "server-first-sent";
    return bytesToBase64(utf8(this.serverFirstMessage));
  }
  verifyClientFinal(clientFinalEncoded) {
    if (this.state !== "server-first-sent") throw new SaslError("not-authorized", "SCRAM out of order");
    const decoded = fromUtf8(base64ToBytes(clientFinalEncoded ?? ""));
    const proofMarker = decoded.lastIndexOf(",p=");
    if (proofMarker === -1) throw new SaslError("malformed-request", "missing SCRAM proof");
    const withoutProof = decoded.slice(0, proofMarker);
    const proof = base64ToBytes(decoded.slice(proofMarker + 3));
    const { attrs } = parseScramAttributes(withoutProof);
    if (attrs.get("r") !== this.serverNonce) throw new SaslError("not-authorized", "SCRAM nonce mismatch");
    if (attrs.get("c") !== bytesToBase64(utf8("n,,"))) {
      throw new SaslError("not-authorized", "SCRAM channel binding mismatch");
    }
    const authMessage = `${this.clientFirstBare},${this.serverFirstMessage},${withoutProof}`;
    const storedKey = this.credentials.storedKey;
    const clientSignature = hmacSha1(storedKey, authMessage);
    const recoveredClientKey = xorBytes(proof, clientSignature);
    if (!timingSafeEqual(sha1(recoveredClientKey), storedKey)) {
      throw new SaslError("not-authorized", "SCRAM proof verification failed");
    }
    const serverSignature = hmacSha1(this.credentials.serverKey, authMessage);
    this.state = "done";
    return {
      username: this.username,
      serverFinal: bytesToBase64(utf8(`v=${bytesToBase64(serverSignature)}`)),
    };
  }
}
export function makeScramCredentials(password, salt = randomBytes(16), iterations = 4096) {
  const salted = scramSaltedPassword(password, salt, iterations);
  const clientKey = hmacSha1(salted, "Client Key");
  return {
    salt,
    iterations,
    storedKey: sha1(clientKey),
    serverKey: hmacSha1(salted, "Server Key"),
  };
}
export function saslAuthElement(mechanism, initialResponse = "") {
  return el("auth", { xmlns: NS.sasl, mechanism }, initialResponse);
}
export function saslChallengeElement(data) {
  return el("challenge", { xmlns: NS.sasl }, data);
}
export function saslResponseElement(data) {
  return el("response", { xmlns: NS.sasl }, data);
}
export function saslSuccessElement(data = "") {
  return el("success", { xmlns: NS.sasl }, data);
}
export function saslFailureElement(condition = "not-authorized", text = "") {
  const children = [el(condition)];
  if (text) children.push(el("text", {}, text));
  return el("failure", { xmlns: NS.sasl }, children);
}
export function parseSaslFailure(element) {
  const condition = element.elementChildren().find((child) => child.local !== "text");
  return {
    condition: condition?.local ?? "not-authorized",
    text: element.child("text")?.text ?? "",
  };
}
