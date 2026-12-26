import { BgpRouter } from './router.mjs';
import { parsePrefix } from './ip.mjs';
import { formatAsPath, asPathLength } from './attributes.mjs';

export class TopologyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TopologyError';
  }
}
function fail(message) {
  throw new TopologyError(message);
}
export class BgpTopology {
  constructor(options = {}) {
    this.routers = new Map();
    this.links = [];
    this.queue = [];
    this.events = [];
    this.round = 0;
    this.messagesSent = 0;
    this.maxRounds = options.maxRounds ?? 100;
  }
  addRouter(config) {
    const router = config instanceof BgpRouter ? config : new BgpRouter(config);
    if (this.routers.has(router.id)) {
      fail(`duplicate router: ${router.id}`);
    }
    this.routers.set(router.id, router);
    return router;
  }
  router(id) {
    const found = this.routers.get(id);
    if (!found) {
      fail(`unknown router: ${id}`);
    }
    return found;
  }
  link(aId, bId, options = {}) {
    const a = this.router(aId);
    const b = this.router(bId);
    if (aId === bId) {
      fail('cannot link a router to itself');
    }
    const existing = this.links.find(
      (link) => (link.a === aId && link.b === bId) || (link.a === bId && link.b === aId),
    );
    if (existing) {
      fail(`link already exists: ${aId}-${bId}`);
    }
    const aOptions = options.a || {};
    const bOptions = options.b || {};
    a.addPeer({
      id: bId,
      asn: b.asn,
      address: b.address,
      routerId: b.routerId,
      confederationId: b.confederationId,
      ...options,
      ...aOptions,
      a: undefined,
      b: undefined,
    });
    b.addPeer({
      id: aId,
      asn: a.asn,
      address: a.address,
      routerId: a.routerId,
      confederationId: a.confederationId,
      ...options,
      ...bOptions,
      a: undefined,
      b: undefined,
    });
    const link = { a: aId, b: bId, up: true, options };
    this.links.push(link);
    this.events.push({ type: 'link-up', a: aId, b: bId, round: this.round });
    return link;
  }
  enqueue(fromId, outbound) {
    const entries = [...outbound.entries()]
      .sort((x, y) => x[0].localeCompare(y[0]));
    for (const [toId, diff] of entries) {
      if (!this.routers.has(toId)) {
        continue;
      }
      const link = this.findLink(fromId, toId);
      if (!link || !link.up) {
        continue;
      }
      this.queue.push({
        from: fromId,
        to: toId,
        announced: diff.announced,
        withdrawn: diff.withdrawn,
        round: this.round,
      });
      this.messagesSent++;
    }
  }
  findLink(aId, bId) {
    return this.links.find(
      (link) => (link.a === aId && link.b === bId) || (link.a === bId && link.b === aId),
    ) || null;
  }
  originate(routerId, prefix, attributes = {}) {
    const router = this.router(routerId);
    const outbound = router.originate(prefix, attributes);
    this.enqueue(routerId, outbound);
    this.events.push({ type: 'originate', routerId, prefix, round: this.round });
    return outbound;
  }
  withdraw(routerId, prefix) {
    const router = this.router(routerId);
    const outbound = router.withdrawLocal(prefix);
    this.enqueue(routerId, outbound);
    this.events.push({ type: 'withdraw-local', routerId, prefix, round: this.round });
    return outbound;
  }
  step() {
    if (this.queue.length === 0) {
      return { delivered: 0, converged: true };
    }
    this.round++;
    const batch = this.queue.splice(0, this.queue.length);
    batch.sort((x, y) => {
      const byTo = x.to.localeCompare(y.to);
      if (byTo !== 0) return byTo;
      return x.from.localeCompare(y.from);
    });
    let delivered = 0;
    for (const message of batch) {
      const link = this.findLink(message.from, message.to);
      if (!link || !link.up) {
        continue;
      }
      const target = this.router(message.to);
      const result = target.receiveUpdate(message.from, {
        announced: message.announced,
        withdrawn: message.withdrawn,
      });
      delivered++;
      this.events.push({
        type: 'update',
        from: message.from,
        to: message.to,
        announced: message.announced.map((route) => route.prefix),
        withdrawn: message.withdrawn.slice(),
        accepted: result.accepted,
        rejected: result.rejected,
        round: this.round,
      });
      this.enqueue(message.to, result.outbound);
    }
    return { delivered, converged: this.queue.length === 0, round: this.round };
  }
  run(maxRounds = this.maxRounds) {
    let steps = 0;
    while (this.queue.length > 0 && steps < maxRounds) {
      this.step();
      steps++;
    }
    const converged = this.queue.length === 0;
    this.events.push({
      type: converged ? 'converged' : 'not-converged',
      round: this.round,
      messagesSent: this.messagesSent,
    });
    return {
      converged,
      rounds: steps,
      totalRounds: this.round,
      messagesSent: this.messagesSent,
      queued: this.queue.length,
    };
  }
  failLink(aId, bId) {
    const link = this.findLink(aId, bId);
    if (!link) {
      fail(`no link ${aId}-${bId}`);
    }
    link.up = false;
    this.queue = this.queue.filter(
      (message) => !((message.from === aId && message.to === bId)
        || (message.from === bId && message.to === aId)),
    );
    const a = this.router(aId);
    const b = this.router(bId);
    this.enqueue(aId, a.peerDown(bId, 'link failure'));
    this.enqueue(bId, b.peerDown(aId, 'link failure'));
    this.events.push({ type: 'link-down', a: aId, b: bId, round: this.round });
  }
  restoreLink(aId, bId) {
    const link = this.findLink(aId, bId);
    if (!link) {
      fail(`no link ${aId}-${bId}`);
    }
    link.up = true;
    const a = this.router(aId);
    const b = this.router(bId);
    this.enqueue(aId, a.peerUp(bId));
    this.enqueue(bId, b.peerUp(aId));
    this.events.push({ type: 'link-restored', a: aId, b: bId, round: this.round });
  }
  tick(ms) {
    const results = [];
    for (const router of this.routers.values()) {
      const result = router.tick(ms);
      if (result.outbound.size > 0) {
        this.enqueue(router.id, result.outbound);
      }
      results.push({ routerId: router.id, reused: result.reused });
    }
    return results;
  }
  routeTable(routerId) {
    return this.router(routerId).rib.locRoutes();
  }
  bestPath(routerId, prefix) {
    const route = this.router(routerId).rib.bestFor(prefix);
    if (!route) {
      return null;
    }
    return {
      prefix: route.prefix,
      nextHop: route.nextHop,
      peerId: route.peerId,
      asPath: formatAsPath(route.asPath),
      asPathLength: asPathLength(route.asPath),
      localPref: route.localPref,
      med: route.med,
      origin: route.origin,
      communities: route.communities.slice(),
    };
  }
  reachability(prefix) {
    const normalized = parsePrefix(prefix).text;
    const rows = [];
    for (const router of this.routers.values()) {
      const best = router.rib.bestFor(normalized);
      rows.push({
        router: router.id,
        asn: router.asn,
        reachable: best !== null,
        peerId: best ? best.peerId : null,
        asPath: best ? formatAsPath(best.asPath) : null,
        asPathLength: best ? asPathLength(best.asPath) : null,
      });
    }
    rows.sort((a, b) => a.router.localeCompare(b.router));
    return rows;
  }
  allReachable(prefix, exceptRouter = null) {
    return this.reachability(prefix)
      .filter((row) => row.router !== exceptRouter)
      .every((row) => row.reachable);
  }
  lookingGlass(routerId, query = {}) {
    return this.router(routerId).lookingGlass(query);
  }
  lookingGlassAll(query = {}) {
    const results = [];
    for (const router of this.routers.values()) {
      results.push(router.lookingGlass(query));
    }
    results.sort((a, b) => a.router.localeCompare(b.router));
    return results;
  }
  validate() {
    const problems = [];
    for (const link of this.links) {
      const a = this.routers.get(link.a);
      const b = this.routers.get(link.b);
      if (!a || !b) {
        problems.push(`link ${link.a}-${link.b} has missing router`);
        continue;
      }
      if (!a.peers.has(link.b)) {
        problems.push(`${link.a} has no peer ${link.b}`);
      }
      if (!b.peers.has(link.a)) {
        problems.push(`${link.b} has no peer ${link.a}`);
      }
    }
    const routerIds = new Map();
    for (const router of this.routers.values()) {
      if (routerIds.has(router.routerId)) {
        problems.push(`duplicate router-id ${router.routerId}`);
      }
      routerIds.set(router.routerId, router.id);
    }
    return { valid: problems.length === 0, problems };
  }
  summary() {
    const routers = [];
    for (const router of this.routers.values()) {
      routers.push({
        id: router.id,
        asn: router.asn,
        loc: router.rib.locRoutes().length,
        neighbors: router.neighborSummary(),
      });
    }
    routers.sort((a, b) => a.id.localeCompare(b.id));
    return {
      routers,
      links: this.links.map((link) => ({ a: link.a, b: link.b, up: link.up })),
      round: this.round,
      messagesSent: this.messagesSent,
      queued: this.queue.length,
      converged: this.queue.length === 0,
    };
  }
}
export function buildLineTopology(count, options = {}) {
  const topology = new BgpTopology();
  for (let i = 0; i < count; i++) {
    topology.addRouter({
      id: `R${i + 1}`,
      asn: (options.baseAsn ?? 65001) + i,
      routerId: `10.0.0.${i + 1}`,
      address: `10.0.0.${i + 1}`,
    });
  }
  for (let i = 1; i < count; i++) {
    topology.link(`R${i}`, `R${i + 1}`);
  }
  return topology;
}
export function buildRingTopology(count, options = {}) {
  const topology = buildLineTopology(count, options);
  if (count > 2) {
    topology.link(`R${count}`, 'R1');
  }
  return topology;
}
export function buildDiamondTopology() {
  const topology = new BgpTopology();
  topology.addRouter({ id: 'A', asn: 65001, routerId: '10.0.0.1', address: '10.0.0.1' });
  topology.addRouter({ id: 'B', asn: 65002, routerId: '10.0.0.2', address: '10.0.0.2' });
  topology.addRouter({ id: 'C', asn: 65003, routerId: '10.0.0.3', address: '10.0.0.3' });
  topology.addRouter({ id: 'D', asn: 65004, routerId: '10.0.0.4', address: '10.0.0.4' });
  topology.link('A', 'B');
  topology.link('A', 'C');
  topology.link('B', 'D');
  topology.link('C', 'D');
  topology.link('B', 'C');
  return topology;
}
