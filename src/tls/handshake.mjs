import {
  ByteReader,
  ByteWriter,
  assertBytes,
  assertLength,
  assertRange,
  bytesEqual,
  cloneBytes,
  concatBytes,
  constantTimeEqual,
  fail,
  utf8Decode,
  utf8Encode,
} from "./bytes.mjs";
import {
  emptyHash,
  hkdfExpand,
  hkdfExtract,
  hmacSha256,
  sha256,
} from "./hash.mjs";

export const TLS_VERSION_1_3 = 0x0304;
export const TLS_VERSION_1_2 = 0x0303;
export const CIPHER_TLS_CHACHA20_POLY1305_SHA256 = 0x1303;
export const CIPHER_TLS_AES_128_GCM_SHA256 = 0x1301;
export const CIPHER_TLS_AES_256_GCM_SHA384 = 0x1302;
export const GROUP_X25519 = 0x001d;
export const GROUP_SECP256R1 = 0x0017;
export const GROUP_SECP384R1 = 0x0018;
export const SIG_ED25519 = 0x0807;
export const SIG_ECDSA_SECP256R1_SHA256 = 0x0403;
export const SIG_RSA_PSS_RSAE_SHA256 = 0x0804;
export const HandshakeType = {
  CLIENT_HELLO: 1,
  SERVER_HELLO: 2,
  NEW_SESSION_TICKET: 4,
  END_OF_EARLY_DATA: 5,
  ENCRYPTED_EXTENSIONS: 8,
  CERTIFICATE: 11,
  CERTIFICATE_REQUEST: 13,
  CERTIFICATE_VERIFY: 15,
  FINISHED: 20,
  KEY_UPDATE: 24,
  MESSAGE_HASH: 254,
};
export const ExtensionType = {
  SERVER_NAME: 0,
  SUPPORTED_GROUPS: 10,
  SIGNATURE_ALGORITHMS: 13,
  ALPN: 16,
  SIGNED_CERTIFICATE_TIMESTAMP: 18,
  PRE_SHARED_KEY: 41,
  EARLY_DATA: 42,
  SUPPORTED_VERSIONS: 43,
  COOKIE: 44,
  PSK_KEY_EXCHANGE_MODES: 45,
  CERTIFICATE_AUTHORITIES: 47,
  KEY_SHARE: 51,
};
export const AlertLevel = {
  WARNING: 1,
  FATAL: 2,
};
export const AlertDescription = {
  CLOSE_NOTIFY: 0,
  UNEXPECTED_MESSAGE: 10,
  BAD_RECORD_MAC: 20,
  RECORD_OVERFLOW: 22,
  HANDSHAKE_FAILURE: 40,
  BAD_CERTIFICATE: 42,
  UNSUPPORTED_CERTIFICATE: 43,
  CERTIFICATE_REVOKED: 44,
  CERTIFICATE_EXPIRED: 45,
  CERTIFICATE_UNKNOWN: 46,
  ILLEGAL_PARAMETER: 47,
  UNKNOWN_CA: 48,
  DECODE_ERROR: 50,
  DECRYPT_ERROR: 51,
  PROTOCOL_VERSION: 70,
  INTERNAL_ERROR: 80,
  MISSING_EXTENSION: 109,
  UNSUPPORTED_EXTENSION: 110,
  UNRECOGNIZED_NAME: 112,
  BAD_CERTIFICATE_STATUS_RESPONSE: 113,
  UNKNOWN_PSK_IDENTITY: 115,
  CERTIFICATE_REQUIRED: 116,
  NO_APPLICATION_PROTOCOL: 120,
};
export const HELLO_RETRY_REQUEST_RANDOM = Uint8Array.of(
  0xcf, 0x21, 0xad, 0x74, 0xe5, 0x9a, 0x61, 0x11,
  0xbe, 0x1d, 0x8c, 0x02, 0x1e, 0x65, 0xb8, 0x91,
  0xc2, 0xa2, 0x11, 0x16, 0x7a, 0xbb, 0x8c, 0x5e,
  0x07, 0x9e, 0x09, 0xe2, 0xc8, 0xa8, 0x33, 0x9c,
);
export function alertName(description) {
  for (const [name, value] of Object.entries(AlertDescription)) {
    if (value === description) {
      return name.toLowerCase();
    }
  }
  return `alert_${description}`;
}
export function encodeHandshakeMessage(type, body) {
  assertRange(type, 0, 255, "handshake type");
  assertBytes(body, "handshake body");
  const writer = new ByteWriter();
  writer.writeByte(type);
  writer.writeVector24(body);
  return writer.build();
}
export function parseHandshakeMessage(bytes) {
  assertBytes(bytes, "handshake message");
  const reader = new ByteReader(bytes, "handshake message");
  const type = reader.readByte("handshake type");
  const body = reader.readVector24("handshake body");
  reader.ensureDone("handshake message");
  return { type, body, raw: cloneBytes(bytes) };
}
export function encodeExtension(type, data) {
  assertRange(type, 0, 65535, "extension type");
  assertBytes(data, "extension data");
  const writer = new ByteWriter();
  writer.writeU16(type);
  writer.writeVector16(data);
  return writer.build();
}
export function encodeExtensions(extensions) {
  const writer = new ByteWriter();
  const encoded = [];
  const seen = new Set();
  for (const extension of extensions) {
    if (seen.has(extension.type)) {
      fail(`duplicate extension type ${extension.type}`, 47);
    }
    seen.add(extension.type);
    encoded.push(encodeExtension(extension.type, extension.data));
  }
  writer.writeVector16(concatBytes(encoded));
  return writer.build();
}
export function parseExtensions(reader, what = "extensions") {
  const extensionsReader = reader.vectorReader16(what);
  const extensions = [];
  const byType = new Map();
  while (!extensionsReader.eof()) {
    const type = extensionsReader.readU16("extension type");
    const data = extensionsReader.readVector16("extension data");
    if (byType.has(type)) {
      fail(`duplicate extension type ${type}`, 47);
    }
    const extension = { type, data };
    extensions.push(extension);
    byType.set(type, extension);
  }
  return { list: extensions, byType };
}
export function encodeServerNameExtension(serverName) {
  if (typeof serverName !== "string" || serverName.length === 0) {
    fail("server name must be a non-empty string");
  }
  const nameWriter = new ByteWriter();
  nameWriter.writeByte(0);
  nameWriter.writeVector16(utf8Encode(serverName));
  const writer = new ByteWriter();
  writer.writeVector16(nameWriter.build());
  return writer.build();
}
export function parseServerNameExtension(data) {
  const reader = new ByteReader(data, "server_name extension");
  const listReader = reader.vectorReader16("server name list");
  reader.ensureDone("server_name extension");
  const names = [];
  while (!listReader.eof()) {
    const nameType = listReader.readByte("server name type");
    const nameBytes = listReader.readVector16("server name");
    if (nameType === 0) {
      names.push(utf8Decode(nameBytes));
    }
  }
  if (names.length === 0) {
    fail("server_name extension has no host name", 47);
  }
  return names[0];
}
export function encodeSupportedVersionsClient(versions) {
  if (!Array.isArray(versions) || versions.length === 0) {
    fail("supported versions must be a non-empty array");
  }
  const writer = new ByteWriter();
  const inner = new ByteWriter();
  for (const version of versions) {
    inner.writeU16(version);
  }
  writer.writeVector8(inner.build());
  return writer.build();
}
export function parseSupportedVersionsClient(data) {
  const reader = new ByteReader(data, "supported_versions extension");
  const inner = reader.vectorReader8("supported versions list");
  reader.ensureDone("supported_versions extension");
  const versions = [];
  while (!inner.eof()) {
    versions.push(inner.readU16("supported version"));
  }
  if (versions.length === 0) {
    fail("supported_versions list is empty", 47);
  }
  return versions;
}
export function encodeSupportedVersionsServer(version) {
  const writer = new ByteWriter();
  writer.writeU16(version);
  return writer.build();
}
export function parseSupportedVersionsServer(data) {
  const reader = new ByteReader(data, "supported_versions extension");
  const version = reader.readU16("selected version");
  reader.ensureDone("supported_versions extension");
  return version;
}
export function encodeSupportedGroups(groups) {
  if (!Array.isArray(groups) || groups.length === 0) {
    fail("supported groups must be a non-empty array");
  }
  const inner = new ByteWriter();
  for (const group of groups) {
    inner.writeU16(group);
  }
  const writer = new ByteWriter();
  writer.writeVector16(inner.build());
  return writer.build();
}
export function parseSupportedGroups(data) {
  const reader = new ByteReader(data, "supported_groups extension");
  const inner = reader.vectorReader16("supported groups list");
  reader.ensureDone("supported_groups extension");
  const groups = [];
  while (!inner.eof()) {
    groups.push(inner.readU16("supported group"));
  }
  if (groups.length === 0) {
    fail("supported_groups list is empty", 47);
  }
  return groups;
}
export function encodeSignatureAlgorithms(algorithms) {
  if (!Array.isArray(algorithms) || algorithms.length === 0) {
    fail("signature algorithms must be a non-empty array");
  }
  const inner = new ByteWriter();
  for (const algorithm of algorithms) {
    inner.writeU16(algorithm);
  }
  const writer = new ByteWriter();
  writer.writeVector16(inner.build());
  return writer.build();
}
export function parseSignatureAlgorithms(data) {
  const reader = new ByteReader(data, "signature_algorithms extension");
  const inner = reader.vectorReader16("signature algorithms list");
  reader.ensureDone("signature_algorithms extension");
  const algorithms = [];
  while (!inner.eof()) {
    algorithms.push(inner.readU16("signature algorithm"));
  }
  if (algorithms.length === 0) {
    fail("signature_algorithms list is empty", 47);
  }
  return algorithms;
}
export function encodeAlpnExtension(protocols) {
  if (!Array.isArray(protocols) || protocols.length === 0) {
    fail("alpn protocols must be a non-empty array");
  }
  const inner = new ByteWriter();
  for (const protocol of protocols) {
    if (typeof protocol !== "string" || protocol.length === 0 || protocol.length > 255) {
      fail(`invalid alpn protocol ${protocol}`);
    }
    inner.writeVector8(utf8Encode(protocol));
  }
  const writer = new ByteWriter();
  writer.writeVector16(inner.build());
  return writer.build();
}
export function parseAlpnExtension(data) {
  const reader = new ByteReader(data, "alpn extension");
  const inner = reader.vectorReader16("alpn protocol list");
  reader.ensureDone("alpn extension");
  const protocols = [];
  while (!inner.eof()) {
    const bytes = inner.readVector8("alpn protocol");
    if (bytes.length === 0) {
      fail("alpn protocol is empty", 47);
    }
    protocols.push(utf8Decode(bytes));
  }
  if (protocols.length === 0) {
    fail("alpn protocol list is empty", 47);
  }
  return protocols;
}
export function encodeKeyShareClient(shares) {
  if (!Array.isArray(shares)) {
    fail("key shares must be an array");
  }
  const inner = new ByteWriter();
  const seenGroups = new Set();
  for (const share of shares) {
    if (seenGroups.has(share.group)) {
      fail(`duplicate key share group ${share.group}`);
    }
    seenGroups.add(share.group);
    inner.writeU16(share.group);
    inner.writeVector16(share.keyExchange);
  }
  const writer = new ByteWriter();
  writer.writeVector16(inner.build());
  return writer.build();
}
export function parseKeyShareClient(data) {
  const reader = new ByteReader(data, "key_share extension");
  const inner = reader.vectorReader16("key share list");
  reader.ensureDone("key_share extension");
  const shares = [];
  const seenGroups = new Set();
  while (!inner.eof()) {
    const group = inner.readU16("key share group");
    const keyExchange = inner.readVector16("key exchange");
    if (seenGroups.has(group)) {
      fail(`duplicate key share group ${group}`, 47);
    }
    seenGroups.add(group);
    shares.push({ group, keyExchange });
  }
  return shares;
}
export function encodeKeyShareServer(share) {
  const writer = new ByteWriter();
  writer.writeU16(share.group);
  writer.writeVector16(share.keyExchange);
  return writer.build();
}
export function parseKeyShareServer(data) {
  const reader = new ByteReader(data, "key_share extension");
  const group = reader.readU16("key share group");
  const keyExchange = reader.readVector16("key exchange");
  reader.ensureDone("key_share extension");
  return { group, keyExchange };
}
export function encodeKeyShareHelloRetry(group) {
  const writer = new ByteWriter();
  writer.writeU16(group);
  return writer.build();
}
export function parseKeyShareHelloRetry(data) {
  const reader = new ByteReader(data, "key_share extension");
  const group = reader.readU16("selected group");
  reader.ensureDone("key_share extension");
  return group;
}
export function encodePskKeyExchangeModes(modes) {
  if (!Array.isArray(modes) || modes.length === 0) {
    fail("psk key exchange modes must be a non-empty array");
  }
  const writer = new ByteWriter();
  writer.writeVector8(Uint8Array.from(modes));
  return writer.build();
}
export function parsePskKeyExchangeModes(data) {
  const reader = new ByteReader(data, "psk_key_exchange_modes extension");
  const modes = reader.readVector8("psk key exchange modes");
  reader.ensureDone("psk_key_exchange_modes extension");
  if (modes.length === 0) {
    fail("psk_key_exchange_modes list is empty", 47);
  }
  return Array.from(modes);
}
export function encodeCookieExtension(cookie) {
  assertBytes(cookie, "cookie");
  const writer = new ByteWriter();
  writer.writeVector16(cookie);
  return writer.build();
}
export function parseCookieExtension(data) {
  const reader = new ByteReader(data, "cookie extension");
  const cookie = reader.readVector16("cookie");
  reader.ensureDone("cookie extension");
  return cookie;
}
export function encodePreSharedKeyClient(identities, binders) {
  if (!Array.isArray(identities) || identities.length === 0) {
    fail("psk identities must be a non-empty array");
  }
  const identityWriter = new ByteWriter();
  for (const identity of identities) {
    identityWriter.writeVector16(identity.identity);
    identityWriter.writeU32(identity.obfuscatedTicketAge);
  }
  const writer = new ByteWriter();
  writer.writeVector16(identityWriter.build());
  if (binders !== null && binders !== undefined) {
    if (!Array.isArray(binders) || binders.length !== identities.length) {
      fail("psk binders must match identities");
    }
    const binderWriter = new ByteWriter();
    for (const binder of binders) {
      binderWriter.writeVector8(binder);
    }
    writer.writeVector16(binderWriter.build());
  }
  return writer.build();
}
export function parsePreSharedKeyClient(data) {
  const reader = new ByteReader(data, "pre_shared_key extension");
  const identityReader = reader.vectorReader16("psk identities");
  const identities = [];
  while (!identityReader.eof()) {
    const identity = identityReader.readVector16("psk identity");
    const obfuscatedTicketAge = identityReader.readU32("obfuscated ticket age");
    identities.push({ identity, obfuscatedTicketAge });
  }
  if (identities.length === 0) {
    fail("pre_shared_key extension has no identities", 47);
  }
  const binderReader = reader.vectorReader16("psk binders");
  reader.ensureDone("pre_shared_key extension");
  const binders = [];
  while (!binderReader.eof()) {
    binders.push(binderReader.readVector8("psk binder"));
  }
  if (binders.length !== identities.length) {
    fail("psk binder count does not match identity count", 47);
  }
  for (const binder of binders) {
    if (binder.length !== 32) {
      fail("psk binder must be 32 bytes for sha256", 47);
    }
  }
  return { identities, binders };
}
export function encodePreSharedKeyServer(selectedIdentity) {
  assertRange(selectedIdentity, 0, 65535, "selected identity");
  const writer = new ByteWriter();
  writer.writeU16(selectedIdentity);
  return writer.build();
}
export function parsePreSharedKeyServer(data) {
  const reader = new ByteReader(data, "pre_shared_key extension");
  const selectedIdentity = reader.readU16("selected identity");
  reader.ensureDone("pre_shared_key extension");
  return selectedIdentity;
}
function buildClientHelloBody(options, binderMode) {
  const extensions = [];
  if (options.serverName) {
    extensions.push({ type: ExtensionType.SERVER_NAME, data: encodeServerNameExtension(options.serverName) });
  }
  extensions.push({
    type: ExtensionType.SUPPORTED_GROUPS,
    data: encodeSupportedGroups(options.supportedGroups || [GROUP_X25519, GROUP_SECP256R1]),
  });
  extensions.push({
    type: ExtensionType.SIGNATURE_ALGORITHMS,
    data: encodeSignatureAlgorithms(options.signatureAlgorithms || [SIG_ED25519, SIG_ECDSA_SECP256R1_SHA256]),
  });
  if (options.alpn && options.alpn.length > 0) {
    extensions.push({ type: ExtensionType.ALPN, data: encodeAlpnExtension(options.alpn) });
  }
  extensions.push({
    type: ExtensionType.SUPPORTED_VERSIONS,
    data: encodeSupportedVersionsClient(options.supportedVersions || [TLS_VERSION_1_3]),
  });
  if (options.pskIdentities) {
    extensions.push({
      type: ExtensionType.PSK_KEY_EXCHANGE_MODES,
      data: encodePskKeyExchangeModes([1]),
    });
  }
  if (options.cookie) {
    extensions.push({ type: ExtensionType.COOKIE, data: encodeCookieExtension(options.cookie) });
  }
  if (options.keyShares && options.keyShares.length > 0) {
    extensions.push({ type: ExtensionType.KEY_SHARE, data: encodeKeyShareClient(options.keyShares) });
  }
  if (options.extraExtensions) {
    for (const extension of options.extraExtensions) {
      extensions.push(extension);
    }
  }
  if (options.pskIdentities) {
    let binders = null;
    if (binderMode === "placeholder") {
      binders = options.pskIdentities.map(() => new Uint8Array(32));
    } else if (binderMode === "real") {
      binders = options.pskBinders;
    } else if (binderMode === "truncated") {
      binders = null;
    } else {
      fail(`unknown binder mode ${binderMode}`);
    }
    extensions.push({
      type: ExtensionType.PRE_SHARED_KEY,
      data: encodePreSharedKeyClient(options.pskIdentities, binders),
    });
  }
  const writer = new ByteWriter();
  writer.writeU16(options.legacyVersion || TLS_VERSION_1_2);
  assertLength(options.random, 32, "client random");
  writer.write(options.random);
  writer.writeVector8(options.legacySessionId || new Uint8Array(0));
  const cipherSuites = options.cipherSuites || [CIPHER_TLS_CHACHA20_POLY1305_SHA256];
  const cipherWriter = new ByteWriter();
  for (const suite of cipherSuites) {
    cipherWriter.writeU16(suite);
  }
  writer.writeVector16(cipherWriter.build());
  writer.writeVector8(Uint8Array.of(0));
  writer.write(encodeExtensions(extensions));
  return writer.build();
}
export function buildClientHello(options) {
  if (!options || !options.random) {
    fail("client hello options with random are required");
  }
  if (!options.pskIdentities) {
    const body = buildClientHelloBody(options, "none");
    return { message: encodeHandshakeMessage(HandshakeType.CLIENT_HELLO, body), body };
  }
  const truncatedBody = buildClientHelloBody(options, "truncated");
  const truncated = encodeHandshakeMessage(HandshakeType.CLIENT_HELLO, truncatedBody);
  return {
    truncated,
    finalize(binders) {
      const body = buildClientHelloBody({ ...options, pskBinders: binders }, "real");
      return encodeHandshakeMessage(HandshakeType.CLIENT_HELLO, body);
    },
  };
}
export function parseClientHello(message) {
  const parsed = parseHandshakeMessage(message);
  if (parsed.type !== HandshakeType.CLIENT_HELLO) {
    fail(`expected client hello, got handshake type ${parsed.type}`, 10);
  }
  const reader = new ByteReader(parsed.body, "client hello");
  const legacyVersion = reader.readU16("legacy version");
  const random = reader.read(32, "client random");
  const legacySessionId = reader.readVector8("legacy session id");
  if (legacySessionId.length > 32) {
    fail("legacy session id is too long", 47);
  }
  const cipherReader = reader.vectorReader16("cipher suites");
  const cipherSuites = [];
  while (!cipherReader.eof()) {
    cipherSuites.push(cipherReader.readU16("cipher suite"));
  }
  if (cipherSuites.length === 0) {
    fail("client hello has no cipher suites", 47);
  }
  const compressionMethods = reader.readVector8("compression methods");
  if (!compressionMethods.includes(0)) {
    fail("client hello compression methods lack null compression", 47);
  }
  const extensionsOffsetInBody = reader.position;
  const extensions = parseExtensions(reader, "client hello extensions");
  reader.ensureDone("client hello");
  const result = {
    raw: parsed.raw,
    body: parsed.body,
    legacyVersion,
    random,
    legacySessionId,
    cipherSuites,
    compressionMethods: Array.from(compressionMethods),
    extensions: extensions.list,
    extensionMap: extensions.byType,
    serverName: null,
    supportedVersions: null,
    supportedGroups: null,
    signatureAlgorithms: null,
    alpn: null,
    keyShares: [],
    psk: null,
    pskKeyExchangeModes: null,
    cookie: null,
    truncatedForBinder: null,
  };
  for (const extension of extensions.list) {
    if (extension.type === ExtensionType.SERVER_NAME) {
      result.serverName = parseServerNameExtension(extension.data);
    } else if (extension.type === ExtensionType.SUPPORTED_VERSIONS) {
      result.supportedVersions = parseSupportedVersionsClient(extension.data);
    } else if (extension.type === ExtensionType.SUPPORTED_GROUPS) {
      result.supportedGroups = parseSupportedGroups(extension.data);
    } else if (extension.type === ExtensionType.SIGNATURE_ALGORITHMS) {
      result.signatureAlgorithms = parseSignatureAlgorithms(extension.data);
    } else if (extension.type === ExtensionType.ALPN) {
      result.alpn = parseAlpnExtension(extension.data);
    } else if (extension.type === ExtensionType.KEY_SHARE) {
      result.keyShares = parseKeyShareClient(extension.data);
    } else if (extension.type === ExtensionType.PSK_KEY_EXCHANGE_MODES) {
      result.pskKeyExchangeModes = parsePskKeyExchangeModes(extension.data);
    } else if (extension.type === ExtensionType.COOKIE) {
      result.cookie = parseCookieExtension(extension.data);
    } else if (extension.type === ExtensionType.PRE_SHARED_KEY) {
      result.psk = parsePreSharedKeyClient(extension.data);
    }
  }
  if (result.psk !== null) {
    const lastExtension = extensions.list[extensions.list.length - 1];
    if (lastExtension.type !== ExtensionType.PRE_SHARED_KEY) {
      fail("pre_shared_key extension must be last", 47);
    }
    result.truncatedForBinder = truncateClientHelloForBinder(parsed.raw, extensionsOffsetInBody);
  }
  return result;
}
function truncateClientHelloForBinder(rawMessage, extensionsOffsetInBody) {
  const bodyReader = new ByteReader(rawMessage.subarray(4), "client hello body");
  bodyReader.skip(extensionsOffsetInBody, "client hello prefix");
  const extensionsLength = bodyReader.readU16("extensions length");
  const extensionsStart = bodyReader.position;
  let offset = extensionsStart;
  let pskExtensionStart = -1;
  let pskDataLength = 0;
  let pskDataStart = -1;
  while (offset < extensionsStart + extensionsLength) {
    const type = (rawMessage[4 + offset] << 8) | rawMessage[4 + offset + 1];
    const length = (rawMessage[4 + offset + 2] << 8) | rawMessage[4 + offset + 3];
    if (type === ExtensionType.PRE_SHARED_KEY) {
      pskExtensionStart = offset;
      pskDataLength = length;
      pskDataStart = offset + 4;
    }
    offset += 4 + length;
  }
  if (pskExtensionStart < 0) {
    fail("pre_shared_key extension not found for binder truncation", 47);
  }
  const identitiesLength = (rawMessage[4 + pskDataStart] << 8) | rawMessage[4 + pskDataStart + 1];
  const bindersStartInBody = pskDataStart + 2 + identitiesLength;
  const bindersVectorLength = pskDataLength - (2 + identitiesLength);
  const truncatedBodyLength = bindersStartInBody;
  const truncated = cloneBytes(rawMessage.subarray(0, 4 + truncatedBodyLength));
  const newBodyLength = truncatedBodyLength;
  truncated[1] = (newBodyLength >> 16) & 255;
  truncated[2] = (newBodyLength >> 8) & 255;
  truncated[3] = newBodyLength & 255;
  const newExtensionsLength = extensionsLength - bindersVectorLength;
  truncated[4 + extensionsOffsetInBody] = (newExtensionsLength >> 8) & 255;
  truncated[4 + extensionsOffsetInBody + 1] = newExtensionsLength & 255;
  const newPskDataLength = pskDataLength - bindersVectorLength;
  truncated[4 + pskExtensionStart + 2] = (newPskDataLength >> 8) & 255;
  truncated[4 + pskExtensionStart + 3] = newPskDataLength & 255;
  return truncated;
}
export function buildServerHello(options) {
  const extensions = [];
  extensions.push({
    type: ExtensionType.SUPPORTED_VERSIONS,
    data: encodeSupportedVersionsServer(options.selectedVersion || TLS_VERSION_1_3),
  });
  if (options.keyShare) {
    extensions.push({ type: ExtensionType.KEY_SHARE, data: encodeKeyShareServer(options.keyShare) });
  }
  if (options.selectedGroup !== undefined) {
    extensions.push({ type: ExtensionType.KEY_SHARE, data: encodeKeyShareHelloRetry(options.selectedGroup) });
  }
  if (options.cookie) {
    extensions.push({ type: ExtensionType.COOKIE, data: encodeCookieExtension(options.cookie) });
  }
  if (options.selectedPskIdentity !== undefined && options.selectedPskIdentity !== null) {
    extensions.push({
      type: ExtensionType.PRE_SHARED_KEY,
      data: encodePreSharedKeyServer(options.selectedPskIdentity),
    });
  }
  const writer = new ByteWriter();
  writer.writeU16(TLS_VERSION_1_2);
  assertLength(options.random, 32, "server random");
  writer.write(options.random);
  writer.writeVector8(options.legacySessionIdEcho || new Uint8Array(0));
  writer.writeU16(options.cipherSuite || CIPHER_TLS_CHACHA20_POLY1305_SHA256);
  writer.writeByte(0);
  writer.write(encodeExtensions(extensions));
  const body = writer.build();
  return encodeHandshakeMessage(HandshakeType.SERVER_HELLO, body);
}
export function buildHelloRetryRequest(options) {
  return buildServerHello({
    random: cloneBytes(HELLO_RETRY_REQUEST_RANDOM),
    legacySessionIdEcho: options.legacySessionIdEcho || new Uint8Array(0),
    cipherSuite: options.cipherSuite || CIPHER_TLS_CHACHA20_POLY1305_SHA256,
    selectedVersion: TLS_VERSION_1_3,
    selectedGroup: options.selectedGroup,
    cookie: options.cookie,
  });
}
export function isHelloRetryRequest(serverHello) {
  return bytesEqual(serverHello.random, HELLO_RETRY_REQUEST_RANDOM);
}
export function parseServerHello(message) {
  const parsed = parseHandshakeMessage(message);
  if (parsed.type !== HandshakeType.SERVER_HELLO) {
    fail(`expected server hello, got handshake type ${parsed.type}`, 10);
  }
  const reader = new ByteReader(parsed.body, "server hello");
  const legacyVersion = reader.readU16("legacy version");
  const random = reader.read(32, "server random");
  const legacySessionIdEcho = reader.readVector8("legacy session id echo");
  const cipherSuite = reader.readU16("cipher suite");
  const compressionMethod = reader.readByte("compression method");
  if (compressionMethod !== 0) {
    fail("server hello compression method must be null", 47);
  }
  const extensions = parseExtensions(reader, "server hello extensions");
  reader.ensureDone("server hello");
  const result = {
    raw: parsed.raw,
    body: parsed.body,
    legacyVersion,
    random,
    legacySessionIdEcho,
    cipherSuite,
    extensions: extensions.list,
    extensionMap: extensions.byType,
    selectedVersion: null,
    keyShare: null,
    selectedGroup: null,
    selectedPskIdentity: null,
    cookie: null,
    isHelloRetryRequest: bytesEqual(random, HELLO_RETRY_REQUEST_RANDOM),
  };
  for (const extension of extensions.list) {
    if (extension.type === ExtensionType.SUPPORTED_VERSIONS) {
      result.selectedVersion = parseSupportedVersionsServer(extension.data);
    } else if (extension.type === ExtensionType.KEY_SHARE) {
      if (result.isHelloRetryRequest) {
        result.selectedGroup = parseKeyShareHelloRetry(extension.data);
      } else {
        result.keyShare = parseKeyShareServer(extension.data);
      }
    } else if (extension.type === ExtensionType.PRE_SHARED_KEY) {
      result.selectedPskIdentity = parsePreSharedKeyServer(extension.data);
    } else if (extension.type === ExtensionType.COOKIE) {
      result.cookie = parseCookieExtension(extension.data);
    }
  }
  return result;
}
export function buildEncryptedExtensions(options = {}) {
  const extensions = [];
  if (options.alpn) {
    extensions.push({ type: ExtensionType.ALPN, data: encodeAlpnExtension([options.alpn]) });
  }
  if (options.serverNameAccepted) {
    extensions.push({ type: ExtensionType.SERVER_NAME, data: new Uint8Array(0) });
  }
  if (options.extraExtensions) {
    for (const extension of options.extraExtensions) {
      extensions.push(extension);
    }
  }
  const body = encodeExtensions(extensions);
  return encodeHandshakeMessage(HandshakeType.ENCRYPTED_EXTENSIONS, body);
}
export function parseEncryptedExtensions(message) {
  const parsed = parseHandshakeMessage(message);
  if (parsed.type !== HandshakeType.ENCRYPTED_EXTENSIONS) {
    fail(`expected encrypted extensions, got ${parsed.type}`, 10);
  }
  const reader = new ByteReader(parsed.body, "encrypted extensions");
  const extensions = parseExtensions(reader, "encrypted extensions list");
  reader.ensureDone("encrypted extensions");
  const result = {
    raw: parsed.raw,
    extensions: extensions.list,
    extensionMap: extensions.byType,
    alpn: null,
  };
  for (const extension of extensions.list) {
    if (extension.type === ExtensionType.ALPN) {
      const protocols = parseAlpnExtension(extension.data);
      if (protocols.length !== 1) {
        fail("server alpn selection must contain exactly one protocol", 47);
      }
      result.alpn = protocols[0];
    }
  }
  return result;
}
export function buildCertificateMessage(certificateDers, requestContext = new Uint8Array(0)) {
  if (!Array.isArray(certificateDers)) {
    fail("certificate ders must be an array");
  }
  const entriesWriter = new ByteWriter();
  for (const der of certificateDers) {
    assertBytes(der, "certificate der");
    entriesWriter.writeVector24(der);
    entriesWriter.write(encodeExtensions([]));
  }
  const writer = new ByteWriter();
  writer.writeVector8(requestContext);
  writer.writeVector24(entriesWriter.build());
  return encodeHandshakeMessage(HandshakeType.CERTIFICATE, writer.build());
}
export function parseCertificateMessage(message) {
  const parsed = parseHandshakeMessage(message);
  if (parsed.type !== HandshakeType.CERTIFICATE) {
    fail(`expected certificate message, got ${parsed.type}`, 10);
  }
  const reader = new ByteReader(parsed.body, "certificate message");
  const requestContext = reader.readVector8("certificate request context");
  const listReader = reader.vectorReader24("certificate list");
  reader.ensureDone("certificate message");
  const certificates = [];
  while (!listReader.eof()) {
    const der = listReader.readVector24("certificate data");
    const extensions = parseExtensions(listReader, "certificate entry extensions");
    certificates.push({ der, extensions: extensions.list });
  }
  return { raw: parsed.raw, requestContext, certificates };
}
export function buildCertificateVerify(signatureScheme, signature) {
  assertRange(signatureScheme, 0, 65535, "signature scheme");
  assertBytes(signature, "signature");
  const writer = new ByteWriter();
  writer.writeU16(signatureScheme);
  writer.writeVector16(signature);
  return encodeHandshakeMessage(HandshakeType.CERTIFICATE_VERIFY, writer.build());
}
export function parseCertificateVerify(message) {
  const parsed = parseHandshakeMessage(message);
  if (parsed.type !== HandshakeType.CERTIFICATE_VERIFY) {
    fail(`expected certificate verify, got ${parsed.type}`, 10);
  }
  const reader = new ByteReader(parsed.body, "certificate verify");
  const signatureScheme = reader.readU16("signature scheme");
  const signature = reader.readVector16("signature");
  reader.ensureDone("certificate verify");
  return { raw: parsed.raw, signatureScheme, signature };
}
export function certificateVerifyContent(role, transcriptHash) {
  assertLength(transcriptHash, 32, "transcript hash");
  if (role !== "server" && role !== "client") {
    fail("certificate verify role must be server or client");
  }
  const padding = new Uint8Array(64).fill(32);
  const context = utf8Encode(`TLS 1.3, ${role} CertificateVerify`);
  return concatBytes([padding, context, Uint8Array.of(0), transcriptHash]);
}
export function buildFinished(verifyData) {
  assertLength(verifyData, 32, "finished verify data");
  return encodeHandshakeMessage(HandshakeType.FINISHED, cloneBytes(verifyData));
}
export function parseFinished(message) {
  const parsed = parseHandshakeMessage(message);
  if (parsed.type !== HandshakeType.FINISHED) {
    fail(`expected finished, got ${parsed.type}`, 10);
  }
  if (parsed.body.length !== 32) {
    fail("finished verify data must be 32 bytes for sha256", 47);
  }
  return { raw: parsed.raw, verifyData: parsed.body };
}
export function buildNewSessionTicket(options) {
  assertRange(options.lifetime, 0, 4294967295, "ticket lifetime");
  assertRange(options.ageAdd, 0, 4294967295, "ticket age add");
  assertBytes(options.nonce, "ticket nonce");
  assertBytes(options.ticket, "ticket");
  const writer = new ByteWriter();
  writer.writeU32(options.lifetime);
  writer.writeU32(options.ageAdd);
  writer.writeVector8(options.nonce);
  writer.writeVector16(options.ticket);
  writer.write(encodeExtensions(options.extensions || []));
  return encodeHandshakeMessage(HandshakeType.NEW_SESSION_TICKET, writer.build());
}
export function parseNewSessionTicket(message) {
  const parsed = parseHandshakeMessage(message);
  if (parsed.type !== HandshakeType.NEW_SESSION_TICKET) {
    fail(`expected new session ticket, got ${parsed.type}`, 10);
  }
  const reader = new ByteReader(parsed.body, "new session ticket");
  const lifetime = reader.readU32("ticket lifetime");
  const ageAdd = reader.readU32("ticket age add");
  const nonce = reader.readVector8("ticket nonce");
  const ticket = reader.readVector16("ticket");
  const extensions = parseExtensions(reader, "ticket extensions");
  reader.ensureDone("new session ticket");
  if (ticket.length === 0) {
    fail("session ticket is empty", 47);
  }
  return { raw: parsed.raw, lifetime, ageAdd, nonce, ticket, extensions: extensions.list };
}
export function buildKeyUpdate(requested) {
  const writer = new ByteWriter();
  writer.writeByte(requested ? 1 : 0);
  return encodeHandshakeMessage(HandshakeType.KEY_UPDATE, writer.build());
}
export function parseKeyUpdate(message) {
  const parsed = parseHandshakeMessage(message);
  if (parsed.type !== HandshakeType.KEY_UPDATE) {
    fail(`expected key update, got ${parsed.type}`, 10);
  }
  if (parsed.body.length !== 1) {
    fail("key update body must be one byte", 47);
  }
  if (parsed.body[0] !== 0 && parsed.body[0] !== 1) {
    fail("key update requested flag must be 0 or 1", 47);
  }
  return { raw: parsed.raw, requested: parsed.body[0] === 1 };
}
export function buildAlert(level, description) {
  assertRange(level, 1, 2, "alert level");
  assertRange(description, 0, 255, "alert description");
  return Uint8Array.of(level, description);
}
export function parseAlert(bytes) {
  assertLength(bytes, 2, "alert");
  const level = bytes[0];
  const description = bytes[1];
  if (level !== 1 && level !== 2) {
    fail(`invalid alert level ${level}`, 47);
  }
  return { level, description, name: alertName(description), fatal: level === 2 || description !== 0 };
}
export function syntheticMessageHash(clientHelloMessage) {
  assertBytes(clientHelloMessage, "client hello");
  const digest = sha256(clientHelloMessage);
  const writer = new ByteWriter();
  writer.writeByte(HandshakeType.MESSAGE_HASH);
  writer.writeVector24(digest);
  return writer.build();
}
export function hkdfExpandLabel(secret, label, context, length) {
  assertBytes(secret, "secret");
  assertBytes(context, "context");
  assertRange(length, 0, 65535, "length");
  if (typeof label !== "string" || label.length === 0) {
    fail("hkdf label must be a non-empty string");
  }
  const fullLabel = utf8Encode(`tls13 ${label}`);
  if (fullLabel.length > 255) {
    fail("hkdf label is too long");
  }
  if (context.length > 255) {
    fail("hkdf context is too long");
  }
  const writer = new ByteWriter();
  writer.writeU16(length);
  writer.writeVector8(fullLabel);
  writer.writeVector8(context);
  return hkdfExpand(secret, writer.build(), length, "sha256");
}
export function deriveSecret(secret, label, transcriptHash) {
  assertLength(transcriptHash, 32, "transcript hash");
  return hkdfExpandLabel(secret, label, transcriptHash, 32);
}
export class KeySchedule {
  constructor(psk = null) {
    const zeros = new Uint8Array(32);
    const ikm = psk === null || psk === undefined ? zeros : assertLength(psk, 32, "psk");
    this.earlySecret = hkdfExtract(zeros, ikm, "sha256");
    this.handshakeSecret = null;
    this.masterSecret = null;
    this.clientHandshakeTrafficSecret = null;
    this.serverHandshakeTrafficSecret = null;
    this.clientApplicationTrafficSecret = null;
    this.serverApplicationTrafficSecret = null;
    this.exporterMasterSecret = null;
    this.resumptionMasterSecret = null;
  }
  binderKey() {
    return deriveSecret(this.earlySecret, "res binder", emptyHash("sha256"));
  }
  externalBinderKey() {
    return deriveSecret(this.earlySecret, "ext binder", emptyHash("sha256"));
  }
  clientEarlyTrafficSecret(transcriptHash) {
    return deriveSecret(this.earlySecret, "c e traffic", transcriptHash);
  }
  earlyExporterMasterSecret(transcriptHash) {
    return deriveSecret(this.earlySecret, "e exp master", transcriptHash);
  }
  deriveHandshakeSecret(sharedSecret, transcriptHash) {
    assertBytes(sharedSecret, "shared secret");
    const derived = deriveSecret(this.earlySecret, "derived", emptyHash("sha256"));
    this.handshakeSecret = hkdfExtract(derived, sharedSecret, "sha256");
    this.clientHandshakeTrafficSecret = deriveSecret(this.handshakeSecret, "c hs traffic", transcriptHash);
    this.serverHandshakeTrafficSecret = deriveSecret(this.handshakeSecret, "s hs traffic", transcriptHash);
    return {
      handshakeSecret: this.handshakeSecret,
      clientHandshakeTrafficSecret: this.clientHandshakeTrafficSecret,
      serverHandshakeTrafficSecret: this.serverHandshakeTrafficSecret,
    };
  }
  deriveMasterSecret(transcriptHash) {
    if (this.handshakeSecret === null) {
      fail("handshake secret not derived yet");
    }
    const derived = deriveSecret(this.handshakeSecret, "derived", emptyHash("sha256"));
    this.masterSecret = hkdfExtract(derived, new Uint8Array(32), "sha256");
    this.clientApplicationTrafficSecret = deriveSecret(this.masterSecret, "c ap traffic", transcriptHash);
    this.serverApplicationTrafficSecret = deriveSecret(this.masterSecret, "s ap traffic", transcriptHash);
    this.exporterMasterSecret = deriveSecret(this.masterSecret, "exp master", transcriptHash);
    return {
      masterSecret: this.masterSecret,
      clientApplicationTrafficSecret: this.clientApplicationTrafficSecret,
      serverApplicationTrafficSecret: this.serverApplicationTrafficSecret,
      exporterMasterSecret: this.exporterMasterSecret,
    };
  }
  deriveResumptionMasterSecret(transcriptHash) {
    if (this.masterSecret === null) {
      fail("master secret not derived yet");
    }
    this.resumptionMasterSecret = deriveSecret(this.masterSecret, "res master", transcriptHash);
    return this.resumptionMasterSecret;
  }
  pskFromResumptionNonce(nonce) {
    if (this.resumptionMasterSecret === null) {
      fail("resumption master secret not derived yet");
    }
    assertBytes(nonce, "resumption nonce");
    return hkdfExpandLabel(this.resumptionMasterSecret, "resumption", nonce, 32);
  }
  exporterSecret(label, contextHash, length) {
    if (this.exporterMasterSecret === null) {
      fail("exporter master secret not derived yet");
    }
    const derived = deriveSecret(this.exporterMasterSecret, label, emptyHash("sha256"));
    return hkdfExpandLabel(derived, "exporter", contextHash, length);
  }
}
export function trafficKeysFromSecret(secret) {
  assertLength(secret, 32, "traffic secret");
  const key = hkdfExpandLabel(secret, "key", new Uint8Array(0), 32);
  const iv = hkdfExpandLabel(secret, "iv", new Uint8Array(0), 12);
  return { key, iv };
}
export function finishedKeyFromSecret(secret) {
  assertLength(secret, 32, "traffic secret");
  return hkdfExpandLabel(secret, "finished", new Uint8Array(0), 32);
}
export function finishedVerifyData(trafficSecret, transcriptHash) {
  assertLength(transcriptHash, 32, "transcript hash");
  const finishedKey = finishedKeyFromSecret(trafficSecret);
  return hmacSha256(finishedKey, transcriptHash);
}
export function verifyFinished(trafficSecret, transcriptHash, verifyData) {
  assertLength(verifyData, 32, "verify data");
  const expected = finishedVerifyData(trafficSecret, transcriptHash);
  return constantTimeEqual(expected, verifyData);
}
export function pskBinderValue(psk, truncatedClientHello) {
  assertLength(psk, 32, "psk");
  assertBytes(truncatedClientHello, "truncated client hello");
  const schedule = new KeySchedule(psk);
  const binderKey = schedule.binderKey();
  const transcriptHash = sha256(truncatedClientHello);
  return finishedVerifyData(binderKey, transcriptHash);
}
export function nextTrafficSecret(secret) {
  assertLength(secret, 32, "traffic secret");
  return hkdfExpandLabel(secret, "traffic upd", new Uint8Array(0), 32);
}
export function negotiateAlpn(clientProtocols, serverProtocols) {
  if (!clientProtocols || clientProtocols.length === 0) {
    return null;
  }
  if (!serverProtocols || serverProtocols.length === 0) {
    return null;
  }
  for (const serverProtocol of serverProtocols) {
    if (clientProtocols.includes(serverProtocol)) {
      return serverProtocol;
    }
  }
  fail("no overlapping alpn protocol", AlertDescription.NO_APPLICATION_PROTOCOL);
}
export function negotiateCipherSuite(clientSuites, serverSuites) {
  if (!Array.isArray(clientSuites) || !Array.isArray(serverSuites)) {
    fail("cipher suites must be arrays");
  }
  for (const serverSuite of serverSuites) {
    if (clientSuites.includes(serverSuite)) {
      return serverSuite;
    }
  }
  fail("no overlapping cipher suite", AlertDescription.HANDSHAKE_FAILURE);
}
export function signatureSchemeForKeyType(keyType) {
  if (keyType === "ed25519") {
    return SIG_ED25519;
  }
  if (keyType === "p256") {
    return SIG_ECDSA_SECP256R1_SHA256;
  }
  fail(`no signature scheme for key type ${keyType}`);
}
export function keyTypeForSignatureScheme(scheme) {
  if (scheme === SIG_ED25519) {
    return "ed25519";
  }
  if (scheme === SIG_ECDSA_SECP256R1_SHA256) {
    return "p256";
  }
  fail(`unsupported signature scheme ${scheme}`, 47);
}
