import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AuthoritativeServer,
  DnsCache,
  DynamicTable,
  FlowController,
  FlowWindow,
  FrameDecoder,
  FRAME_TYPE,
  HeaderBlockAssembler,
  HpackDecoder,
  HpackEncoder,
  Http2Connection,
  Http2Stream,
  PriorityTree,
  Settings,
  StubResolver,
  Zone,
  buildDataFrame,
  buildGoawayFrame,
  buildHeadersFrame,
  buildPingFrame,
  buildPriorityFrame,
  buildPushPromiseFrame,
  buildQuery,
  buildResponse,
  buildRstStreamFrame,
  buildSettingsFrame,
  buildWindowUpdateFrame,
  canonicalIP,
  decodeFrame,
  decodeInteger,
  decodeMessage,
  decodeName,
  encodeInteger,
  encodeMessage,
  encodeName,
  formatIPv6,
  headerEntrySize,
  huffmanDecode,
  huffmanEncode,
  normalizeName,
  parseIPv6,
  parseZone,
  pickWeightedSrv,
  reverseName,
  splitHeaderBlock,
  truncateMessage,
  validateHuffmanTable,
  validateHeaderList,
  validateSetting,
} from '../src/net2/index.mjs';

const ZONE_TEXT = `
$ORIGIN example.com.
$TTL 3600
@          IN SOA ns1 admin.example.com. (
               2026122601 ; serial
               7200       ; refresh
               3600       ; retry
               1209600    ; expire
               300 )      ; minimum
           IN NS ns1
           IN NS ns2
           IN MX 10 mail
           IN TXT "v=spf1 -all"
           IN A 192.0.2.10
           IN AAAA 2001:db8::10
ns1        IN A 192.0.2.1
ns2        IN AAAA 2001:db8::2
mail       IN A 192.0.2.25
www        IN CNAME @
alias      IN CNAME www
_xmpp._tcp IN SRV 10 60 5269 mail
*.wild     IN A 192.0.2.99
sub        IN NS ns1.other.example.
`;

function makeServer() {
  return new AuthoritativeServer(Zone.fromText(ZONE_TEXT));
}

test('DNS query wire format matches the known byte layout', () => {
  const wire = encodeMessage(buildQuery('www.example.com', 'A', { id: 0x1234 }));
  assert.equal(
    wire.toString('hex'),
    '12340100000100000000000003777777076578616d706c6503636f6d0000010001',
  );
  const decoded = decodeMessage(wire);
  assert.equal(decoded.id, 0x1234);
  assert.equal(decoded.rd, true);
  assert.deepEqual(decoded.questions, [
    { name: 'www.example.com.', type: 'A', class: 'IN' },
  ]);
});

test('DNS message roundtrip covers A/AAAA/CNAME/MX/TXT/SRV/NS/SOA', () => {
  const message = buildResponse(buildQuery('example.com', 'ANY', { id: 7 }), {
    aa: true,
    answers: [
      { name: 'example.com.', type: 'A', ttl: 300, data: { address: '192.0.2.10' } },
      { name: 'example.com.', type: 'AAAA', ttl: 300, data: { address: '2001:db8::10' } },
      { name: 'www.example.com.', type: 'CNAME', ttl: 300, data: { target: 'example.com.' } },
      { name: 'example.com.', type: 'MX', ttl: 300, data: { preference: 10, exchange: 'mail.example.com.' } },
      { name: 'example.com.', type: 'TXT', ttl: 300, data: { strings: ['hello', 'world; with semicolon'] } },
      { name: '_xmpp._tcp.example.com.', type: 'SRV', ttl: 300, data: { priority: 10, weight: 60, port: 5269, target: 'mail.example.com.' } },
      { name: 'example.com.', type: 'NS', ttl: 300, data: { target: 'ns1.example.com.' } },
      {
        name: 'example.com.',
        type: 'SOA',
        ttl: 300,
        data: {
          mname: 'ns1.example.com.',
          rname: 'admin.example.com.',
          serial: 2026122601,
          refresh: 7200,
          retry: 3600,
          expire: 1209600,
          minimum: 300,
        },
      },
    ],
  });
  const decoded = decodeMessage(encodeMessage(message));
  assert.equal(decoded.aa, true);
  assert.equal(decoded.answers.length, 8);
  const byType = Object.fromEntries(decoded.answers.map((r) => [r.type, r]));
  assert.equal(byType.A.data.address, '192.0.2.10');
  assert.equal(byType.AAAA.data.address, '2001:db8::10');
  assert.equal(byType.CNAME.data.target, 'example.com.');
  assert.deepEqual(byType.MX.data, { preference: 10, exchange: 'mail.example.com.' });
  assert.deepEqual(byType.TXT.data.strings, ['hello', 'world; with semicolon']);
  assert.deepEqual(byType.SRV.data, {
    priority: 10,
    weight: 60,
    port: 5269,
    target: 'mail.example.com.',
  });
  assert.equal(byType.NS.data.target, 'ns1.example.com.');
  assert.equal(byType.SOA.data.serial, 2026122601);
  assert.equal(byType.SOA.data.minimum, 300);
});

