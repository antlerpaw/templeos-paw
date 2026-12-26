import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseIPv6, formatIPv6, canonicalIPv6, parsePrefix, prefixContainsIp,
  prefixesOverlap, splitPrefix, PrefixTrie, encodeOpen, decodeMessage,
  encodeKeepalive, encodeUpdate, encodeNotification, encodeRouteRefresh,
  MessageFramer, CodecError, normalizeAsPath, asPathLength, formatAsPath,
  parseAsPath, BgpFsm, driveToEstablished, selectBest, compareRoutes,
  PrefixList, RouteMap, RouteFlapDamping, BgpTopology, buildDiamondTopology,
  BgpRouter, aggregateRoutes, normalizeRoute,
} from '../src/net5/index.mjs';

test('ipv6 parse and canonical format compresses longest zero run', () => {
  assert.equal(canonicalIPv6('2001:0DB8:0000:0000:0000:ff00:0042:8329'), '2001:db8::ff00:42:8329');
  assert.equal(formatIPv6(parseIPv6('::1')), '::1');
  assert.equal(formatIPv6(parseIPv6('::')), '::');
  assert.throws(() => parseIPv6('2001:::1'));
  assert.throws(() => parseIPv6('12345::'));
});

test('prefix contains, overlap and split', () => {
  assert.equal(parsePrefix('10.0.0.77/24').text, '10.0.0.0/24');
  assert.equal(prefixContainsIp('10.0.0.0/8', '10.9.8.7'), true);
  assert.equal(prefixContainsIp('10.0.0.0/8', '11.0.0.1'), false);
  assert.equal(prefixesOverlap('192.168.0.0/16', '192.168.5.0/24'), true);
  assert.deepEqual(splitPrefix('10.0.0.0/24', 26),
    ['10.0.0.0/26', '10.0.0.64/26', '10.0.0.128/26', '10.0.0.192/26']);
});

test('prefix trie longest match and delete', () => {
  const trie = new PrefixTrie(4);
  trie.insert('0.0.0.0/0', 'default');
  trie.insert('10.0.0.0/8', 'ten');
  trie.insert('10.1.0.0/16', 'ten-one');
  assert.equal(trie.longestMatch('10.1.2.3').value, 'ten-one');
  assert.equal(trie.longestMatch('10.2.0.1').value, 'ten');
  assert.equal(trie.longestMatch('8.8.8.8').value, 'default');
  assert.equal(trie.delete('10.1.0.0/16'), true);
  assert.equal(trie.longestMatch('10.1.2.3').value, 'ten');
});

test('OPEN roundtrip carries four-octet ASN and capabilities', () => {
  const bytes = encodeOpen({ asn: 131072, holdTime: 90, routerId: '10.0.0.1' });
  const decoded = decodeMessage(bytes);
  assert.equal(decoded.type, 'open');
  assert.equal(decoded.asn, 131072);
  assert.equal(decoded.myAs, 23456);
  assert.equal(decoded.holdTime, 90);
  assert.equal(decoded.routerId, '10.0.0.1');
  assert.ok(decoded.capabilities.some((cap) => cap.code === 65 && cap.asn === 131072));
  assert.ok(decoded.capabilities.some((cap) => cap.code === 1 && cap.afi === 2));
});

test('KEEPALIVE is exactly the 19 byte header', () => {
  const bytes = encodeKeepalive();
  assert.equal(bytes.length, 19);
  assert.ok(bytes.subarray(0, 16).every((byte) => byte === 0xff));
  assert.equal(bytes.readUInt16BE(16), 19);
  assert.equal(bytes[18], 4);
  assert.equal(decodeMessage(bytes).type, 'keepalive');
});

