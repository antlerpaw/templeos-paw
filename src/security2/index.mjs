export * from "./bytes.mjs";
export * from "./sha1.mjs";
export * from "./sha256.mjs";
export * from "./sha512.mjs";
export * from "./kdf.mjs";
export * from "./chacha.mjs";
export * from "./totp.mjs";
export * from "./generator.mjs";
export * from "./audit.mjs";
export * from "./vault.mjs";
export * from "./breach.mjs";
export * from "./io.mjs";
export * from "./sharing.mjs";
export const SECURITY2_EDUCATIONAL_NOTICE = "educational implementation, not audited, do not store real secrets";
export const SECURITY2_VERSION = "run10-1.0.0";
export function security2Capabilities() {
  return {
    hashes: ["sha1", "sha256", "sha512"],
    macs: ["hmac-sha1", "hmac-sha256", "hmac-sha512", "poly1305"],
    kdfs: ["pbkdf2", "hkdf", "scrypt-lite", "argon2-lite-educational"],
    aead: ["chacha20-poly1305", "xchacha20-poly1305"],
    otp: ["hotp", "totp"],
    vault: ["encrypted", "folders", "tags", "search", "auto-lock", "trash"],
    extras: ["breach-k-anonymity-local", "csv", "json", "encrypted-export", "audit-hash-chain", "simulated-clipboard", "sharing", "recovery-kit"],
  };
}
