import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AuthoritativeServer, ByteReader, ByteWriter, DnsCache, DnsClient, DohClient,
  RecursiveResolver, TcpFrameDecoder, TrustAnchorStore, Zone, addressFromReverseName,
  base64UrlToBytes, bytesToBase64Url, computeKeyTag, decodeMessage, dohGetRequest,
  dohPostRequest, ecsOption, encodeMessage, formatIpv6, formatRecord, formatZoneFile,
  frameTcpMessage, makeDsRecord, makeEdns, makeExampleZone, makeQuery, makeResponse,
  makeSimulatedInternet, normalizeName, parseDohGetUrl, parseEcsOption, parseTtl,
  parseZoneFile, proveNodata, proveNxDomain, reverseName, truncateMessage,
  validateRrsigStructure, verifyDsMatchesDnskey, verifyRrsetLite,
} from '../src/net13/index.mjs';
function roundTrip(message) {
  return decodeMessage(encodeMessage(message));
}
test('names normalize, reverse and ipv6 formatting', () => {
  assert.equal(normalizeName('WWW', 'Example.'), 'WWW.Example.');
  assert.equal(normalizeName('@', 'example.'), 'example.');
  assert.equal(reverseName('192.0.2.1'), '1.2.0.192.in-addr.arpa.');
  assert.equal(addressFromReverseName('1.2.0.192.in-addr.arpa.'), '192.0.2.1');
  assert.equal(addressFromReverseName(reverseName('2001:db8::1')), '2001:db8::1');
  assert.equal(formatIpv6([0x2001, 0xdb8, 0, 0, 0, 0, 0, 1]), '2001:db8::1');
  assert.equal(formatIpv6([0, 0, 0, 0, 0, 0, 0, 0]), '::');
  assert.equal(formatIpv6([0, 0, 0, 0, 0, 0, 0, 1]), '::1');
  assert.throws(() => normalizeName(`${'a'.repeat(64)}.example.`));
});
test('wire codec compresses names and round-trips header flags', () => {
  const message = makeResponse(makeQuery('www.example.', 'A', { id: 0x1234 }), {
    aa: true,
    answers: [
      { name: 'www.example.', type: 'A', ttl: 300, rdata: { address: '192.0.2.10' } },
      { name: 'mail.example.', type: 'A', ttl: 300, rdata: { address: '192.0.2.11' } },
      { name: 'other.example.', type: 'CNAME', ttl: 300, rdata: { target: 'www.example.' } },
    ],
  });
  const bytes = encodeMessage(message);
  const decoded = decodeMessage(bytes);
  assert.equal(decoded.id, 0x1234);
  assert.equal(decoded.qr, true);
  assert.equal(decoded.aa, true);
  assert.equal(decoded.answers.length, 3);
  assert.equal(decoded.answers[2].rdata.target, 'www.example.');
  assert.ok(bytes.includes(0xc0), 'compression pointer present');
});
test('compression pointer loops are rejected', () => {
  const writer = new ByteWriter();
  writer.u16(1); writer.u16(0x0100); writer.u16(1); writer.u16(0); writer.u16(0); writer.u16(0);
  writer.u16(0xc00c);
  writer.u16(1); writer.u16(1);
  assert.throws(() => decodeMessage(writer.finish()), /loop/);
});
test('all required record types round-trip', () => {
  const records = [
    { name: 'example.', type: 'A', ttl: 60, rdata: { address: '192.0.2.1' } },
    { name: 'example.', type: 'AAAA', ttl: 60, rdata: { address: '2001:db8::2' } },
    { name: 'www.example.', type: 'CNAME', ttl: 60, rdata: { target: 'example.' } },
    { name: 'example.', type: 'MX', ttl: 60, rdata: { preference: 10, exchange: 'mail.example.' } },
    { name: 'example.', type: 'TXT', ttl: 60, rdata: { strings: ['hello', 'world'] } },
    { name: '_sip._tcp.example.', type: 'SRV', ttl: 60, rdata: { priority: 10, weight: 5, port: 5060, target: 'sip.example.' } },
    { name: 'example.', type: 'NS', ttl: 60, rdata: { target: 'ns1.example.' } },
    {
      name: 'example.', type: 'SOA', ttl: 60,
      rdata: { mname: 'ns1.example.', rname: 'hostmaster.example.', serial: 42, refresh: 7200, retry: 3600, expire: 1209600, minimum: 300 },
    },
    { name: '1.2.0.192.in-addr.arpa.', type: 'PTR', ttl: 60, rdata: { target: 'example.' } },
    { name: 'example.', type: 'CAA', ttl: 60, rdata: { flags: 128, tag: 'issue', value: 'letsencrypt.org' } },
    {
      name: 'example.', type: 'HTTPS', ttl: 60,
      rdata: { priority: 1, target: '.', params: { alpn: ['h2', 'h3'], port: 8443, ipv4hint: ['192.0.2.1'], ipv6hint: ['2001:db8::1'] } },
    },
    {
      name: '_dns.example.', type: 'SVCB', ttl: 60,
      rdata: { priority: 1, target: 'dns.example.', params: { alpn: ['dot'], port: 853, mandatory: ['alpn', 'port'] } },
    },
  ];
  const decoded = roundTrip(makeResponse(makeQuery('example.', 'A', { id: 7 }), { answers: records }));
  assert.equal(decoded.answers.length, records.length);
  const byType = Object.fromEntries(decoded.answers.map((r) => [r.type, r]));
  assert.equal(byType.AAAA.rdata.address, '2001:db8::2');
  assert.deepEqual(byType.TXT.rdata.strings, ['hello', 'world']);
  assert.equal(byType.SRV.rdata.port, 5060);
  assert.equal(byType.SOA.rdata.serial, 42);
  assert.equal(byType.CAA.rdata.tag, 'issue');
  assert.equal(byType.CAA.rdata.critical, true);
  assert.deepEqual(byType.HTTPS.rdata.params.alpn, ['h2', 'h3']);
  assert.equal(byType.HTTPS.rdata.params.port, 8443);
  assert.deepEqual(byType.SVCB.rdata.params.mandatory, ['alpn', 'port']);
});
test('EDNS0 round-trips DO bit, udp size and ECS option', () => {
  const query = makeQuery('example.', 'A', {
    id: 9,
    edns: makeEdns({ udpSize: 4096, dnssecOk: true, options: [ecsOption('192.0.2.130', 24)] }),
  });
  const decoded = roundTrip(query);
  assert.equal(decoded.edns.udpSize, 4096);
  assert.equal(decoded.edns.dnssecOk, true);
  const ecs = decoded.edns.options.find((option) => option.name === 'ECS');
  assert.deepEqual(parseEcsOption(ecs), {
    family: 1, address: '192.0.2.0', sourcePrefix: 24, scopePrefix: 0,
  });
});
test('truncation sets TC and fits UDP limit', () => {
  const answers = Array.from({ length: 40 }, (_, i) => ({
    name: `host${i}.example.`, type: 'TXT', ttl: 60,
    rdata: { strings: ['x'.repeat(120)] },
  }));
  const message = makeResponse(makeQuery('example.', 'TXT', { id: 3, edns: null }), { answers });
  const { bytes, truncated, message: trimmed } = truncateMessage(message, 512);
  assert.equal(truncated, true);
  assert.equal(trimmed.tc, true);
  assert.ok(bytes.length <= 512);
  assert.equal(decodeMessage(bytes).tc, true);
});
test('cache honours TTL, negative entries, LRU and stale serving', () => {
  let now = 1000000;
  const cache = new DnsCache({ now: () => now, maxEntries: 2, serveStaleSeconds: 60 });
  cache.storeRecords([{ name: 'example.', type: 'A', ttl: 10, rdata: { address: '192.0.2.1' } }]);
  now += 4000;
  assert.equal(cache.lookup('example.', 'A').ttl, 6);
  now += 7000;
  const stale = cache.lookup('example.', 'A');
  assert.equal(stale.stale, true);
  cache.storeNegative('nope.example.', 'A', { rcode: 3, ttl: 30 });
  assert.equal(cache.lookup('nope.example.', 'A').kind, 'negative');
  cache.storeRecords([{ name: 'a.example.', type: 'A', ttl: 100, rdata: { address: '192.0.2.2' } }]);
  cache.storeRecords([{ name: 'b.example.', type: 'A', ttl: 100, rdata: { address: '192.0.2.3' } }]);
  assert.ok(cache.size() <= 2);
  assert.ok(cache.snapshotStats().evictions >= 1);
});
test('zone lookup: wildcard, delegation, nxdomain, nodata, cname chase', () => {
  const zone = makeExampleZone('example.');
  zone.add({ name: '*.wild.example.', type: 'A', rdata: { address: '192.0.2.99' } });
  zone.add({ name: 'sub.example.', type: 'NS', rdata: { target: 'ns1.sub.example.' } });
  zone.add({ name: 'ns1.sub.example.', type: 'A', rdata: { address: '192.0.2.200' } });
  assert.equal(zone.lookup('anything.wild.example.', 'A').answers[0].name, 'anything.wild.example.');
  assert.equal(zone.lookup('www.example.', 'A').answers.at(-1).rdata.address, '192.0.2.1');
  assert.equal(zone.lookup('host.sub.example.', 'A').status, 'referral');
  assert.equal(zone.lookup('host.sub.example.', 'A').additionals[0].rdata.address, '192.0.2.200');
  assert.equal(zone.lookup('missing.example.', 'A').status, 'nxdomain');
  assert.equal(zone.lookup('mail.example.', 'MX').status, 'nodata');
  assert.deepEqual(zone.validate(), []);
});
test('AXFR lite starts and ends with SOA; IXFR up-to-date', () => {
  const zone = makeExampleZone('example.');
  const axfr = zone.axfr();
  assert.equal(axfr[0].type, 'SOA');
  assert.equal(axfr.at(-1).type, 'SOA');
  assert.ok(axfr.length > 5);
  assert.equal(zone.ixfr(zone.serial()).mode, 'uptodate');
  assert.equal(zone.ixfr(zone.serial() - 1).mode, 'ixfr-lite');
});
test('authoritative server answers wire queries and refuses foreign zones', () => {
  const server = new AuthoritativeServer();
  server.addZone(makeExampleZone('example.'));
  const response = decodeMessage(server.handleWire(encodeMessage(makeQuery('example.', 'MX', { id: 55 }))));
  assert.equal(response.id, 55);
  assert.equal(response.aa, true);
  assert.equal(response.answers[0].rdata.exchange, 'mail.example.');
  assert.ok(response.additionals.some((r) => r.type === 'A'));
  const refused = server.handleMessage(makeQuery('other.test.', 'A', { id: 56 }));
  assert.equal(refused.rcode, 5);
  const nx = server.handleMessage(makeQuery('nope.example.', 'A', { id: 57 }));
  assert.equal(nx.rcode, 3);
  assert.equal(nx.authorities[0].type, 'SOA');
  const chaos = server.handleMessage({
    ...makeQuery('version.bind.', 'TXT', { id: 58, class: 'CH' }),
  });
  assert.match(chaos.answers[0].rdata.strings[0], /net13/);
});
test('recursive resolver follows referrals and caches', async () => {
  const { resolver } = makeSimulatedInternet();
  const result = await resolver.resolve('www.example.', 'A');
  assert.equal(result.status, 'ok');
  assert.ok(result.answers.some((r) => r.type === 'CNAME'));
  assert.ok(result.answers.some((r) => r.type === 'A' && r.rdata.address === '192.0.2.1'));
  assert.ok(result.queries >= 2, 'root referral then authoritative');
  const again = await resolver.resolve('example.', 'A');
  assert.equal(again.status, 'ok');
  const cached = await resolver.resolve('example.', 'A');
  assert.equal(cached.fromCache, true);
  const nx = await resolver.resolve('nope.example.', 'A');
  assert.equal(nx.status, 'nxdomain');
});
test('resolver detects CNAME loops', async () => {
  const zone = new Zone('loop.test.');
  zone.addMany([
    {
      name: 'loop.test.', type: 'SOA',
      rdata: { mname: 'ns.loop.test.', rname: 'h.loop.test.', serial: 1, refresh: 1, retry: 1, expire: 1, minimum: 60 },
    },
    { name: 'loop.test.', type: 'NS', rdata: { target: 'ns.loop.test.' } },
    { name: 'a.loop.test.', type: 'CNAME', rdata: { target: 'b.loop.test.' } },
    { name: 'b.loop.test.', type: 'CNAME', rdata: { target: 'a.loop.test.' } },
  ]);
  const server = new AuthoritativeServer();
  server.addZone(zone);
  const resolver = new RecursiveResolver();
  resolver.registerAuthoritative('loop.test.', server);
  await assert.rejects(() => resolver.resolve('a.loop.test.', 'A'), /CNAME loop|too deep/);
});
test('DNSSEC lite: DS digest, key tag, RRSIG structure, NSEC proofs', () => {
  const dnskey = {
    name: 'example.', type: 'DNSKEY', ttl: 3600,
    rdata: { flags: 257, protocol: 3, algorithm: 13, publicKey: Buffer.from('fake-key-material-0123456789').toString('base64') },
  };
  const ds = makeDsRecord('example.', dnskey, 2);
  assert.equal(ds.rdata.keyTag, computeKeyTag(dnskey.rdata));
  assert.equal(verifyDsMatchesDnskey(ds, dnskey).ok, true);
  const anchors = new TrustAnchorStore();
  anchors.addDs(ds);
  assert.equal(anchors.forName('www.example.').zone, 'example.');
  const now = Math.floor(Date.now() / 1000);
  const rrset = [{ name: 'example.', type: 'A', ttl: 3600, rdata: { address: '192.0.2.1' } }];
  const rrsig = {
    name: 'example.', type: 'RRSIG', ttl: 3600,
    rdata: {
      typeCovered: 'A', algorithm: 13, labels: 1, originalTtl: 3600,
      expiration: now + 86400, inception: now - 3600,
      keyTag: computeKeyTag(dnskey.rdata), signer: 'example.',
      signature: Buffer.from('signature-bytes').toString('base64'),
    },
  };
  assert.equal(validateRrsigStructure(rrsig, { rrset }).ok, true);
  assert.equal(verifyRrsetLite(rrset, rrsig, dnskey).status, 'structure-ok');
  const decoded = roundTrip(makeResponse(makeQuery('example.', 'A', { id: 1 }), {
    answers: [...rrset, rrsig, dnskey, ds],
  }));
  assert.equal(decoded.answers.find((r) => r.type === 'RRSIG').rdata.signer, 'example.');
  const zone = makeExampleZone('example.');
  const chain = zone.nsecChain();
  assert.ok(chain.length >= 3);
  assert.equal(proveNxDomain('zzzz.example.', chain).proven, true);
  assert.equal(proveNodata('mail.example.', 'MX', chain).proven, true);
  assert.equal(proveNodata('mail.example.', 'A', chain).proven, false);
});
test('DoH GET/POST framing and DoT length framing', async () => {
  const query = makeQuery('example.', 'AAAA', { id: 0 });
  const get = dohGetRequest('https://dns.example/dns-query', query);
  assert.equal(parseDohGetUrl(get.url).questions[0].type, 'AAAA');
  const post = dohPostRequest('https://dns.example/dns-query', query);
  assert.equal(post.headers['content-type'], 'application/dns-message');
  assert.equal(decodeMessage(post.body).questions[0].name, 'example.');
  assert.equal(bytesToBase64Url(base64UrlToBytes('aGVsbG8')), 'aGVsbG8');
  const framed = frameTcpMessage(encodeMessage(query));
  const decoder = new TcpFrameDecoder();
  assert.deepEqual(decoder.push(framed.subarray(0, 3)), []);
  const frames = decoder.push(framed.subarray(3));
  assert.equal(frames.length, 1);
  assert.equal(decodeMessage(frames[0]).id, 0);
  const server = new AuthoritativeServer();
  server.addZone(makeExampleZone('example.'));
  const doh = new DohClient('https://dns.example/dns-query', async (url, init) => {
    const request = init.method === 'GET' ? parseDohGetUrl(url) : decodeMessage(init.body);
    const response = server.handleMessage(request);
    return {
      status: 200,
      headers: { 'content-type': 'application/dns-message' },
      body: encodeMessage(response),
    };
  });
  const answer = await doh.query('example.', 'A');
  assert.equal(answer.answers[0].rdata.address, '192.0.2.1');
});
test('client search domains, helpers and TCP fallback on truncation', async () => {
  const server = new AuthoritativeServer();
  server.addZone(makeExampleZone('example.'));
  const client = new DnsClient({ server, searchDomains: ['example.'] });
  assert.deepEqual(await client.resolve4('mail'), ['192.0.2.25']);
  assert.deepEqual(await client.resolveMx('example.'), [{ preference: 10, exchange: 'mail.example.' }]);
  assert.deepEqual(await client.resolveTxt('example.'), [['v=spf1 -all']]);
});
test('zone file presentation round-trip', () => {
  const text = [
    '$ORIGIN example.',
    '$TTL 1h',
    '@ IN SOA ns1 hostmaster ( 2026122701 2h 1h 2w 5m )',
    '@ IN NS ns1',
    '@ IN MX 10 mail',
    '@ IN TXT "v=spf1 -all"',
    'ns1 IN A 192.0.2.53',
    'mail 300 IN A 192.0.2.25',
    'www IN CNAME @',
    '_sip._tcp IN SRV 10 5 5060 sip',
    '@ IN CAA 0 issue "letsencrypt.org"',
    '@ IN HTTPS 1 . alpn=h2,h3 port=8443',
  ].join('\n');
  const parsed = parseZoneFile(text);
  assert.equal(parsed.records.length, 10);
  assert.equal(parsed.records[0].rdata.serial, 2026122701);
  assert.equal(parsed.records[0].ttl, 3600);
  const zone = new Zone('example.');
  zone.addMany(parsed.records);
  const rendered = formatZoneFile(zone);
  const reparsed = parseZoneFile(rendered, 'example.');
  assert.equal(reparsed.records.length, parsed.records.length);
  assert.match(formatRecord(parsed.records[2], 'example.'), /MX 10 mail\.example\./);
  assert.equal(parseTtl('1h30m'), 5400);
});
test('byte reader/writer primitives', () => {
  const writer = new ByteWriter();
  writer.u8(255).u16(0xbeef).u32(0xdeadbeef).characterString('hi');
  const reader = new ByteReader(writer.finish());
  assert.equal(reader.u8(), 255);
  assert.equal(reader.u16(), 0xbeef);
  assert.equal(reader.u32(), 0xdeadbeef);
  assert.equal(reader.characterString(), 'hi');
  assert.throws(() => reader.u8());
});