test('DNS name compression emits pointers and decodes them', () => {
  const message = buildResponse(buildQuery('www.example.com', 'A', { id: 1 }), {
    answers: [
      { name: 'www.example.com.', type: 'A', ttl: 60, data: '192.0.2.1' },
      { name: 'mail.example.com.', type: 'A', ttl: 60, data: '192.0.2.2' },
      { name: 'example.com.', type: 'A', ttl: 60, data: '192.0.2.3' },
    ],
  });
  const compressed = encodeMessage(message);
  const plain = encodeMessage(message, { compress: false });
  assert.ok(compressed.length < plain.length);
  assert.ok(compressed.includes(0xc0));
  const decoded = decodeMessage(compressed);
  assert.deepEqual(
    decoded.answers.map((r) => r.name),
    ['www.example.com.', 'mail.example.com.', 'example.com.'],
  );
  const single = encodeName('a.b.example.com.');
  assert.equal(decodeName(single, 0).name, 'a.b.example.com.');
});

test('DNS decoder rejects pointer loops and truncation', () => {
  const loop = Buffer.from('000101000001000000000000c00c00010001', 'hex');
  assert.throws(() => decodeMessage(loop), /loop/);
  const query = encodeMessage(buildQuery('www.example.com', 'A'));
  assert.throws(() => decodeMessage(query.subarray(0, query.length - 3)), /truncated/);
  assert.throws(() => decodeMessage(Buffer.alloc(5)), /shorter than header/);
  assert.throws(() => normalizeName(`${'a'.repeat(64)}.example.com`), /too long/);
});

test('IPv6 parse/format canonicalizes and builds reverse names', () => {
  assert.equal(formatIPv6(parseIPv6('2001:0DB8:0000:0000:0000:ff00:0042:8329')), '2001:db8::ff00:42:8329');
  assert.equal(canonicalIP('::ffff:192.0.2.1'), '::ffff:192.0.2.1');
  assert.equal(canonicalIP('0:0:0:0:0:0:0:1'), '::1');
  assert.equal(reverseName('192.0.2.10'), '10.2.0.192.in-addr.arpa.');
  assert.ok(reverseName('2001:db8::1').endsWith('.ip6.arpa.'));
  assert.throws(() => parseIPv6('2001:::1'), /more than one/);
});