test('UPDATE roundtrip preserves attributes byte semantics', () => {
  const route = normalizeRoute({
    prefix: '203.0.113.0/24', origin: 'incomplete', asPath: [65002, 65004],
    nextHop: '10.0.0.2', med: 50, localPref: 200,
    communities: ['65001:100', 'no-export'],
    aggregator: { asn: 65002, address: '10.0.0.2' }, atomicAggregate: true,
  });
  const bytes = encodeUpdate({ announced: [route] }, { internal: true });
  const decoded = decodeMessage(bytes);
  assert.equal(decoded.announced.length, 1);
  const got = decoded.announced[0];
  assert.equal(got.prefix, '203.0.113.0/24');
  assert.equal(got.origin, 'incomplete');
  assert.equal(formatAsPath(got.asPath), '65002 65004');
  assert.equal(got.nextHop, '10.0.0.2');
  assert.equal(got.med, 50);
  assert.equal(got.localPref, 200);
  assert.deepEqual(got.communities, ['65001:100', '65535:65281']);
  assert.equal(got.atomicAggregate, true);
  assert.deepEqual(got.aggregator, { asn: 65002, address: '10.0.0.2' });
  assert.equal(encodeUpdate({ announced: [got] }, { internal: true }).equals(bytes), true);
});

test('UPDATE withdrawn prefixes roundtrip', () => {
  const bytes = encodeUpdate({ withdrawn: ['198.51.100.0/24', '192.0.2.0/25'] });
  const decoded = decodeMessage(bytes);
  assert.deepEqual(decoded.withdrawn, ['198.51.100.0/24', '192.0.2.0/25']);
  assert.equal(decoded.announced.length, 0);
});

test('MP-BGP IPv6 UPDATE roundtrip via MP_REACH and MP_UNREACH', () => {
  const route = normalizeRoute({
    prefix: '2001:db8:1::/48', asPath: [65002], nextHop: '2001:db8::2', med: 10,
  });
  const decoded = decodeMessage(encodeUpdate({ announced: [route] }));
  assert.equal(decoded.announced.length, 1);
  assert.equal(decoded.announced[0].prefix, '2001:db8:1::/48');
  assert.equal(decoded.announced[0].nextHop, '2001:db8::2');
  const withdrawn = decodeMessage(encodeUpdate({ withdrawn: ['2001:db8:2::/48'] }));
  assert.deepEqual(withdrawn.withdrawn, ['2001:db8:2::/48']);
});

test('NOTIFICATION and ROUTE-REFRESH roundtrip', () => {
  const note = decodeMessage(encodeNotification({ code: 6, subcode: 2, reason: 'bye' }));
  assert.equal(note.codeName, 'cease');
  assert.equal(note.subcodeName, 'administrative-shutdown');
  assert.equal(note.reason, 'bye');
  const refresh = decodeMessage(encodeRouteRefresh({ afi: 2, safi: 1, subtype: 1 }));
  assert.deepEqual(
    { afi: refresh.afi, safi: refresh.safi, subtype: refresh.subtype },
    { afi: 2, safi: 1, subtype: 1 },
  );
});

test('framer reassembles split and concatenated messages', () => {
  const stream = Buffer.concat([
    encodeKeepalive(),
    encodeRouteRefresh({ afi: 1, safi: 1 }),
    encodeNotification({ code: 4, subcode: 0 }),
  ]);
  const framer = new MessageFramer();
  const messages = [];
  for (let i = 0; i < stream.length; i += 7) {
    messages.push(...framer.push(stream.subarray(i, i + 7)));
  }
  assert.deepEqual(messages.map((m) => m.type),
    ['keepalive', 'route-refresh', 'notification']);
  assert.equal(framer.buffered, 0);
});

test('codec rejects bad marker and bad length', () => {
  const bad = Buffer.from(encodeKeepalive());
  bad[0] = 0x00;
  assert.throws(() => decodeMessage(bad), CodecError);
  const badLength = Buffer.from(encodeKeepalive());
  badLength.writeUInt16BE(18, 16);
  assert.throws(() => decodeMessage(badLength), CodecError);
});

