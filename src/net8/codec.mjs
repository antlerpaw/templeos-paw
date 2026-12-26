import { MqttError, fail, validateTopicFilter, validateTopicName, toBytes, cloneProperties } from "./topic.mjs";
export const PACKET_TYPES = {
  connect: 1, connack: 2, publish: 3, puback: 4, pubrec: 5, pubrel: 6, pubcomp: 7,
  subscribe: 8, suback: 9, unsubscribe: 10, unsuback: 11, pingreq: 12, pingresp: 13,
  disconnect: 14, auth: 15,
};
export const PACKET_NAMES = Object.fromEntries(Object.entries(PACKET_TYPES).map(([k, v]) => [v, k]));
export const REASON_CODES = {
  success: 0x00, normalDisconnection: 0x00, grantedQos0: 0x00, grantedQos1: 0x01, grantedQos2: 0x02,
  disconnectWithWill: 0x04, noMatchingSubscribers: 0x10, noSubscriptionExisted: 0x11,
  continueAuthentication: 0x18, reAuthenticate: 0x19, unspecifiedError: 0x80, malformedPacket: 0x81,
  protocolError: 0x82, implementationSpecificError: 0x83, unsupportedProtocolVersion: 0x84,
  clientIdentifierNotValid: 0x85, badUserNameOrPassword: 0x86, notAuthorized: 0x87,
  serverUnavailable: 0x88, serverBusy: 0x89, banned: 0x8a, serverShuttingDown: 0x8b,
  badAuthenticationMethod: 0x8c, keepAliveTimeout: 0x8d, sessionTakenOver: 0x8e,
  topicFilterInvalid: 0x8f, topicNameInvalid: 0x90, packetIdentifierInUse: 0x91,
  packetIdentifierNotFound: 0x92, receiveMaximumExceeded: 0x93, topicAliasInvalid: 0x94,
  packetTooLarge: 0x95, messageRateTooHigh: 0x96, quotaExceeded: 0x97, administrativeAction: 0x98,
  payloadFormatInvalid: 0x99, retainNotSupported: 0x9a, qosNotSupported: 0x9b,
  useAnotherServer: 0x9c, serverMoved: 0x9d, sharedSubscriptionsNotSupported: 0x9e,
  connectionRateExceeded: 0x9f, maximumConnectTime: 0xa0, subscriptionIdentifiersNotSupported: 0xa1,
  wildcardSubscriptionsNotSupported: 0xa2,
};
export const CONNACK_V3_CODES = { accepted: 0, badProtocolVersion: 1, identifierRejected: 2, serverUnavailable: 3, badCredentials: 4, notAuthorized: 5 };
export function reasonName(code) {
  for (const [name, value] of Object.entries(REASON_CODES)) if (value === code) return name;
  return `unknown-0x${Number(code).toString(16)}`;
}
export const PROPERTY_DEFS = [
  [1, "payloadFormatIndicator", "byte"], [2, "messageExpiryInterval", "fourByte"],
  [3, "contentType", "utf8"], [8, "responseTopic", "utf8"], [9, "correlationData", "binary"],
  [11, "subscriptionIdentifier", "vbi", true], [17, "sessionExpiryInterval", "fourByte"],
  [18, "assignedClientIdentifier", "utf8"], [19, "serverKeepAlive", "twoByte"],
  [21, "authenticationMethod", "utf8"], [22, "authenticationData", "binary"],
  [23, "requestProblemInformation", "byte"], [24, "willDelayInterval", "fourByte"],
  [25, "requestResponseInformation", "byte"], [26, "responseInformation", "utf8"],
  [28, "serverReference", "utf8"], [31, "reasonString", "utf8"], [33, "receiveMaximum", "twoByte"],
  [34, "topicAliasMaximum", "twoByte"], [35, "topicAlias", "twoByte"], [36, "maximumQos", "byte"],
  [37, "retainAvailable", "byte"], [38, "userProperties", "pair", true],
  [39, "maximumPacketSize", "fourByte"], [40, "wildcardSubscriptionAvailable", "byte"],
  [41, "subscriptionIdentifierAvailable", "byte"], [42, "sharedSubscriptionAvailable", "byte"],
];
const PROP_BY_ID = new Map(PROPERTY_DEFS.map(([id, name, type, repeat]) => [id, { id, name, type, repeat: !!repeat }]));
const PROP_BY_NAME = new Map(PROPERTY_DEFS.map(([id, name, type, repeat]) => [name, { id, name, type, repeat: !!repeat }]));
export function propertyDef(idOrName) {
  return typeof idOrName === "number" ? PROP_BY_ID.get(idOrName) : PROP_BY_NAME.get(idOrName);
}
export function encodeVariableByteInteger(value) {
  if (!Number.isInteger(value) || value < 0 || value > 268435455) fail(`variable byte integer out of range: ${value}`, "malformed", 0x81);
  const out = [];
  let rest = value;
  do {
    let byte = rest % 128;
    rest = Math.floor(rest / 128);
    if (rest > 0) byte |= 0x80;
    out.push(byte);
  } while (rest > 0);
  return Uint8Array.from(out);
}
export function decodeVariableByteInteger(bytes, offset = 0) {
  let value = 0;
  let multiplier = 1;
  let pos = offset;
  for (let i = 0; i < 4; i++) {
    if (pos >= bytes.length) fail("truncated variable byte integer", "malformed", 0x81);
    const byte = bytes[pos++];
    value += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) return { value, bytesRead: pos - offset, nextOffset: pos };
    multiplier *= 128;
  }
  fail("variable byte integer longer than four bytes", "malformed", 0x81);
}
export class Writer {
  constructor() { this.chunks = []; this.length = 0; }
  raw(bytes) { const b = toBytes(bytes); this.chunks.push(b); this.length += b.length; return this; }
  byte(value) {
    if (!Number.isInteger(value) || value < 0 || value > 255) fail(`byte out of range: ${value}`, "malformed", 0x81);
    return this.raw(Uint8Array.of(value));
  }
  twoByte(value) {
    if (!Number.isInteger(value) || value < 0 || value > 65535) fail(`two byte integer out of range: ${value}`, "malformed", 0x81);
    return this.raw(Uint8Array.of(value >> 8, value & 0xff));
  }
  fourByte(value) {
    if (!Number.isInteger(value) || value < 0 || value > 4294967295) fail(`four byte integer out of range: ${value}`, "malformed", 0x81);
    return this.raw(Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff));
  }
  vbi(value) { return this.raw(encodeVariableByteInteger(value)); }
  utf8(text) {
    const data = new TextEncoder().encode(String(text ?? ""));
    if (data.length > 65535) fail("utf8 field too long", "malformed", 0x81);
    this.twoByte(data.length);
    return this.raw(data);
  }
  binary(data) {
    const bytes = toBytes(data);
    if (bytes.length > 65535) fail("binary field too long", "malformed", 0x81);
    this.twoByte(bytes.length);
    return this.raw(bytes);
  }
  pair(key, value) { this.utf8(key); return this.utf8(value); }
  build() {
    const out = new Uint8Array(this.length);
    let pos = 0;
    for (const chunk of this.chunks) { out.set(chunk, pos); pos += chunk.length; }
    return out;
  }
}
export class Reader {
  constructor(bytes, offset = 0, end = null) {
    this.bytes = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes ?? []);
    this.pos = offset;
    this.end = end ?? this.bytes.length;
  }
  remaining() { return this.end - this.pos; }
  done() { return this.pos >= this.end; }
  need(count) { if (this.remaining() < count) fail("truncated packet", "malformed", 0x81); }
  byte() { this.need(1); return this.bytes[this.pos++]; }
  peek() { this.need(1); return this.bytes[this.pos]; }
  twoByte() { this.need(2); const v = (this.bytes[this.pos] << 8) | this.bytes[this.pos + 1]; this.pos += 2; return v; }
  fourByte() {
    this.need(4);
    const v = ((this.bytes[this.pos] << 24) >>> 0) + (this.bytes[this.pos + 1] << 16) + (this.bytes[this.pos + 2] << 8) + this.bytes[this.pos + 3];
    this.pos += 4;
    return v >>> 0;
  }
  vbi() {
    const decoded = decodeVariableByteInteger(this.bytes.subarray(0, this.end), this.pos);
    this.pos = decoded.nextOffset;
    return decoded.value;
  }
  raw(count) { this.need(count); const out = this.bytes.slice(this.pos, this.pos + count); this.pos += count; return out; }
  rest() { return this.raw(this.remaining()); }
  utf8() {
    const length = this.twoByte();
    const data = this.raw(length);
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(data); }
    catch { fail("invalid utf8 in packet", "malformed", 0x81); }
    if (text.includes("\u0000")) fail("utf8 field contains U+0000", "malformed", 0x81);
    return text;
  }
  binary() { const length = this.twoByte(); return this.raw(length); }
  pair() { return [this.utf8(), this.utf8()]; }
  expectDone() { if (!this.done()) fail("trailing bytes in packet", "malformed", 0x81); }
}
function writePropertyValue(writer, def, value) {
  if (def.type === "byte") writer.byte(value);
  else if (def.type === "twoByte") writer.twoByte(value);
  else if (def.type === "fourByte") writer.fourByte(value);
  else if (def.type === "vbi") writer.vbi(value);
  else if (def.type === "utf8") writer.utf8(value);
  else if (def.type === "binary") writer.binary(value);
  else if (def.type === "pair") writer.pair(value[0], value[1]);
  else fail(`unknown property type ${def.type}`, "malformed", 0x81);
}
function readPropertyValue(reader, def) {
  if (def.type === "byte") return reader.byte();
  if (def.type === "twoByte") return reader.twoByte();
  if (def.type === "fourByte") return reader.fourByte();
  if (def.type === "vbi") return reader.vbi();
  if (def.type === "utf8") return reader.utf8();
  if (def.type === "binary") return reader.binary();
  if (def.type === "pair") return reader.pair();
  fail(`unknown property type ${def.type}`, "malformed", 0x81);
}
export function validatePropertyValue(name, value) {
  const def = PROP_BY_NAME.get(name);
  if (!def) fail(`unknown property ${name}`, "malformed", 0x81);
  if (name === "receiveMaximum" && value === 0) fail("receiveMaximum must not be zero", "protocol-error", 0x82);
  if (name === "topicAlias" && value === 0) fail("topicAlias must not be zero", "topic-alias-invalid", 0x94);
  if (name === "maximumQos" && value > 1) fail("maximumQos must be 0 or 1", "protocol-error", 0x82);
  if (["payloadFormatIndicator", "retainAvailable", "requestProblemInformation", "requestResponseInformation", "wildcardSubscriptionAvailable", "subscriptionIdentifierAvailable", "sharedSubscriptionAvailable"].includes(name) && value !== 0 && value !== 1) {
    fail(`${name} must be 0 or 1`, "protocol-error", 0x82);
  }
  if (name === "responseTopic") validateTopicName(value);
  if (name === "maximumPacketSize" && value === 0) fail("maximumPacketSize must not be zero", "protocol-error", 0x82);
  return value;
}
export function encodeProperties(properties = {}) {
  const body = new Writer();
  const entries = Object.entries(properties ?? {}).filter(([, v]) => v !== undefined && v !== null);
  entries.sort((a, b) => (PROP_BY_NAME.get(a[0])?.id ?? 999) - (PROP_BY_NAME.get(b[0])?.id ?? 999));
  for (const [name, value] of entries) {
    const def = PROP_BY_NAME.get(name);
    if (!def) fail(`unknown property ${name}`, "malformed", 0x81);
    if (def.repeat) {
      const list = name === "subscriptionIdentifier" && !Array.isArray(value) ? [value] : value;
      if (!Array.isArray(list)) fail(`${name} must be an array`, "malformed", 0x81);
      for (const item of list) {
        validatePropertyValue(name, item);
        body.vbi(def.id);
        writePropertyValue(body, def, item);
      }
    } else {
      validatePropertyValue(name, value);
      body.vbi(def.id);
      writePropertyValue(body, def, value);
    }
  }
  const bytes = body.build();
  const out = new Writer();
  out.vbi(bytes.length);
  out.raw(bytes);
  return out.build();
}
export function decodeProperties(reader) {
  const length = reader.vbi();
  if (length > reader.remaining()) fail("property length exceeds packet", "malformed", 0x81);
  const end = reader.pos + length;
  const properties = {};
  const seen = new Set();
  while (reader.pos < end) {
    const id = reader.vbi();
    const def = PROP_BY_ID.get(id);
    if (!def) fail(`unknown property identifier ${id}`, "malformed", 0x81);
    if (!def.repeat && seen.has(id)) fail(`duplicate property ${def.name}`, "protocol-error", 0x82);
    seen.add(id);
    const value = readPropertyValue(reader, def);
    validatePropertyValue(def.name, value);
    if (def.repeat) {
      if (!properties[def.name]) properties[def.name] = [];
      properties[def.name].push(value);
    } else {
      properties[def.name] = value;
    }
  }
  if (reader.pos !== end) fail("property length mismatch", "malformed", 0x81);
  return properties;
}
function fixedHeader(type, flags, body) {
  const out = new Writer();
  out.byte(((PACKET_TYPES[type] ?? fail(`unknown packet type ${type}`, "malformed", 0x81)) << 4) | (flags & 0x0f));
  out.vbi(body.length);
  out.raw(body);
  return out.build();
}
function requirePacketId(packet) {
  const id = packet.packetId;
  if (!Number.isInteger(id) || id < 1 || id > 65535) fail("packet identifier must be 1..65535", "protocol-error", 0x82);
  return id;
}
function encodeConnect(packet, version) {
  const w = new Writer();
  w.utf8(packet.protocolName ?? "MQTT");
  w.byte(version);
  const will = packet.will ?? null;
  let flags = 0;
  if (packet.username !== undefined && packet.username !== null) flags |= 0x80;
  if (packet.password !== undefined && packet.password !== null) flags |= 0x40;
  if (will) {
    flags |= 0x04;
    flags |= ((will.qos ?? 0) & 0x03) << 3;
    if (will.retain) flags |= 0x20;
  }
  if (packet.cleanSession ?? packet.cleanStart ?? true) flags |= 0x02;
  w.byte(flags);
  w.twoByte(packet.keepAlive ?? 60);
  if (version === 5) w.raw(encodeProperties(packet.properties ?? {}));
  w.utf8(packet.clientId ?? "");
  if (will) {
    if (version === 5) w.raw(encodeProperties(will.properties ?? {}));
    w.utf8(validateTopicName(will.topic));
    w.binary(toBytes(will.payload ?? ""));
  }
  if (packet.username !== undefined && packet.username !== null) w.utf8(packet.username);
  if (packet.password !== undefined && packet.password !== null) w.binary(toBytes(packet.password));
  return fixedHeader("connect", 0, w.build());
}
function encodeConnack(packet, version) {
  const w = new Writer();
  w.byte(packet.sessionPresent ? 1 : 0);
  w.byte(packet.reasonCode ?? packet.returnCode ?? 0);
  if (version === 5) w.raw(encodeProperties(packet.properties ?? {}));
  return fixedHeader("connack", 0, w.build());
}
function encodePublish(packet, version) {
  const qos = packet.qos ?? 0;
  if (![0, 1, 2].includes(qos)) fail(`invalid qos ${qos}`, "protocol-error", 0x82);
  const topic = packet.topic ?? "";
  if (topic) validateTopicName(topic);
  else if (!(packet.properties?.topicAlias > 0)) fail("publish needs a topic or a topic alias", "topic-name-invalid", 0x90);
  const w = new Writer();
  w.utf8(topic);
  if (qos > 0) w.twoByte(requirePacketId(packet));
  if (version === 5) w.raw(encodeProperties(packet.properties ?? {}));
  w.raw(toBytes(packet.payload ?? ""));
  const flags = (packet.dup ? 0x08 : 0) | (qos << 1) | (packet.retain ? 0x01 : 0);
  return fixedHeader("publish", flags, w.build());
}
function encodeAckLike(type, packet, version) {
  const w = new Writer();
  w.twoByte(requirePacketId(packet));
  if (version === 5) {
    const reason = packet.reasonCode ?? 0;
    const properties = packet.properties ?? {};
    if (reason !== 0 || Object.keys(properties).length > 0) {
      w.byte(reason);
      w.raw(encodeProperties(properties));
    }
  }
  const flags = type === "pubrel" ? 0x02 : 0;
  return fixedHeader(type, flags, w.build());
}
function encodeSubscribe(packet, version) {
  const subs = packet.subscriptions ?? [];
  if (subs.length === 0) fail("subscribe needs at least one subscription", "protocol-error", 0x82);
  const w = new Writer();
  w.twoByte(requirePacketId(packet));
  if (version === 5) w.raw(encodeProperties(packet.properties ?? {}));
  for (const sub of subs) {
    const filter = typeof sub === "string" ? sub : sub.filter;
    validateTopicFilter(filter);
    w.utf8(filter);
    if (version === 5) {
      let options = (sub.qos ?? 0) & 0x03;
      if (sub.noLocal) options |= 0x04;
      if (sub.retainAsPublished) options |= 0x08;
      options |= ((sub.retainHandling ?? 0) & 0x03) << 4;
      w.byte(options);
    } else {
      w.byte((sub.qos ?? 0) & 0x03);
    }
  }
  return fixedHeader("subscribe", 0x02, w.build());
}
function encodeSuback(packet, version) {
  const w = new Writer();
  w.twoByte(requirePacketId(packet));
  if (version === 5) w.raw(encodeProperties(packet.properties ?? {}));
  for (const code of packet.reasonCodes ?? packet.grantedQos ?? []) w.byte(code);
  return fixedHeader("suback", 0, w.build());
}
function encodeUnsubscribe(packet, version) {
  const filters = packet.filters ?? (packet.subscriptions ?? []).map((s) => (typeof s === "string" ? s : s.filter));
  if (filters.length === 0) fail("unsubscribe needs at least one filter", "protocol-error", 0x82);
  const w = new Writer();
  w.twoByte(requirePacketId(packet));
  if (version === 5) w.raw(encodeProperties(packet.properties ?? {}));
  for (const filter of filters) { validateTopicFilter(filter); w.utf8(filter); }
  return fixedHeader("unsubscribe", 0x02, w.build());
}
function encodeUnsuback(packet, version) {
  const w = new Writer();
  w.twoByte(requirePacketId(packet));
  if (version === 5) {
    w.raw(encodeProperties(packet.properties ?? {}));
    for (const code of packet.reasonCodes ?? []) w.byte(code);
  }
  return fixedHeader("unsuback", 0, w.build());
}
function encodeDisconnectOrAuth(type, packet, version) {
  const w = new Writer();
  if (version === 5) {
    const reason = packet.reasonCode ?? 0;
    const properties = packet.properties ?? {};
    if (type === "auth" || reason !== 0 || Object.keys(properties).length > 0) {
      w.byte(reason);
      w.raw(encodeProperties(properties));
    }
  }
  return fixedHeader(type, 0, w.build());
}
export function encodePacket(packet, version = packet.version ?? 5) {
  if (!packet || typeof packet.type !== "string") fail("packet needs a type", "malformed", 0x81);
  if (version !== 4 && version !== 5) fail(`unsupported protocol version ${version}`, "unsupported-version", 0x84);
  switch (packet.type) {
    case "connect": return encodeConnect(packet, version);
    case "connack": return encodeConnack(packet, version);
    case "publish": return encodePublish(packet, version);
    case "puback": case "pubrec": case "pubrel": case "pubcomp": return encodeAckLike(packet.type, packet, version);
    case "subscribe": return encodeSubscribe(packet, version);
    case "suback": return encodeSuback(packet, version);
    case "unsubscribe": return encodeUnsubscribe(packet, version);
    case "unsuback": return encodeUnsuback(packet, version);
    case "pingreq": return fixedHeader("pingreq", 0, new Uint8Array(0));
    case "pingresp": return fixedHeader("pingresp", 0, new Uint8Array(0));
    case "disconnect": return encodeDisconnectOrAuth("disconnect", packet, version);
    case "auth": {
      if (version !== 5) fail("AUTH is MQTT 5 only", "protocol-error", 0x82);
      return encodeDisconnectOrAuth("auth", packet, version);
    }
    default: fail(`unknown packet type ${packet.type}`, "malformed", 0x81);
  }
}
const REQUIRED_FLAGS = { connect: 0, connack: 0, puback: 0, pubrec: 0, pubrel: 2, pubcomp: 0, subscribe: 2, suback: 0, unsubscribe: 2, unsuback: 0, pingreq: 0, pingresp: 0, disconnect: 0, auth: 0 };
function decodeConnect(reader, packet) {
  packet.protocolName = reader.utf8();
  packet.version = reader.byte();
  if (packet.protocolName !== "MQTT" && !(packet.protocolName === "MQIsdp" && packet.version === 3)) {
    fail("unrecognized protocol name", "unsupported-version", 0x84);
  }
  if (![3, 4, 5].includes(packet.version)) fail("unsupported protocol level", "unsupported-version", 0x84);
  const flags = reader.byte();
  if (flags & 0x01) fail("connect reserved flag set", "protocol-error", 0x82);
  packet.usernameFlag = !!(flags & 0x80);
  packet.passwordFlag = !!(flags & 0x40);
  packet.willRetain = !!(flags & 0x20);
  packet.willQos = (flags >> 3) & 0x03;
  packet.willFlag = !!(flags & 0x04);
  packet.cleanSession = !!(flags & 0x02);
  packet.cleanStart = packet.cleanSession;
  if (packet.willQos === 3) fail("will qos 3 is reserved", "protocol-error", 0x82);
  if (!packet.willFlag && (packet.willQos !== 0 || packet.willRetain)) fail("will flags set without will", "protocol-error", 0x82);
  if (packet.passwordFlag && !packet.usernameFlag && packet.version < 5) fail("password flag without username in MQTT 3.1.1", "protocol-error", 0x82);
  packet.keepAlive = reader.twoByte();
  packet.properties = packet.version === 5 ? decodeProperties(reader) : {};
  packet.clientId = reader.utf8();
  if (packet.willFlag) {
    const willProperties = packet.version === 5 ? decodeProperties(reader) : {};
    const topic = validateTopicName(reader.utf8());
    const payload = reader.binary();
    packet.will = { topic, payload, qos: packet.willQos, retain: packet.willRetain, properties: willProperties };
  } else {
    packet.will = null;
  }
  if (packet.usernameFlag) packet.username = reader.utf8();
  if (packet.passwordFlag) packet.password = reader.binary();
  reader.expectDone();
  return packet;
}
function decodeAckLike(reader, packet, version) {
  packet.packetId = reader.twoByte();
  if (packet.packetId === 0) fail("packet identifier zero", "protocol-error", 0x82);
  packet.reasonCode = 0;
  packet.properties = {};
  if (version === 5 && reader.remaining() > 0) {
    packet.reasonCode = reader.byte();
    if (reader.remaining() > 0) packet.properties = decodeProperties(reader);
  }
  reader.expectDone();
  return packet;
}
export function decodePacket(bytes, options = {}) {
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes ?? []);
  if (data.length < 2) fail("packet too short", "malformed", 0x81);
  const first = data[0];
  const typeNumber = first >> 4;
  const flags = first & 0x0f;
  const type = PACKET_NAMES[typeNumber];
  if (!type) fail(`reserved packet type ${typeNumber}`, "malformed", 0x81);
  if (type !== "publish" && REQUIRED_FLAGS[type] !== flags) fail(`invalid fixed header flags for ${type}`, "protocol-error", 0x82);
  const remaining = decodeVariableByteInteger(data, 1);
  const headerLength = remaining.nextOffset;
  if (data.length < headerLength + remaining.value) fail("truncated packet body", "malformed", 0x81);
  if (options.maxPacketSize && headerLength + remaining.value > options.maxPacketSize) fail("packet too large", "packet-too-large", 0x95);
  const reader = new Reader(data, headerLength, headerLength + remaining.value);
  const version = options.version ?? 5;
  const packet = { type, flags, remainingLength: remaining.value, totalLength: headerLength + remaining.value };
  if (type === "connect") return decodeConnect(reader, packet);
  if (type === "connack") {
    const ackFlags = reader.byte();
    if (ackFlags & 0xfe) fail("connack reserved flags set", "protocol-error", 0x82);
    packet.sessionPresent = !!(ackFlags & 0x01);
    packet.reasonCode = reader.byte();
    packet.returnCode = packet.reasonCode;
    packet.properties = version === 5 && reader.remaining() > 0 ? decodeProperties(reader) : {};
    reader.expectDone();
    return packet;
  }
  if (type === "publish") {
    packet.dup = !!(flags & 0x08);
    packet.qos = (flags >> 1) & 0x03;
    packet.retain = !!(flags & 0x01);
    if (packet.qos === 3) fail("publish qos 3 is reserved", "protocol-error", 0x82);
    if (packet.qos === 0 && packet.dup) fail("dup set on qos 0 publish", "protocol-error", 0x82);
    packet.topic = reader.utf8();
    if (packet.topic) validateTopicName(packet.topic);
    if (packet.qos > 0) {
      packet.packetId = reader.twoByte();
      if (packet.packetId === 0) fail("packet identifier zero", "protocol-error", 0x82);
    }
    packet.properties = version === 5 ? decodeProperties(reader) : {};
    if (!packet.topic && !(packet.properties.topicAlias > 0)) fail("publish topic empty without alias", "topic-name-invalid", 0x90);
    packet.payload = reader.rest();
    return packet;
  }
  if (["puback", "pubrec", "pubrel", "pubcomp"].includes(type)) return decodeAckLike(reader, packet, version);
  if (type === "subscribe") {
    packet.packetId = reader.twoByte();
    if (packet.packetId === 0) fail("packet identifier zero", "protocol-error", 0x82);
    packet.properties = version === 5 ? decodeProperties(reader) : {};
    packet.subscriptions = [];
    while (!reader.done()) {
      const filter = validateTopicFilter(reader.utf8());
      const optionsByte = reader.byte();
      if (version === 5) {
        if (optionsByte & 0xc0) fail("subscription options reserved bits set", "protocol-error", 0x82);
        const qos = optionsByte & 0x03;
        if (qos === 3) fail("subscription qos 3 reserved", "protocol-error", 0x82);
        const retainHandling = (optionsByte >> 4) & 0x03;
        if (retainHandling === 3) fail("retain handling 3 reserved", "protocol-error", 0x82);
        packet.subscriptions.push({ filter, qos, noLocal: !!(optionsByte & 0x04), retainAsPublished: !!(optionsByte & 0x08), retainHandling });
      } else {
        if (optionsByte & 0xfc) fail("subscription options reserved bits set", "protocol-error", 0x82);
        const qos = optionsByte & 0x03;
        if (qos === 3) fail("subscription qos 3 reserved", "protocol-error", 0x82);
        packet.subscriptions.push({ filter, qos, noLocal: false, retainAsPublished: false, retainHandling: 0 });
      }
    }
    if (packet.subscriptions.length === 0) fail("subscribe with no subscriptions", "protocol-error", 0x82);
    return packet;
  }
  if (type === "suback") {
    packet.packetId = reader.twoByte();
    packet.properties = version === 5 ? decodeProperties(reader) : {};
    packet.reasonCodes = [...reader.rest()];
    packet.grantedQos = packet.reasonCodes;
    return packet;
  }
  if (type === "unsubscribe") {
    packet.packetId = reader.twoByte();
    packet.properties = version === 5 ? decodeProperties(reader) : {};
    packet.filters = [];
    while (!reader.done()) packet.filters.push(validateTopicFilter(reader.utf8()));
    if (packet.filters.length === 0) fail("unsubscribe with no filters", "protocol-error", 0x82);
    return packet;
  }
  if (type === "unsuback") {
    packet.packetId = reader.twoByte();
    packet.properties = version === 5 ? decodeProperties(reader) : {};
    packet.reasonCodes = version === 5 ? [...reader.rest()] : [];
    return packet;
  }
  if (type === "pingreq" || type === "pingresp") {
    reader.expectDone();
    return packet;
  }
  if (type === "disconnect" || type === "auth") {
    packet.reasonCode = 0;
    packet.properties = {};
    if (version === 5 && reader.remaining() > 0) {
      packet.reasonCode = reader.byte();
      if (reader.remaining() > 0) packet.properties = decodeProperties(reader);
    }
    reader.expectDone();
    return packet;
  }
  fail(`unhandled packet type ${type}`, "malformed", 0x81);
}
export function packetLengthIfComplete(bytes) {
  if (!bytes || bytes.length < 2) return -1;
  let pos = 1;
  let multiplier = 1;
  let remaining = 0;
  for (let i = 0; i < 4; i++) {
    if (pos >= bytes.length) return -1;
    const byte = bytes[pos++];
    remaining += (byte & 0x7f) * multiplier;
    if ((byte & 0x80) === 0) {
      const total = pos + remaining;
      return bytes.length >= total ? total : -1;
    }
    multiplier *= 128;
  }
  fail("remaining length longer than four bytes", "malformed", 0x81);
}
export class PacketStreamDecoder {
  constructor(options = {}) {
    this.buffer = new Uint8Array(0);
    this.version = options.version ?? 5;
    this.maxPacketSize = options.maxPacketSize ?? 0;
  }
  push(chunk) {
    const incoming = toBytes(chunk);
    const merged = new Uint8Array(this.buffer.length + incoming.length);
    merged.set(this.buffer, 0);
    merged.set(incoming, this.buffer.length);
    this.buffer = merged;
    const packets = [];
    for (;;) {
      const length = packetLengthIfComplete(this.buffer);
      if (length < 0) break;
      if (this.maxPacketSize && length > this.maxPacketSize) fail("packet too large", "packet-too-large", 0x95);
      const raw = this.buffer.slice(0, length);
      this.buffer = this.buffer.slice(length);
      const packet = decodePacket(raw, { version: this.version, maxPacketSize: this.maxPacketSize });
      packet.raw = raw;
      packets.push(packet);
      if (packet.type === "connect" && packet.version) this.version = packet.version === 3 ? 4 : packet.version;
    }
    return packets;
  }
  pendingBytes() { return this.buffer.length; }
  reset() { this.buffer = new Uint8Array(0); }
}
export function describePacket(packet) {
  const parts = [packet.type.toUpperCase()];
  if (packet.clientId) parts.push(`client=${packet.clientId}`);
  if (packet.topic) parts.push(`topic=${packet.topic}`);
  if (packet.qos !== undefined) parts.push(`qos=${packet.qos}`);
  if (packet.packetId) parts.push(`id=${packet.packetId}`);
  if (packet.retain) parts.push("retain");
  if (packet.dup) parts.push("dup");
  if (packet.reasonCode) parts.push(`reason=${reasonName(packet.reasonCode)}`);
  if (packet.subscriptions) parts.push(`subs=${packet.subscriptions.map((s) => s.filter).join(",")}`);
  if (packet.payload) parts.push(`payload=${packet.payload.length}B`);
  return parts.join(" ");
}
export function clonePacket(packet) {
  const copy = { ...packet };
  if (packet.payload) copy.payload = packet.payload.slice();
  if (packet.properties) copy.properties = cloneProperties(packet.properties);
  if (packet.will) copy.will = { ...packet.will, payload: packet.will.payload?.slice(), properties: cloneProperties(packet.will.properties) };
  if (packet.subscriptions) copy.subscriptions = packet.subscriptions.map((s) => ({ ...s }));
  return copy;
}
export { MqttError };
