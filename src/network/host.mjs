import {
  BROADCAST_MAC,
  SeededRng,
  VirtualClock,
  formatIpv4,
  formatMac,
  ipv4Equals,
} from "./bytes.mjs";
import {
  ETHERTYPE_ARP,
  ETHERTYPE_IPV4,
  EthernetSwitch,
  NetworkInterface,
  connectWithCable,
  macFromSeed,
} from "./link.mjs";
import {
  ARP_OP_REPLY,
  ARP_OP_REQUEST,
  ArpCache,
  DEFAULT_TTL,
  FragmentReassembler,
  IP_PROTOCOL_ICMP,
  IP_PROTOCOL_TCP,
  IP_PROTOCOL_UDP,
  RoutingTable,
  decodeArpPacket,
  decodeIpv4Packet,
  decrementTtl,
  encodeArpPacket,
  encodeIpv4Packet,
  fragmentIpv4Packet,
} from "./ip.mjs";
import {
  ICMP_ECHO_REPLY,
  ICMP_ECHO_REQUEST,
  PingSession,
  PortAllocator,
  UdpSocket,
  buildEchoReply,
  decodeIcmpPacket,
  decodeUdpDatagram,
  encodeUdpDatagram,
} from "./icmp-udp.mjs";
import { TcpEndpoint, TcpListener, TcpState, decodeTcpSegment } from "./tcp.mjs";
import { DnsResolver, DnsServer } from "./dns.mjs";
import { HttpClientConnection, HttpRouter, HttpServerConnection } from "./http.mjs";
import {
  WebSocketConnection,
  buildHandshakeRequest,
  buildHandshakeResponse,
  generateClientKey,
  validateHandshakeRequest,
  verifyHandshakeResponse,
} from "./websocket.mjs";
import { HttpParser } from "./http.mjs";

export class Host {
  constructor(network, options) {
    this.network = network;
    this.clock = network.clock;
    this.name = options.name;
    this.ip = formatIpv4(options.ip);
    this.prefixLength = options.prefixLength ?? 24;
    this.mac = formatMac(options.mac);
    this.mtu = options.mtu ?? 1500;
    this.ttl = options.ttl ?? DEFAULT_TTL;
    this.nic = new NetworkInterface({ name: "eth0", mac: this.mac, mtu: this.mtu });
    this.routing = new RoutingTable();
    this.routing.addRoute({
      network: this.ip,
      prefixLength: this.prefixLength,
      nextHop: null,
      metric: 0,
    });
    if (options.gateway) {
      this.gateway = formatIpv4(options.gateway);
      this.routing.addDefaultRoute(this.gateway);
    } else {
      this.gateway = null;
    }
    this.arpCache = new ArpCache(this.clock, { ttlMs: options.arpTtlMs ?? 120000 });
    this.arpCache.learn(this.ip, this.mac);
    this.pendingArp = new Map();
    this.reassembler = new FragmentReassembler(this.clock);
    this.ipId = 1;
    this.udpSockets = new Map();
    this.udpPorts = new PortAllocator();
    this.tcpPorts = new PortAllocator();
    this.tcpListeners = new Map();
    this.tcpConnections = [];
    this.pingSessions = new Map();
    this.nextPingId = 1;
    this.rng = new SeededRng(options.seed ?? network.nextSeed());
    this.dnsServer = null;
    this.dnsServerSocket = null;
    this.forwarding = options.forwarding ?? false;
    this.stats = {
      ipSent: 0,
      ipReceived: 0,
      ipDroppedNoRoute: 0,
      ipDroppedTtl: 0,
      arpRequestsSent: 0,
      arpRepliesSent: 0,
      arpResolved: 0,
      icmpEchoRequests: 0,
      icmpEchoReplies: 0,
      udpDroppedNoSocket: 0,
      tcpDroppedNoListener: 0,
      forwarded: 0,
    };
    this.nic.onFrame = (frame) => this.handleFrame(frame);
  }

  nextIpId() {
    const id = this.ipId;
    this.ipId = (this.ipId + 1) & 0xffff;
    return id;
  }

  addRoute(cidr, nextHop) {
    return this.routing.addCidrRoute(cidr, { nextHop });
  }

  handleFrame(frame) {
    if (frame.ethertype === ETHERTYPE_ARP) {
      this.handleArp(frame);
      return;
    }
    if (frame.ethertype === ETHERTYPE_IPV4) {
      this.handleIpPacket(frame.payload, frame);
    }
  }