test('AS_PATH segments: set counts one, confed counts zero', () => {
  const path = normalizeAsPath([
    { type: 'confed-sequence', asns: [65001, 65002] },
    { type: 'as-sequence', asns: [65100] },
    { type: 'as-set', asns: [65200, 65150, 65200] },
  ]);
  assert.equal(asPathLength(path), 2);
  assert.equal(formatAsPath(path), '(65001 65002) 65100 {65150,65200}');
  assert.equal(formatAsPath(parseAsPath('(65001) 65100 {65150,65200}')),
    '(65001) 65100 {65150,65200}');
});

test('FSM happy path Idle to Established', () => {
  const fsm = new BgpFsm({ localAsn: 65001, peerAsn: 65002, routerId: '10.0.0.1' });
  assert.equal(fsm.state, 'Idle');
  fsm.handle('manualStart');
  assert.equal(fsm.state, 'Connect');
  fsm.handle('tcpConnected');
  assert.equal(fsm.state, 'OpenSent');
  fsm.handle('openReceived', { asn: 65002, holdTime: 90, routerId: '10.0.0.2' });
  assert.equal(fsm.state, 'OpenConfirm');
  assert.equal(fsm.negotiatedHoldTime, 90);
  assert.equal(fsm.negotiatedKeepalive, 30);
  fsm.handle('keepaliveReceived');
  assert.equal(fsm.state, 'Established');
  assert.deepEqual(fsm.history.map((h) => h.to),
    ['Connect', 'OpenSent', 'OpenConfirm', 'Established']);
});

test('FSM keepalive timer fires and hold timer expires to Idle', () => {
  const fsm = driveToEstablished(new BgpFsm({
    localAsn: 65001, peerAsn: 65002, routerId: '10.0.0.1', holdTime: 90,
  }), { holdTime: 90 });
  const fired = fsm.tick(30000);
  assert.ok(fired.some((event) => event.event === 'keepaliveTimerExpired'));
  assert.equal(fsm.state, 'Established');
  fsm.tick(60001);
  assert.equal(fsm.state, 'Idle');
  assert.equal(fsm.lastError.code, 4);
});

test('FSM bad peer AS sends notification and goes Idle', () => {
  const fsm = new BgpFsm({ localAsn: 65001, peerAsn: 65002, routerId: '10.0.0.1' });
  fsm.handle('manualStart');
  fsm.handle('tcpConnected');
  fsm.handle('openReceived', { asn: 65999, holdTime: 180, routerId: '10.0.0.2' });
  assert.equal(fsm.state, 'Idle');
  assert.deepEqual(
    { code: fsm.lastError.code, subcode: fsm.lastError.subcode },
    { code: 2, subcode: 2 },
  );
});

test('FSM tcp failure goes Active with connect-retry backoff', () => {
  const fsm = new BgpFsm({
    localAsn: 65001, peerAsn: 65002, routerId: '10.0.0.1', connectRetryBase: 1000,
  });
  fsm.handle('manualStart');
  fsm.handle('tcpFailed');
  assert.equal(fsm.state, 'Active');
  assert.equal(fsm.connectRetryDelay(), 2000);
  fsm.tick(2000);
  assert.equal(fsm.state, 'Connect');
});

function candidate(overrides = {}) {
  return normalizeRoute({
    prefix: '203.0.113.0/24', asPath: [65002], nextHop: '10.0.0.2',
    peerId: 'B', peerAs: 65002, peerType: 'ebgp', peerRouterId: '10.0.0.2',
    peerAddress: '10.0.0.2', receivedAt: 1, ...overrides,
  });
}