test('zone file parser handles $ORIGIN/$TTL, omitted fields and multiline SOA', () => {
  const { zone, origin, defaultTtl, soa } = parseZone(ZONE_TEXT);
  assert.equal(origin, 'example.com.');
  assert.equal(defaultTtl, 3600);
  assert.equal(soa.data.mname, 'ns1.example.com.');
  assert.equal(soa.data.serial, 2026122601);
  assert.equal(zone.lookup('example.com.', 'NS').length, 2);
  assert.equal(zone.lookup('www.example.com.', 'CNAME')[0].data.target, 'example.com.');
  assert.equal(zone.lookup('_xmpp._tcp.example.com.', 'SRV')[0].data.port, 5269);
  assert.equal(zone.lookup('example.com.', 'TXT')[0].data.strings[0], 'v=spf1 -all');
  const roundtripped = Zone.fromText(zone.toText());
  assert.equal(roundtripped.allRecords().length, zone.allRecords().length);
});

test('zone rejects CNAME conflicts and out-of-zone records', () => {
  const zone = new Zone('example.com.');
  zone.add({ name: 'www.example.com.', type: 'CNAME', ttl: 60, data: 'example.com.' });
  assert.throws(
    () => zone.add({ name: 'www.example.com.', type: 'A', ttl: 60, data: '192.0.2.1' }),
    /conflicts with existing CNAME/,
  );
  assert.throws(
    () => zone.add({ name: 'other.example.', type: 'A', ttl: 60, data: '192.0.2.1' }),
    /outside zone/,
  );
});

test('authoritative server: answer, CNAME chase, NXDOMAIN, NODATA', () => {
  const server = makeServer();
  const www = server.handleMessage(buildQuery('www.example.com', 'A'));
  assert.equal(www.rcodeName, 'NOERROR');
  assert.equal(www.aa, true);
  assert.deepEqual(www.answers.map((r) => r.type), ['CNAME', 'A']);
  assert.equal(www.answers[1].data.address, '192.0.2.10');

  const nx = server.handleMessage(buildQuery('nope.example.com', 'A'));
  assert.equal(nx.rcodeName, 'NXDOMAIN');
  assert.equal(nx.authorities[0].type, 'SOA');
  assert.equal(nx.authorities[0].ttl, 300);

  const nodata = server.handleMessage(buildQuery('mail.example.com', 'AAAA'));
  assert.equal(nodata.rcodeName, 'NOERROR');
  assert.equal(nodata.answers.length, 0);
  assert.equal(nodata.authorities[0].type, 'SOA');

  const refused = server.handleMessage(buildQuery('example.org', 'A'));
  assert.equal(refused.rcodeName, 'REFUSED');
});

test('authoritative server: wildcard synthesis and delegation referral', () => {
  const server = makeServer();
  const wild = server.handleMessage(buildQuery('anything.wild.example.com', 'A'));
  assert.equal(wild.answers.length, 1);
  assert.equal(wild.answers[0].name, 'anything.wild.example.com.');
  assert.equal(wild.answers[0].data.address, '192.0.2.99');

  const referral = server.handleMessage(buildQuery('host.sub.example.com', 'A'));
  assert.equal(referral.aa, false);
  assert.equal(referral.answers.length, 0);
  assert.equal(referral.authorities[0].type, 'NS');
  assert.equal(referral.authorities[0].data.target, 'ns1.other.example.');

  const mx = server.handleMessage(buildQuery('example.com', 'MX'));
  assert.equal(mx.additionals[0].name, 'mail.example.com.');
  assert.equal(mx.additionals[0].data.address, '192.0.2.25');
});

test('DNS truncation sets TC and fits the UDP budget', () => {
  const answers = Array.from({ length: 60 }, (_, i) => ({
    name: `host${i}.example.com.`,
    type: 'TXT',
    ttl: 60,
    data: { strings: [`record-${i}-${'x'.repeat(40)}`] },
  }));
  const message = buildResponse(buildQuery('example.com', 'TXT'), { answers });
  const { buffer, truncated, message: cut } = truncateMessage(message, 512);
  assert.equal(truncated, true);
  assert.equal(cut.tc, true);
  assert.ok(buffer.length <= 512);
  assert.ok(decodeMessage(buffer).answers.length < 60);
});