  handleArp(frame) {
    let arp;
    try {
      arp = decodeArpPacket(frame.payload.subarray(0, 28));
    } catch {
      return;
    }
    this.arpCache.learn(arp.senderIp, arp.senderMac);
    this.flushPendingArp(arp.senderIp, arp.senderMac);
    if (arp.operation === ARP_OP_REQUEST && ipv4Equals(arp.targetIp, this.ip)) {
      const reply = encodeArpPacket({
        operation: ARP_OP_REPLY,
        senderMac: this.mac,
        senderIp: this.ip,
        targetMac: arp.senderMac,
        targetIp: arp.senderIp,
      });
      this.stats.arpRepliesSent += 1;
      this.nic.send(arp.senderMac, ETHERTYPE_ARP, reply);
    }
  }

  flushPendingArp(ip, mac) {
    const queue = this.pendingArp.get(ip);
    if (!queue || queue.length === 0) {
      return;
    }
    this.pendingArp.delete(ip);
    this.stats.arpResolved += queue.length;
    for (const packet of queue) {
      this.transmitIpPacket(packet, mac);
    }
  }

  resolveArp(nextHopIp, packet) {
    const cached = this.arpCache.lookup(nextHopIp);
    if (cached) {
      this.transmitIpPacket(packet, cached);
      return true;
    }
    if (!this.pendingArp.has(nextHopIp)) {
      this.pendingArp.set(nextHopIp, []);
    }
    const queue = this.pendingArp.get(nextHopIp);
    const alreadyWaiting = queue.length > 0;
    queue.push(packet);
    if (!alreadyWaiting) {
      this.sendArpRequest(nextHopIp);
      let retries = 0;
      const retry = () => {
        if (!this.pendingArp.has(nextHopIp)) return;
        retries += 1;
        if (retries > 5) {
          this.pendingArp.delete(nextHopIp);
          return;
        }
        this.sendArpRequest(nextHopIp);
        this.clock.schedule(200, retry);
      };
      this.clock.schedule(200, retry);
    }
    return false;
  }

  sendArpRequest(targetIp) {
    const request = encodeArpPacket({
      operation: ARP_OP_REQUEST,
      senderMac: this.mac,
      senderIp: this.ip,
      targetMac: "00:00:00:00:00:00",
      targetIp,
    });
    this.stats.arpRequestsSent += 1;
    this.nic.send(BROADCAST_MAC, ETHERTYPE_ARP, request);
  }

  transmitIpPacket(packet, dstMac) {
    let fragments;
    try {
      fragments = fragmentIpv4Packet(packet, this.mtu);
    } catch {
      return false;
    }
    let ok = true;
    for (const fragment of fragments) {
      if (!this.nic.send(dstMac, ETHERTYPE_IPV4, fragment)) {
        ok = false;
      }
    }
    return ok;
  }

  sendIp({ dstIp, protocol, payload, ttl = null, identification = null }) {
    const destination = formatIpv4(dstIp);
    const packet = encodeIpv4Packet({
      srcIp: this.ip,
      dstIp: destination,
      protocol,
      ttl: ttl ?? this.ttl,
      identification: identification ?? this.nextIpId(),
      payload,
    });
    this.stats.ipSent += 1;
    if (ipv4Equals(destination, this.ip)) {
      this.clock.schedule(0, () => this.handleIpPacket(packet, null));
      return true;
    }
    const nextHop = this.routing.nextHopFor(destination);
    if (!nextHop) {
      this.stats.ipDroppedNoRoute += 1;
      return false;
    }
    return this.resolveArp(nextHop, packet);
  }

  handleIpPacket(packetBytes, frame) {
    let decoded;
    try {
      decoded = decodeIpv4Packet(packetBytes);
    } catch {
      return;
    }
    if (!decoded.checksumValid) {
      return;
    }
    const isForMe = ipv4Equals(decoded.dstIp, this.ip) || decoded.dstIp === "255.255.255.255";
    if (!isForMe) {
      if (this.forwarding) {
        this.forwardPacket(packetBytes, decoded);
      }
      return;
    }
    this.stats.ipReceived += 1;
    const reassembled = this.reassembler.add(packetBytes);
    if (!reassembled) {
      return;
    }
    if (reassembled.protocol === IP_PROTOCOL_ICMP) {
      this.handleIcmp(reassembled);
    } else if (reassembled.protocol === IP_PROTOCOL_UDP) {
      this.handleUdp(reassembled);
    } else if (reassembled.protocol === IP_PROTOCOL_TCP) {
      this.handleTcp(reassembled);
    }
  }

