import {
  Asn1Tag,
  bitFlagsFromBitString,
  bitStringFromBitFlags,
  encodeBitString,
  encodeBoolean,
  encodeContext,
  encodeExplicitContext,
  encodeInteger,
  encodeOctetString,
  encodeOid,
  encodePrintableString,
  encodeSequence,
  encodeSet,
  encodeTime,
  encodeUtf8String,
  parseAsn1,
} from "./asn1.mjs";
import {
  assertBytes,
  assertLength,
  bytesEqual,
  cloneBytes,
  concatBytes,
  fail,
  hexEncode,
  pemDecode,
  pemEncode,
} from "./bytes.mjs";
import { ed25519PublicKeyFromSeed, ed25519Sign, ed25519Verify } from "./ed25519.mjs";
import { sha256 } from "./hash.mjs";
import {
  ecdsaP256Sign,
  ecdsaP256Verify,
  p256PublicKeyFromPrivate,
} from "./p256.mjs";

export const Oid = {
  COMMON_NAME: "2.5.4.3",
  SURNAME: "2.5.4.4",
  SERIAL_NUMBER: "2.5.4.5",
  COUNTRY: "2.5.4.6",
  LOCALITY: "2.5.4.7",
  STATE: "2.5.4.8",
  STREET: "2.5.4.9",
  ORGANIZATION: "2.5.4.10",
  ORGANIZATIONAL_UNIT: "2.5.4.11",
  GIVEN_NAME: "2.5.4.42",
  ED25519: "1.3.101.112",
  EC_PUBLIC_KEY: "1.2.840.10045.2.1",
  P256_CURVE: "1.2.840.10045.3.1.7",
  ECDSA_SHA256: "1.2.840.10045.4.3.2",
  SUBJECT_ALT_NAME: "2.5.29.17",
  ISSUER_ALT_NAME: "2.5.29.18",
  SUBJECT_KEY_ID: "2.5.29.14",
  AUTHORITY_KEY_ID: "2.5.29.35",
  BASIC_CONSTRAINTS: "2.5.29.19",
  KEY_USAGE: "2.5.29.15",
  EXT_KEY_USAGE: "2.5.29.37",
  SERVER_AUTH: "1.3.6.1.5.5.7.3.1",
  CLIENT_AUTH: "1.3.6.1.5.5.7.3.2",
  CODE_SIGNING: "1.3.6.1.5.5.7.3.3",
  EMAIL_PROTECTION: "1.3.6.1.5.5.7.3.4",
  TIME_STAMPING: "1.3.6.1.5.5.7.3.8",
  OCSP_SIGNING: "1.3.6.1.5.5.7.3.9",
};
const NAME_OID_TO_SHORT = new Map([
  [Oid.COMMON_NAME, "CN"],
  [Oid.COUNTRY, "C"],
  [Oid.LOCALITY, "L"],
  [Oid.STATE, "ST"],
  [Oid.ORGANIZATION, "O"],
  [Oid.ORGANIZATIONAL_UNIT, "OU"],
  [Oid.SERIAL_NUMBER, "serialNumber"],
  [Oid.GIVEN_NAME, "GN"],
  [Oid.SURNAME, "SN"],
]);
const SHORT_TO_NAME_OID = new Map([
  ["CN", Oid.COMMON_NAME],
  ["C", Oid.COUNTRY],
  ["L", Oid.LOCALITY],
  ["ST", Oid.STATE],
  ["O", Oid.ORGANIZATION],
  ["OU", Oid.ORGANIZATIONAL_UNIT],
  ["serialNumber", Oid.SERIAL_NUMBER],
  ["GN", Oid.GIVEN_NAME],
  ["SN", Oid.SURNAME],
]);
export function encodeName(attributes) {
  if (!Array.isArray(attributes) || attributes.length === 0) {
    fail("certificate name needs at least one attribute");
  }
  const rdns = [];
  for (const attribute of attributes) {
    const oid = SHORT_TO_NAME_OID.get(attribute.type) || attribute.type;
    if (typeof oid !== "string" || !oid.includes(".")) {
      fail(`unknown name attribute type ${attribute.type}`);
    }
    if (typeof attribute.value !== "string" || attribute.value.length === 0) {
      fail("name attribute value must be a non-empty string");
    }
    let valueDer;
    if (oid === Oid.COUNTRY) {
      if (attribute.value.length !== 2) {
        fail("country name must be two letters");
      }
      valueDer = encodePrintableString(attribute.value.toUpperCase());
    } else {
      valueDer = encodeUtf8String(attribute.value);
    }
    const atv = encodeSequence([encodeOid(oid), valueDer]);
    rdns.push(encodeSet([atv]));
  }
  return encodeSequence(rdns);
}
export function nameFromCommonName(commonName, organization = undefined) {
  const attributes = [];
  if (organization !== undefined) {
    attributes.push({ type: "O", value: organization });
  }
  attributes.push({ type: "CN", value: commonName });
  return attributes;
}
export function parseName(node) {
  node.expectUniversal(Asn1Tag.SEQUENCE, "name");
  const attributes = [];
  for (const rdn of node.children()) {
    rdn.expectUniversal(Asn1Tag.SET, "relative distinguished name");
    for (const atv of rdn.children()) {
      atv.expectUniversal(Asn1Tag.SEQUENCE, "attribute type and value");
      const parts = atv.children();
      if (parts.length !== 2) {
        fail("attribute type and value must have two parts", 50);
      }
      const oid = parts[0].asOid();
      const value = parts[1].asString();
      attributes.push({ type: NAME_OID_TO_SHORT.get(oid) || oid, oid, value });
    }
  }
  return attributes;
}
export function formatName(attributes) {
  if (!Array.isArray(attributes)) {
    fail("name attributes must be an array");
  }
  const parts = [];
  for (const attribute of attributes) {
    const escaped = String(attribute.value).replace(/([,=+<>#;\\"])/g, "\\$1");
    parts.push(`${attribute.type}=${escaped}`);
  }
  return parts.join(", ");
}
export function commonNameOf(attributes) {
  for (const attribute of attributes) {
    if (attribute.type === "CN" || attribute.oid === Oid.COMMON_NAME) {
      return attribute.value;
    }
  }
  return null;
}
export function algorithmIdentifier(oid, parametersDer = null) {
  const parts = [encodeOid(oid)];
  if (parametersDer !== null) {
    parts.push(parametersDer);
  }
  return encodeSequence(parts);
}
export function signatureAlgorithmOid(keyType) {
  if (keyType === "ed25519") {
    return Oid.ED25519;
  }
  if (keyType === "p256") {
    return Oid.ECDSA_SHA256;
  }
  fail(`unknown signature key type ${keyType}`);
}
export function keyTypeFromSignatureOid(oid) {
  if (oid === Oid.ED25519) {
    return "ed25519";
  }
  if (oid === Oid.ECDSA_SHA256) {
    return "p256";
  }
  fail(`unsupported signature algorithm ${oid}`, 47);
}
export function encodeSubjectPublicKeyInfo(keyType, publicKey) {
  assertBytes(publicKey, "public key");
  if (keyType === "ed25519") {
    assertLength(publicKey, 32, "ed25519 public key");
    return encodeSequence([
      algorithmIdentifier(Oid.ED25519),
      encodeBitString(publicKey, 0),
    ]);
  }
  if (keyType === "p256") {
    assertLength(publicKey, 65, "p256 public key");
    if (publicKey[0] !== 4) {
      fail("p256 public key must be uncompressed");
    }
    return encodeSequence([
      algorithmIdentifier(Oid.EC_PUBLIC_KEY, encodeOid(Oid.P256_CURVE)),
      encodeBitString(publicKey, 0),
    ]);
  }
  fail(`unknown public key type ${keyType}`);
}
export function parseSubjectPublicKeyInfo(node) {
  node.expectUniversal(Asn1Tag.SEQUENCE, "subject public key info");
  const parts = node.children();
  if (parts.length !== 2) {
    fail("subject public key info must have two parts", 50);
  }
  const algorithmParts = parts[0].children();
  const algorithmOid = algorithmParts[0].asOid();
  const bitString = parts[1].asBitString();
  if (bitString.unusedBits !== 0) {
    fail("subject public key bit string has unused bits", 50);
  }
  if (algorithmOid === Oid.ED25519) {
    assertLength(bitString.bytes, 32, "ed25519 public key");
    return { keyType: "ed25519", publicKey: bitString.bytes, algorithmOid };
  }
  if (algorithmOid === Oid.EC_PUBLIC_KEY) {
    if (algorithmParts.length !== 2) {
      fail("ec public key algorithm needs curve parameters", 50);
    }
    const curveOid = algorithmParts[1].asOid();
    if (curveOid !== Oid.P256_CURVE) {
      fail(`unsupported ec curve ${curveOid}`, 47);
    }
    assertLength(bitString.bytes, 65, "p256 public key");
    return { keyType: "p256", publicKey: bitString.bytes, algorithmOid };
  }
  fail(`unsupported public key algorithm ${algorithmOid}`, 47);
}
export function encodeGeneralNames(san) {
  const names = [];
  const dnsNames = san.dns || [];
  const ipAddresses = san.ip || [];
  const emails = san.email || [];
  const uris = san.uri || [];
  for (const dns of dnsNames) {
    validateDnsName(dns, true);
    names.push(encodeContext(2, false, encodeIa5StringContent(dns)));
  }
  for (const email of emails) {
    if (typeof email !== "string" || !email.includes("@")) {
      fail(`invalid email san ${email}`);
    }
    names.push(encodeContext(1, false, encodeIa5StringContent(email)));
  }
  for (const uri of uris) {
    if (typeof uri !== "string" || !uri.includes("://")) {
      fail(`invalid uri san ${uri}`);
    }
    names.push(encodeContext(6, false, encodeIa5StringContent(uri)));
  }
  for (const ip of ipAddresses) {
    names.push(encodeContext(7, false, encodeIpAddress(ip)));
  }
  if (names.length === 0) {
    fail("subject alternative name extension would be empty");
  }
  return encodeSequence(names);
}
function encodeIa5StringContent(text) {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 127) {
      fail("ia5 content contains non-ascii");
    }
    bytes[i] = code;
  }
  return bytes;
}
export function encodeIpAddress(ip) {
  if (ip instanceof Uint8Array) {
    if (ip.length !== 4 && ip.length !== 16) {
      fail("ip address bytes must be 4 or 16 long");
    }
    return cloneBytes(ip);
  }
  if (typeof ip !== "string") {
    fail("ip address must be a string or bytes");
  }
  if (ip.includes(":")) {
    return encodeIpv6(ip);
  }
  const parts = ip.split(".");
  if (parts.length !== 4) {
    fail(`invalid ipv4 address ${ip}`);
  }
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    if (!/^[0-9]{1,3}$/.test(parts[i])) {
      fail(`invalid ipv4 octet ${parts[i]}`);
    }
    const value = Number(parts[i]);
    if (value > 255) {
      fail(`ipv4 octet out of range ${parts[i]}`);
    }
    out[i] = value;
  }
  return out;
}
function encodeIpv6(ip) {
  let text = ip.toLowerCase();
  const doubleColon = text.indexOf("::");
  let head = [];
  let tail = [];
  if (doubleColon >= 0) {
    const headText = text.slice(0, doubleColon);
    const tailText = text.slice(doubleColon + 2);
    head = headText === "" ? [] : headText.split(":");
    tail = tailText === "" ? [] : tailText.split(":");
    if (head.length + tail.length > 7) {
      fail(`invalid ipv6 address ${ip}`);
    }
    const zeros = new Array(8 - head.length - tail.length).fill("0");
    text = [...head, ...zeros, ...tail].join(":");
  }
  const groups = text.split(":");
  if (groups.length !== 8) {
    fail(`invalid ipv6 address ${ip}`);
  }
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-f]{1,4}$/.test(groups[i])) {
      fail(`invalid ipv6 group ${groups[i]}`);
    }
    const value = parseInt(groups[i], 16);
    out[i * 2] = (value >> 8) & 255;
    out[i * 2 + 1] = value & 255;
  }
  return out;
}
export function formatIpAddress(bytes) {
  assertBytes(bytes, "ip bytes");
  if (bytes.length === 4) {
    return `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`;
  }
  if (bytes.length === 16) {
    const groups = [];
    for (let i = 0; i < 8; i++) {
      groups.push(((bytes[i * 2] << 8) | bytes[i * 2 + 1]).toString(16));
    }
    return groups.join(":");
  }
  fail("ip bytes must be 4 or 16 long");
}
export function parseGeneralNames(node) {
  node.expectUniversal(Asn1Tag.SEQUENCE, "general names");
  const san = { dns: [], ip: [], email: [], uri: [], other: [] };
  for (const name of node.children()) {
    if (!name.isContext) {
      fail("general name is not context tagged", 50);
    }
    if (name.tag === 2) {
      san.dns.push(decodeAsciiContent(name.content));
    } else if (name.tag === 1) {
      san.email.push(decodeAsciiContent(name.content));
    } else if (name.tag === 6) {
      san.uri.push(decodeAsciiContent(name.content));
    } else if (name.tag === 7) {
      san.ip.push(formatIpAddress(name.content));
    } else {
      san.other.push({ tag: name.tag, content: cloneBytes(name.content) });
    }
  }
  return san;
}
function decodeAsciiContent(content) {
  let out = "";
  for (const byte of content) {
    if (byte > 127) {
      fail("general name contains non-ascii byte", 50);
    }
    out += String.fromCharCode(byte);
  }
  return out;
}
export function validateDnsName(name, allowWildcard = false) {
  if (typeof name !== "string" || name.length === 0 || name.length > 253) {
    fail(`invalid dns name ${name}`);
  }
  let checked = name;
  if (checked.startsWith("*.")) {
    if (!allowWildcard) {
      fail("wildcard dns name is not allowed here");
    }
    checked = checked.slice(2);
  } else if (checked.includes("*")) {
    fail("wildcard must be the whole leftmost dns label");
  }
  if (checked.endsWith(".")) {
    checked = checked.slice(0, -1);
  }
  const labels = checked.split(".");
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) {
      fail(`invalid dns label in ${name}`);
    }
    if (!/^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)) {
      fail(`invalid dns label ${label}`);
    }
  }
  return name.toLowerCase();
}
export function dnsNameMatches(pattern, hostname) {
  const normalizedPattern = validateDnsName(pattern, true).replace(/\.$/, "");
  const normalizedHost = validateDnsName(hostname, false).replace(/\.$/, "");
  if (normalizedPattern === normalizedHost) {
    return true;
  }
  if (!normalizedPattern.startsWith("*.")) {
    return false;
  }
  const suffix = normalizedPattern.slice(1);
  if (!normalizedHost.endsWith(suffix)) {
    return false;
  }
  const leftmost = normalizedHost.slice(0, normalizedHost.length - suffix.length);
  if (leftmost.length === 0) {
    return false;
  }
  if (leftmost.includes(".")) {
    return false;
  }
  return true;
}
export function hostnameMatchesSan(san, hostname) {
  if (!san) {
    return false;
  }
  const isIp = /^[0-9.]+$/.test(hostname) || hostname.includes(":");
  if (isIp) {
    const wanted = formatIpAddress(encodeIpAddress(hostname));
    for (const ip of san.ip || []) {
      if (formatIpAddress(encodeIpAddress(ip)) === wanted) {
        return true;
      }
    }
    return false;
  }
  for (const dns of san.dns || []) {
    if (dnsNameMatches(dns, hostname)) {
      return true;
    }
  }
  return false;
}
export function encodeCertificateExtension(oid, critical, valueDer) {
  assertBytes(valueDer, "extension value");
  const parts = [encodeOid(oid)];
  if (critical) {
    parts.push(encodeBoolean(true));
  }
  parts.push(encodeOctetString(valueDer));
  return encodeSequence(parts);
}
export function encodeBasicConstraints(isCa, pathLength = undefined) {
  const parts = [];
  if (isCa) {
    parts.push(encodeBoolean(true));
    if (pathLength !== undefined) {
      if (!Number.isSafeInteger(pathLength) || pathLength < 0) {
        fail("path length must be a non-negative integer");
      }
      parts.push(encodeInteger(BigInt(pathLength)));
    }
  } else if (pathLength !== undefined) {
    fail("path length is only allowed for ca certificates");
  }
  return encodeSequence(parts);
}
export const KeyUsageBits = {
  DIGITAL_SIGNATURE: 0,
  NON_REPUDIATION: 1,
  KEY_ENCIPHERMENT: 2,
  DATA_ENCIPHERMENT: 3,
  KEY_AGREEMENT: 4,
  KEY_CERT_SIGN: 5,
  CRL_SIGN: 6,
  ENCIPHER_ONLY: 7,
  DECIPHER_ONLY: 8,
};
export function encodeKeyUsage(bitNames) {
  const flags = new Array(9).fill(false);
  for (const name of bitNames) {
    const index = KeyUsageBits[name];
    if (index === undefined) {
      fail(`unknown key usage ${name}`);
    }
    flags[index] = true;
  }
  return bitStringFromBitFlags(flags);
}
export function subjectKeyIdFromPublicKey(publicKey) {
  assertBytes(publicKey, "public key");
  return sha256(publicKey).subarray(0, 20);
}
function buildExtensions(options, subjectPublicKey) {
  const extensions = [];
  if (options.san) {
    extensions.push(encodeCertificateExtension(Oid.SUBJECT_ALT_NAME, false, encodeGeneralNames(options.san)));
  }
  const isCa = Boolean(options.isCa);
  extensions.push(encodeCertificateExtension(Oid.BASIC_CONSTRAINTS, true, encodeBasicConstraints(isCa, options.pathLength)));
  const keyUsage = options.keyUsage || (isCa ? ["KEY_CERT_SIGN", "CRL_SIGN"] : ["DIGITAL_SIGNATURE"]);
  extensions.push(encodeCertificateExtension(Oid.KEY_USAGE, true, encodeKeyUsage(keyUsage)));
  if (options.extKeyUsage && options.extKeyUsage.length > 0) {
    const usages = options.extKeyUsage.map((usage) => encodeOid(usage));
    extensions.push(encodeCertificateExtension(Oid.EXT_KEY_USAGE, false, encodeSequence(usages)));
  }
  const ski = subjectKeyIdFromPublicKey(subjectPublicKey);
  extensions.push(encodeCertificateExtension(Oid.SUBJECT_KEY_ID, false, encodeOctetString(ski)));
  if (options.authorityKeyId) {
    const akiContent = encodeSequence([encodeContext(0, false, options.authorityKeyId)]);
    extensions.push(encodeCertificateExtension(Oid.AUTHORITY_KEY_ID, false, akiContent));
  }
  if (options.extraExtensions) {
    for (const extra of options.extraExtensions) {
      extensions.push(encodeCertificateExtension(extra.oid, Boolean(extra.critical), extra.valueDer));
    }
  }
  return extensions;
}
export function signData(keyType, privateKey, data) {
  assertBytes(data, "data to sign");
  if (keyType === "ed25519") {
    assertLength(privateKey, 32, "ed25519 seed");
    return ed25519Sign(privateKey, data);
  }
  if (keyType === "p256") {
    assertLength(privateKey, 32, "p256 private key");
    const signature = ecdsaP256Sign(privateKey, data);
    return encodeSequence([encodeInteger(signature.r), encodeInteger(signature.s)]);
  }
  fail(`unknown signing key type ${keyType}`);
}
export function verifyData(keyType, publicKey, data, signatureBytes) {
  assertBytes(data, "signed data");
  assertBytes(signatureBytes, "signature");
  if (keyType === "ed25519") {
    return ed25519Verify(publicKey, data, signatureBytes);
  }
  if (keyType === "p256") {
    let node;
    try {
      node = parseAsn1(signatureBytes);
    } catch {
      return false;
    }
    const parts = node.children();
    if (parts.length !== 2) {
      return false;
    }
    const signature = { r: parts[0].asInteger(), s: parts[1].asInteger() };
    return ecdsaP256Verify(publicKey, data, signature);
  }
  fail(`unknown verification key type ${keyType}`);
}
export function publicKeyForPrivate(keyType, privateKey) {
  if (keyType === "ed25519") {
    return ed25519PublicKeyFromSeed(privateKey);
  }
  if (keyType === "p256") {
    return p256PublicKeyFromPrivate(privateKey);
  }
  fail(`unknown key type ${keyType}`);
}
export function createCertificate(options) {
  if (!options || typeof options !== "object") {
    fail("certificate options are required");
  }
  const subjectKeyType = options.subjectKeyType;
  const subjectPublicKey = options.subjectPublicKey;
  const issuerKeyType = options.issuerKeyType;
  const issuerPrivateKey = options.issuerPrivateKey;
  if (!subjectKeyType || !subjectPublicKey) {
    fail("subject key type and public key are required");
  }
  if (!issuerKeyType || !issuerPrivateKey) {
    fail("issuer key type and private key are required");
  }
  const notBefore = options.notBefore || new Date(Date.now() - 60000);
  const notAfter = options.notAfter || new Date(Date.now() + 365 * 24 * 3600 * 1000);
  if (!(notBefore instanceof Date) || !(notAfter instanceof Date)) {
    fail("certificate validity needs Date values");
  }
  if (notAfter.getTime() <= notBefore.getTime()) {
    fail("certificate notAfter must be after notBefore");
  }
  const serial = options.serial === undefined ? 1n : BigInt(options.serial);
  if (serial <= 0n) {
    fail("certificate serial must be positive");
  }
  const issuerName = options.issuerName || options.subjectName;
  if (!options.subjectName || !issuerName) {
    fail("subject and issuer names are required");
  }
  const signatureOid = signatureAlgorithmOid(issuerKeyType);
  const authorityKeyId = options.authorityKeyId || subjectKeyIdFromPublicKey(publicKeyForPrivate(issuerKeyType, issuerPrivateKey));
  const extensions = buildExtensions({ ...options, authorityKeyId }, subjectPublicKey);
  const tbsParts = [];
  tbsParts.push(encodeExplicitContext(0, encodeInteger(2n)));
  tbsParts.push(encodeInteger(serial));
  tbsParts.push(algorithmIdentifier(signatureOid));
  tbsParts.push(encodeName(issuerName));
  tbsParts.push(encodeSequence([encodeTime(notBefore), encodeTime(notAfter)]));
  tbsParts.push(encodeName(options.subjectName));
  tbsParts.push(encodeSubjectPublicKeyInfo(subjectKeyType, subjectPublicKey));
  tbsParts.push(encodeExplicitContext(3, encodeSequence(extensions)));
  const tbs = encodeSequence(tbsParts);
  const signature = signData(issuerKeyType, issuerPrivateKey, tbs);
  const der = encodeSequence([
    tbs,
    algorithmIdentifier(signatureOid),
    encodeBitString(signature, 0),
  ]);
  return parseCertificate(der);
}
export function createSelfSignedCertificate(options) {
  if (!options.keyType || !options.privateKey) {
    fail("self signed certificate needs keyType and privateKey");
  }
  const publicKey = publicKeyForPrivate(options.keyType, options.privateKey);
  return createCertificate({
    ...options,
    subjectKeyType: options.keyType,
    subjectPublicKey: publicKey,
    issuerKeyType: options.keyType,
    issuerPrivateKey: options.privateKey,
    issuerName: options.subjectName,
  });
}
function parseExtensions(node) {
  const extensions = new Map();
  const list = [];
  for (const extensionNode of node.children()) {
    const parts = extensionNode.children();
    if (parts.length < 2 || parts.length > 3) {
      fail("extension must have two or three parts", 50);
    }
    const oid = parts[0].asOid();
    let critical = false;
    let valueNode = parts[1];
    if (parts.length === 3) {
      critical = parts[1].asBoolean();
      valueNode = parts[2];
    }
    const value = valueNode.asOctetString();
    if (extensions.has(oid)) {
      fail(`duplicate certificate extension ${oid}`, 50);
    }
    const entry = { oid, critical, value };
    extensions.set(oid, entry);
    list.push(entry);
  }
  return { map: extensions, list };
}
function decodeExtensionValue(entry) {
  return parseAsn1(entry.value);
}
export class Certificate {
  constructor(fields) {
    Object.assign(this, fields);
  }
  get subjectCommonName() {
    return commonNameOf(this.subject);
  }
  get issuerCommonName() {
    return commonNameOf(this.issuer);
  }
  get subjectString() {
    return formatName(this.subject);
  }
  get issuerString() {
    return formatName(this.issuer);
  }
  fingerprintSha256() {
    return sha256(this.der);
  }
  fingerprintHex() {
    return hexEncode(this.fingerprintSha256());
  }
  toPem() {
    return pemEncode("CERTIFICATE", this.der);
  }
  isExpiredAt(date = new Date()) {
    return date.getTime() > this.notAfter.getTime();
  }
  isNotYetValidAt(date = new Date()) {
    return date.getTime() < this.notBefore.getTime();
  }
  isValidAt(date = new Date()) {
    return !this.isExpiredAt(date) && !this.isNotYetValidAt(date);
  }
  verifySignatureWith(issuerCertificate) {
    if (issuerCertificate.keyType !== this.signatureKeyType) {
      return false;
    }
    return verifyData(this.signatureKeyType, issuerCertificate.publicKey, this.tbsDer, this.signature);
  }
  verifySelfSigned() {
    if (!bytesEqual(this.subjectDer, this.issuerDer)) {
      return false;
    }
    return verifyData(this.signatureKeyType, this.publicKey, this.tbsDer, this.signature);
  }
  matchesHostname(hostname) {
    if (this.san && (this.san.dns.length > 0 || this.san.ip.length > 0)) {
      return hostnameMatchesSan(this.san, hostname);
    }
    const cn = this.subjectCommonName;
    if (cn === null) {
      return false;
    }
    try {
      return dnsNameMatches(cn, hostname);
    } catch {
      return false;
    }
  }
}
export function parseCertificate(der) {
  assertBytes(der, "certificate der");
  const root = parseAsn1(der);
  root.expectUniversal(Asn1Tag.SEQUENCE, "certificate");
  const rootParts = root.children();
  if (rootParts.length !== 3) {
    fail("certificate must have tbs, algorithm and signature", 50);
  }
  const tbsNode = rootParts[0];
  const algorithmNode = rootParts[1];
  const signatureNode = rootParts[2];
  const signatureAlgorithmParts = algorithmNode.children();
  const signatureOid = signatureAlgorithmParts[0].asOid();
  const signatureKeyType = keyTypeFromSignatureOid(signatureOid);
  const signatureBits = signatureNode.asBitString();
  if (signatureBits.unusedBits !== 0) {
    fail("certificate signature bit string has unused bits", 50);
  }
  const tbsParts = tbsNode.children();
  let index = 0;
  let version = 1;
  if (tbsParts[0].isContext && tbsParts[0].tag === 0) {
    version = Number(tbsParts[0].innerNode("certificate version").asInteger()) + 1;
    index = 1;
  }
  if (tbsParts.length < index + 6) {
    fail("tbs certificate is truncated", 50);
  }
  const serial = tbsParts[index].asInteger();
  index++;
  const tbsAlgorithmOid = tbsParts[index].children()[0].asOid();
  index++;
  if (tbsAlgorithmOid !== signatureOid) {
    fail("tbs signature algorithm does not match outer algorithm", 50);
  }
  const issuerNode = tbsParts[index];
  const issuer = parseName(issuerNode);
  index++;
  const validityParts = tbsParts[index].children();
  index++;
  if (validityParts.length !== 2) {
    fail("validity must have notBefore and notAfter", 50);
  }
  const notBefore = validityParts[0].asTime();
  const notAfter = validityParts[1].asTime();
  const subjectNode = tbsParts[index];
  const subject = parseName(subjectNode);
  index++;
  const spki = parseSubjectPublicKeyInfo(tbsParts[index]);
  index++;
  let extensions = { map: new Map(), list: [] };
  for (; index < tbsParts.length; index++) {
    const part = tbsParts[index];
    if (part.isContext && part.tag === 3) {
      const sequence = part.innerNode("extensions");
      extensions = parseExtensions(sequence);
    } else if (part.isContext && (part.tag === 1 || part.tag === 2)) {
      continue;
    } else {
      fail(`unexpected tbs certificate field tag ${part.tag}`, 50);
    }
  }
  let san = null;
  let isCa = false;
  let pathLength = undefined;
  let keyUsage = null;
  let extKeyUsage = null;
  let subjectKeyId = null;
  let authorityKeyId = null;
  for (const entry of extensions.list) {
    if (entry.oid === Oid.SUBJECT_ALT_NAME) {
      san = parseGeneralNames(decodeExtensionValue(entry));
    } else if (entry.oid === Oid.BASIC_CONSTRAINTS) {
      const bcParts = decodeExtensionValue(entry).children();
      for (const bcPart of bcParts) {
        if (bcPart.isUniversal && bcPart.tag === Asn1Tag.BOOLEAN) {
          isCa = bcPart.asBoolean();
        } else if (bcPart.isUniversal && bcPart.tag === Asn1Tag.INTEGER) {
          pathLength = Number(bcPart.asInteger());
        } else {
          fail("unexpected basic constraints field", 50);
        }
      }
    } else if (entry.oid === Oid.KEY_USAGE) {
      const node = decodeExtensionValue(entry);
      const flags = bitFlagsFromBitString(node.content, 9);
      keyUsage = [];
      for (const [name, bit] of Object.entries(KeyUsageBits)) {
        if (flags[bit]) {
          keyUsage.push(name);
        }
      }
    } else if (entry.oid === Oid.EXT_KEY_USAGE) {
      extKeyUsage = decodeExtensionValue(entry).children().map((child) => child.asOid());
    } else if (entry.oid === Oid.SUBJECT_KEY_ID) {
      subjectKeyId = decodeExtensionValue(entry).asOctetString();
    } else if (entry.oid === Oid.AUTHORITY_KEY_ID) {
      const akiParts = decodeExtensionValue(entry).children();
      for (const akiPart of akiParts) {
        if (akiPart.isContext && akiPart.tag === 0) {
          authorityKeyId = cloneBytes(akiPart.content);
        }
      }
    } else if (entry.critical) {
      fail(`unknown critical certificate extension ${entry.oid}`, 47);
    }
  }
  return new Certificate({
    der: cloneBytes(der),
    tbsDer: cloneBytes(tbsNode.raw),
    version,
    serial,
    signatureOid,
    signatureKeyType,
    signature: signatureBits.bytes,
    issuer,
    issuerDer: cloneBytes(issuerNode.raw),
    subject,
    subjectDer: cloneBytes(subjectNode.raw),
    notBefore,
    notAfter,
    keyType: spki.keyType,
    publicKey: spki.publicKey,
    san,
    isCa,
    pathLength,
    keyUsage,
    extKeyUsage,
    subjectKeyId,
    authorityKeyId,
    extensions: extensions.list,
  });
}
export function parseCertificatePem(pemText) {
  const decoded = pemDecode(pemText, "CERTIFICATE");
  return parseCertificate(decoded.der);
}
export function verifyCertificateChain(chain, options = {}) {
  if (!Array.isArray(chain) || chain.length === 0) {
    fail("certificate chain must be a non-empty array", 47);
  }
  const date = options.date || new Date();
  const trustedRoots = options.trustedRoots || [];
  const hostname = options.hostname;
  const requiredEku = options.requiredEku;
  for (let i = 0; i < chain.length; i++) {
    const cert = chain[i];
    if (!(cert instanceof Certificate)) {
      fail("chain entries must be Certificate objects");
    }
    if (cert.isNotYetValidAt(date)) {
      fail(`certificate ${cert.subjectString} is not yet valid`, 47);
    }
    if (cert.isExpiredAt(date)) {
      fail(`certificate ${cert.subjectString} is expired`, 47);
    }
    if (i > 0 && !cert.isCa) {
      fail(`issuer certificate ${cert.subjectString} is not a ca`, 47);
    }
    if (i > 0 && cert.keyUsage && !cert.keyUsage.includes("KEY_CERT_SIGN")) {
      fail(`issuer certificate ${cert.subjectString} cannot sign certificates`, 47);
    }
    if (cert.pathLength !== undefined && i - 1 > cert.pathLength) {
      fail(`certificate ${cert.subjectString} path length exceeded`, 47);
    }
  }
  for (let i = 0; i < chain.length - 1; i++) {
    const cert = chain[i];
    const issuer = chain[i + 1];
    if (!bytesEqual(cert.issuerDer, issuer.subjectDer)) {
      fail(`certificate ${cert.subjectString} issuer does not match next chain certificate`, 47);
    }
    if (cert.authorityKeyId && issuer.subjectKeyId) {
      if (!bytesEqual(cert.authorityKeyId, issuer.subjectKeyId)) {
        fail(`certificate ${cert.subjectString} authority key id mismatch`, 47);
      }
    }
    if (!cert.verifySignatureWith(issuer)) {
      fail(`certificate ${cert.subjectString} signature verification failed`, 47);
    }
  }
  const last = chain[chain.length - 1];
  let anchored = false;
  for (const root of trustedRoots) {
    const rootCert = root instanceof Certificate ? root : parseCertificate(root);
    if (bytesEqual(last.der, rootCert.der)) {
      anchored = true;
      break;
    }
    if (bytesEqual(last.issuerDer, rootCert.subjectDer) && last.verifySignatureWith(rootCert)) {
      if (rootCert.isExpiredAt(date) || rootCert.isNotYetValidAt(date)) {
        fail("trusted root certificate is outside validity period", 47);
      }
      anchored = true;
      break;
    }
  }
  if (trustedRoots.length > 0 && !anchored) {
    fail("certificate chain does not lead to a trusted root", 47);
  }
  if (trustedRoots.length === 0 && chain.length === 1 && options.allowSelfSigned) {
    if (!last.verifySelfSigned()) {
      fail("self signed certificate signature verification failed", 47);
    }
    anchored = true;
  }
  const leaf = chain[0];
  if (hostname !== undefined && !leaf.matchesHostname(hostname)) {
    fail(`certificate is not valid for hostname ${hostname}`, 47);
  }
  if (requiredEku !== undefined && leaf.extKeyUsage !== null) {
    if (!leaf.extKeyUsage.includes(requiredEku)) {
      fail(`certificate lacks required extended key usage ${requiredEku}`, 47);
    }
  }
  if (leaf.keyUsage && !leaf.keyUsage.includes("DIGITAL_SIGNATURE")) {
    fail("leaf certificate key usage lacks digital signature", 47);
  }
  return { ok: true, anchored, leaf, chainLength: chain.length };
}
export function certificateSummary(cert) {
  if (!(cert instanceof Certificate)) {
    fail("summary expects a Certificate");
  }
  const lines = [];
  lines.push(`subject: ${cert.subjectString}`);
  lines.push(`issuer: ${cert.issuerString}`);
  lines.push(`serial: ${cert.serial.toString()}`);
  lines.push(`version: ${cert.version}`);
  lines.push(`key type: ${cert.keyType}`);
  lines.push(`signature algorithm: ${cert.signatureOid}`);
  lines.push(`not before: ${cert.notBefore.toISOString()}`);
  lines.push(`not after: ${cert.notAfter.toISOString()}`);
  lines.push(`ca: ${cert.isCa}`);
  if (cert.san) {
    lines.push(`san dns: ${cert.san.dns.join(", ")}`);
    lines.push(`san ip: ${cert.san.ip.join(", ")}`);
  }
  lines.push(`sha256 fingerprint: ${cert.fingerprintHex()}`);
  return lines.join("\n");
}
