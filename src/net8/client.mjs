import { encodePacket, PacketStreamDecoder, REASON_CODES, reasonName } from "./codec.mjs";
import { validateTopicFilter, validateTopicName, topicMatches, cloneProperties, toBytes, payloadToText, fail, MqttError } from "./topic.mjs";
import { VirtualClock, Backoff, PacketIdAllocator, Metrics } from "./transport.mjs";
export class MqttClient {
  constructor(options = {}) {
    if (typeof options.transportFactory !== "function") fail("client needs a transportFactory", "client-config");
    this.transportFactory = options.transportFactory;
    this.clock = options.clock ?? new VirtualClock();
    this.clientId = options.clientId ?? "";
    this.username = options.username ?? null;
    this.password = options.password ?? null;
    this.version = options.version ?? 5;
    this.cleanSession = options.cleanSession ?? options.cleanStart ?? true;
    this.keepAlive = options.keepAlive ?? 60;
    this.will = options.will ?? null;
    this.connectProperties = options.connectProperties ?? {};
    this.sessionExpiryInterval = options.sessionExpiryInterval;
    this.receiveMaximum = options.receiveMaximum ?? 100;
    this.topicAliasMaximum = options.topicAliasMaximum ?? 16;
    this.maximumPacketSize = options.maximumPacketSize ?? 1048576;
    this.autoReconnect = options.autoReconnect ?? false;
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? Infinity;
    this.backoff = new Backoff(options.backoff ?? { base: 100, max: 5000, jitter: 0 });
    this.resubscribe = options.resubscribe ?? true;
    this.queueOfflinePublishes = options.queueOfflinePublishes ?? true;
    this.maxOfflineQueue = options.maxOfflineQueue ?? 1000;
    this.ackTimeout = options.ackTimeout ?? 0;
    this.onMessage = options.onMessage ?? null;
    this.onConnect = options.onConnect ?? null;
    this.onDisconnect = options.onDisconnect ?? null;
    this.onError = options.onError ?? null;
    this.authHandler = options.authHandler ?? null;
    this.state = "offline";
    this.endpoint = null;
    this.decoder = null;
    this.packetIds = new PacketIdAllocator();
    this.inflight = new Map();
    this.pendingRequests = new Map();
    this.subscriptions = new Map();
    this.messageHandlers = [];
    this.offlineQueue = [];
    this.inboundQos2 = new Set();
    this.inboundAliases = new Map();
    this.outboundAliases = new Map();
    this.nextOutboundAlias = 1;
    this.serverProperties = {};
    this.sessionPresent = false;
    this.reconnectTimer = null;
    this.keepAliveTimer = null;
    this.lastSentAt = 0;
    this.lastReceivedAt = 0;
    this.reconnectAttempts = 0;
    this.manualDisconnect = false;
    this.connectWaiters = [];
    this.metrics = new Metrics();
    this.assignedClientId = null;
  }
  get connected() { return this.state === "connected"; }
  addMessageHandler(handler, filter = null) {
    const entry = { handler, filter };
    this.messageHandlers.push(entry);
    return () => {
      const index = this.messageHandlers.indexOf(entry);
      if (index >= 0) this.messageHandlers.splice(index, 1);
    };
  }
  connect() {
    if (this.state === "connected") return Promise.resolve(this.#connectInfo());
    if (this.state === "connecting") return new Promise((resolve, reject) => this.connectWaiters.push({ resolve, reject }));
    this.manualDisconnect = false;
    this.state = "connecting";
    const promise = new Promise((resolve, reject) => this.connectWaiters.push({ resolve, reject }));
    try {
      this.#openTransport();
      this.#sendConnect();
    } catch (error) {
      this.state = "offline";
      this.#rejectConnectWaiters(error);
    }
    return promise;
  }
  #connectInfo() {
    return { sessionPresent: this.sessionPresent, properties: this.serverProperties, clientId: this.assignedClientId ?? this.clientId };
  }
  #resolveConnectWaiters() {
    const waiters = this.connectWaiters.splice(0);
    for (const waiter of waiters) waiter.resolve(this.#connectInfo());
  }
  #rejectConnectWaiters(error) {
    const waiters = this.connectWaiters.splice(0);
    for (const waiter of waiters) waiter.reject(error);
  }
  #openTransport() {
    this.endpoint = this.transportFactory();
    this.decoder = new PacketStreamDecoder({ version: this.version, maxPacketSize: this.maximumPacketSize });
    this.inboundAliases.clear();
    this.outboundAliases.clear();
    this.nextOutboundAlias = 1;
    this.endpoint.onData = (bytes) => this.#onData(bytes);
    this.endpoint.onClose = (reason) => this.#onTransportClose(reason);
  }
  #sendConnect() {
    const properties = { ...this.connectProperties };
    if (this.version === 5) {
      if (this.sessionExpiryInterval !== undefined) properties.sessionExpiryInterval = this.sessionExpiryInterval;
      properties.receiveMaximum = this.receiveMaximum;
      properties.topicAliasMaximum = this.topicAliasMaximum;
      properties.maximumPacketSize = this.maximumPacketSize;
    }
    this.#sendRaw({
      type: "connect", version: this.version, clientId: this.clientId, cleanSession: this.cleanSession,
      keepAlive: this.keepAlive, username: this.username, password: this.password,
      will: this.will, properties,
    });
  }
  #sendRaw(packet) {
    if (!this.endpoint || this.endpoint.closed) fail("transport is not open", "transport-closed");
    const bytes = encodePacket(packet, this.version);
    const limit = this.serverProperties.maximumPacketSize ?? 0;
    if (limit > 0 && bytes.length > limit) fail("packet exceeds server maximum packet size", "packet-too-large", 0x95);
    this.endpoint.send(bytes);
    this.lastSentAt = this.clock.now();
    this.metrics.inc(`sent.${packet.type}`);
    return bytes.length;
  }
  #onData(bytes) {
    let packets;
    try {
      packets = this.decoder.push(bytes);
    } catch (error) {
      this.#failConnection(error);
      return;
    }
    for (const packet of packets) {
      this.lastReceivedAt = this.clock.now();
      this.metrics.inc(`received.${packet.type}`);
      try {
        this.#handlePacket(packet);
      } catch (error) {
        this.#failConnection(error);
        return;
      }
    }
  }
  #handlePacket(packet) {
    switch (packet.type) {
      case "connack": return this.#handleConnack(packet);
      case "auth": return this.#handleAuth(packet);
      case "publish": return this.#handlePublish(packet);
      case "puback": return this.#completeInflight(packet, "puback");
      case "pubrec": return this.#handlePubrec(packet);
      case "pubrel": return this.#handlePubrel(packet);
      case "pubcomp": return this.#completeInflight(packet, "pubcomp");
      case "suback": return this.#completeRequest(packet);
      case "unsuback": return this.#completeRequest(packet);
      case "pingresp": this.metrics.inc("pingresp"); return;
      case "disconnect": return this.#handleServerDisconnect(packet);
      default: fail(`unexpected packet ${packet.type} from server`, "protocol-error", 0x82);
    }
  }
  #handleConnack(packet) {
    if (packet.reasonCode !== 0) {
      const error = new MqttError(`connection refused: ${reasonName(packet.reasonCode)} (${packet.reasonCode})`, "connect-refused", packet.reasonCode);
      this.state = "offline";
      this.#rejectConnectWaiters(error);
      if (this.endpoint && !this.endpoint.closed) this.endpoint.close("connect-refused");
      if (this.onError) this.onError(error);
      return;
    }
    this.state = "connected";
    this.sessionPresent = packet.sessionPresent;
    this.serverProperties = packet.properties ?? {};
    if (this.serverProperties.assignedClientIdentifier) this.assignedClientId = this.serverProperties.assignedClientIdentifier;
    if (this.serverProperties.serverKeepAlive !== undefined) this.keepAlive = this.serverProperties.serverKeepAlive;
    this.reconnectAttempts = 0;
    this.backoff.reset();
    this.#startKeepAlive();
    const resend = [...this.inflight.values()];
    for (const entry of resend) {
      if (entry.state === "awaitPubcomp") this.#sendRaw({ type: "pubrel", packetId: entry.packetId, reasonCode: 0 });
      else if (entry.packet) this.#sendPublishPacket(entry, true);
    }
    if (this.resubscribe && !packet.sessionPresent && this.subscriptions.size > 0) {
      const subs = [...this.subscriptions.values()];
      this.#sendSubscribe(subs).catch((error) => { if (this.onError) this.onError(error); });
    }
    this.#flushOfflineQueue();
    this.#resolveConnectWaiters();
    if (this.onConnect) this.onConnect(this.#connectInfo());
  }
  #handleAuth(packet) {
    if (!this.authHandler) fail("server requested enhanced auth but no authHandler configured", "auth", 0x8c);
    const response = this.authHandler(packet);
    const properties = response?.properties ?? {
      authenticationMethod: packet.properties.authenticationMethod,
      authenticationData: response?.authenticationData ?? response,
    };
    this.#sendRaw({ type: "auth", reasonCode: response?.reasonCode ?? 0x18, properties });
  }
  #resolveInboundTopic(packet) {
    const alias = packet.properties?.topicAlias;
    if (alias !== undefined) {
      if (packet.topic) {
        this.inboundAliases.set(alias, packet.topic);
        return packet.topic;
      }
      const mapped = this.inboundAliases.get(alias);
      if (!mapped) fail("unknown topic alias from server", "topic-alias-invalid", 0x94);
      return mapped;
    }
    return packet.topic;
  }
  #handlePublish(packet) {
    const topic = this.#resolveInboundTopic(packet);
    validateTopicName(topic);
    const message = {
      topic, payload: packet.payload, text: payloadToText(packet.payload), qos: packet.qos,
      retain: packet.retain, dup: packet.dup, packetId: packet.packetId ?? null,
      properties: cloneProperties(packet.properties),
    };
    if (packet.qos === 2) {
      if (this.inboundQos2.has(packet.packetId)) {
        this.#sendRaw({ type: "pubrec", packetId: packet.packetId, reasonCode: 0 });
        this.metrics.inc("qos2Duplicates");
        return;
      }
      this.inboundQos2.add(packet.packetId);
    }
    this.#dispatchMessage(message);
    if (packet.qos === 1) this.#sendRaw({ type: "puback", packetId: packet.packetId, reasonCode: 0 });
    else if (packet.qos === 2) this.#sendRaw({ type: "pubrec", packetId: packet.packetId, reasonCode: 0 });
  }
  #dispatchMessage(message) {
    this.metrics.inc("messagesReceived");
    if (this.onMessage) this.onMessage(message);
    for (const entry of [...this.messageHandlers]) {
      if (!entry.filter || topicMatches(entry.filter, message.topic)) entry.handler(message);
    }
  }
  #handlePubrel(packet) {
    this.inboundQos2.delete(packet.packetId);
    this.#sendRaw({ type: "pubcomp", packetId: packet.packetId, reasonCode: 0 });
  }
  #handlePubrec(packet) {
    const entry = this.inflight.get(packet.packetId);
    if (!entry) return;
    if (packet.reasonCode >= 0x80) {
      this.#settleInflight(entry, new MqttError(`publish refused: ${reasonName(packet.reasonCode)}`, "publish-refused", packet.reasonCode));
      return;
    }
    entry.state = "awaitPubcomp";
    this.#sendRaw({ type: "pubrel", packetId: packet.packetId, reasonCode: 0 });
  }
  #completeInflight(packet, kind) {
    const entry = this.inflight.get(packet.packetId);
    if (!entry) return;
    if (packet.reasonCode >= 0x80) {
      this.#settleInflight(entry, new MqttError(`publish refused: ${reasonName(packet.reasonCode)}`, "publish-refused", packet.reasonCode));
    } else {
      this.#settleInflight(entry, null, { packetId: packet.packetId, reasonCode: packet.reasonCode ?? 0, kind });
    }
  }
  #settleInflight(entry, error, value) {
    this.inflight.delete(entry.packetId);
    this.packetIds.release(entry.packetId);
    if (entry.timer !== undefined) this.clock.clearTimeout(entry.timer);
    if (error) entry.reject(error);
    else entry.resolve(value);
    this.#flushOfflineQueue();
  }
  #completeRequest(packet) {
    const entry = this.pendingRequests.get(packet.packetId);
    if (!entry) return;
    this.pendingRequests.delete(packet.packetId);
    this.packetIds.release(packet.packetId);
    if (entry.timer !== undefined) this.clock.clearTimeout(entry.timer);
    entry.resolve(packet);
  }
  #handleServerDisconnect(packet) {
    const error = new MqttError(`server disconnected: ${reasonName(packet.reasonCode)}`, "server-disconnect", packet.reasonCode);
    if (this.onError) this.onError(error);
    if (this.endpoint && !this.endpoint.closed) this.endpoint.close("server-disconnect");
  }
  #onTransportClose(reason) {
    const wasConnected = this.state === "connected";
    const wasConnecting = this.state === "connecting";
    this.state = "offline";
    this.#stopKeepAlive();
    if (wasConnecting) this.#rejectConnectWaiters(new MqttError(`transport closed while connecting: ${reason}`, "transport-closed"));
    for (const entry of [...this.pendingRequests.values()]) {
      this.pendingRequests.delete(entry.packetId);
      this.packetIds.release(entry.packetId);
      entry.reject(new MqttError("transport closed", "transport-closed"));
    }
    if (this.onDisconnect) this.onDisconnect({ reason, wasConnected, manual: this.manualDisconnect });
    if (!this.manualDisconnect && this.autoReconnect && this.reconnectAttempts < this.maxReconnectAttempts) {
      this.reconnectAttempts++;
      const delay = this.backoff.next();
      this.metrics.inc("reconnectScheduled");
      this.reconnectTimer = this.clock.setTimeout(() => {
        this.reconnectTimer = null;
        this.connect().catch((error) => { if (this.onError) this.onError(error); });
      }, delay);
    }
  }
  #failConnection(error) {
    if (this.onError) this.onError(error);
    if (this.state === "connecting") this.#rejectConnectWaiters(error);
    if (this.endpoint && !this.endpoint.closed) this.endpoint.close("protocol-error");
    else this.#onTransportClose("protocol-error");
  }
  #startKeepAlive() {
    this.#stopKeepAlive();
    if (this.keepAlive <= 0) return;
    const interval = Math.max(10, Math.floor(this.keepAlive * 1000 * 0.75));
    const schedule = () => {
      this.keepAliveTimer = this.clock.setTimeout(() => {
        if (this.state !== "connected") return;
        if (this.clock.now() - this.lastSentAt >= interval) {
          try { this.#sendRaw({ type: "pingreq" }); this.metrics.inc("pingreq"); } catch { return; }
        }
        schedule();
      }, interval);
    };
    schedule();
  }
  #stopKeepAlive() {
    if (this.keepAliveTimer !== null) {
      this.clock.clearTimeout(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }
  async disconnect(options = {}) {
    this.manualDisconnect = true;
    if (this.reconnectTimer !== null) {
      this.clock.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.#stopKeepAlive();
    if (this.endpoint && !this.endpoint.closed && (this.state === "connected" || this.state === "connecting")) {
      try {
        this.#sendRaw({
          type: "disconnect",
          reasonCode: options.withWill ? REASON_CODES.disconnectWithWill : 0,
          properties: options.sessionExpiryInterval !== undefined ? { sessionExpiryInterval: options.sessionExpiryInterval } : {},
        });
      } catch { /* closing anyway */ }
    }
    this.state = "offline";
    if (this.endpoint && !this.endpoint.closed) this.endpoint.close("client-disconnect");
    for (const entry of [...this.inflight.values()]) {
      if (!options.keepInflight) this.#settleInflight(entry, new MqttError("client disconnected", "disconnected"));
    }
  }
  publish(topic, payload, options = {}) {
    validateTopicName(topic);
    const qos = options.qos ?? 0;
    if (![0, 1, 2].includes(qos)) fail(`invalid qos ${qos}`, "protocol-error", 0x82);
    const message = { topic, payload: toBytes(payload ?? ""), qos, retain: !!options.retain, properties: cloneProperties(options.properties ?? {}) };
    if (this.state !== "connected") {
      if (!this.queueOfflinePublishes) return Promise.reject(new MqttError("not connected", "not-connected"));
      if (this.offlineQueue.length >= this.maxOfflineQueue) return Promise.reject(new MqttError("offline publish queue full", "queue-full", 0x97));
      return new Promise((resolve, reject) => this.offlineQueue.push({ message, resolve, reject }));
    }
    return this.#publishNow(message);
  }
  #publishNow(message) {
    if (message.qos === 0) {
      try {
        this.#sendPublishPacket({ packet: message, packetId: null }, false);
        return Promise.resolve({ qos: 0, reasonCode: 0 });
      } catch (error) {
        return Promise.reject(error);
      }
    }
    const window = this.serverProperties.receiveMaximum ?? 65535;
    if (this.inflight.size >= window) {
      return new Promise((resolve, reject) => this.offlineQueue.push({ message, resolve, reject }));
    }
    const packetId = this.packetIds.allocate();
    return new Promise((resolve, reject) => {
      const entry = { packetId, packet: message, state: message.qos === 1 ? "awaitPuback" : "awaitPubrec", resolve, reject, timer: undefined };
      this.inflight.set(packetId, entry);
      if (this.ackTimeout > 0) {
        entry.timer = this.clock.setTimeout(() => {
          if (this.inflight.has(packetId)) this.#settleInflight(entry, new MqttError("publish acknowledgement timeout", "ack-timeout"));
        }, this.ackTimeout);
      }
      try {
        this.#sendPublishPacket(entry, false);
      } catch (error) {
        this.#settleInflight(entry, error);
      }
    });
  }
  #sendPublishPacket(entry, dup) {
    const message = entry.packet;
    const properties = cloneProperties(message.properties);
    let topic = message.topic;
    const aliasMaximum = this.serverProperties.topicAliasMaximum ?? 0;
    if (this.version === 5 && aliasMaximum > 0) {
      const known = this.outboundAliases.get(topic);
      if (known !== undefined) {
        properties.topicAlias = known;
        topic = "";
      } else if (this.nextOutboundAlias <= aliasMaximum) {
        const alias = this.nextOutboundAlias++;
        this.outboundAliases.set(topic, alias);
        properties.topicAlias = alias;
      }
    }
    this.#sendRaw({ type: "publish", topic, payload: message.payload, qos: message.qos, retain: message.retain, dup, packetId: entry.packetId ?? undefined, properties });
    this.metrics.inc("publishesSent");
  }
  #flushOfflineQueue() {
    if (this.state !== "connected") return;
    while (this.offlineQueue.length > 0) {
      const window = this.serverProperties.receiveMaximum ?? 65535;
      const next = this.offlineQueue[0];
      if (next.message.qos > 0 && this.inflight.size >= window) break;
      this.offlineQueue.shift();
      this.#publishNow(next.message).then(next.resolve, next.reject);
    }
  }
  subscribe(filterOrList, options = {}) {
    const list = Array.isArray(filterOrList) ? filterOrList : [{ filter: filterOrList, ...options }];
    const subs = list.map((item) => {
      const sub = typeof item === "string" ? { filter: item, qos: options.qos ?? 0 } : { qos: 0, ...item };
      validateTopicFilter(sub.filter);
      return { filter: sub.filter, qos: sub.qos ?? 0, noLocal: !!sub.noLocal, retainAsPublished: !!sub.retainAsPublished, retainHandling: sub.retainHandling ?? 0 };
    });
    for (const sub of subs) this.subscriptions.set(sub.filter, sub);
    if (this.state !== "connected") {
      if (this.queueOfflinePublishes) return Promise.resolve({ reasonCodes: subs.map((s) => s.qos), queued: true });
      return Promise.reject(new MqttError("not connected", "not-connected"));
    }
    return this.#sendSubscribe(subs, options);
  }
  #sendSubscribe(subs, options = {}) {
    const packetId = this.packetIds.allocate();
    const properties = {};
    if (options.subscriptionIdentifier !== undefined) properties.subscriptionIdentifier = [options.subscriptionIdentifier];
    if (options.userProperties) properties.userProperties = options.userProperties;
    return new Promise((resolve, reject) => {
      const entry = { packetId, resolve, reject, timer: undefined };
      this.pendingRequests.set(packetId, entry);
      try {
        this.#sendRaw({ type: "subscribe", packetId, subscriptions: subs, properties });
      } catch (error) {
        this.pendingRequests.delete(packetId);
        this.packetIds.release(packetId);
        reject(error);
      }
    }).then((packet) => ({ reasonCodes: packet.reasonCodes, properties: packet.properties, packetId }));
  }
  unsubscribe(filterOrList) {
    const filters = Array.isArray(filterOrList) ? filterOrList : [filterOrList];
    for (const filter of filters) {
      validateTopicFilter(filter);
      this.subscriptions.delete(filter);
    }
    if (this.state !== "connected") return Promise.resolve({ reasonCodes: filters.map(() => 0), queued: true });
    const packetId = this.packetIds.allocate();
    return new Promise((resolve, reject) => {
      const entry = { packetId, resolve, reject, timer: undefined };
      this.pendingRequests.set(packetId, entry);
      try {
        this.#sendRaw({ type: "unsubscribe", packetId, filters, properties: {} });
      } catch (error) {
        this.pendingRequests.delete(packetId);
        this.packetIds.release(packetId);
        reject(error);
      }
    }).then((packet) => ({ reasonCodes: packet.reasonCodes, packetId }));
  }
  ping() {
    if (this.state !== "connected") return Promise.reject(new MqttError("not connected", "not-connected"));
    this.#sendRaw({ type: "pingreq" });
    return Promise.resolve(true);
  }
  reauthenticate(authenticationData) {
    if (this.version !== 5) return Promise.reject(new MqttError("reauthentication is MQTT 5 only", "protocol-error", 0x82));
    const method = this.connectProperties.authenticationMethod;
    this.#sendRaw({ type: "auth", reasonCode: REASON_CODES.reAuthenticate, properties: { authenticationMethod: method, authenticationData: toBytes(authenticationData ?? "") } });
    return Promise.resolve(true);
  }
  stats() {
    return {
      state: this.state, clientId: this.assignedClientId ?? this.clientId, sessionPresent: this.sessionPresent,
      inflight: this.inflight.size, queued: this.offlineQueue.length, subscriptions: [...this.subscriptions.keys()],
      reconnectAttempts: this.reconnectAttempts, metrics: this.metrics.snapshot(),
    };
  }
}
export function requestResponse(client, requestTopic, payload, options = {}) {
  const responseTopic = options.responseTopic ?? `reply/${client.clientId || "anon"}/${Math.floor(Math.random() * 1e9)}`;
  const correlationData = options.correlationData ?? toBytes(`corr-${Date.now()}`);
  const timeout = options.timeout ?? 5000;
  return new Promise(async (resolve, reject) => {
    let timer = null;
    const remove = client.addMessageHandler((message) => {
      const corr = message.properties?.correlationData;
      if (corr && payloadToText(corr) !== payloadToText(correlationData)) return;
      if (timer !== null) client.clock.clearTimeout(timer);
      remove();
      resolve(message);
    }, responseTopic);
    timer = client.clock.setTimeout(() => {
      remove();
      reject(new MqttError("request/response timeout", "timeout"));
    }, timeout);
    try {
      await client.subscribe(responseTopic, { qos: options.qos ?? 1 });
      await client.publish(requestTopic, payload, {
        qos: options.qos ?? 1,
        properties: { responseTopic, correlationData, ...(options.properties ?? {}) },
      });
    } catch (error) {
      if (timer !== null) client.clock.clearTimeout(timer);
      remove();
      reject(error);
    }
  });
}