  forwardPacket(packetBytes, decoded) {
    if (decoded.ttl <= 1) {
      this.stats.ipDroppedTtl += 1;
      return;
    }
    const decremented = decrementTtl(packetBytes);
    if (!decremented) {
      this.stats.ipDroppedTtl += 1;
      return;
    }
    const nextHop = this.routing.nextHopFor(decoded.dstIp);
    if (!nextHop) {
      this.stats.ipDroppedNoRoute += 1;
      return;
    }
    this.stats.forwarded += 1;
    this.resolveArp(nextHop, decremented);
  }

  handleIcmp(reassembled) {
    let icmp;
    try {
      icmp = decodeIcmpPacket(reassembled.payload);
    } catch {
      return;
    }
    if (!icmp.checksumValid) return;
    if (icmp.type === ICMP_ECHO_REQUEST) {
      this.stats.icmpEchoRequests += 1;
      const reply = buildEchoReply(reassembled.payload);
      this.stats.icmpEchoReplies += 1;
      this.sendIp({ dstIp: reassembled.srcIp, protocol: IP_PROTOCOL_ICMP, payload: reply });
      return;
    }
    if (icmp.type === ICMP_ECHO_REPLY) {
      const session = this.pingSessions.get(icmp.identifier);
      if (session) {
        session.handleReply(reassembled.payload);
      }
    }
  }

  ping(dstIp, options = {}) {
    const identifier = this.nextPingId;
    this.nextPingId = (this.nextPingId + 1) & 0xffff;
    const session = new PingSession({
      identifier,
      clock: this.clock,
      timeoutMs: options.timeoutMs ?? 1000,
      send: (packet) => {
        this.sendIp({ dstIp, protocol: IP_PROTOCOL_ICMP, payload: packet, ttl: options.ttl ?? null });
      },
    });
    this.pingSessions.set(identifier, session);
    const count = options.count ?? 1;
    for (let i = 0; i < count; i += 1) {
      const delay = i * (options.intervalMs ?? 0);
      if (delay === 0) {
        session.ping(options.payload);
      } else {
        this.clock.schedule(delay, () => session.ping(options.payload));
      }
    }
    return session;
  }

  bindUdp(port = null) {
    const localPort = port ?? this.udpPorts.allocate();
    if (port !== null) {
      this.udpPorts.reserve(port);
    }
    if (this.udpSockets.has(localPort)) {
      throw new Error(`UDP port already bound: ${localPort}`);
    }
    const socket = new UdpSocket({ host: this, localPort });
    this.udpSockets.set(localPort, socket);
    return socket;
  }

  releaseUdpSocket(socket) {
    this.udpSockets.delete(socket.localPort);
    this.udpPorts.release(socket.localPort);
  }

  sendUdp({ srcPort, dstIp, dstPort, payload }) {
    const datagram = encodeUdpDatagram({
      srcPort,
      dstPort,
      payload,
      srcIp: this.ip,
      dstIp,
    });
    return this.sendIp({ dstIp, protocol: IP_PROTOCOL_UDP, payload: datagram });
  }

  handleUdp(reassembled) {
    let datagram;
    try {
      datagram = decodeUdpDatagram(reassembled.payload, {
        srcIp: reassembled.srcIp,
        dstIp: reassembled.dstIp,
      });
    } catch {
      return;
    }
    if (datagram.checksumValid === false) {
      return;
    }
    const socket = this.udpSockets.get(datagram.dstPort);
    if (!socket) {
      this.stats.udpDroppedNoSocket += 1;
      return;
    }
    socket.deliver(datagram, reassembled.srcIp);
  }

  tcpSendSegment(segmentBytes, dstIp) {
    return this.sendIp({ dstIp, protocol: IP_PROTOCOL_TCP, payload: segmentBytes });
  }

  listenTcp(port, onConnection, options = {}) {
    if (this.tcpListeners.has(port)) {
      throw new Error(`TCP port already listening: ${port}`);
    }
    this.tcpPorts.reserve(port);
    const listener = new TcpListener({
      localIp: this.ip,
      localPort: port,
      clock: this.clock,
      mss: options.mss,
      initialSeqFor: () => this.rng.nextInt(1, 1000000000),
      sendSegmentFor: (bytes, dstIp) => this.tcpSendSegment(bytes, dstIp),
    });
    listener.onConnection = (conn) => {
      this.tcpConnections.push(conn);
      if (onConnection) onConnection(conn);
    };
    this.tcpListeners.set(port, listener);
    return listener;
  }