test('best path: weight then local-pref dominate path length', () => {
  const heavy = candidate({ weight: 100, asPath: [65002, 65003, 65004] });
  const light = candidate({ peerId: 'C', peerAs: 65003, asPath: [65003] });
  assert.equal(selectBest([light, heavy]).best.peerId, 'B');
  const preferred = candidate({ localPref: 200, asPath: [65002, 65003] });
  assert.equal(selectBest([light, preferred]).best.peerId, 'B');
  assert.equal(compareRoutes(preferred, light).step, 'local-pref');
});

test('best path: length, origin and MED tie-breaks', () => {
  const short = candidate({ asPath: [65002] });
  const long = candidate({ peerId: 'C', peerAs: 65003, asPath: [65003, 65004] });
  assert.equal(compareRoutes(short, long).step, 'as-path-length');
  const igp = candidate({ origin: 'igp' });
  const incomplete = candidate({
    peerId: 'C', peerAs: 65002, origin: 'incomplete', peerRouterId: '10.0.0.3',
  });
  assert.equal(compareRoutes(igp, incomplete).step, 'origin');
  const lowMed = candidate({ med: 10 });
  const highMed = candidate({
    peerId: 'C', peerAs: 65002, med: 99, peerRouterId: '10.0.0.3', nextHop: '10.0.0.3',
  });
  assert.equal(compareRoutes(lowMed, highMed).step, 'med');
  assert.equal(selectBest([highMed, lowMed]).best.med, 10);
});

test('best path: MED skipped across neighbor AS, eBGP beats iBGP, router-id last', () => {
  const a = candidate({ med: 500, peerType: 'ibgp' });
  const b = candidate({
    peerId: 'C', peerAs: 65003, med: 1, peerType: 'ebgp',
    asPath: [65003], peerRouterId: '10.0.0.3', nextHop: '10.0.0.3',
  });
  const verdict = compareRoutes(a, b);
  assert.equal(verdict.step, 'ebgp-over-ibgp');
  assert.equal(verdict.winner.peerId, 'C');
  const lowRid = candidate({ peerRouterId: '10.0.0.2', receivedAt: 5 });
  const highRid = candidate({
    peerId: 'C', peerRouterId: '10.0.0.9', receivedAt: 5, nextHop: '10.0.0.9',
  });
  assert.equal(compareRoutes(lowRid, highRid, { ignoreOldest: true }).step, 'router-id');
});

test('prefix-list ge/le and implicit deny', () => {
  const list = new PrefixList('in');
  list.deny('10.0.0.0/8', { seq: 5, ge: 25, le: 32 });
  list.permit('10.0.0.0/8', { seq: 10, le: 24 });
  assert.equal(list.permits('10.1.0.0/16'), true);
  assert.equal(list.permits('10.1.0.0/25'), false);
  assert.equal(list.permits('192.168.0.0/16'), false);
  assert.equal(list.evaluate('192.168.0.0/16').implicit, true);
});

test('route-map set local-pref/med/community changes selection', () => {
  const map = new RouteMap('prefer-b');
  map.permit({ prefix: '203.0.113.0/24' },
    { localPref: 250, med: '+5', communityAdd: ['65001:777'] });
  const viaB = candidate({ med: 10 });
  const viaC = candidate({ peerId: 'C', peerAs: 65003, asPath: [65003] });
  const applied = map.apply(viaB, { localAsn: 65001 });
  assert.equal(applied.action, 'permit');
  assert.equal(applied.route.localPref, 250);
  assert.equal(applied.route.med, 15);
  assert.deepEqual(applied.route.communities, ['65001:777']);
  assert.equal(selectBest([viaC, applied.route]).best.peerId, 'B');
  const denyMap = new RouteMap('deny');
  denyMap.deny({ community: '65001:777' });
  assert.equal(denyMap.apply(applied.route).action, 'deny');
});