test('resolver cache honours TTL with a fake clock and negative caching', async () => {
  let now = 1_000_000;
  const cache = new DnsCache({ now: () => now });
  cache.storeRecords('www.example.com.', 'A', [
    { name: 'www.example.com.', type: 'A', ttl: 100, data: '192.0.2.1' },
  ]);
  now += 40_000;
  const hit = cache.lookup('www.example.com.', 'A');
  assert.equal(hit.records[0].ttl, 60);
  now += 61_000;
  assert.equal(cache.lookup('www.example.com.', 'A'), null);
  assert.equal(cache.statsSnapshot().expirations, 1);

  const server = makeServer();
  let exchanges = 0;
  const resolver = new StubResolver({
    transport: async (wire) => {
      exchanges += 1;
      return server.handleBuffer(wire);
    },
  });
  assert.deepEqual(await resolver.resolve4('www.example.com'), ['192.0.2.10']);
  const afterFirst = exchanges;
  assert.deepEqual(await resolver.resolve4('www.example.com'), ['192.0.2.10']);
  assert.equal(exchanges, afterFirst);
  const nx = await resolver.resolve('missing.example.com', 'A');
  assert.equal(nx.rcode, 3);
  const afterNx = exchanges;
  await resolver.resolve('missing.example.com', 'A');
  assert.equal(exchanges, afterNx);
});

test('resolver chases CNAME chains, search domains and SRV weights', async () => {
  const server = makeServer();
  const resolver = new StubResolver({
    transport: server.transport(),
    searchDomains: ['example.com'],
  });
  assert.deepEqual(await resolver.resolve4('alias'), ['192.0.2.10']);
  const mx = await resolver.resolveMx('example.com');
  assert.deepEqual(mx, [{ preference: 10, exchange: 'mail.example.com.' }]);
  assert.deepEqual(await resolver.resolveTxt('example.com'), ['v=spf1 -all']);
  const srv = await resolver.resolveSrv('_xmpp._tcp.example.com');
  assert.equal(srv[0].port, 5269);
  const picked = pickWeightedSrv(
    [
      { priority: 10, weight: 0, port: 1, target: 'a.' },
      { priority: 10, weight: 100, port: 2, target: 'b.' },
      { priority: 20, weight: 100, port: 3, target: 'c.' },
    ],
    () => 0.5,
  );
  assert.equal(picked.target, 'b.');
});

test('HPACK integer codec matches RFC 7541 section 5.1 examples', () => {
  assert.equal(encodeInteger(10, 5, 0).toString('hex'), '0a');
  assert.equal(encodeInteger(1337, 5, 0).toString('hex'), '1f9a0a');
  assert.equal(encodeInteger(42, 8, 0).toString('hex'), '2a');
  assert.equal(decodeInteger(Buffer.from('1f9a0a', 'hex'), 0, 5).value, 1337);
  assert.equal(decodeInteger(Buffer.from('2a', 'hex'), 0, 8).value, 42);
});

test('HPACK Huffman table is complete and roundtrips every byte value', () => {
  const check = validateHuffmanTable();
  assert.equal(check.symbols, 257);
  assert.equal(check.complete, true);
  const all = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
  assert.ok(huffmanDecode(huffmanEncode(all)).equals(all));
  assert.equal(huffmanEncode('www.example.com').toString('hex'), 'f1e3c2e5f23a6ba0ab90f4ff');
  assert.equal(huffmanEncode('no-cache').toString('hex'), 'a8eb10649cbf');
  assert.throws(() => huffmanDecode(Buffer.from([0x00])), /padding/);
});

