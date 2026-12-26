import { assertBytes, assertString, constantTimeEqual, toBytes, u64BEBytes, utf8Encode } from "./bytes.mjs";
import { hashFactoryByName, hmac } from "./kdf.mjs";
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(bytes, withPadding) {
  assertBytes(bytes, "bytes");
  let bits = 0;
  let value = 0;
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  if (withPadding) {
    while (out.length % 8 !== 0) {
      out += "=";
    }
  }
  return out;
}
export function base32Decode(text) {
  assertString(text, "base32");
  const clean = text.toUpperCase().replace(/[\s=-]+/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const index = BASE32_ALPHABET.indexOf(clean[i]);
    if (index < 0) {
      throw new Error("invalid base32 character: " + clean[i]);
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}
export function normalizeTotpSecret(secret) {
  if (secret instanceof Uint8Array) {
    return secret;
  }
  assertString(secret, "secret");
  const trimmed = secret.trim();
  if (/^[A-Za-z2-7\s=-]+$/.test(trimmed) && trimmed.replace(/[\s=-]/g, "").length >= 8) {
    try {
      return base32Decode(trimmed);
    } catch (error) {
      return utf8Encode(trimmed);
    }
  }
  return utf8Encode(trimmed);
}
export function hotp(secret, counter, options) {
  const opts = options || {};
  const digits = opts.digits === undefined ? 6 : opts.digits;
  const algorithm = opts.algorithm || "sha1";
  if (!Number.isInteger(digits) || digits < 4 || digits > 10) {
    throw new Error("digits must be between 4 and 10");
  }
  const counterValue = BigInt(counter);
  if (counterValue < 0n) {
    throw new Error("counter must not be negative");
  }
  const key = secret instanceof Uint8Array ? secret : normalizeTotpSecret(secret);
  const factory = hashFactoryByName(algorithm);
  const digest = hmac(factory, key, u64BEBytes(counterValue));
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) | ((digest[offset + 1] & 0xff) << 16) | ((digest[offset + 2] & 0xff) << 8) | (digest[offset + 3] & 0xff);
  const modulus = 10 ** digits;
  const code = binary % modulus;
  return String(code).padStart(digits, "0");
}
export function totpCounter(timeMs, periodSeconds) {
  const period = periodSeconds === undefined ? 30 : periodSeconds;
  if (!Number.isFinite(timeMs) || timeMs < 0) {
    throw new Error("timeMs must be non-negative");
  }
  if (!Number.isInteger(period) || period < 1) {
    throw new Error("period must be a positive integer");
  }
  return Math.floor(timeMs / 1000 / period);
}
export function totp(secret, options) {
  const opts = options || {};
  const timeMs = opts.timeMs === undefined ? Date.now() : opts.timeMs;
  const period = opts.period === undefined ? 30 : opts.period;
  const counter = totpCounter(timeMs, period);
  return hotp(secret, counter, opts);
}
export function totpRemainingMs(timeMs, periodSeconds) {
  const period = periodSeconds === undefined ? 30 : periodSeconds;
  const periodMs = period * 1000;
  const elapsed = timeMs % periodMs;
  return periodMs - elapsed;
}
export function verifyHotp(secret, code, counter, options) {
  const opts = options || {};
  const window = opts.window === undefined ? 0 : opts.window;
  const expectedDigits = opts.digits === undefined ? 6 : opts.digits;
  if (typeof code !== "string" || code.length !== expectedDigits) {
    return { valid: false, delta: null };
  }
  for (let delta = -window; delta <= window; delta++) {
    const candidateCounter = BigInt(counter) + BigInt(delta);
    if (candidateCounter < 0n) {
      continue;
    }
    const candidate = hotp(secret, candidateCounter, opts);
    const same = constantTimeEqual(utf8Encode(candidate), utf8Encode(code));
    if (same) {
      return { valid: true, delta };
    }
  }
  return { valid: false, delta: null };
}
export function verifyTotp(secret, code, options) {
  const opts = options || {};
  const timeMs = opts.timeMs === undefined ? Date.now() : opts.timeMs;
  const period = opts.period === undefined ? 30 : opts.period;
  const counter = totpCounter(timeMs, period);
  const result = verifyHotp(secret, code, counter, opts);
  return { valid: result.valid, delta: result.delta, counter };
}
export function buildOtpauthUrl(params) {
  const type = params.type || "totp";
  if (type !== "totp" && type !== "hotp") {
    throw new Error("otpauth type must be totp or hotp");
  }
  const issuer = params.issuer || "";
  const account = params.account || "";
  if (!account) {
    throw new Error("account is required");
  }
  const secretBytes = params.secret instanceof Uint8Array ? params.secret : normalizeTotpSecret(params.secret);
  const secret = base32Encode(secretBytes, false);
  const label = issuer ? encodeURIComponent(issuer) + ":" + encodeURIComponent(account) : encodeURIComponent(account);
  const query = [];
  query.push("secret=" + secret);
  if (issuer) {
    query.push("issuer=" + encodeURIComponent(issuer));
  }
  query.push("algorithm=" + (params.algorithm || "SHA1").toUpperCase());
  query.push("digits=" + (params.digits || 6));
  if (type === "totp") {
    query.push("period=" + (params.period || 30));
  } else {
    query.push("counter=" + (params.counter || 0));
  }
  return "otpauth://" + type + "/" + label + "?" + query.join("&");
}
export function parseOtpauthUrl(url) {
  assertString(url, "url");
  const match = url.match(/^otpauth:\/\/(totp|hotp)\/([^?]+)\?(.*)$/);
  if (!match) {
    throw new Error("invalid otpauth url");
  }
  const type = match[1];
  const rawLabel = decodeURIComponent(match[2]);
  const queryText = match[3];
  const params = {};
  for (const pair of queryText.split("&")) {
    const eq = pair.indexOf("=");
    if (eq > 0) {
      params[pair.slice(0, eq)] = decodeURIComponent(pair.slice(eq + 1));
    }
  }
  if (!params.secret) {
    throw new Error("otpauth url missing secret");
  }
  let issuer = params.issuer || "";
  let account = rawLabel;
  const colon = rawLabel.indexOf(":");
  if (colon >= 0) {
    issuer = issuer || rawLabel.slice(0, colon);
    account = rawLabel.slice(colon + 1);
  }
  return {
    type,
    issuer,
    account,
    secret: params.secret,
    secretBytes: base32Decode(params.secret),
    algorithm: (params.algorithm || "SHA1").toLowerCase(),
    digits: params.digits ? Number(params.digits) : 6,
    period: params.period ? Number(params.period) : 30,
    counter: params.counter ? Number(params.counter) : 0,
  };
}
export function generateTotpSecret(rng, byteLength) {
  const length = byteLength === undefined ? 20 : byteLength;
  if (length < 10) {
    throw new Error("totp secret should be at least 10 bytes");
  }
  const bytes = new Uint8Array(length);
  if (typeof rng === "function") {
    bytes.set(rng(length));
  } else if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return { bytes, base32: base32Encode(bytes, false) };
}
export function formatCodeGrouped(code) {
  assertString(code, "code");
  if (code.length === 6) {
    return code.slice(0, 3) + " " + code.slice(3);
  }
  if (code.length === 8) {
    return code.slice(0, 4) + " " + code.slice(4);
  }
  return code;
}
export { toBytes };
