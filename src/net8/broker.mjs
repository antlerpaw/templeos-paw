import { encodePacket, PacketStreamDecoder, REASON_CODES } from "./codec.mjs";
import { RetainedStore, TopicTrie, topicMatches, validateTopicFilter, validateTopicName, parseSharedSubscription, cloneProperties, toBytes, bytesToBase64, base64ToBytes, fail } from "./topic.mjs";
import { AccessControl, EnhancedAuth } from "./auth.mjs";
import { VirtualClock, PacketIdAllocator, Metrics, RateLimiter } from "./transport.mjs";
let connectionCounter = 0;
export class BrokerSession {
  constructor(clientId, options = {}) {
    this.clientId = clientId;
    this.username = options.username ?? null;
    this.version = options.version ?? 5;
    this.cleanStart = options.cleanStart ?? true;
    this.sessionExpiryInterval = options.sessionExpiryInterval ?? 0;
    this.subscriptions = new Map();
    this.offlineQueue = [];
    this.inflightOut = new Map();
    this.inboundQos2 = new Map();
    this.packetIds = new PacketIdAllocator();
    this.connection = null;
    this.createdAt = options.now ?? 0;
    this.lastSeenAt = options.now ?? 0;
    this.disconnectedAt = null;
    this.expiresAt = null;
    this.will = null;
    this.keepAlive = options.keepAlive ?? 60;
    this.clientReceiveMaximum = options.clientReceiveMaximum ?? 65535;
    this.clientTopicAliasMaximum = options.clientTopicAliasMaximum ?? 0;
    this.clientMaximumPacketSize = options.clientMaximumPacketSize ?? 0;
    this.inboundAliases = new Map();
    this.outboundAliases = new Map();
    this.nextOutboundAlias = 1;
    this.droppedOffline = 0;
    this.delivered = 0;
  }
  get online() { return this.connection !== null && !this.connection.closed; }
  get persistent() { return this.sessionExpiryInterval > 0 || (this.version < 5 && !this.cleanStart); }
  resetAliases() {
    this.inboundAliases.clear();
    this.outboundAliases.clear();
    this.nextOutboundAlias = 1;
  }
}
export class Broker {
  constructor(options = {}) {
    this.clock = options.clock ?? new VirtualClock();
    this.acl = options.acl instanceof AccessControl ? options.acl : new AccessControl(options.acl ?? {});
    this.authenticator = options.authenticator ?? null;
    this.authorizer = options.authorizer ?? null;
    this.enhancedAuth = options.enhancedAuth ? new EnhancedAuth(options.enhancedAuth) : null;
    this.maxQos = options.maxQos ?? 2;
    this.retainAvailable = options.retainAvailable ?? true;
    this.wildcardAvailable = options.wildcardAvailable ?? true;
    this.sharedAvailable = options.sharedAvailable ?? true;
    this.subscriptionIdentifierAvailable = options.subscriptionIdentifierAvailable ?? true;
    this.receiveMaximum = options.receiveMaximum ?? 100;
    this.topicAliasMaximum = options.topicAliasMaximum ?? 16;
    this.maximumPacketSize = options.maximumPacketSize ?? 1048576;
    this.serverKeepAlive = options.serverKeepAlive ?? null;
    this.defaultSessionExpiry = options.defaultSessionExpiry ?? 0;
    this.maxOfflineQueue = options.maxOfflineQueue ?? 1000;
    this.maxClientIdLength = options.maxClientIdLength ?? 65535;
    this.allowEmptyClientId = options.allowEmptyClientId ?? true;
    this.retained = new RetainedStore({ clock: this.clock, maxMessages: options.maxRetained ?? 10000 });
    this.sessions = new Map();
    this.connections = new Set();
    this.internalSubscriptions = [];
    this.sharedRoundRobin = new Map();
    this.willTimers = new Map();
    this.metrics = new Metrics();
    this.assignedCounter = 0;
    this.rateLimiter = options.rateLimit ? new RateLimiter({ clock: this.clock, ...options.rateLimit }) : null;
    this.onEvent = options.onEvent ?? null;
    this.trie = new TopicTrie();
  }
  #emit(event, data) {
    this.metrics.inc(`event.${event}`);
    if (this.onEvent) this.onEvent(event, data);
  }
  attach(endpoint) {
    const connection = {
      id: ++connectionCounter,
      endpoint,
      decoder: new PacketStreamDecoder({ version: 5, maxPacketSize: this.maximumPacketSize }),
      session: null,
      version: 5,
      closed: false,
      connected: false,
      authPending: null,
      lastSeenAt: this.clock.now(),
      remoteAddress: endpoint.name ?? "loopback",
    };
    this.connections.add(connection);
    endpoint.onData = (bytes) => this.#onData(connection, bytes);
    endpoint.onClose = () => this.#onTransportClose(connection);
    return connection;
  }
  #onData(connection, bytes) {
    if (connection.closed) return;
    let packets;
    try {
      packets = connection.decoder.push(bytes);
    } catch (error) {
      this.metrics.inc("protocolErrors");
      this.#closeConnection(connection, { reasonCode: error.reasonCode ?? 0x81, publishWill: true, error });
      return;
    }
    for (const packet of packets) {
      if (connection.closed) break;
      connection.lastSeenAt = this.clock.now();
      if (connection.session) connection.session.lastSeenAt = this.clock.now();
      try {
        this.#handlePacket(connection, packet);
      } catch (error) {
        this.metrics.inc("protocolErrors");
        this.#closeConnection(connection, { reasonCode: error.reasonCode ?? 0x82, publishWill: true, error });
      }
    }
  }
  #onTransportClose(connection) {
    if (connection.closed) return;
    connection.closed = true;
    this.connections.delete(connection);
    const session = connection.session;
    if (session && session.connection === connection) {
      session.connection = null;
      session.disconnectedAt = this.clock.now();
      this.#scheduleWill(session, true);
      this.#expireOrKeepSession(session);
    }
    this.#emit("disconnect", { clientId: session?.clientId, ungraceful: true });
  }
  #send(connection, packet) {
    if (connection.closed || connection.endpoint.closed) return false;
    const bytes = encodePacket(packet, connection.version);
    const limit = connection.session?.clientMaximumPacketSize ?? 0;
    if (limit > 0 && bytes.length > limit) {
      this.metrics.inc("outboundTooLarge");
      return false;
    }
    connection.endpoint.send(bytes);
    this.metrics.inc(`sent.${packet.type}`);
    this.metrics.inc("sentBytes", bytes.length);
    return true;
  }
  #closeConnection(connection, options = {}) {
    if (connection.closed) return;
    const session = connection.session;
    if (options.sendDisconnect && connection.version === 5 && connection.connected) {
      try { this.#send(connection, { type: "disconnect", reasonCode: options.reasonCode ?? 0, properties: options.properties ?? {} }); } catch { /* closing anyway */ }
    }
    connection.closed = true;
    this.connections.delete(connection);
    if (session && session.connection === connection) {
      session.connection = null;
      session.disconnectedAt = this.clock.now();
      if (options.publishWill) this.#scheduleWill(session, true);
      else session.will = null;
      this.#expireOrKeepSession(session);
    }
    if (!connection.endpoint.closed) connection.endpoint.close(options.reason ?? "broker-close");
    this.#emit("disconnect", { clientId: session?.clientId, reasonCode: options.reasonCode ?? 0 });
  }
  #expireOrKeepSession(session) {
    if (!session.persistent) {
      this.#deleteSession(session.clientId);
      return;
    }
    const expiry = session.version < 5 ? Infinity : session.sessionExpiryInterval;
    session.expiresAt = expiry === Infinity ? null : this.clock.now() + expiry * 1000;
  }
  #deleteSession(clientId) {
    const session = this.sessions.get(clientId);
    if (!session) return false;
    for (const filter of session.subscriptions.keys()) this.trie.remove(filter, session);
    this.sessions.delete(clientId);
    return true;
  }
  #handlePacket(connection, packet) {
    this.metrics.inc(`received.${packet.type}`);
    if (!connection.connected && packet.type !== "connect" && packet.type !== "auth") {
      fail("first packet must be CONNECT", "protocol-error", 0x82);
    }
    switch (packet.type) {
      case "connect": return this.#handleConnect(connection, packet);
      case "auth": return this.#handleAuth(connection, packet);
      case "publish": return this.#handlePublish(connection, packet);
      case "puback": return this.#handlePuback(connection, packet);
      case "pubrec": return this.#handlePubrec(connection, packet);
      case "pubrel": return this.#handlePubrel(connection, packet);
      case "pubcomp": return this.#handlePubcomp(connection, packet);
      case "subscribe": return this.#handleSubscribe(connection, packet);
      case "unsubscribe": return this.#handleUnsubscribe(connection, packet);
      case "pingreq": return this.#send(connection, { type: "pingresp" });
      case "disconnect": return this.#handleDisconnect(connection, packet);
      default: fail(`unexpected packet ${packet.type} from client`, "protocol-error", 0x82);
    }
  }
  #connackProperties(session, assignedId) {
    const properties = {
      receiveMaximum: this.receiveMaximum,
      topicAliasMaximum: this.topicAliasMaximum,
      retainAvailable: this.retainAvailable ? 1 : 0,
      wildcardSubscriptionAvailable: this.wildcardAvailable ? 1 : 0,
      subscriptionIdentifierAvailable: this.subscriptionIdentifierAvailable ? 1 : 0,
      sharedSubscriptionAvailable: this.sharedAvailable ? 1 : 0,
      maximumPacketSize: this.maximumPacketSize,
    };
    if (this.maxQos < 2) properties.maximumQos = this.maxQos;
    if (assignedId) properties.assignedClientIdentifier = session.clientId;
    if (this.serverKeepAlive !== null) properties.serverKeepAlive = this.serverKeepAlive;
    if (session.sessionExpiryInterval !== undefined) properties.sessionExpiryInterval = session.sessionExpiryInterval;
    return properties;
  }
  #refuseConnect(connection, version, reasonCode, reason) {
    connection.version = version === 3 ? 4 : version;
    const mapped = version < 5 ? mapConnackCode(reasonCode) : reasonCode;
    try {
      this.#send(connection, { type: "connack", sessionPresent: false, reasonCode: mapped, properties: version === 5 ? { reasonString: reason ?? "" } : {} });
    } catch { /* refuse anyway */ }
    this.metrics.inc("connectRefused");
    connection.closed = true;
    this.connections.delete(connection);
    if (!connection.endpoint.closed) connection.endpoint.close("connect-refused");
  }
  #handleConnect(connection, packet) {
    if (connection.connected || connection.session) fail("second CONNECT packet", "protocol-error", 0x82);
    const version = packet.version === 3 ? 4 : packet.version;
    connection.version = version;
    let clientId = packet.clientId;
    let assigned = false;
    if (!clientId) {
      if (!this.allowEmptyClientId || (!packet.cleanSession && version < 5)) {
        return this.#refuseConnect(connection, version, REASON_CODES.clientIdentifierNotValid, "empty client id");
      }
      clientId = `paw-${++this.assignedCounter}-${this.clock.now()}`;
      assigned = true;
    }
    if (clientId.length > this.maxClientIdLength) return this.#refuseConnect(connection, version, REASON_CODES.clientIdentifierNotValid, "client id too long");
    const context = { clientId, username: packet.username ?? null, password: packet.password ?? null, version, remoteAddress: connection.remoteAddress };
    let authResult = this.acl.authenticate(context);
    if (authResult.ok && this.authenticator) authResult = normalizeAuthResult(this.authenticator(context, packet));
    if (!authResult.ok) return this.#refuseConnect(connection, version, authResult.reasonCode ?? 0x86, authResult.reason);
    const connectAcl = this.acl.authorize(context, "connect", null);
    if (!connectAcl.ok) return this.#refuseConnect(connection, version, 0x87, connectAcl.reason);
    if (this.enhancedAuth && packet.properties?.authenticationMethod) {
      const begun = this.enhancedAuth.begin(clientId, packet);
      if (!begun.ok) return this.#refuseConnect(connection, version, begun.reasonCode, begun.reason);
      if (!begun.complete) {
        connection.authPending = { packet, clientId, assigned, context };
        this.#send(connection, begun.authPacket);
        return;
      }
    }
    this.#completeConnect(connection, packet, clientId, assigned, context);
  }
  #handleAuth(connection, packet) {
    if (!connection.authPending) fail("AUTH without pending authentication", "protocol-error", 0x82);
    const pending = connection.authPending;
    const result = this.enhancedAuth.continueAuth(pending.clientId, packet);
    if (!result.ok) return this.#refuseConnect(connection, 5, result.reasonCode, result.reason);
    connection.authPending = null;
    this.#completeConnect(connection, pending.packet, pending.clientId, pending.assigned, pending.context);
  }
  #completeConnect(connection, packet, clientId, assigned, context) {
    const version = connection.version;
    const existing = this.sessions.get(clientId);
    let sessionPresent = false;
    let session;
    const requestedExpiry = version === 5 ? (packet.properties.sessionExpiryInterval ?? this.defaultSessionExpiry) : (packet.cleanSession ? 0 : 0xffffffff);
    if (existing && existing.connection && existing.connection !== connection) {
      this.#closeConnection(existing.connection, { sendDisconnect: true, reasonCode: REASON_CODES.sessionTakenOver, publishWill: false, reason: "session-taken-over" });
    }
    const willTimer = this.willTimers.get(clientId);
    if (willTimer !== undefined) {
      this.clock.clearTimeout(willTimer);
      this.willTimers.delete(clientId);
    }
    if (packet.cleanSession || !existing) {
      if (existing) this.#deleteSession(clientId);
      session = new BrokerSession(clientId, { now: this.clock.now() });
      this.sessions.set(clientId, session);
    } else {
      session = existing;
      sessionPresent = true;
    }
    session.username = context.username;
    session.version = version;
    session.cleanStart = packet.cleanSession;
    session.sessionExpiryInterval = version === 5 ? requestedExpiry : (packet.cleanSession ? 0 : 0xffffffff);
    session.keepAlive = this.serverKeepAlive ?? packet.keepAlive;
    session.will = packet.will ? { ...packet.will, payload: packet.will.payload.slice(), properties: cloneProperties(packet.will.properties) } : null;
    session.clientReceiveMaximum = packet.properties.receiveMaximum ?? 65535;
    session.clientTopicAliasMaximum = packet.properties.topicAliasMaximum ?? 0;
    session.clientMaximumPacketSize = packet.properties.maximumPacketSize ?? 0;
    session.connection = connection;
    session.lastSeenAt = this.clock.now();
    session.disconnectedAt = null;
    session.expiresAt = null;
    session.resetAliases();
    connection.session = session;
    connection.connected = true;
    connection.decoder.version = version;
    this.#send(connection, { type: "connack", sessionPresent, reasonCode: 0, properties: version === 5 ? this.#connackProperties(session, assigned) : {} });
    this.metrics.inc("connectAccepted");
    this.#emit("connect", { clientId, sessionPresent, version });
    this.#resendInflight(session);
    this.#flushQueue(session);
  }
  #handleDisconnect(connection, packet) {
    const session = connection.session;
    if (session && packet.properties?.sessionExpiryInterval !== undefined && session.version === 5) {
      if (session.sessionExpiryInterval === 0 && packet.properties.sessionExpiryInterval > 0) {
        fail("cannot raise session expiry from zero on disconnect", "protocol-error", 0x82);
      }
      session.sessionExpiryInterval = packet.properties.sessionExpiryInterval;
    }
    const publishWill = packet.reasonCode === REASON_CODES.disconnectWithWill;
    this.#closeConnection(connection, { publishWill, reasonCode: packet.reasonCode ?? 0, reason: "client-disconnect" });
  }
  #scheduleWill(session, ungraceful) {
    const will = session.will;
    session.will = null;
    if (!will || !ungraceful) return;
    const delaySeconds = will.properties?.willDelayInterval ?? 0;
    const sessionExpiry = session.version === 5 ? session.sessionExpiryInterval : 0;
    const effectiveDelay = Math.min(delaySeconds, sessionExpiry || delaySeconds);
    const publish = () => {
      this.willTimers.delete(session.clientId);
      this.metrics.inc("willPublished");
      this.routePublish({ topic: will.topic, payload: will.payload, qos: Math.min(will.qos, this.maxQos), retain: will.retain && this.retainAvailable, properties: stripWillProperties(will.properties), sourceClientId: session.clientId });
    };
    if (effectiveDelay > 0) {
      const timer = this.clock.setTimeout(publish, effectiveDelay * 1000);
      this.willTimers.set(session.clientId, timer);
    } else {
      publish();
    }
  }
  #resolveInboundTopic(session, packet) {
    const alias = packet.properties?.topicAlias;
    if (alias !== undefined) {
      if (alias > this.topicAliasMaximum) fail("topic alias exceeds maximum", "topic-alias-invalid", 0x94);
      if (packet.topic) {
        session.inboundAliases.set(alias, packet.topic);
        return packet.topic;
      }
      const mapped = session.inboundAliases.get(alias);
      if (!mapped) fail("unknown topic alias", "topic-alias-invalid", 0x94);
      return mapped;
    }
    if (!packet.topic) fail("publish without topic", "topic-name-invalid", 0x90);
    return packet.topic;
  }
  #handlePublish(connection, packet) {
    const session = connection.session;
    if (this.rateLimiter && !this.rateLimiter.tryAcquire()) {
      this.#closeConnection(connection, { sendDisconnect: true, reasonCode: REASON_CODES.messageRateTooHigh, publishWill: true });
      return;
    }
    const topic = this.#resolveInboundTopic(session, packet);
    validateTopicName(topic);
    if (packet.qos > this.maxQos) {
      this.#closeConnection(connection, { sendDisconnect: true, reasonCode: REASON_CODES.qosNotSupported, publishWill: true });
      return;
    }
    if (packet.retain && !this.retainAvailable) {
      this.#closeConnection(connection, { sendDisconnect: true, reasonCode: REASON_CODES.retainNotSupported, publishWill: true });
      return;
    }
    if (packet.properties?.payloadFormatIndicator === 1) {
      try { new TextDecoder("utf-8", { fatal: true }).decode(packet.payload); }
      catch { fail("payload is not valid utf8", "payload-format-invalid", 0x99); }
    }
    const context = { clientId: session.clientId, username: session.username };
    let decision = this.acl.authorize(context, "publish", topic);
    if (decision.ok && this.authorizer) decision = normalizeAuthResult(this.authorizer(context, "publish", topic, packet));
    if (packet.qos === 2 && session.inboundQos2.has(packet.packetId)) {
      this.#send(connection, { type: "pubrec", packetId: packet.packetId, reasonCode: decision.ok ? 0 : 0x87 });
      this.metrics.inc("qos2Duplicates");
      return;
    }
    if (packet.qos > 0 && session.inboundQos2.size >= this.receiveMaximum && packet.qos === 2) {
      this.#closeConnection(connection, { sendDisconnect: true, reasonCode: REASON_CODES.receiveMaximumExceeded, publishWill: true });
      return;
    }
    let matched = 0;
    if (decision.ok) {
      matched = this.routePublish({ topic, payload: packet.payload, qos: packet.qos, retain: packet.retain, properties: packet.properties, sourceClientId: session.clientId, sourceSession: session });
    } else {
      this.metrics.inc("publishDenied");
    }
    if (packet.qos === 1) {
      const reasonCode = !decision.ok ? 0x87 : matched === 0 ? REASON_CODES.noMatchingSubscribers : 0;
      this.#send(connection, { type: "puback", packetId: packet.packetId, reasonCode });
    } else if (packet.qos === 2) {
      session.inboundQos2.set(packet.packetId, { topic, receivedAt: this.clock.now(), denied: !decision.ok });
      this.#send(connection, { type: "pubrec", packetId: packet.packetId, reasonCode: decision.ok ? 0 : 0x87 });
    }
  }
  #handlePubrel(connection, packet) {
    const session = connection.session;
    const known = session.inboundQos2.delete(packet.packetId);
    this.#send(connection, { type: "pubcomp", packetId: packet.packetId, reasonCode: known ? 0 : REASON_CODES.packetIdentifierNotFound });
  }
  #handlePuback(connection, packet) {
    const session = connection.session;
    if (session.inflightOut.delete(packet.packetId)) {
      session.packetIds.release(packet.packetId);
      this.#flushQueue(session);
    }
  }
  #handlePubrec(connection, packet) {
    const session = connection.session;
    const inflight = session.inflightOut.get(packet.packetId);
    if (!inflight) {
      this.#send(connection, { type: "pubrel", packetId: packet.packetId, reasonCode: REASON_CODES.packetIdentifierNotFound });
      return;
    }
    inflight.state = "awaitPubcomp";
    this.#send(connection, { type: "pubrel", packetId: packet.packetId, reasonCode: 0 });
  }
  #handlePubcomp(connection, packet) {
    const session = connection.session;
    if (session.inflightOut.delete(packet.packetId)) {
      session.packetIds.release(packet.packetId);
      this.#flushQueue(session);
    }
  }
  #handleSubscribe(connection, packet) {
    const session = connection.session;
    const context = { clientId: session.clientId, username: session.username };
    const subscriptionIdentifier = packet.properties?.subscriptionIdentifier?.[0];
    if (subscriptionIdentifier !== undefined && !this.subscriptionIdentifierAvailable) {
      this.#closeConnection(connection, { sendDisconnect: true, reasonCode: REASON_CODES.subscriptionIdentifiersNotSupported, publishWill: true });
      return;
    }
    const codes = [];
    const granted = [];
    for (const sub of packet.subscriptions) {
      let code = Math.min(sub.qos, this.maxQos);
      const shared = parseSharedSubscription(sub.filter);
      if (shared && !this.sharedAvailable) code = REASON_CODES.sharedSubscriptionsNotSupported;
      else if (!this.wildcardAvailable && (sub.filter.includes("+") || sub.filter.includes("#"))) code = REASON_CODES.wildcardSubscriptionsNotSupported;
      else if (shared && sub.noLocal) code = REASON_CODES.protocolError;
      else {
        let decision = this.acl.authorize(context, "subscribe", probeForAcl(sub.filter));
        if (decision.ok && this.authorizer) decision = normalizeAuthResult(this.authorizer(context, "subscribe", sub.filter, packet));
        if (!decision.ok) code = REASON_CODES.notAuthorized;
      }
      codes.push(code);
      if (code <= 2) {
        const existed = session.subscriptions.has(sub.filter);
        const stored = { filter: sub.filter, qos: code, noLocal: !!sub.noLocal, retainAsPublished: !!sub.retainAsPublished, retainHandling: sub.retainHandling ?? 0, identifier: subscriptionIdentifier ?? null };
        session.subscriptions.set(sub.filter, stored);
        this.trie.insert(sub.filter, session);
        granted.push({ stored, existed });
      }
    }
    this.#send(connection, { type: "suback", packetId: packet.packetId, reasonCodes: codes, properties: {} });
    for (const { stored, existed } of granted) {
      if (stored.retainHandling === 2) continue;
      if (stored.retainHandling === 1 && existed) continue;
      for (const entry of this.retained.matching(stored.filter)) {
        this.#deliver(session, {
          topic: entry.topic, payload: entry.payload, qos: Math.min(entry.qos, stored.qos), retain: true,
          properties: retainedProperties(entry, stored, this.clock.now()), sourceClientId: entry.sourceClientId,
        });
      }
    }
    this.metrics.inc("subscriptionsGranted", granted.length);
  }
  #handleUnsubscribe(connection, packet) {
    const session = connection.session;
    const codes = [];
    for (const filter of packet.filters) {
      validateTopicFilter(filter);
      if (session.subscriptions.delete(filter)) {
        this.trie.remove(filter, session);
        codes.push(0);
      } else {
        codes.push(REASON_CODES.noSubscriptionExisted);
      }
    }
    this.#send(connection, { type: "unsuback", packetId: packet.packetId, reasonCodes: codes, properties: {} });
  }
  routePublish(message) {
    const topic = validateTopicName(message.topic);
    const payload = toBytes(message.payload ?? "");
    const qos = Math.min(message.qos ?? 0, this.maxQos);
    const properties = cloneProperties(message.properties ?? {});
    delete properties.topicAlias;
    if (message.retain && this.retainAvailable) {
      this.retained.set(topic, payload, { qos, properties, sourceClientId: message.sourceClientId, messageExpiryInterval: properties.messageExpiryInterval });
    }
    this.metrics.inc("routedPublishes");
    let deliveries = 0;
    for (const internal of [...this.internalSubscriptions]) {
      if (topicMatches(internal.filter, topic)) {
        internal.handler({ topic, payload: payload.slice(), qos: Math.min(qos, internal.qos), retain: !!message.retain, properties: cloneProperties(properties), sourceClientId: message.sourceClientId });
        deliveries++;
      }
    }
    const normalBySession = new Map();
    const sharedGroups = new Map();
    for (const session of this.sessions.values()) {
      for (const sub of session.subscriptions.values()) {
        if (!topicMatches(sub.filter, topic)) continue;
        if (sub.noLocal && message.sourceClientId === session.clientId) continue;
        const shared = parseSharedSubscription(sub.filter);
        const candidate = { session, sub };
        if (shared) {
          const key = `${shared.group}\n${shared.filter}`;
          if (!sharedGroups.has(key)) sharedGroups.set(key, []);
          sharedGroups.get(key).push(candidate);
        } else {
          const previous = normalBySession.get(session);
          if (!previous || sub.qos > previous.sub.qos) normalBySession.set(session, candidate);
          if (previous && sub.identifier !== null && previous.sub.identifier !== sub.identifier) {
            candidate.extraIdentifiers = [...(previous.extraIdentifiers ?? []), previous.sub.identifier].filter((v) => v !== null);
            normalBySession.set(session, candidate);
          }
        }
      }
    }
    const chosen = [...normalBySession.values()];
    for (const [key, candidates] of sharedGroups) {
      const index = this.sharedRoundRobin.get(key) ?? 0;
      this.sharedRoundRobin.set(key, index + 1);
      const online = candidates.filter((c) => c.session.online);
      const pool = online.length > 0 ? online : candidates;
      chosen.push(pool[index % pool.length]);
    }
    for (const { session, sub, extraIdentifiers } of chosen) {
      const deliveryProperties = cloneProperties(properties);
      const identifiers = [sub.identifier, ...(extraIdentifiers ?? [])].filter((v) => v !== null && v !== undefined);
      if (identifiers.length > 0) deliveryProperties.subscriptionIdentifier = identifiers;
      const delivered = this.#deliver(session, {
        topic, payload, qos: Math.min(qos, sub.qos),
        retain: sub.retainAsPublished ? !!message.retain : false,
        properties: deliveryProperties, sourceClientId: message.sourceClientId,
      });
      if (delivered) deliveries++;
    }
    return deliveries;
  }
  publish(topic, payload, options = {}) {
    return this.routePublish({ topic, payload, qos: options.qos ?? 0, retain: options.retain ?? false, properties: options.properties ?? {}, sourceClientId: options.sourceClientId ?? null });
  }
  addInternalSubscription(filter, handler, options = {}) {
    validateTopicFilter(filter);
    const entry = { filter, handler, qos: options.qos ?? 2 };
    this.internalSubscriptions.push(entry);
    if (options.replayRetained) {
      for (const retained of this.retained.matching(filter)) {
        handler({ topic: retained.topic, payload: retained.payload.slice(), qos: Math.min(retained.qos, entry.qos), retain: true, properties: cloneProperties(retained.properties), sourceClientId: retained.sourceClientId });
      }
    }
    return () => {
      const index = this.internalSubscriptions.indexOf(entry);
      if (index >= 0) this.internalSubscriptions.splice(index, 1);
    };
  }
  #deliver(session, delivery) {
    const now = this.clock.now();
    const expiry = delivery.properties?.messageExpiryInterval;
    const queued = { ...delivery, payload: toBytes(delivery.payload), properties: cloneProperties(delivery.properties), enqueuedAt: now, expiresAt: expiry === undefined ? null : now + expiry * 1000 };
    if (!session.online) {
      if (queued.qos === 0 || !session.persistent) {
        this.metrics.inc("droppedOfflineQos0");
        return false;
      }
      return this.#enqueue(session, queued);
    }
    if (queued.qos > 0 && session.inflightOut.size >= Math.min(session.clientReceiveMaximum, 65535)) {
      return this.#enqueue(session, queued);
    }
    this.#sendDelivery(session, queued, false);
    return true;
  }
  #enqueue(session, delivery) {
    if (session.offlineQueue.length >= this.maxOfflineQueue) {
      session.offlineQueue.shift();
      session.droppedOffline++;
      this.metrics.inc("offlineQueueDropped");
    }
    session.offlineQueue.push(delivery);
    this.metrics.inc("offlineQueued");
    return true;
  }
  #flushQueue(session) {
    if (!session.online) return;
    while (session.offlineQueue.length > 0) {
      const next = session.offlineQueue[0];
      if (next.expiresAt !== null && next.expiresAt <= this.clock.now()) {
        session.offlineQueue.shift();
        this.metrics.inc("expiredQueued");
        continue;
      }
      if (next.qos > 0 && session.inflightOut.size >= Math.min(session.clientReceiveMaximum, 65535)) break;
      session.offlineQueue.shift();
      this.#sendDelivery(session, next, false);
    }
  }
  #sendDelivery(session, delivery, dup) {
    const properties = cloneProperties(delivery.properties);
    if (delivery.expiresAt !== null && delivery.expiresAt !== undefined) {
      const remaining = Math.max(0, Math.ceil((delivery.expiresAt - this.clock.now()) / 1000));
      properties.messageExpiryInterval = remaining;
    }
    let topic = delivery.topic;
    if (session.version === 5 && session.clientTopicAliasMaximum > 0) {
      const known = session.outboundAliases.get(topic);
      if (known !== undefined) {
        properties.topicAlias = known;
        topic = "";
      } else if (session.nextOutboundAlias <= session.clientTopicAliasMaximum) {
        const alias = session.nextOutboundAlias++;
        session.outboundAliases.set(topic, alias);
        properties.topicAlias = alias;
      }
    }
    const packet = { type: "publish", topic, payload: delivery.payload, qos: delivery.qos, retain: delivery.retain, dup, properties };
    if (delivery.qos > 0) {
      packet.packetId = session.packetIds.allocate();
      session.inflightOut.set(packet.packetId, { delivery, packetId: packet.packetId, state: delivery.qos === 1 ? "awaitPuback" : "awaitPubrec", sentAt: this.clock.now() });
    }
    const sent = this.#send(session.connection, packet);
    if (sent) {
      session.delivered++;
      this.metrics.inc("deliveries");
    } else if (delivery.qos > 0) {
      session.inflightOut.delete(packet.packetId);
      session.packetIds.release(packet.packetId);
      this.#enqueue(session, delivery);
    }
    return sent;
  }
  #resendInflight(session) {
    for (const inflight of [...session.inflightOut.values()]) {
      if (inflight.state === "awaitPubcomp") {
        this.#send(session.connection, { type: "pubrel", packetId: inflight.packetId, reasonCode: 0 });
      } else {
        const delivery = inflight.delivery;
        const properties = cloneProperties(delivery.properties);
        let topic = delivery.topic;
        if (session.version === 5 && session.clientTopicAliasMaximum > 0 && session.nextOutboundAlias <= session.clientTopicAliasMaximum) {
          const alias = session.nextOutboundAlias++;
          session.outboundAliases.set(topic, alias);
          properties.topicAlias = alias;
        }
        this.#send(session.connection, { type: "publish", topic, payload: delivery.payload, qos: delivery.qos, retain: delivery.retain, dup: true, packetId: inflight.packetId, properties });
        inflight.sentAt = this.clock.now();
      }
    }
  }
  tick() {
    const now = this.clock.now();
    let actions = 0;
    for (const connection of [...this.connections]) {
      const session = connection.session;
      if (!session || !connection.connected) continue;
      if (session.keepAlive > 0 && now - session.lastSeenAt > session.keepAlive * 1500) {
        this.metrics.inc("keepAliveTimeouts");
        this.#closeConnection(connection, { sendDisconnect: true, reasonCode: REASON_CODES.keepAliveTimeout, publishWill: true, reason: "keepalive-timeout" });
        actions++;
      }
    }
    for (const session of [...this.sessions.values()]) {
      if (!session.online && session.expiresAt !== null && session.expiresAt <= now) {
        this.#deleteSession(session.clientId);
        this.metrics.inc("sessionsExpired");
        actions++;
      }
    }
    actions += this.retained.purgeExpired();
    return actions;
  }
  disconnectClient(clientId, reasonCode = 0x98) {
    const session = this.sessions.get(clientId);
    if (!session?.connection) return false;
    this.#closeConnection(session.connection, { sendDisconnect: true, reasonCode, publishWill: false, reason: "admin-disconnect" });
    return true;
  }
  getSession(clientId) { return this.sessions.get(clientId) ?? null; }
  listClients() {
    return [...this.sessions.values()].map((s) => ({
      clientId: s.clientId, username: s.username, online: s.online, version: s.version,
      subscriptions: [...s.subscriptions.keys()], queued: s.offlineQueue.length,
      inflight: s.inflightOut.size, delivered: s.delivered, keepAlive: s.keepAlive,
    }));
  }
  stats() {
    return {
      sessions: this.sessions.size,
      connections: this.connections.size,
      retained: this.retained.messages.size,
      retainedBytes: this.retained.bytes,
      metrics: this.metrics.snapshot(),
    };
  }
  snapshot() {
    return {
      retained: this.retained.snapshot(),
      sessions: [...this.sessions.values()].filter((s) => s.persistent).map((s) => ({
        clientId: s.clientId, username: s.username, version: s.version, cleanStart: s.cleanStart,
        sessionExpiryInterval: s.sessionExpiryInterval, keepAlive: s.keepAlive,
        subscriptions: [...s.subscriptions.values()],
        offlineQueue: s.offlineQueue.map(serializeDelivery),
        inflight: [...s.inflightOut.values()].map((i) => ({ packetId: i.packetId, state: i.state, delivery: serializeDelivery(i.delivery) })),
        inboundQos2: [...s.inboundQos2.keys()],
      })),
    };
  }
  restore(snapshot) {
    this.retained.restore(snapshot?.retained ?? []);
    for (const row of snapshot?.sessions ?? []) {
      const session = new BrokerSession(row.clientId, { username: row.username, version: row.version, cleanStart: row.cleanStart, sessionExpiryInterval: row.sessionExpiryInterval, keepAlive: row.keepAlive, now: this.clock.now() });
      for (const sub of row.subscriptions ?? []) {
        session.subscriptions.set(sub.filter, sub);
        this.trie.insert(sub.filter, session);
      }
      session.offlineQueue = (row.offlineQueue ?? []).map(deserializeDelivery);
      for (const item of row.inflight ?? []) {
        session.inflightOut.set(item.packetId, { packetId: item.packetId, state: item.state, delivery: deserializeDelivery(item.delivery), sentAt: this.clock.now() });
        session.packetIds.reserve(item.packetId);
      }
      for (const id of row.inboundQos2 ?? []) session.inboundQos2.set(id, { receivedAt: this.clock.now() });
      session.disconnectedAt = this.clock.now();
      this.#expireOrKeepSession(session);
      this.sessions.set(session.clientId, session);
    }
    return this;
  }
}
function mapConnackCode(reasonCode) {
  if (reasonCode === 0) return 0;
  if (reasonCode === 0x84) return 1;
  if (reasonCode === 0x85) return 2;
  if (reasonCode === 0x88 || reasonCode === 0x89) return 3;
  if (reasonCode === 0x86 || reasonCode === 0x8c) return 4;
  return 5;
}
function normalizeAuthResult(result) {
  if (result === true || result === undefined) return { ok: true };
  if (result === false) return { ok: false, reasonCode: 0x87, reason: "denied" };
  return result;
}
function stripWillProperties(properties = {}) {
  const copy = cloneProperties(properties);
  delete copy.willDelayInterval;
  return copy;
}
function probeForAcl(filter) {
  const shared = parseSharedSubscription(filter);
  const effective = shared ? shared.filter : filter;
  return effective.split("/").map((level) => (level === "+" || level === "#" ? "probe" : level)).join("/");
}
function retainedProperties(entry, sub, now) {
  const properties = cloneProperties(entry.properties);
  if (entry.expiresAt !== null) properties.messageExpiryInterval = Math.max(0, Math.ceil((entry.expiresAt - now) / 1000));
  if (sub.identifier !== null && sub.identifier !== undefined) properties.subscriptionIdentifier = [sub.identifier];
  return properties;
}
function serializeDelivery(delivery) {
  return {
    topic: delivery.topic, payload: bytesToBase64(delivery.payload), qos: delivery.qos, retain: delivery.retain,
    properties: serializeProperties(delivery.properties), sourceClientId: delivery.sourceClientId ?? null,
    enqueuedAt: delivery.enqueuedAt ?? null, expiresAt: delivery.expiresAt ?? null,
  };
}
function deserializeDelivery(row) {
  return { ...row, payload: base64ToBytes(row.payload), properties: deserializeProperties(row.properties) };
}
function serializeProperties(properties = {}) {
  const out = {};
  for (const [key, value] of Object.entries(properties)) {
    out[key] = value instanceof Uint8Array ? { $bytes: bytesToBase64(value) } : value;
  }
  return out;
}
function deserializeProperties(properties = {}) {
  const out = {};
  for (const [key, value] of Object.entries(properties)) {
    out[key] = value && typeof value === "object" && "$bytes" in value ? base64ToBytes(value.$bytes) : value;
  }
  return out;
}