test('HPACK RFC 7541 C.3 request sequence without Huffman', () => {
  const encoder = new HpackEncoder({ huffman: false });
  const first = [
    [':method', 'GET'],
    [':scheme', 'http'],
    [':path', '/'],
    [':authority', 'www.example.com'],
  ];
  assert.equal(
    encoder.encode(first).toString('hex'),
    '828684410f7777772e6578616d706c652e636f6d',
  );
  assert.equal(encoder.snapshot().dynamicSize, 57);
  assert.equal(
    encoder.encode([...first, ['cache-control', 'no-cache']]).toString('hex'),
    '828684be58086e6f2d6361636865',
  );
  assert.equal(encoder.snapshot().dynamicSize, 110);
  assert.equal(
    encoder.encode([
      [':method', 'GET'],
      [':scheme', 'https'],
      [':path', '/index.html'],
      [':authority', 'www.example.com'],
      ['custom-key', 'custom-value'],
    ]).toString('hex'),
    '828785bf400a637573746f6d2d6b65790c637573746f6d2d76616c7565',
  );
  assert.equal(encoder.snapshot().dynamicSize, 164);
});

test('HPACK RFC 7541 C.4 request sequence with Huffman, decoded back', () => {
  const encoder = new HpackEncoder({ huffman: true });
  const decoder = new HpackDecoder();
  const first = [
    [':method', 'GET'],
    [':scheme', 'http'],
    [':path', '/'],
    [':authority', 'www.example.com'],
  ];
  const wire1 = encoder.encode(first);
  assert.equal(wire1.toString('hex'), '828684418cf1e3c2e5f23a6ba0ab90f4ff');
  assert.deepEqual(decoder.decode(wire1), first);
  const second = [...first, ['cache-control', 'no-cache']];
  const wire2 = encoder.encode(second);
  assert.equal(wire2.toString('hex'), '828684be5886a8eb10649cbf');
  assert.deepEqual(decoder.decode(wire2), second);
  const third = [
    [':method', 'GET'],
    [':scheme', 'https'],
    [':path', '/index.html'],
    [':authority', 'www.example.com'],
    ['custom-key', 'custom-value'],
  ];
  const wire3 = encoder.encode(third);
  assert.equal(
    wire3.toString('hex'),
    '828785bf408825a849e95ba97d7f8925a849e95bb8e8b4bf',
  );
  assert.deepEqual(decoder.decode(wire3), third);
  assert.equal(decoder.snapshot().dynamicSize, 164);
});

test('HPACK RFC 7541 C.5/C.6 response sequences', () => {
  const headers = [
    [':status', '302'],
    ['cache-control', 'private'],
    ['date', 'Mon, 21 Oct 2013 20:13:21 GMT'],
    ['location', 'https://www.example.com'],
  ];
  const plain = new HpackEncoder({ huffman: false });
  const plainWire = plain.encode(headers);
  assert.equal(
    plainWire.toString('hex'),
    '4803333032580770726976617465611d4d6f6e2c203231204f637420323031332032303a31333a323120474d546e' +
      '1768747470733a2f2f7777772e6578616d706c652e636f6d',
  );
  assert.equal(plain.snapshot().dynamicSize, 222);

  const huff = new HpackEncoder({ huffman: true });
  const decoder = new HpackDecoder();
  const huffWire = huff.encode(headers);
  assert.deepEqual(decoder.decode(huffWire), headers);
  assert.equal(decoder.snapshot().dynamicSize, 222);
  const second = [
    [':status', '307'],
    ['cache-control', 'private'],
    ['date', 'Mon, 21 Oct 2013 20:13:21 GMT'],
    ['location', 'https://www.example.com'],
  ];
  assert.deepEqual(decoder.decode(huff.encode(second)), second);
});