  connectTcp(dstIp, dstPort, options = {}) {
    const localPort = options.localPort ?? this.tcpPorts.allocate();
    if (options.localPort) {
      this.tcpPorts.reserve(localPort);
    }
    const endpoint = new TcpEndpoint({
      clock: this.clock,
      localIp: this.ip,
      localPort,
      mss: options.mss,
      receiveWindow: options.receiveWindow,
      initialSeq: options.initialSeq ?? this.rng.nextInt(1, 1000000000),
      sendSegment: (bytes, targetIp) => this.tcpSendSegment(bytes, targetIp),
    });
    this.tcpConnections.push(endpoint);
    endpoint.connect(formatIpv4(dstIp), dstPort);
    return endpoint;
  }

  handleTcp(reassembled) {
    let segment;
    try {
      segment = decodeTcpSegment(reassembled.payload, {
        srcIp: reassembled.srcIp,
        dstIp: reassembled.dstIp,
      });
    } catch {
      return;
    }
    if (segment.checksumValid === false) {
      return;
    }
    const existing = this.tcpConnections.find(
      (conn) =>
        conn.localPort === segment.dstPort &&
        conn.remotePort === segment.srcPort &&
        conn.remoteIp === reassembled.srcIp &&
        conn.state !== TcpState.CLOSED,
    );
    if (existing) {
      existing.receiveSegment(segment, reassembled.srcIp);
      return;
    }
    const listener = this.tcpListeners.get(segment.dstPort);
    if (listener && segment.syn && !segment.ackFlag) {
      const conn = listener.handleSyn(segment, reassembled.srcIp);
      if (conn && !this.tcpConnections.includes(conn)) {
        this.tcpConnections.push(conn);
      }
      return;
    }
    this.stats.tcpDroppedNoListener += 1;
  }

  serveDns(server, port = 53) {
    this.dnsServer = server;
    const socket = this.bindUdp(port);
    this.dnsServerSocket = socket;
    socket.onMessage = (message) => {
      const response = server.handleQuery(message.data);
      socket.send(message.srcIp, message.srcPort, response);
    };
    return socket;
  }

  createDnsResolver(serverIp, options = {}) {
    const socket = this.bindUdp(options.localPort ?? null);
    const waiters = [];
    socket.onMessage = (message) => {
      const waiter = waiters.shift();
      if (waiter) waiter(message.data);
    };
    const resolver = new DnsResolver({
      clock: this.clock,
      rng: this.rng,
      timeoutMs: options.timeoutMs ?? 2000,
      retries: options.retries ?? 2,
      transport: (query, callback) => {
        waiters.push(callback);
        socket.send(serverIp, options.serverPort ?? 53, query);
      },
    });
    resolver.socket = socket;
    return resolver;
  }

  serveHttp(port, router, options = {}) {
    const connections = [];
    const listener = this.listenTcp(port, (conn) => {
      const httpConnection = new HttpServerConnection(conn, router, options);
      connections.push(httpConnection);
    }, options);
    return { listener, connections, router };
  }

  httpRequest(dstIp, dstPort, requestOptions, callback) {
    const tcp = this.connectTcp(dstIp, dstPort, requestOptions.tcpOptions ?? {});
    const client = new HttpClientConnection(tcp);
    const previousOnConnect = tcp.onConnect;
    tcp.onConnect = (conn) => {
      if (previousOnConnect) previousOnConnect(conn);
      client.request(requestOptions, (error, response) => {
        callback(error, response, tcp);
      });
    };
    return { tcp, client };
  }

  connectWebSocket(dstIp, dstPort, options, callback) {
    const tcp = this.connectTcp(dstIp, dstPort, options.tcpOptions ?? {});
    const key = options.key ?? generateClientKey(this.rng);
    const parser = new HttpParser("response");
    let upgraded = false;
    const ws = new WebSocketConnection({
      isClient: true,
      rng: this.rng,
      sendRaw: (frame) => tcp.write(frame),
    });
    tcp.onConnect = () => {
      const handshake = buildHandshakeRequest({
        path: options.path ?? "/",
        host: options.host ?? formatIpv4(dstIp),
        key,
        protocols: options.protocols ?? [],
      });
      tcp.write(handshake);
    };
    tcp.onData = (data) => {
      if (upgraded) {
        ws.handleData(data);
        return;
      }
      const messages = parser.feed(data);
      for (const message of messages) {
        const verified = verifyHandshakeResponse(message, key);
        if (!verified.ok) {
          callback(new Error(`websocket handshake failed: ${verified.errors.join(", ")}`), null, tcp);
          return;
        }
        upgraded = true;
        callback(null, ws, tcp);
      }
    };
    ws.tcp = tcp;
    return { tcp, ws, key };
  }