test('route flap damping suppresses then reuses after decay', () => {
  const damping = new RouteFlapDamping({
    halfLifeMs: 1000, suppressThreshold: 2000, reuseThreshold: 750,
    withdrawPenalty: 1000,
  });
  damping.onWithdraw('203.0.113.0/24', 'B', 0);
  damping.onWithdraw('203.0.113.0/24', 'B', 0);
  const third = damping.onWithdraw('203.0.113.0/24', 'B', 0);
  assert.equal(third.suppressed, true);
  assert.equal(damping.isSuppressed('203.0.113.0/24', 'B', 0), true);
  const reused = damping.tick(3000);
  assert.equal(reused.length, 1);
  assert.equal(damping.isSuppressed('203.0.113.0/24', 'B', 3000), false);
});

test('four-router diamond converges on the shorter path', () => {
  const topology = buildDiamondTopology();
  topology.originate('D', '203.0.113.0/24');
  const result = topology.run();
  assert.equal(result.converged, true);
  assert.equal(topology.allReachable('203.0.113.0/24'), true);
  const best = topology.bestPath('A', '203.0.113.0/24');
  assert.equal(best.asPathLength, 2);
  assert.ok(['B', 'C'].includes(best.peerId));
  assert.equal(topology.bestPath('B', '203.0.113.0/24').asPathLength, 1);
});

test('inbound policy local-pref steers topology choice', () => {
  const topology = new BgpTopology();
  for (const [id, asn, rid] of [['A', 65001, '10.0.0.1'], ['B', 65002, '10.0.0.2'],
    ['C', 65003, '10.0.0.3'], ['D', 65004, '10.0.0.4']]) {
    topology.addRouter({ id, asn, routerId: rid, address: rid });
  }
  const demoteB = new RouteMap('demote-b');
  demoteB.permit({}, { localPref: 50 });
  topology.link('A', 'B', { a: { inPolicy: { routeMap: demoteB } } });
  topology.link('A', 'C');
  topology.link('B', 'D');
  topology.link('C', 'D');
  topology.originate('D', '203.0.113.0/24');
  assert.equal(topology.run().converged, true);
  assert.equal(topology.bestPath('A', '203.0.113.0/24').peerId, 'C');
});

test('withdrawal propagates through the topology', () => {
  const topology = buildDiamondTopology();
  topology.originate('D', '203.0.113.0/24');
  topology.run();
  assert.equal(topology.allReachable('203.0.113.0/24'), true);
  topology.withdraw('D', '203.0.113.0/24');
  assert.equal(topology.run().converged, true);
  assert.equal(topology.bestPath('A', '203.0.113.0/24'), null);
  assert.equal(topology.reachability('203.0.113.0/24')
    .every((row) => !row.reachable), true);
});

test('link failure reconverges over the surviving path', () => {
  const topology = buildDiamondTopology();
  topology.originate('D', '203.0.113.0/24');
  topology.run();
  const firstPeer = topology.bestPath('A', '203.0.113.0/24').peerId;
  topology.failLink('A', firstPeer);
  assert.equal(topology.run().converged, true);
  const best = topology.bestPath('A', '203.0.113.0/24');
  assert.notEqual(best.peerId, firstPeer);
  assert.equal(best.asPathLength, 2);
});

test('AS loop detection rejects route containing own ASN', () => {
  const router = new BgpRouter({ id: 'A', asn: 65001, routerId: '10.0.0.1', address: '10.0.0.1' });
  router.addPeer({ id: 'B', asn: 65002, address: '10.0.0.2', routerId: '10.0.0.2' });
  const result = router.receiveUpdate('B', {
    announced: [normalizeRoute({
      prefix: '203.0.113.0/24', asPath: [65002, 65001], nextHop: '10.0.0.2',
    })],
  });
  assert.equal(result.accepted.length, 0);
  assert.match(result.rejected[0].reason, /own ASN/);
  assert.equal(router.rib.bestFor('203.0.113.0/24'), null);
});