test('HPACK dynamic table eviction, size updates and never-indexed', () => {
  const table = new DynamicTable(100);
  table.add('x-one', 'a'.repeat(30));
  table.add('x-two', 'b'.repeat(30));
  assert.ok(table.size <= 100);
  assert.equal(table.entries[0][0], 'x-two');
  assert.equal(headerEntrySize('a', 'b'), 34);

  const encoder = new HpackEncoder({ huffman: false });
  encoder.setMaxTableSize(128);
  const wire = encoder.encode([['authorization', 'Bearer secret'], ['x-a', '1']]);
  assert.equal(wire[0] & 0xe0, 0x20);
  const decoder = new HpackDecoder();
  assert.deepEqual(decoder.decode(wire), [
    ['authorization', 'Bearer secret'],
    ['x-a', '1'],
  ]);
  assert.equal(decoder.snapshot().maxDynamicSize, 128);
  assert.throws(
    () => new HpackDecoder({ maxTableSize: 64 }).decode(wire),
    /exceeds limit/,
  );
  assert.throws(() => new HpackDecoder().decode(Buffer.from([0x80])), /index 0/);
  assert.equal(validateHeaderList([['x-a', '1'], [':method', 'GET']]).valid, false);
  assert.equal(validateHeaderList([['connection', 'close']]).valid, false);
});

test('HTTP/2 frame codec roundtrips every frame type', () => {
  const cases = [
    buildDataFrame(1, Buffer.from('hello'), { endStream: true, padding: 4 }),
    buildHeadersFrame(1, Buffer.from([0x82, 0x86]), {
      endStream: false,
      priority: { dependency: 0, exclusive: true, weight: 32 },
    }),
    buildPriorityFrame(3, { dependency: 1, exclusive: false, weight: 16 }),
    buildRstStreamFrame(3, 8),
    buildSettingsFrame({ MAX_CONCURRENT_STREAMS: 100, INITIAL_WINDOW_SIZE: 131072 }),
    buildSettingsFrame(null, { ack: true }),
    buildPushPromiseFrame(1, 2, Buffer.from([0x82])),
    buildPingFrame(Buffer.from('12345678')),
    buildGoawayFrame(5, 0, Buffer.from('bye')),
    buildWindowUpdateFrame(0, 65535),
    buildWindowUpdateFrame(1, 1024),
  ];
  const decoder = new FrameDecoder();
  const frames = decoder.push(Buffer.concat(cases));
  assert.equal(frames.length, cases.length);
  assert.equal(frames[0].data.toString(), 'hello');
  assert.equal(frames[0].padding, 4);
  assert.equal(frames[0].endStream, true);
  assert.equal(frames[1].priority.weight, 32);
  assert.equal(frames[1].priority.exclusive, true);
  assert.deepEqual(frames[2].priority, { exclusive: false, dependency: 1, weight: 16 });
  assert.equal(frames[3].errorCode, 8);
  assert.deepEqual(
    frames[4].settings.map((s) => [s.name, s.value]),
    [['MAX_CONCURRENT_STREAMS', 100], ['INITIAL_WINDOW_SIZE', 131072]],
  );
  assert.equal(frames[5].ack, true);
  assert.equal(frames[6].promisedStreamId, 2);
  assert.equal(frames[7].opaque.toString(), '12345678');
  assert.equal(frames[8].lastStreamId, 5);
  assert.equal(frames[8].debugData.toString(), 'bye');
  assert.equal(frames[9].increment, 65535);
  assert.equal(frames[10].streamId, 1);
});

test('HTTP/2 frame decoder handles split chunks and rejects bad sizes', () => {
  const wire = Buffer.concat([
    buildPingFrame(Buffer.from('abcdefgh')),
    buildWindowUpdateFrame(1, 100),
  ]);
  const decoder = new FrameDecoder();
  let frames = [];
  for (const byte of wire) {
    frames = frames.concat(decoder.push(Buffer.from([byte])));
  }
  assert.equal(frames.length, 2);
  assert.throws(
    () => decodeFrame(buildPingFrame(Buffer.alloc(8)).subarray(0, 12)),
    /truncated/,
  );
  const badPing = Buffer.from(buildPingFrame(Buffer.alloc(8)));
  badPing[2] = 4;
  assert.throws(() => new FrameDecoder().push(badPing.subarray(0, 13)), /PING frame length/);
});