  describe() {
    return {
      name: this.name,
      ip: this.ip,
      prefixLength: this.prefixLength,
      mac: this.mac,
      mtu: this.mtu,
      gateway: this.gateway,
      routes: this.routing.list(),
      arpCache: this.arpCache.list(),
      nicStats: { ...this.nic.stats },
      stats: { ...this.stats },
      tcpConnections: this.tcpConnections.map((conn) => conn.describe()),
    };
  }
}

export function webSocketUpgradeHandler(onConnection, options = {}) {
  return (request, tcp, httpConnection) => {
    const validation = validateHandshakeRequest(request);
    if (!validation.ok) {
      return false;
    }
    const protocols = options.protocols ?? [];
    const selected = protocols.find((protocol) => validation.protocols.includes(protocol)) ?? null;
    const response = buildHandshakeResponse({ key: validation.key, protocol: selected });
    tcp.write(response);
    const ws = new WebSocketConnection({
      isClient: false,
      sendRaw: (frame) => tcp.write(frame),
    });
    ws.tcp = tcp;
    ws.request = request;
    httpConnection.onUpgradeData = (data) => ws.handleData(data);
    onConnection(ws, request);
    return true;
  };
}

export class VirtualNetwork {
  constructor(options = {}) {
    this.clock = options.clock ?? new VirtualClock();
    this.seed = options.seed ?? 42;
    this.rng = new SeededRng(this.seed);
    this.seedCounter = 0;
    this.hosts = new Map();
    this.switches = [];
    this.cables = [];
    this.defaultCableOptions = options.cable ?? { latencyMs: 1 };
  }

  nextSeed() {
    this.seedCounter += 1;
    return (this.seed ^ (this.seedCounter * 2654435761)) >>> 0;
  }

  createSwitch(options = {}) {
    const switchDevice = new EthernetSwitch(this.clock, options);
    this.switches.push(switchDevice);
    return switchDevice;
  }

  createHost(options) {
    if (this.hosts.has(options.name)) {
      throw new Error(`host already exists: ${options.name}`);
    }
    const index = this.hosts.size;
    const host = new Host(this, {
      ...options,
      mac: options.mac ?? macFromSeed(this.seed, index + 1),
      seed: options.seed ?? this.nextSeed(),
    });
    this.hosts.set(options.name, host);
    return host;
  }

  getHost(name) {
    return this.hosts.get(name) ?? null;
  }

  connectHosts(hostA, hostB, cableOptions = {}) {
    const cable = connectWithCable(this.clock, hostA.nic, hostB.nic, {
      seed: this.nextSeed(),
      ...this.defaultCableOptions,
      ...cableOptions,
    });
    this.cables.push(cable);
    return cable;
  }

  connectHostToSwitch(host, switchDevice, cableOptions = {}) {
    const port = switchDevice.addPort(`${host.name}-port`);
    const cable = connectWithCable(this.clock, host.nic, port, {
      seed: this.nextSeed(),
      ...this.defaultCableOptions,
      ...cableOptions,
    });
    this.cables.push(cable);
    return { port, cable };
  }

  connectSwitches(switchA, switchB, cableOptions = {}) {
    const portA = switchA.addPort("uplink-a");
    const portB = switchB.addPort("uplink-b");
    const cable = connectWithCable(this.clock, portA, portB, {
      seed: this.nextSeed(),
      ...this.defaultCableOptions,
      ...cableOptions,
    });
    this.cables.push(cable);
    return cable;
  }

  advance(ms) {
    return this.clock.advance(ms);
  }

  runUntilIdle(maxMs = 60000) {
    return this.clock.runUntilIdle(maxMs);
  }

  describe() {
    return {
      nowMs: this.clock.now(),
      hosts: [...this.hosts.values()].map((host) => host.describe()),
      switches: this.switches.map((switchDevice) => switchDevice.describe()),
      cables: this.cables.map((cable) => cable.describe()),
    };
  }
}

export function createLan(options = {}) {
  const network = new VirtualNetwork(options);
  const switchDevice = network.createSwitch({ name: options.switchName ?? "lan-switch" });
  return { network, switch: switchDevice, clock: network.clock };
}

