import {
  normalizeRoute, cloneRoute, validateAsn, validateRouterId, asPathContains,
  prependAs, stripPrivateAs, stripConfedSegments, routesEqual, formatAsPath,
  normalizeCommunities,
} from './attributes.mjs';
import { parsePrefix } from './ip.mjs';
import { Rib } from './rib.mjs';
import { applyPolicies, wellKnownCommunityAction } from './policy.mjs';
import { RouteFlapDamping } from './damping.mjs';
import { BgpFsm, driveToEstablished } from './fsm.mjs';

export class RouterError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RouterError';
  }
}
function fail(message) {
  throw new RouterError(message);
}
export class BgpRouter {
  constructor(options = {}) {
    this.id = options.id ?? options.routerId ?? 'router';
    this.asn = validateAsn(options.asn ?? 65001);
    this.routerId = validateRouterId(options.routerId ?? '10.0.0.1');
    this.address = options.address ?? this.routerId;
    this.confederationId = options.confederationId === undefined
      ? null : validateAsn(options.confederationId);
    this.clusterId = options.clusterId
      ? validateRouterId(options.clusterId) : this.routerId;
    this.rib = new Rib(options.bestPathOptions || {});
    this.peers = new Map();
    this.localRoutes = new Map();
    this.damping = new RouteFlapDamping(options.damping || { enabled: false });
    this.now = 0;
    this.sequence = 0;
    this.log = [];
    this.alwaysCompareMed = Boolean(options.alwaysCompareMed);
    this.deterministicMed = Boolean(options.deterministicMed);
    this.missingMedAsWorst = Boolean(options.missingMedAsWorst);
  }
  addPeer(config) {
    if (!config || !config.id) {
      fail('peer needs an id');
    }
    if (this.peers.has(config.id)) {
      fail(`duplicate peer: ${config.id}`);
    }
    const peerAsn = validateAsn(config.asn);
    let type = config.type;
    if (!type) {
      if (peerAsn === this.asn) {
        type = 'ibgp';
      } else if (this.confederationId !== null
        && config.confederationId === this.confederationId) {
        type = 'confed';
      } else {
        type = 'ebgp';
      }
    }
    if (!['ibgp', 'ebgp', 'confed'].includes(type)) {
      fail(`invalid peer type: ${type}`);
    }
    const peer = {
      id: config.id,
      asn: peerAsn,
      address: config.address ?? '10.0.0.2',
      routerId: config.routerId ? validateRouterId(config.routerId) : null,
      type,
      confederationId: config.confederationId ?? null,
      nextHopSelf: Boolean(config.nextHopSelf),
      routeReflectorClient: Boolean(config.routeReflectorClient),
      sendCommunity: config.sendCommunity !== false,
      allowAsIn: config.allowAsIn ?? 0,
      removePrivateAs: Boolean(config.removePrivateAs),
      defaultOriginate: Boolean(config.defaultOriginate),
      maxPrefixes: config.maxPrefixes ?? null,
      weight: config.weight ?? 0,
      inPolicy: config.inPolicy || {},
      outPolicy: config.outPolicy || {},
      established: config.established !== false,
      fsm: new BgpFsm({
        localAsn: this.asn,
        peerAsn,
        routerId: this.routerId,
        peerRouterId: config.routerId,
        holdTime: config.holdTime ?? 180,
      }),
    };
    if (peer.established) {
      driveToEstablished(peer.fsm, {
        asn: peerAsn,
        routerId: config.routerId ?? '10.0.0.99',
        holdTime: config.holdTime ?? 180,
      });
    }
    this.peers.set(peer.id, peer);
    return peer;
  }
  removePeer(peerId) {
    const peer = this.requirePeer(peerId);
    peer.fsm.handle('manualStop');
    this.rib.clearPeer(peerId);
    this.peers.delete(peerId);
    return this.recomputeAndAdvertise(this.rib.allPrefixes());
  }
  requirePeer(peerId) {
    const peer = this.peers.get(peerId);
    if (!peer) {
      fail(`unknown peer on ${this.id}: ${peerId}`);
    }
    return peer;
  }
  peerType(peer) {
    return peer.type;
  }
  isInternal(peer) {
    return peer.type === 'ibgp' || peer.type === 'confed';
  }
  originate(prefix, attributes = {}) {
    const route = normalizeRoute({
      prefix,
      origin: attributes.origin ?? 'igp',
      asPath: attributes.asPath ?? [],
      nextHop: attributes.nextHop ?? this.address,
      med: attributes.med ?? null,
      localPref: attributes.localPref ?? 100,
      weight: attributes.weight ?? 32768,
      communities: attributes.communities ?? [],
      atomicAggregate: attributes.atomicAggregate ?? false,
      aggregator: attributes.aggregator ?? null,
      peerId: '__local__',
      peerAs: this.asn,
      peerType: 'local',
      peerRouterId: this.routerId,
      peerAddress: this.address,
      locallyOriginated: true,
      receivedAt: this.sequence++,
    });
    this.localRoutes.set(route.prefix, route);
    this.rib.installAdjIn('__local__', route);
    return this.recomputeAndAdvertise([route.prefix]);
  }
  withdrawLocal(prefix) {
    const normalized = parsePrefix(prefix).text;
    this.localRoutes.delete(normalized);
    this.rib.withdrawAdjIn('__local__', normalized);
    return this.recomputeAndAdvertise([normalized]);
  }
  checkLoop(peer, route) {
    if (peer.type === 'ebgp') {
      const occurrences = route.asPath
        .filter((segment) => !segment.type.startsWith('confed'))
        .flatMap((segment) => segment.asns)
        .filter((asn) => asn === this.asn).length;
      const allowed = peer.allowAsIn;
      if (occurrences > allowed) {
        return { loop: true, reason: `own ASN ${this.asn} in path x${occurrences}` };
      }
      if (this.confederationId !== null
        && asPathContains(route.asPath, this.confederationId)) {
        const confedOccurrences = route.asPath
          .flatMap((segment) => segment.asns)
          .filter((asn) => asn === this.confederationId).length;
        if (confedOccurrences > allowed) {
          return { loop: true, reason: 'confederation id in path' };
        }
      }
    }
    if (peer.type === 'confed') {
      const confedOccurrences = route.asPath
        .filter((segment) => segment.type.startsWith('confed'))
        .flatMap((segment) => segment.asns)
        .filter((asn) => asn === this.asn).length;
      if (confedOccurrences > peer.allowAsIn) {
        return { loop: true, reason: 'own sub-AS in confed path' };
      }
    }
    if (peer.type === 'ibgp') {
      if (route.originatorId && route.originatorId === this.routerId) {
        return { loop: true, reason: 'originator-id is self' };
      }
      if ((route.clusterList || []).includes(this.clusterId)) {
        return { loop: true, reason: 'cluster-id already in cluster list' };
      }
    }
    return { loop: false, reason: 'ok' };
  }
  receiveUpdate(peerId, update = {}) {
    const peer = this.requirePeer(peerId);
    if (!peer.established || !peer.fsm.isEstablished()) {
      return { accepted: [], rejected: [], outbound: new Map(), reason: 'session not established' };
    }
    peer.fsm.handle('updateReceived');
    const accepted = [];
    const rejected = [];
    const affected = new Set();
    for (const prefix of update.withdrawn || []) {
      const normalized = parsePrefix(prefix).text;
      const removed = this.rib.withdrawAdjIn(peerId, normalized);
      if (removed) {
        this.damping.onWithdraw(normalized, peerId, this.now);
      }
      affected.add(normalized);
    }
    for (const input of update.announced || []) {
      const incoming = normalizeRoute({
        ...input,
        peerId,
        peerAs: peer.asn,
        peerType: peer.type,
        peerRouterId: input.peerRouterId ?? peer.routerId,
        peerAddress: peer.address,
        weight: input.weight ?? peer.weight,
        receivedAt: input.receivedAt ?? this.sequence++,
      });
      const loop = this.checkLoop(peer, incoming);
      if (loop.loop) {
        rejected.push({ prefix: incoming.prefix, reason: loop.reason });
        const removed = this.rib.withdrawAdjIn(peerId, incoming.prefix);
        if (removed) {
          affected.add(incoming.prefix);
        }
        continue;
      }
      const existing = this.rib.adjInRoutes(peerId)
        .find((route) => route.prefix === incoming.prefix);
      const attributesChanged = existing && !routesEqual(existing, incoming);
      const damping = this.damping.onAnnounce(
        incoming.prefix, peerId, this.now, Boolean(attributesChanged),
      );
      if (damping.suppressed) {
        rejected.push({ prefix: incoming.prefix, reason: 'damping suppressed' });
        const suppressed = cloneRoute(incoming);
        suppressed.suppressed = true;
        this.rib.installAdjIn(peerId, suppressed);
        affected.add(incoming.prefix);
        continue;
      }
      const policy = applyPolicies(incoming, peer.inPolicy, {
        localAsn: this.asn,
        selfAddress: this.address,
      });
      if (policy.action === 'deny') {
        rejected.push({ prefix: incoming.prefix, reason: 'inbound policy deny' });
        const removed = this.rib.withdrawAdjIn(peerId, incoming.prefix);
        if (removed) {
          affected.add(incoming.prefix);
        }
        continue;
      }
      const route = policy.route;
      if (peer.type === 'ebgp' && route.localPref === undefined) {
        route.localPref = 100;
      }
      this.rib.installAdjIn(peerId, route);
      accepted.push(route.prefix);
      affected.add(route.prefix);
    }
    if (peer.maxPrefixes !== null
      && this.rib.adjInRoutes(peerId).length > peer.maxPrefixes) {
      this.log.push({ type: 'max-prefix-exceeded', peerId, at: this.now });
      const outbound = this.peerDown(peerId, 'max prefixes');
      return { accepted, rejected, outbound, reason: 'max-prefix-exceeded' };
    }
    const outbound = this.recomputeAndAdvertise([...affected]);
    return { accepted, rejected, outbound };
  }
  peerDown(peerId, reason = 'peer down') {
    const peer = this.requirePeer(peerId);
    peer.established = false;
    if (peer.fsm.isEstablished()) {
      peer.fsm.handle('tcpClosed');
    }
    const prefixes = this.rib.clearPeer(peerId);
    this.log.push({ type: 'peer-down', peerId, reason, at: this.now });
    return this.recomputeAndAdvertise(prefixes);
  }
  peerUp(peerId) {
    const peer = this.requirePeer(peerId);
    peer.established = true;
    if (!peer.fsm.isEstablished()) {
      peer.fsm = new BgpFsm({
        localAsn: this.asn, peerAsn: peer.asn, routerId: this.routerId,
        peerRouterId: peer.routerId,
      });
      driveToEstablished(peer.fsm, {
        asn: peer.asn, routerId: peer.routerId ?? '10.0.0.99',
      });
    }
    return this.recomputeAndAdvertise(this.rib.allPrefixes());
  }
  bestPathOptions() {
    return {
      alwaysCompareMed: this.alwaysCompareMed,
      deterministicMed: this.deterministicMed,
      missingMedAsWorst: this.missingMedAsWorst,
      localAsn: this.asn,
    };
  }
  recomputeAndAdvertise(prefixes) {
    for (const prefix of prefixes) {
      this.rib.recomputePrefix(prefix, this.bestPathOptions());
    }
    return this.advertiseAll();
  }
  prepareOutbound(peer, best) {
    if (!best) {
      return null;
    }
    if (best.peerId === peer.id) {
      return null;
    }
    const communityVerdict = wellKnownCommunityAction(best, peer.type);
    if (!communityVerdict.advertise) {
      return null;
    }
    if (peer.type === 'ibgp' && best.peerType === 'ibgp'
      && !peer.routeReflectorClient && !best.locallyOriginated) {
      const sourcePeer = this.peers.get(best.peerId);
      if (!sourcePeer || !sourcePeer.routeReflectorClient) {
        return null;
      }
    }
    let route = cloneRoute(best);
    route.peerId = this.id;
    route.peerAs = this.asn;
    route.peerRouterId = this.routerId;
    route.peerAddress = this.address;
    route.weight = 0;
    route.locallyOriginated = false;
    route.suppressed = false;
    if (peer.type === 'ebgp') {
      route.asPath = stripConfedSegments(route.asPath);
      if (peer.removePrivateAs) {
        route.asPath = stripPrivateAs(route.asPath);
      }
      route.asPath = prependAs(route.asPath, this.confederationId ?? this.asn);
      route.nextHop = this.address;
      route.localPref = 100;
      route.originatorId = null;
      route.clusterList = [];
    } else if (peer.type === 'confed') {
      route.asPath = prependAs(route.asPath, this.asn, 1, true);
      if (peer.nextHopSelf || best.locallyOriginated) {
        route.nextHop = this.address;
      }
    } else {
      if (peer.nextHopSelf || best.locallyOriginated) {
        route.nextHop = this.address;
      }
      if (best.peerType === 'ebgp' || best.locallyOriginated) {
        route.originatorId = route.originatorId || this.routerId;
      }
      if (peer.routeReflectorClient || best.peerType === 'ibgp') {
        if (!route.clusterList.includes(this.clusterId)) {
          route.clusterList = [this.clusterId, ...route.clusterList];
        }
      }
    }
    if (!peer.sendCommunity) {
      route.communities = [];
    } else {
      route.communities = normalizeCommunities(route.communities);
    }
    const policy = applyPolicies(route, peer.outPolicy, {
      localAsn: this.asn,
      selfAddress: this.address,
    });
    if (policy.action === 'deny') {
      return null;
    }
    return policy.route;
  }
  advertiseAll() {
    const outbound = new Map();
    const loc = this.rib.locRoutes();
    for (const peer of this.peers.values()) {
      if (!peer.established) {
        const diff = this.rib.setAdjOut(peer.id, []);
        if (diff.announced.length || diff.withdrawn.length) {
          outbound.set(peer.id, diff);
        }
        continue;
      }
      const routes = [];
      for (const best of loc) {
        const prepared = this.prepareOutbound(peer, best);
        if (prepared) {
          routes.push(prepared);
        }
      }
      if (peer.defaultOriginate
        && !routes.some((route) => route.prefix === '0.0.0.0/0')) {
        routes.push(normalizeRoute({
          prefix: '0.0.0.0/0',
          origin: 'igp',
          asPath: peer.type === 'ebgp' ? [this.confederationId ?? this.asn] : [],
          nextHop: this.address,
          localPref: 100,
          peerId: this.id,
          peerAs: this.asn,
          peerType: peer.type,
          locallyOriginated: true,
        }));
      }
      const diff = this.rib.setAdjOut(peer.id, routes);
      if (diff.announced.length > 0 || diff.withdrawn.length > 0) {
        outbound.set(peer.id, diff);
      }
    }
    return outbound;
  }
  tick(ms) {
    this.now += ms;
    const reused = this.damping.tick(this.now);
    const affected = [];
    for (const item of reused) {
      const table = this.rib.adjInRoutes(item.peerId);
      const route = table.find((candidate) => candidate.prefix === item.prefix);
      if (route && route.suppressed) {
        route.suppressed = false;
        this.rib.installAdjIn(item.peerId, route);
        affected.push(item.prefix);
      }
    }
    let outbound = new Map();
    if (affected.length > 0) {
      outbound = this.recomputeAndAdvertise(affected);
    }
    const fsmEvents = [];
    for (const peer of this.peers.values()) {
      fsmEvents.push(...peer.fsm.tick(ms).map((event) => ({ peerId: peer.id, ...event })));
    }
    return { reused, outbound, fsmEvents };
  }
  lookingGlass(query = {}) {
    const loc = this.rib.locRoutes();
    if (query.address) {
      const found = this.rib.lookup(query.address);
      return {
        router: this.id,
        asn: this.asn,
        query,
        match: found,
        candidates: found ? this.rib.candidatesFor(found.prefix) : [],
      };
    }
    if (query.prefix) {
      const prefix = parsePrefix(query.prefix).text;
      return {
        router: this.id,
        asn: this.asn,
        query,
        best: this.rib.bestFor(prefix),
        candidates: this.rib.candidatesFor(prefix),
        explanation: this.rib.explain(prefix, this.bestPathOptions()),
      };
    }
    let routes = loc;
    if (query.community) {
      routes = routes.filter((route) => route.communities.includes(query.community));
    }
    if (query.asn !== undefined) {
      routes = routes.filter((route) => route.asPath
        .flatMap((segment) => segment.asns).includes(query.asn));
    }
    if (query.peerId) {
      routes = routes.filter((route) => route.peerId === query.peerId);
    }
    return {
      router: this.id,
      asn: this.asn,
      routerId: this.routerId,
      confederationId: this.confederationId,
      routes,
      neighbors: this.neighborSummary(),
      stats: this.rib.stats(),
      damping: this.damping.snapshot(this.now),
    };
  }
  neighborSummary() {
    const rows = [];
    for (const peer of this.peers.values()) {
      rows.push({
        id: peer.id,
        asn: peer.asn,
        type: peer.type,
        address: peer.address,
        state: peer.fsm.state,
        adjIn: this.rib.adjInRoutes(peer.id).length,
        adjOut: this.rib.adjOutRoutes(peer.id).length,
        nextHopSelf: peer.nextHopSelf,
        routeReflectorClient: peer.routeReflectorClient,
      });
    }
    rows.sort((a, b) => a.id.localeCompare(b.id));
    return rows;
  }
  showRoute(prefix) {
    const best = this.rib.bestFor(prefix);
    if (!best) {
      return `${prefix} not in Loc-RIB of ${this.id}`;
    }
    const lines = [
      `${best.prefix} best via ${best.nextHop} peer ${best.peerId} type ${best.peerType}`,
      `  path ${formatAsPath(best.asPath) || '(local)'} origin ${best.origin}`,
      `  localPref ${best.localPref} med ${best.med ?? '-'} weight ${best.weight}`,
      `  communities ${best.communities.join(' ') || '-'}`,
      this.rib.explain(prefix, this.bestPathOptions()),
    ];
    return lines.join('\n');
  }
  snapshot() {
    return {
      id: this.id,
      asn: this.asn,
      routerId: this.routerId,
      confederationId: this.confederationId,
      loc: this.rib.locRoutes(),
      neighbors: this.neighborSummary(),
      stats: this.rib.stats(),
    };
  }
}