test('iBGP split horizon, local-pref preserved and next-hop-self', () => {
  const topology = new BgpTopology();
  topology.addRouter({ id: 'X', asn: 65010, routerId: '10.0.0.10', address: '10.0.0.10' });
  topology.addRouter({ id: 'R1', asn: 65001, routerId: '10.0.0.1', address: '10.0.0.1' });
  topology.addRouter({ id: 'R2', asn: 65001, routerId: '10.0.0.2', address: '10.0.0.2' });
  topology.addRouter({ id: 'R3', asn: 65001, routerId: '10.0.0.3', address: '10.0.0.3' });
  topology.link('X', 'R1');
  topology.link('R1', 'R2', { a: { nextHopSelf: true } });
  topology.link('R2', 'R3');
  topology.originate('X', '203.0.113.0/24', { localPref: 100 });
  topology.run();
  const atR2 = topology.router('R2').rib.bestFor('203.0.113.0/24');
  assert.equal(atR2.peerType, 'ibgp');
  assert.equal(atR2.nextHop, '10.0.0.1');
  assert.equal(atR2.localPref, 100);
  assert.equal(topology.router('R3').rib.bestFor('203.0.113.0/24'), null);
});

test('confederation-lite strips confed path toward eBGP', () => {
  const topology = new BgpTopology();
  topology.addRouter({
    id: 'A', asn: 65001, confederationId: 64500, routerId: '10.0.0.1', address: '10.0.0.1',
  });
  topology.addRouter({
    id: 'B', asn: 65002, confederationId: 64500, routerId: '10.0.0.2', address: '10.0.0.2',
  });
  topology.addRouter({ id: 'C', asn: 65010, routerId: '10.0.0.3', address: '10.0.0.3' });
  topology.link('A', 'B');
  topology.link('B', 'C');
  topology.originate('A', '203.0.113.0/24');
  assert.equal(topology.run().converged, true);
  const atB = topology.router('B').rib.bestFor('203.0.113.0/24');
  assert.equal(atB.peerType, 'confed');
  assert.equal(asPathLength(atB.asPath), 0);
  const atC = topology.bestPath('C', '203.0.113.0/24');
  assert.equal(atC.asPath, '64500');
  assert.equal(atC.asPathLength, 1);
});

test('no-export community is not advertised to eBGP', () => {
  const topology = buildDiamondTopology();
  topology.originate('D', '203.0.113.0/24', { communities: ['no-export'] });
  topology.run();
  assert.equal(topology.bestPath('A', '203.0.113.0/24'), null);
  assert.notEqual(topology.router('D').rib.bestFor('203.0.113.0/24'), null);
});

test('looking glass longest match and prefix candidates', () => {
  const topology = buildDiamondTopology();
  topology.originate('D', '203.0.113.0/24');
  topology.originate('D', '203.0.113.128/25');
  topology.run();
  const glass = topology.lookingGlass('A', { address: '203.0.113.200' });
  assert.equal(glass.match.prefix, '203.0.113.128/25');
  const byPrefix = topology.lookingGlass('A', { prefix: '203.0.113.0/24' });
  assert.ok(byPrefix.candidates.length >= 2);
  assert.match(byPrefix.explanation, /best 203\.0\.113\.0\/24/);
  const summary = topology.lookingGlass('A', {});
  assert.equal(summary.neighbors.length, 2);
  assert.ok(summary.stats.loc >= 2);
});

test('aggregation builds AS set with atomic aggregate', () => {
  const aggregate = aggregateRoutes('203.0.113.0/23', [
    normalizeRoute({ prefix: '203.0.113.0/24', asPath: [65002], nextHop: '10.0.0.2' }),
    normalizeRoute({ prefix: '203.0.114.0/24', asPath: [65003], nextHop: '10.0.0.3' }),
  ], { asn: 65001, address: '10.0.0.1' });
  assert.equal(aggregate.atomicAggregate, true);
  assert.equal(formatAsPath(aggregate.asPath), '{65002,65003}');
  assert.equal(aggregate.origin, 'incomplete');
});