test('HTTP/2 settings validation enforces RFC ranges', () => {
  assert.throws(() => validateSetting(0x2, 2), /ENABLE_PUSH/);
  assert.throws(() => validateSetting(0x4, 2 ** 31), /INITIAL_WINDOW_SIZE/);
  assert.throws(() => validateSetting(0x5, 100), /MAX_FRAME_SIZE/);
  const settings = new Settings({ MAX_FRAME_SIZE: 32768 });
  assert.equal(settings.get('MAX_FRAME_SIZE'), 32768);
  assert.deepEqual(settings.diffFromDefaults(), { MAX_FRAME_SIZE: 32768 });
});

test('HTTP/2 stream state machine follows RFC 7540 transitions', () => {
  const stream = new Http2Stream(1);
  assert.equal(stream.state, 'idle');
  stream.sendHeaders();
  assert.equal(stream.state, 'open');
  stream.sendData(10, { endStream: true });
  assert.equal(stream.state, 'half-closed (local)');
  assert.throws(() => stream.sendData(1), /half-closed/);
  stream.receiveData(5, { endStream: true });
  assert.equal(stream.state, 'closed');
  assert.throws(() => stream.receiveHeaders(), /closed/);

  const idle = new Http2Stream(3);
  assert.throws(() => idle.receiveData(1), /idle/);
  const reserved = new Http2Stream(2);
  reserved.receivePushPromise();
  assert.equal(reserved.state, 'reserved (remote)');
  reserved.receiveHeaders({ endStream: true });
  assert.equal(reserved.state, 'half-closed (remote)');
});

test('HTTP/2 flow control windows, overflow and DATA planning', () => {
  const window = new FlowWindow(100, 1);
  window.consume(40);
  assert.equal(window.available, 60);
  assert.throws(() => window.consume(61), /window exceeded/);
  window.increase(1000);
  assert.equal(window.available, 1060);
  assert.throws(() => new FlowWindow(2 ** 31 - 1, 0).increase(1), /overflow/);
  assert.throws(() => window.increase(0), /increment/);

  const flow = new FlowController({ connectionWindow: 1000, sendInitialWindow: 100 });
  const plan = flow.planDataFrames(1, 250, 16384);
  assert.equal(plan.blocked, true);
  assert.equal(plan.chunks[0].dataBytes, 100);
  flow.grantSend(1, 500);
  flow.consumeSend(1, 250);
  assert.equal(flow.availableToSend(1), 350);
  flow.setSendInitialWindow(200);
  assert.equal(flow.sendWindow(1).available, 450);
});

test('HTTP/2 priority tree: exclusive reparenting and weighted allocation', () => {
  const tree = new PriorityTree();
  tree.setPriority(1, { dependency: 0, weight: 32 });
  tree.setPriority(3, { dependency: 0, weight: 16 });
  tree.setPriority(5, { dependency: 0, exclusive: true, weight: 16 });
  assert.deepEqual(tree.childrenOf(0), [5]);
  assert.deepEqual(tree.childrenOf(5).sort(), [1, 3]);
  const allocation = tree.allocate(480);
  assert.equal(allocation.get(5), 480);
  assert.equal(allocation.get(1), 320);
  assert.equal(allocation.get(3), 160);
  assert.throws(() => tree.setPriority(1, { dependency: 1 }), /itself/);
  tree.remove(5);
  assert.deepEqual(tree.childrenOf(0).sort(), [1, 3]);
});

test('CONTINUATION reassembly and interleaving rejection', () => {
  const block = Buffer.alloc(40000, 0x61);
  const frames = splitHeaderBlock(1, block, 16384, { endStream: true });
  assert.equal(frames.length, 3);
  const decoder = new FrameDecoder({ maxFrameSize: 16384, enforceMaxFrameSize: true });
  const parsed = decoder.push(Buffer.concat(frames));
  assert.equal(parsed[0].type, FRAME_TYPE.HEADERS);
  assert.equal(parsed[0].endHeaders, false);
  assert.equal(parsed[1].type, FRAME_TYPE.CONTINUATION);
  assert.equal(parsed[2].endHeaders, true);
  const assembler = new HeaderBlockAssembler();
  assert.equal(assembler.start(parsed[0]).complete, false);
  assert.throws(() => assembler.assertNoInterleaving({ type: FRAME_TYPE.PING, typeName: 'PING', streamId: 0 }), /interleaved/);
  assert.equal(assembler.continue(parsed[1]).complete, false);
  const done = assembler.continue(parsed[2]);
  assert.equal(done.complete, true);
  assert.ok(done.block.equals(block));
  assert.equal(done.endStream, true);
});

