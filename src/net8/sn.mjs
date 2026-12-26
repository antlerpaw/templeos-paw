import { Writer, Reader } from "./codec.mjs";
import { validateTopicName, validateTopicFilter, toBytes, fail } from "./topic.mjs";
export const SN_TYPES = {
  advertise: 0x00, searchgw: 0x01, gwinfo: 0x02, connect: 0x04, connack: 0x05,
  willtopicreq: 0x06, willtopic: 0x07, willmsgreq: 0x08, willmsg: 0x09, register: 0x0a,
  regack: 0x0b, publish: 0x0c, puback: 0x0d, pubcomp: 0x0e, pubrec: 0x0f, pubrel: 0x10,
  subscribe: 0x12, suback: 0x13, unsubscribe: 0x14, unsuback: 0x15, pingreq: 0x16,
  pingresp: 0x17, disconnect: 0x18, willtopicupd: 0x1a, willtopicresp: 0x1b,
  willmsgupd: 0x1c, willmsgresp: 0x1d,
};
export const SN_NAMES = Object.fromEntries(Object.entries(SN_TYPES).map(([k, v]) => [v, k]));
export const SN_RETURN_CODES = { accepted: 0, congestion: 1, invalidTopicId: 2, notSupported: 3 };
export const SN_TOPIC_ID_TYPES = { normal: 0, predefined: 1, short: 2 };
function snHeader(type, body) {
  const total = body.length + 2;
  const w = new Writer();
  if (total < 256) {
    w.byte(total);
  } else {
    w.byte(1);
    w.twoByte(total + 2);
  }
  w.byte(SN_TYPES[type] ?? fail(`unknown MQTT-SN type ${type}`, "sn-malformed"));
  w.raw(body);
  return w.build();
}
function flagsByte(packet) {
  let flags = 0;
  if (packet.dup) flags |= 0x80;
  flags |= ((packet.qos ?? 0) & 0x03) << 5;
  if (packet.retain) flags |= 0x10;
  if (packet.will) flags |= 0x08;
  if (packet.cleanSession) flags |= 0x04;
  flags |= (packet.topicIdType ?? 0) & 0x03;
  return flags;
}
function parseFlags(byte) {
  return {
    dup: !!(byte & 0x80), qos: (byte >> 5) & 0x03, retain: !!(byte & 0x10),
    will: !!(byte & 0x08), cleanSession: !!(byte & 0x04), topicIdType: byte & 0x03,
  };
}
export function encodeSnPacket(packet) {
  const w = new Writer();
  switch (packet.type) {
    case "advertise":
      w.byte(packet.gatewayId ?? 0);
      w.twoByte(packet.duration ?? 60);
      break;
    case "searchgw":
      w.byte(packet.radius ?? 0);
      break;
    case "gwinfo":
      w.byte(packet.gatewayId ?? 0);
      if (packet.gatewayAddress) w.raw(toBytes(packet.gatewayAddress));
      break;
    case "connect":
      w.byte(flagsByte(packet));
      w.byte(1);
      w.twoByte(packet.keepAlive ?? 60);
      w.raw(new TextEncoder().encode(packet.clientId ?? ""));
      break;
    case "connack":
      w.byte(packet.returnCode ?? 0);
      break;
    case "willtopic":
    case "willtopicupd":
      if (packet.topic) {
        w.byte(flagsByte(packet));
        w.raw(new TextEncoder().encode(validateTopicName(packet.topic)));
      }
      break;
    case "willmsg":
    case "willmsgupd":
      w.raw(toBytes(packet.payload ?? ""));
      break;
    case "register":
      w.twoByte(packet.topicId ?? 0);
      w.twoByte(packet.messageId ?? 0);
      w.raw(new TextEncoder().encode(validateTopicName(packet.topic)));
      break;
    case "regack":
      w.twoByte(packet.topicId ?? 0);
      w.twoByte(packet.messageId ?? 0);
      w.byte(packet.returnCode ?? 0);
      break;
    case "publish": {
      if ((packet.qos ?? 0) === 3) fail("MQTT-SN qos -1 uses the reserved encoding only for connectionless publish", "sn");
      w.byte(flagsByte(packet));
      if ((packet.topicIdType ?? 0) === 2) {
        const short = String(packet.topic ?? "");
        if (short.length !== 2) fail("short topic name must be two characters", "sn");
        w.raw(new TextEncoder().encode(short));
      } else {
        w.twoByte(packet.topicId ?? 0);
      }
      w.twoByte(packet.messageId ?? 0);
      w.raw(toBytes(packet.payload ?? ""));
      break;
    }
    case "puback":
      w.twoByte(packet.topicId ?? 0);
      w.twoByte(packet.messageId ?? 0);
      w.byte(packet.returnCode ?? 0);
      break;
    case "pubrec":
    case "pubrel":
    case "pubcomp":
      w.twoByte(packet.messageId ?? 0);
      break;
    case "subscribe":
    case "unsubscribe": {
      w.byte(flagsByte(packet));
      w.twoByte(packet.messageId ?? 0);
      if ((packet.topicIdType ?? 0) === 1) w.twoByte(packet.topicId ?? 0);
      else if ((packet.topicIdType ?? 0) === 2) w.raw(new TextEncoder().encode(String(packet.topic ?? "").slice(0, 2)));
      else w.raw(new TextEncoder().encode(validateTopicFilter(packet.topic ?? packet.filter)));
      break;
    }
    case "suback":
      w.byte(flagsByte(packet));
      w.twoByte(packet.topicId ?? 0);
      w.twoByte(packet.messageId ?? 0);
      w.byte(packet.returnCode ?? 0);
      break;
    case "unsuback":
      w.twoByte(packet.messageId ?? 0);
      break;
    case "pingreq":
      if (packet.clientId) w.raw(new TextEncoder().encode(packet.clientId));
      break;
    case "pingresp":
    case "willtopicreq":
    case "willmsgreq":
      break;
    case "disconnect":
      if (packet.duration !== undefined) w.twoByte(packet.duration);
      break;
    case "willtopicresp":
    case "willmsgresp":
      w.byte(packet.returnCode ?? 0);
      break;
    default:
      fail(`unknown MQTT-SN packet ${packet.type}`, "sn-malformed");
  }
  return snHeader(packet.type, w.build());
}
export function decodeSnPacket(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes ?? []);
  if (data.length < 2) fail("MQTT-SN packet too short", "sn-malformed");
  let pos = 0;
  let length;
  if (data[0] === 1) {
    if (data.length < 4) fail("truncated MQTT-SN long header", "sn-malformed");
    length = (data[1] << 8) | data[2];
    pos = 3;
  } else {
    length = data[0];
    pos = 1;
  }
  if (length < 2 || length > data.length) fail("MQTT-SN length mismatch", "sn-malformed");
  const type = SN_NAMES[data[pos]];
  if (!type) fail(`unknown MQTT-SN type ${data[pos]}`, "sn-malformed");
  const reader = new Reader(data, pos + 1, length);
  const packet = { type, length };
  const restText = () => new TextDecoder().decode(reader.rest());
  switch (type) {
    case "advertise":
      packet.gatewayId = reader.byte();
      packet.duration = reader.twoByte();
      break;
    case "searchgw":
      packet.radius = reader.byte();
      break;
    case "gwinfo":
      packet.gatewayId = reader.byte();
      packet.gatewayAddress = reader.rest();
      break;
    case "connect": {
      Object.assign(packet, parseFlags(reader.byte()));
      packet.protocolId = reader.byte();
      if (packet.protocolId !== 1) fail("unsupported MQTT-SN protocol id", "sn");
      packet.keepAlive = reader.twoByte();
      packet.clientId = restText();
      break;
    }
    case "connack":
      packet.returnCode = reader.byte();
      break;
    case "willtopic":
    case "willtopicupd":
      if (!reader.done()) {
        Object.assign(packet, parseFlags(reader.byte()));
        packet.topic = restText();
      }
      break;
    case "willmsg":
    case "willmsgupd":
      packet.payload = reader.rest();
      break;
    case "register":
      packet.topicId = reader.twoByte();
      packet.messageId = reader.twoByte();
      packet.topic = restText();
      break;
    case "regack":
      packet.topicId = reader.twoByte();
      packet.messageId = reader.twoByte();
      packet.returnCode = reader.byte();
      break;
    case "publish": {
      Object.assign(packet, parseFlags(reader.byte()));
      if (packet.topicIdType === 2) packet.topic = new TextDecoder().decode(reader.raw(2));
      else packet.topicId = reader.twoByte();
      packet.messageId = reader.twoByte();
      packet.payload = reader.rest();
      break;
    }
    case "puback":
      packet.topicId = reader.twoByte();
      packet.messageId = reader.twoByte();
      packet.returnCode = reader.byte();
      break;
    case "pubrec":
    case "pubrel":
    case "pubcomp":
    case "unsuback":
      packet.messageId = reader.twoByte();
      break;
    case "subscribe":
    case "unsubscribe": {
      Object.assign(packet, parseFlags(reader.byte()));
      packet.messageId = reader.twoByte();
      if (packet.topicIdType === 1) packet.topicId = reader.twoByte();
      else packet.topic = restText();
      break;
    }
    case "suback":
      Object.assign(packet, parseFlags(reader.byte()));
      packet.topicId = reader.twoByte();
      packet.messageId = reader.twoByte();
      packet.returnCode = reader.byte();
      break;
    case "pingreq":
      packet.clientId = reader.done() ? "" : restText();
      break;
    case "disconnect":
      if (!reader.done()) packet.duration = reader.twoByte();
      break;
    case "willtopicresp":
    case "willmsgresp":
      packet.returnCode = reader.byte();
      break;
    default:
      packet.payload = reader.rest();
  }
  return packet;
}
export class SnGateway {
  constructor(options = {}) {
    if (!options.broker) fail("SnGateway needs a broker", "sn-config");
    this.broker = options.broker;
    this.gatewayId = options.gatewayId ?? 1;
    this.predefinedTopics = new Map();
    this.nextPredefinedId = 1;
    for (const topic of options.predefinedTopics ?? []) this.definePredefined(topic);
    this.clients = new Map();
    this.nextTopicId = 100;
    this.nextMessageId = 1;
  }
  definePredefined(topic, id = null) {
    validateTopicName(topic);
    const topicId = id ?? this.nextPredefinedId++;
    this.predefinedTopics.set(topicId, topic);
    if (topicId >= this.nextPredefinedId) this.nextPredefinedId = topicId + 1;
    return topicId;
  }
  attach(endpoint) {
    const state = {
      endpoint, clientId: null, connected: false, cleanSession: true, keepAlive: 60,
      registrations: new Map(), topicsById: new Map(), subscriptions: new Map(),
      willTopic: null, willPayload: null, willQos: 0, willRetain: false, sleeping: false,
      pendingWillTopic: false, unsubscribers: [],
    };
    endpoint.onData = (bytes) => {
      let packet;
      try {
        packet = decodeSnPacket(bytes);
      } catch {
        return;
      }
      this.#handle(state, packet);
    };
    endpoint.onClose = () => this.#closeState(state, true);
    return state;
  }
  #send(state, packet) {
    if (!state.endpoint.closed) state.endpoint.send(encodeSnPacket(packet));
  }
  #registerTopic(state, topic) {
    if (state.registrations.has(topic)) return state.registrations.get(topic);
    const topicId = this.nextTopicId++;
    state.registrations.set(topic, topicId);
    state.topicsById.set(topicId, topic);
    return topicId;
  }
  #resolveTopic(state, packet) {
    if (packet.topicIdType === 2) return packet.topic;
    if (packet.topicIdType === 1) return this.predefinedTopics.get(packet.topicId) ?? null;
    return state.topicsById.get(packet.topicId) ?? null;
  }
  #handle(state, packet) {
    switch (packet.type) {
      case "searchgw":
        this.#send(state, { type: "gwinfo", gatewayId: this.gatewayId });
        return;
      case "connect": {
        state.clientId = packet.clientId || `sn-${this.gatewayId}-${this.clients.size + 1}`;
        state.cleanSession = packet.cleanSession;
        state.keepAlive = packet.keepAlive;
        this.clients.set(state.clientId, state);
        if (packet.will) {
          state.pendingWillTopic = true;
          this.#send(state, { type: "willtopicreq" });
        } else {
          state.connected = true;
          this.#send(state, { type: "connack", returnCode: 0 });
        }
        return;
      }
      case "willtopic": {
        state.willTopic = packet.topic ?? null;
        state.willQos = packet.qos ?? 0;
        state.willRetain = !!packet.retain;
        this.#send(state, { type: "willmsgreq" });
        return;
      }
      case "willmsg": {
        state.willPayload = packet.payload;
        state.connected = true;
        state.pendingWillTopic = false;
        this.#send(state, { type: "connack", returnCode: 0 });
        return;
      }
      case "register": {
        const topicId = this.#registerTopic(state, packet.topic);
        this.#send(state, { type: "regack", topicId, messageId: packet.messageId, returnCode: 0 });
        return;
      }
      case "publish": {
        const topic = this.#resolveTopic(state, packet);
        if (!topic) {
          if (packet.qos > 0) this.#send(state, { type: "puback", topicId: packet.topicId ?? 0, messageId: packet.messageId, returnCode: SN_RETURN_CODES.invalidTopicId });
          return;
        }
        this.broker.publish(topic, packet.payload, { qos: Math.min(packet.qos, 2), retain: packet.retain, sourceClientId: state.clientId });
        if (packet.qos === 1) this.#send(state, { type: "puback", topicId: packet.topicId ?? 0, messageId: packet.messageId, returnCode: 0 });
        else if (packet.qos === 2) this.#send(state, { type: "pubrec", messageId: packet.messageId });
        return;
      }
      case "pubrel":
        this.#send(state, { type: "pubcomp", messageId: packet.messageId });
        return;
      case "subscribe": {
        const filter = packet.topicIdType === 1 ? this.predefinedTopics.get(packet.topicId) : packet.topic;
        if (!filter) {
          this.#send(state, { type: "suback", qos: 0, topicId: 0, messageId: packet.messageId, returnCode: SN_RETURN_CODES.invalidTopicId });
          return;
        }
        const topicId = packet.topicIdType === 1 ? packet.topicId : this.#registerTopic(state, filter.replace(/[+#]/g, "x"));
        const unsubscribe = this.broker.addInternalSubscription(filter, (message) => {
          const deliveryTopicId = this.#registerTopic(state, message.topic);
          const needsRegister = deliveryTopicId !== topicId;
          if (needsRegister) this.#send(state, { type: "register", topicId: deliveryTopicId, messageId: this.nextMessageId++, topic: message.topic });
          this.#send(state, { type: "publish", qos: Math.min(message.qos, packet.qos ?? 0), retain: message.retain, topicId: deliveryTopicId, messageId: message.qos > 0 ? this.nextMessageId++ : 0, payload: message.payload });
        }, { qos: packet.qos ?? 0 });
        state.subscriptions.set(filter, unsubscribe);
        state.unsubscribers.push(unsubscribe);
        this.#send(state, { type: "suback", qos: packet.qos ?? 0, topicId, messageId: packet.messageId, returnCode: 0 });
        return;
      }
      case "unsubscribe": {
        const filter = packet.topic;
        const unsubscribe = state.subscriptions.get(filter);
        if (unsubscribe) unsubscribe();
        state.subscriptions.delete(filter);
        this.#send(state, { type: "unsuback", messageId: packet.messageId });
        return;
      }
      case "pingreq":
        state.sleeping = false;
        this.#send(state, { type: "pingresp" });
        return;
      case "disconnect":
        if (packet.duration !== undefined && packet.duration > 0) {
          state.sleeping = true;
          this.#send(state, { type: "disconnect" });
        } else {
          state.willTopic = null;
          this.#send(state, { type: "disconnect" });
          this.#closeState(state, false);
        }
        return;
      default:
        return;
    }
  }
  #closeState(state, ungraceful) {
    if (ungraceful && state.willTopic && state.connected) {
      this.broker.publish(state.willTopic, state.willPayload ?? "", { qos: state.willQos, retain: state.willRetain, sourceClientId: state.clientId });
    }
    for (const unsubscribe of state.unsubscribers) unsubscribe();
    state.unsubscribers = [];
    if (state.clientId) this.clients.delete(state.clientId);
    state.connected = false;
  }
  advertise(endpoint, duration = 60) {
    endpoint.send(encodeSnPacket({ type: "advertise", gatewayId: this.gatewayId, duration }));
  }
}
