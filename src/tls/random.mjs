import {
  assertBytes,
  assertRange,
  cloneBytes,
  concatBytes,
  encodeU32BE,
  fail,
  utf8Encode,
} from "./bytes.mjs";
import { hmacSha256, sha256 } from "./hash.mjs";

export function systemRandomBytes(length) {
  assertRange(length, 0, 1048576, "length");
  const out = new Uint8Array(length);
  const cryptoObject = globalThis.crypto;
  if (!cryptoObject || typeof cryptoObject.getRandomValues !== "function") {
    fail("no system CSPRNG available through globalThis.crypto");
  }
  let offset = 0;
  while (offset < length) {
    const chunk = Math.min(65536, length - offset);
    cryptoObject.getRandomValues(out.subarray(offset, offset + chunk));
    offset += chunk;
  }
  return out;
}
export function isSystemRandomAvailable() {
  const cryptoObject = globalThis.crypto;
  return Boolean(cryptoObject && typeof cryptoObject.getRandomValues === "function");
}
export class HmacDrbg {
  constructor(seed, personalization = new Uint8Array(0)) {
    assertBytes(seed, "seed");
    if (seed.length < 16) {
      fail("drbg seed must be at least 16 bytes");
    }
    const personal = typeof personalization === "string" ? utf8Encode(personalization) : assertBytes(personalization, "personalization");
    this.k = new Uint8Array(32);
    this.v = new Uint8Array(32).fill(1);
    this.reseedCounter = 1;
    this.update(concatBytes([seed, personal]));
  }
  update(provided) {
    assertBytes(provided, "provided");
    this.k = hmacSha256(this.k, concatBytes([this.v, Uint8Array.of(0), provided]));
    this.v = hmacSha256(this.k, this.v);
    if (provided.length > 0) {
      this.k = hmacSha256(this.k, concatBytes([this.v, Uint8Array.of(1), provided]));
      this.v = hmacSha256(this.k, this.v);
    }
  }
  reseed(entropy, additional = new Uint8Array(0)) {
    assertBytes(entropy, "entropy");
    const extra = typeof additional === "string" ? utf8Encode(additional) : assertBytes(additional, "additional");
    this.update(concatBytes([entropy, extra]));
    this.reseedCounter = 1;
  }
  generate(length, additional = new Uint8Array(0)) {
    assertRange(length, 0, 1048576, "length");
    const extra = typeof additional === "string" ? utf8Encode(additional) : assertBytes(additional, "additional");
    if (extra.length > 0) {
      this.update(extra);
    }
    const blocks = [];
    let produced = 0;
    while (produced < length) {
      this.v = hmacSha256(this.k, this.v);
      blocks.push(cloneBytes(this.v));
      produced += this.v.length;
    }
    this.update(extra);
    this.reseedCounter++;
    return concatBytes(blocks).slice(0, length);
  }
  bytes(length) {
    return this.generate(length);
  }
  uint32() {
    const bytes = this.generate(4);
    return bytes[0] * 16777216 + bytes[1] * 65536 + bytes[2] * 256 + bytes[3];
  }
  integerBelow(bound) {
    assertRange(bound, 1, 4294967295, "bound");
    if (bound === 1) {
      return 0;
    }
    const limit = Math.floor(4294967296 / bound) * bound;
    while (true) {
      const candidate = this.uint32();
      if (candidate < limit) {
        return candidate % bound;
      }
    }
  }
  bigintBelow(bound) {
    if (typeof bound !== "bigint" || bound <= 0n) {
      fail("bound must be a positive bigint");
    }
    if (bound === 1n) {
      return 0n;
    }
    const bits = bound.toString(2).length;
    const byteCount = Math.ceil(bits / 8);
    const excess = byteCount * 8 - bits;
    while (true) {
      const bytes = this.generate(byteCount);
      if (excess > 0) {
        bytes[0] &= 255 >> excess;
      }
      let candidate = 0n;
      for (const byte of bytes) {
        candidate = (candidate << 8n) | BigInt(byte);
      }
      if (candidate < bound) {
        return candidate;
      }
    }
  }
  shuffle(array) {
    if (!Array.isArray(array)) {
      fail("shuffle input must be an array");
    }
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.integerBelow(i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  pick(array) {
    if (!Array.isArray(array) || array.length === 0) {
      fail("pick input must be a non-empty array");
    }
    return array[this.integerBelow(array.length)];
  }
}
export function deterministicRandom(seedText) {
  const seed = typeof seedText === "string" ? sha256(utf8Encode(seedText)) : assertBytes(seedText, "seed");
  return new HmacDrbg(seed, utf8Encode("templeos-paw tls deterministic"));
}
export class RandomSource {
  constructor(kind = "system", seed = undefined) {
    if (kind === "system") {
      this.kind = kind;
      this.drbg = null;
    } else if (kind === "deterministic") {
      if (seed === undefined) {
        fail("deterministic random source needs a seed");
      }
      this.kind = kind;
      this.drbg = deterministicRandom(seed);
    } else if (kind === "drbg") {
      if (!(seed instanceof HmacDrbg)) {
        fail("drbg random source needs an HmacDrbg");
      }
      this.kind = kind;
      this.drbg = seed;
    } else {
      fail(`unknown random source kind ${kind}`);
    }
  }
  bytes(length) {
    assertRange(length, 0, 1048576, "length");
    if (this.drbg !== null) {
      return this.drbg.generate(length);
    }
    return systemRandomBytes(length);
  }
  bigintBelow(bound) {
    if (this.drbg !== null) {
      return this.drbg.bigintBelow(bound);
    }
    if (typeof bound !== "bigint" || bound <= 0n) {
      fail("bound must be a positive bigint");
    }
    if (bound === 1n) {
      return 0n;
    }
    const bits = bound.toString(2).length;
    const byteCount = Math.ceil(bits / 8);
    const excess = byteCount * 8 - bits;
    while (true) {
      const bytes = systemRandomBytes(byteCount);
      if (excess > 0) {
        bytes[0] &= 255 >> excess;
      }
      let candidate = 0n;
      for (const byte of bytes) {
        candidate = (candidate << 8n) | BigInt(byte);
      }
      if (candidate < bound) {
        return candidate;
      }
    }
  }
  integerBelow(bound) {
    assertRange(bound, 1, 4294967295, "bound");
    if (this.drbg !== null) {
      return this.drbg.integerBelow(bound);
    }
    if (bound === 1) {
      return 0;
    }
    const limit = Math.floor(4294967296 / bound) * bound;
    while (true) {
      const bytes = systemRandomBytes(4);
      const candidate = bytes[0] * 16777216 + bytes[1] * 65536 + bytes[2] * 256 + bytes[3];
      if (candidate < limit) {
        return candidate % bound;
      }
    }
  }
}
export function asRandomSource(value) {
  if (value === undefined || value === null) {
    return new RandomSource("system");
  }
  if (value instanceof RandomSource) {
    return value;
  }
  if (value instanceof HmacDrbg) {
    return new RandomSource("drbg", value);
  }
  if (typeof value === "string" || value instanceof Uint8Array) {
    return new RandomSource("deterministic", value);
  }
  if (typeof value === "function") {
    const wrapper = new RandomSource("system");
    wrapper.bytes = (length) => {
      const out = value(length);
      assertBytes(out, "random output");
      if (out.length !== length) {
        fail("random function returned wrong length");
      }
      return cloneBytes(out);
    };
    wrapper.bigintBelow = (bound) => {
      const drbg = new HmacDrbg(sha256(wrapper.bytes(32)));
      return drbg.bigintBelow(bound);
    };
    return wrapper;
  }
  fail("unsupported random source");
}
export function randomBytes(length, source = undefined) {
  return asRandomSource(source).bytes(length);
}
export function randomBigIntBelow(bound, source = undefined) {
  return asRandomSource(source).bigintBelow(bound);
}
export function deriveDeterministicBytes(seed, label, length) {
  assertBytes(seed, "seed");
  const labelBytes = typeof label === "string" ? utf8Encode(label) : assertBytes(label, "label");
  assertRange(length, 0, 1048576, "length");
  const blocks = [];
  let produced = 0;
  let counter = 0;
  while (produced < length) {
    const block = hmacSha256(seed, concatBytes([labelBytes, encodeU32BE(counter)]));
    blocks.push(block);
    produced += block.length;
    counter++;
  }
  return concatBytes(blocks).slice(0, length);
}