test('HTTP/2 connection: preface, settings ack, ping ack, headers+data', () => {
  const client = new Http2Connection('client');
  const server = new Http2Connection('server');
  const preface = client.clientPreface({ MAX_CONCURRENT_STREAMS: 50 });
  const serverResult = server.receiveBytes(preface);
  assert.ok(serverResult.events.some((e) => e.type === 'preface'));
  assert.ok(serverResult.events.some((e) => e.type === 'settings'));
  assert.equal(serverResult.outbound.length, 1);

  const serverSettings = server.serverInitialSettings();
  const clientResult = client.receiveBytes(
    Buffer.concat([serverSettings, ...serverResult.outbound]),
  );
  assert.ok(clientResult.events.some((e) => e.type === 'settings'));
  assert.ok(clientResult.events.some((e) => e.type === 'settings-ack'));

  const stream = client.openStream();
  assert.equal(stream.id, 1);
  const headerFrames = client.sendHeaders(1, [
    [':method', 'GET'],
    [':scheme', 'https'],
    [':path', '/'],
    [':authority', 'example.com'],
  ]);
  const received = server.receiveBytes(Buffer.concat(headerFrames));
  const headersEvent = received.events.find((e) => e.type === 'headers');
  assert.deepEqual(headersEvent.headers[0], [':method', 'GET']);
  assert.equal(server.streams.get(1).state, 'open');

  const { frames: dataFrames } = client.sendData(1, Buffer.from('hello'), { endStream: true });
  const dataResult = server.receiveBytes(Buffer.concat(dataFrames));
  const dataEvent = dataResult.events.find((e) => e.type === 'data');
  assert.equal(dataEvent.data.toString(), 'hello');
  assert.equal(server.streams.get(1).state, 'half-closed (remote)');

  const pingResult = server.receiveBytes(client.sendPing(Buffer.from('pingdata')));
  assert.equal(pingResult.outbound.length, 1);
  const pong = decodeFrame(pingResult.outbound[0]).frame;
  assert.equal(pong.ack, true);
  assert.equal(pong.opaque.toString(), 'pingdata');
});

test('HTTP/2 connection rejects a bad preface and non-SETTINGS first frame', () => {
  const server = new Http2Connection('server');
  assert.throws(
    () => server.receiveBytes(Buffer.from('GET / HTTP/1.1\r\n\r\n')),
    /preface/,
  );
  const client = new Http2Connection('client');
  assert.throws(
    () => client.receiveBytes(buildPingFrame(Buffer.alloc(8))),
    /first frame/,
  );
});

test('HTTP/2 connection splits large header blocks into CONTINUATION', () => {
  const client = new Http2Connection('client');
  const server = new Http2Connection('server');
  server.receiveBytes(client.clientPreface());
  client.receiveBytes(server.serverInitialSettings());
  const stream = client.openStream();
  const bigValue = 'x'.repeat(50000);
  const frames = client.sendHeaders(stream.id, [
    [':method', 'POST'],
    [':scheme', 'https'],
    [':path', '/upload'],
    [':authority', 'example.com'],
    ['x-big', bigValue],
  ], { endStream: true });
  assert.ok(frames.length > 1);
  const result = server.receiveBytes(Buffer.concat(frames));
  const event = result.events.find((e) => e.type === 'headers');
  assert.equal(event.headers.find(([name]) => name === 'x-big')[1], bigValue);
  assert.equal(event.endStream, true);
});
