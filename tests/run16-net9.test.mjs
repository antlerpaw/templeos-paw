import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ByteReader,
  ByteWriter,
  Channel,
  FrameParser,
  GrpcError,
  GrpcFrameParser,
  GrpcServer,
  HealthChecker,
  HpackDecoder,
  HpackEncoder,
  LoadBalancedChannel,
  Metadata,
  ReflectionLite,
  STATUS,
  authInterceptor,
  bytesToHex,
  checkHealth,
  computeBackoff,
  createClient,
  createInMemoryChannel,
  decodeHpackInteger,
  decodeMessage,
  decodeSettings,
  decodeVarint,
  defineEnum,
  defineMessage,
  defineService,
  encodeGrpcTimeout,
  encodeHeadersFrame,
  encodeHpackInteger,
  encodeMessage,
  encodePing,
  encodeSettings,
  frameGrpcMessage,
  generateStubSource,
  hexToBytes,
  messageFromJson,
  messageToJson,
  parseGrpcFrames,
  parseGrpcTimeout,
  parseProto,
  percentDecodeMessage,
  percentEncodeMessage,
  renderProto,
  serverAuthInterceptor,
  validateMessage,
  whichOneof,
  zigzagDecode32,
  zigzagEncode32,
  zigzagDecode64,
  zigzagEncode64,
} from '../src/net9/index.mjs';

const hex = (bytes) => bytesToHex(bytes);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const Inner = defineMessage('Inner', [
  { name: 'a', number: 1, type: 'int32' },
]);

test('protobuf known vector: int32 150 (encoding guide)', () => {
  assert.equal(hex(encodeMessage(Inner, { a: 150 })), '089601');
  assert.equal(decodeMessage(Inner, hexToBytes('089601')).a, 150);
});

test('protobuf known vector: string field', () => {
  const Msg = defineMessage('Msg', [
    { name: 'b', number: 2, type: 'string' },
  ]);
  const bytes = encodeMessage(Msg, { b: 'testing' });
  assert.equal(hex(bytes), '120774657374696e67');
  assert.equal(decodeMessage(Msg, bytes).b, 'testing');
});

test('protobuf known vector: embedded message', () => {
  const Outer = defineMessage('Outer', [
    { name: 'c', number: 3, type: 'message', message: Inner },
  ]);
  const bytes = encodeMessage(Outer, { c: { a: 150 } });
  assert.equal(hex(bytes), '1a03089601');
  assert.equal(decodeMessage(Outer, bytes).c.a, 150);
});

test('protobuf known vector: packed repeated int32', () => {
  const Msg = defineMessage('Msg', [
    { name: 'd', number: 4, type: 'int32', label: 'repeated' },
  ]);
  const bytes = encodeMessage(Msg, { d: [3, 270, 86942] });
  assert.equal(hex(bytes), '2206038e029ea705');
  assert.deepEqual(decodeMessage(Msg, bytes).d, [3, 270, 86942]);
  // unpacked form must also decode
  const unpacked = hexToBytes('2003208e02209ea705');
  assert.deepEqual(decodeMessage(Msg, unpacked).d, [3, 270, 86942]);
});

test('negative int32 is a 10-byte varint, int64 keeps precision', () => {
  const bytes = encodeMessage(Inner, { a: -1 });
  assert.equal(hex(bytes), '08ffffffffffffffffff01');
  assert.equal(decodeMessage(Inner, bytes).a, -1);
  const Big = defineMessage('Big', [
    { name: 'v', number: 1, type: 'int64' },
    { name: 'u', number: 2, type: 'uint64' },
  ]);
  const bigBytes = encodeMessage(Big, {
    v: -9223372036854775808n,
    u: 18446744073709551615n,
  });
  const decoded = decodeMessage(Big, bigBytes);
  assert.equal(decoded.v, -9223372036854775808n);
  assert.equal(decoded.u, 18446744073709551615n);
});

test('varint and zigzag primitives', () => {
  const writer = new ByteWriter();
  writer.varint(300n);
  assert.equal(hex(writer.finish()), 'ac02');
  assert.equal(decodeVarint(hexToBytes('ac02')).value, 300n);
  assert.equal(zigzagEncode32(-1), 1);
  assert.equal(zigzagEncode32(-2), 3);
  assert.equal(zigzagDecode32(3), -2);
  assert.equal(zigzagEncode64(-1n), 1n);
  assert.equal(zigzagDecode64(1n), -1n);
  assert.throws(() => decodeVarint(hexToBytes('80')), /truncated/);
});

test('fixed, float and double wire types', () => {
  const Msg = defineMessage('Msg', [
    { name: 'f', number: 1, type: 'float' },
    { name: 'd', number: 2, type: 'double' },
    { name: 'x', number: 3, type: 'fixed32' },
    { name: 'y', number: 4, type: 'sfixed64' },
  ]);
  const bytes = encodeMessage(Msg, { f: 1, d: 1, x: 1, y: -2n });
  assert.equal(
    hex(bytes),
    '0d0000803f' + '11000000000000f03f' + '1d01000000'
      + '21feffffffffffffff',
  );
  const decoded = decodeMessage(Msg, bytes);
  assert.equal(decoded.f, 1);
  assert.equal(decoded.d, 1);
  assert.equal(decoded.x, 1);
  assert.equal(decoded.y, -2n);
});

test('proto3 defaults omitted, explicit presence kept', () => {
  const Msg = defineMessage('Msg', [
    { name: 'a', number: 1, type: 'int32' },
    { name: 'b', number: 2, type: 'int32', proto3Optional: true },
    { name: 's', number: 3, type: 'string' },
  ]);
  assert.equal(hex(encodeMessage(Msg, { a: 0, s: '' })), '');
  assert.equal(hex(encodeMessage(Msg, { b: 0 })), '1000');
  const decoded = decodeMessage(Msg, hexToBytes('1000'));
  assert.equal(decoded.b, 0);
  assert.equal(decoded.a, 0);
});

test('maps, oneof, enum and unknown fields roundtrip', () => {
  const Color = defineEnum('Color', { RED: 0, GREEN: 1, BLUE: 2 });
  const Msg = defineMessage('Msg', [
    {
      name: 'counts',
      number: 1,
      map: { keyType: 'string', valueType: 'int32' },
    },
    { name: 'name', number: 2, type: 'string', oneof: 'choice' },
    { name: 'num', number: 3, type: 'int32', oneof: 'choice' },
    { name: 'color', number: 4, type: 'enum', enum: Color },
  ]);
  const bytes = encodeMessage(Msg, {
    counts: new Map([['a', 1], ['b', 2]]),
    num: 7,
    color: 'BLUE',
  });
  const decoded = decodeMessage(Msg, bytes);
  assert.equal(decoded.counts.get('a'), 1);
  assert.equal(decoded.counts.get('b'), 2);
  assert.equal(decoded.num, 7);
  assert.equal(whichOneof(Msg, decoded, 'choice'), 'num');
  assert.equal(decoded.color, 2);
  assert.throws(
    () => encodeMessage(Msg, { name: 'x', num: 1 }),
    /oneof/,
  );
  const withUnknown = decodeMessage(
    Msg,
    new Uint8Array([...bytes, ...hexToBytes('f8012a')]),
  );
  assert.equal(withUnknown.$unknown.length, 1);
  assert.equal(withUnknown.$unknown[0].number, 31);
  assert.equal(hex(encodeMessage(Msg, withUnknown)), hex(
    new Uint8Array([...bytes, ...hexToBytes('f8012a')]),
  ));
});

test('reader skips groups and rejects bad wire types', () => {
  const reader = new ByteReader(hexToBytes('0b08010c'));
  const tag = reader.tag();
  assert.equal(tag.wireType, 3);
  reader.skip(tag.wireType);
  assert.equal(reader.eof(), true);
  assert.throws(() => decodeMessage(Inner, hexToBytes('0e00')), /wire type/);
});

test('proto JSON mapping', () => {
  const Msg = defineMessage('Msg', [
    { name: 'user_id', number: 1, type: 'int64' },
    { name: 'blob', number: 2, type: 'bytes' },
    { name: 'ratio', number: 3, type: 'double' },
  ]);
  const json = messageToJson(Msg, {
    user_id: 9007199254740993n,
    blob: new Uint8Array([1, 2, 3]),
    ratio: Infinity,
  });
  assert.deepEqual(json, {
    userId: '9007199254740993',
    blob: 'AQID',
    ratio: 'Infinity',
  });
  const back = messageFromJson(Msg, json);
  assert.equal(back.user_id, 9007199254740993n);
  assert.deepEqual([...back.blob], [1, 2, 3]);
  assert.equal(back.ratio, Infinity);
  assert.deepEqual(validateMessage(Msg, { nope: 1 }).length, 1);
});

const PROTO_SOURCE = `
syntax = "proto3";
package demo.v1;
import "other.proto";
option go_package = "demo/v1";

enum Kind { KIND_UNSPECIFIED = 0; KIND_BIG = 1; }

message Point {
  double x = 1;
  double y = 2;
}

message Shape {
  string name = 1;
  Kind kind = 2;
  repeated Point points = 3;
  map<string, int64> labels = 4;
  oneof fill {
    string color = 5;
    int32 pattern = 6;
  }
  optional int32 z = 7;
  reserved 10 to 12;
  reserved "old_field";
  message Meta { bool visible = 1; }
  Meta meta = 8;
}

service Shapes {
  rpc Get(Shape) returns (Point);
  rpc Watch(Shape) returns (stream Point);
  rpc Upload(stream Point) returns (Shape);
  rpc Chat(stream Shape) returns (stream Point) {
    option deprecated = true;
  }
}
`;

test('.proto parser builds linked descriptors', () => {
  const file = parseProto(PROTO_SOURCE, { strict: true });
  assert.equal(file.package, 'demo.v1');
  assert.equal(file.imports[0].path, 'other.proto');
  const shape = file.messages.find((m) => m.name === 'Shape');
  assert.equal(shape.fullName, 'demo.v1.Shape');
  const points = shape.fieldsByName.get('points');
  assert.equal(points.message.fullName, 'demo.v1.Point');
  assert.equal(shape.fieldsByName.get('kind').type, 'enum');
  assert.equal(shape.fieldsByName.get('labels').map.valueType, 'int64');
  assert.equal(shape.fieldsByName.get('z').proto3Optional, true);
  assert.deepEqual(shape.reservedRanges, [[10, 12]]);
  const service = file.services[0];
  assert.equal(service.fullName, 'demo.v1.Shapes');
  assert.equal(service.methodsByName.get('Chat').clientStreaming, true);
  assert.equal(service.methodsByName.get('Chat').serverStreaming, true);
  assert.equal(service.methodsByName.get('Get').input, shape);
});

test('.proto render reparses and codegen emits a client class', () => {
  const file = parseProto(PROTO_SOURCE);
  const rendered = renderProto(file);
  assert.match(rendered, /service Shapes/);
  assert.match(rendered, /rpc Chat \(stream Shape\) returns \(stream Point\)/);
  const reparsed = parseProto(rendered, { strict: true });
  assert.equal(reparsed.services[0].methods.length, 4);
  const stub = generateStubSource(file);
  assert.match(stub, /class ShapesClient/);
  assert.match(stub, /chat\(requests/);
  assert.throws(() => parseProto('message {'), /expected/);
});

test('HPACK integer coding matches RFC 7541 examples', () => {
  assert.equal(hex(encodeHpackInteger(10, 5)), '0a');
  assert.equal(hex(encodeHpackInteger(1337, 5)), '1f9a0a');
  assert.equal(decodeHpackInteger(hexToBytes('1f9a0a'), 0, 5).value, 1337);
  assert.equal(hex(encodeHpackInteger(42, 8)), '2a');
});

test('HPACK indexed fields, dynamic table and sensitive headers', () => {
  const encoder = new HpackEncoder();
  const decoder = new HpackDecoder();
  const first = encoder.encode([
    [':method', 'GET'],
    [':scheme', 'http'],
    [':path', '/'],
    ['x-custom', 'value'],
    ['authorization', 'Bearer secret'],
  ]);
  assert.equal(first[0], 0x82);
  assert.equal(first[1], 0x86);
  assert.equal(first[2], 0x84);
  const decoded = decoder.decode(first);
  assert.deepEqual(decoded[3], ['x-custom', 'value']);
  assert.deepEqual(decoded[4], ['authorization', 'Bearer secret']);
  const second = encoder.encode([['x-custom', 'value']]);
  assert.ok(second.length < first.length);
  assert.ok((second[0] & 0x80) !== 0, 'second use is indexed');
  assert.deepEqual(decoder.decode(second), [['x-custom', 'value']]);
  assert.throws(() => new HpackDecoder().decode(encodeHpackInteger(999, 7, 0x80)), /range/);
});

test('HTTP/2 frames: settings, ping, incremental parsing', () => {
  const settings = encodeSettings({ 3: 100, 4: 1048576 });
  const ping = encodePing(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
  const parser = new FrameParser();
  const frames = [];
  for (const byte of new Uint8Array([...settings, ...ping])) {
    frames.push(...parser.push(new Uint8Array([byte])));
  }
  assert.equal(frames.length, 2);
  assert.deepEqual(decodeSettings(frames[0].payload), { 3: 100, 4: 1048576 });
  assert.equal(frames[1].type, 6);
  assert.throws(() => decodeSettings(new Uint8Array(5)), /multiple of 6/);
});

test('HTTP/2 header block fragmentation uses CONTINUATION', () => {
  const block = new Uint8Array(100).fill(0x61);
  const frames = encodeHeadersFrame(3, block, { maxFrameSize: 16 });
  assert.ok(frames.length > 2);
  const parser = new FrameParser();
  const parsed = parser.push(
    new Uint8Array(frames.flatMap((frame) => [...frame])),
  );
  assert.equal(parsed[0].type, 1);
  assert.equal(parsed[1].type, 9);
  assert.equal(parsed.at(-1).flags & 0x4, 0x4);
});

test('gRPC framing, compression and incremental parsing', () => {
  const payload = new TextEncoder().encode('hello '.repeat(30));
  const { frame, compressed } = frameGrpcMessage(payload, {
    encoding: 'gzip',
  });
  assert.equal(compressed, true);
  assert.equal(frame[0], 1);
  const parser = new GrpcFrameParser({ encoding: 'gzip' });
  const messages = [];
  for (const byte of frame) {
    messages.push(...parser.push(new Uint8Array([byte])));
  }
  parser.finish();
  assert.equal(new TextDecoder().decode(messages[0]), 'hello '.repeat(30));
  const plain = frameGrpcMessage(payload, {});
  assert.equal(plain.frame[0], 0);
  assert.deepEqual(
    parseGrpcFrames(plain.frame).map((m) => [...m]),
    [[...payload]],
  );
  assert.throws(
    () => new GrpcFrameParser({ maxMessageBytes: 2 }).push(plain.frame),
    /exceeds/,
  );
});

test('metadata, binary values, timeout and message encoding', () => {
  const metadata = new Metadata();
  metadata.add('X-Trace', 'one');
  metadata.add('x-trace', 'two');
  metadata.set('blob-bin', new Uint8Array([0, 255, 16]));
  const headers = metadata.toHeaders();
  const restored = Metadata.fromHeaders(headers);
  assert.deepEqual(restored.get('x-trace'), ['one,two']);
  assert.deepEqual([...restored.getOne('blob-bin')], [0, 255, 16]);
  assert.equal(encodeGrpcTimeout(1000), '1S');
  assert.equal(encodeGrpcTimeout(1500), '1500m');
  assert.equal(parseGrpcTimeout('2M'), 120000);
  assert.equal(parseGrpcTimeout('250m'), 250);
  const encoded = percentEncodeMessage('a%b\nć');
  assert.equal(percentDecodeMessage(encoded), 'a%b\nć');
  assert.ok(!encoded.includes('\n'));
});

// ---- runtime fixtures ----

const HelloRequest = defineMessage('HelloRequest', [
  { name: 'name', number: 1, type: 'string' },
  { name: 'count', number: 2, type: 'int32' },
]);
const HelloReply = defineMessage('HelloReply', [
  { name: 'message', number: 1, type: 'string' },
  { name: 'total', number: 2, type: 'int32' },
]);
const Greeter = defineService('Greeter', [
  { name: 'SayHello', input: HelloRequest, output: HelloReply },
  {
    name: 'Count',
    input: HelloRequest,
    output: HelloReply,
    serverStreaming: true,
  },
  {
    name: 'Sum',
    input: HelloRequest,
    output: HelloReply,
    clientStreaming: true,
  },
  {
    name: 'Chat',
    input: HelloRequest,
    output: HelloReply,
    clientStreaming: true,
    serverStreaming: true,
  },
  { name: 'Fail', input: HelloRequest, output: HelloReply },
  { name: 'Slow', input: HelloRequest, output: HelloReply },
], { fullName: 'demo.Greeter', package: 'demo' });

function makeServer(overrides = {}) {
  const server = new GrpcServer(overrides.serverOptions ?? {});
  server.registerService(Greeter, {
    SayHello(request, context) {
      context.sendMetadata(new Metadata({ 'x-server': 'net9' }));
      context.setTrailer('x-trailer', 'done');
      const who = context.metadata.getOne('x-who') ?? request.name;
      return { message: `hello ${who}`, total: request.count };
    },
    async *Count(request) {
      for (let i = 1; i <= request.count; i += 1) {
        yield { message: `tick ${i}`, total: i };
      }
    },
    async Sum(requests) {
      let total = 0;
      let names = 0;
      for await (const request of requests) {
        total += request.count;
        names += 1;
      }
      return { message: `summed ${names}`, total };
    },
    async *Chat(requests) {
      for await (const request of requests) {
        yield { message: `echo ${request.name}`, total: request.count * 2 };
      }
    },
    Fail(request) {
      throw new GrpcError(STATUS.NOT_FOUND, `no ${request.name} here`);
    },
    async Slow(request, context) {
      await sleep(250);
      if (context.cancelled) {
        throw GrpcError.cancelled();
      }
      return { message: 'slow done', total: 1 };
    },
    ...(overrides.impl ?? {}),
  });
  return server;
}

test('unary call with metadata and trailers over in-memory HTTP/2', async () => {
  const server = makeServer();
  const channel = createInMemoryChannel(server);
  const client = createClient(Greeter, channel);
  let seenMetadata;
  let seenTrailers;
  const reply = await client.sayHello(
    { name: 'osaka', count: 3 },
    {
      metadata: { 'x-who': 'ivi' },
      onMetadata: (md) => { seenMetadata = md; },
      onTrailers: (md) => { seenTrailers = md; },
    },
  );
  assert.equal(reply.message, 'hello ivi');
  assert.equal(reply.total, 3);
  assert.equal(seenMetadata.getOne('x-server'), 'net9');
  assert.equal(seenTrailers.getOne('x-trailer'), 'done');
  assert.equal(seenTrailers.getOne('grpc-status'), '0');
  channel.close();
});

test('error status and message propagate as GrpcError', async () => {
  const channel = createInMemoryChannel(makeServer());
  const client = createClient(Greeter, channel);
  await assert.rejects(
    client.fail({ name: 'ghost' }),
    (error) => error.code === STATUS.NOT_FOUND
      && /no ghost here/.test(error.message),
  );
  channel.close();
});

test('server-streaming call yields every message', async () => {
  const channel = createInMemoryChannel(makeServer());
  const client = createClient(Greeter, channel);
  const seen = [];
  const call = client.count({ name: 'x', count: 4 });
  for await (const reply of call) {
    seen.push(reply.total);
  }
  assert.deepEqual(seen, [1, 2, 3, 4]);
  assert.equal((await call.trailers).getOne('grpc-status'), '0');
  channel.close();
});

test('client-streaming call aggregates requests', async () => {
  const channel = createInMemoryChannel(makeServer());
  const client = createClient(Greeter, channel);
  async function* requests() {
    yield { name: 'a', count: 2 };
    yield { name: 'b', count: 3 };
    yield { name: 'c', count: 5 };
  }
  const reply = await client.sum(requests());
  assert.equal(reply.message, 'summed 3');
  assert.equal(reply.total, 10);
  channel.close();
});

test('bidi streaming echoes interleaved messages', async () => {
  const channel = createInMemoryChannel(makeServer());
  const client = createClient(Greeter, channel);
  async function* requests() {
    yield { name: 'one', count: 1 };
    yield { name: 'two', count: 2 };
  }
  const seen = [];
  for await (const reply of client.chat(requests())) {
    seen.push(reply.message);
  }
  assert.deepEqual(seen, ['echo one', 'echo two']);
  channel.close();
});

test('deadline exceeded cancels a slow unary call', async () => {
  const channel = createInMemoryChannel(makeServer());
  const client = createClient(Greeter, channel);
  await assert.rejects(
    client.slow({ name: 'x' }, { deadlineMs: 30 }),
    (error) => error.code === STATUS.DEADLINE_EXCEEDED,
  );
  channel.close();
});

test('AbortSignal cancellation rejects with CANCELLED', async () => {
  const channel = createInMemoryChannel(makeServer());
  const client = createClient(Greeter, channel);
  const controller = new AbortController();
  const pending = client.slow(
    { name: 'x' },
    { signal: controller.signal },
  );
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(
    pending,
    (error) => error.code === STATUS.CANCELLED,
  );
  channel.close();
});

test('client and server interceptors run in the chain', async () => {
  const server = makeServer();
  const seen = [];
  server.addInterceptor(async (call, next) => {
    seen.push(`server:${call.method.name}`);
    return next(call.request);
  });
  server.addInterceptor(serverAuthInterceptor(
    (authorization) => authorization === 'Bearer token-1',
  ));
  const channel = createInMemoryChannel(server);
  channel.addInterceptor(authInterceptor('token-1'));
  const client = createClient(Greeter, channel);
  const reply = await client.sayHello({ name: 'osaka' });
  assert.equal(reply.message, 'hello osaka');
  assert.deepEqual(seen, ['server:SayHello']);

  const bareChannel = createInMemoryChannel(server);
  const bareClient = createClient(Greeter, bareChannel);
  await assert.rejects(
    bareClient.sayHello({ name: 'osaka' }),
    (error) => error.code === STATUS.UNAUTHENTICATED,
  );
  channel.close();
  bareChannel.close();
});

test('retry with backoff recovers from UNAVAILABLE', async () => {
  let attempts = 0;
  const server = makeServer({
    impl: {
      SayHello() {
        attempts += 1;
        if (attempts < 3) {
          throw GrpcError.unavailable('try again');
        }
        return { message: 'finally', total: attempts };
      },
    },
  });
  const channel = createInMemoryChannel(server);
  const client = createClient(Greeter, channel);
  const sleeps = [];
  const reply = await client.sayHello({ name: 'x' }, {
    retry: {
      maxAttempts: 5,
      initialBackoffMs: 10,
      jitter: 0,
      sleep: async (ms) => { sleeps.push(ms); },
    },
  });
  assert.equal(reply.message, 'finally');
  assert.equal(attempts, 3);
  assert.deepEqual(sleeps, [10, 20]);
  assert.equal(computeBackoff(3, {
    initialBackoffMs: 100, maxBackoffMs: 250, jitter: 0,
  }), 250);
  channel.close();
});

test('non-retryable status is not retried', async () => {
  let attempts = 0;
  const server = makeServer({
    impl: {
      Fail() {
        attempts += 1;
        throw new GrpcError(STATUS.NOT_FOUND, 'gone');
      },
    },
  });
  const channel = createInMemoryChannel(server);
  const client = createClient(Greeter, channel);
  await assert.rejects(client.fail({ name: 'x' }, {
    retry: { maxAttempts: 4, sleep: async () => {} },
  }));
  assert.equal(attempts, 1);
  channel.close();
});

test('round-robin load balancing alternates channels', async () => {
  const makeNamed = (id) => makeServer({
    impl: {
      SayHello() {
        return { message: id, total: 0 };
      },
    },
  });
  const balancer = new LoadBalancedChannel([
    createInMemoryChannel(makeNamed('a')),
    createInMemoryChannel(makeNamed('b')),
  ]);
  const client = createClient(Greeter, balancer);
  const seen = [];
  for (let i = 0; i < 4; i += 1) {
    seen.push((await client.sayHello({ name: 'x' })).message);
  }
  assert.deepEqual(seen, ['a', 'b', 'a', 'b']);
  balancer.channels[0].setHealthState('TRANSIENT_FAILURE');
  assert.equal((await client.sayHello({ name: 'x' })).message, 'b');
  balancer.close();
});

test('gzip compression works in both directions', async () => {
  const server = makeServer({ serverOptions: { encoding: 'gzip' } });
  const channel = new Channel(server.createTransport(), {
    encoding: 'gzip',
  });
  const client = createClient(Greeter, channel);
  const reply = await client.sayHello({
    name: 'a'.repeat(200),
    count: 1,
  });
  assert.equal(reply.message, `hello ${'a'.repeat(200)}`);
  channel.close();
});

test('health checking: check, watch and unknown service', async () => {
  const server = makeServer();
  const health = new HealthChecker();
  health.registerOn(server);
  const channel = createInMemoryChannel(server);
  assert.equal(await checkHealth(channel, 'demo.Greeter'), 1);
  assert.equal(await checkHealth(channel, ''), 1);
  await assert.rejects(
    checkHealth(channel, 'demo.Missing'),
    (error) => error.code === STATUS.NOT_FOUND,
  );
  const { HealthService } = await import('../src/net9/index.mjs');
  const healthClient = createClient(HealthService, channel);
  const call = healthClient.watch({ service: 'demo.Greeter' });
  const iterator = call[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value.status, 1);
  health.setStatus('demo.Greeter', 2);
  assert.equal((await iterator.next()).value.status, 2);
  call.cancel();
  channel.close();
});

test('reflection-lite lists services and describes symbols', async () => {
  const server = makeServer();
  const reflection = new ReflectionLite(server);
  reflection.registerOn(server);
  const channel = createInMemoryChannel(server);
  const { ReflectionService } = await import('../src/net9/index.mjs');
  const client = createClient(ReflectionService, channel);
  async function* requests() {
    yield { host: 'localhost', list_services: '' };
    yield { host: 'localhost', file_containing_symbol: 'demo.Greeter' };
    yield { host: 'localhost', file_containing_symbol: 'demo.Nope' };
  }
  const responses = [];
  for await (const response of client.serverReflectionInfo(requests())) {
    responses.push(response);
  }
  const names = responses[0].list_services_response.service
    .map((entry) => entry.name);
  assert.ok(names.includes('demo.Greeter'));
  const descriptorJson = JSON.parse(new TextDecoder().decode(
    responses[1].file_descriptor_response.file_descriptor_proto[0],
  ));
  assert.equal(descriptorJson.fullName, 'demo.Greeter');
  assert.equal(responses[2].error_response.error_code, STATUS.NOT_FOUND);
  channel.close();
});

test('unknown service and method return UNIMPLEMENTED', async () => {
  const server = makeServer();
  const channel = createInMemoryChannel(server);
  const Other = defineService('Other', [
    { name: 'Nope', input: HelloRequest, output: HelloReply },
  ], { fullName: 'demo.Other' });
  const client = createClient(Other, channel);
  await assert.rejects(
    client.nope({ name: 'x' }),
    (error) => error.code === STATUS.UNIMPLEMENTED,
  );
  channel.close();
});

test('parsed .proto service can be served and called end to end', async () => {
  const file = parseProto(`
    syntax = "proto3";
    package echo;
    message Ping { string text = 1; }
    message Pong { string text = 1; }
    service Echo { rpc Ping(Ping) returns (Pong); }
  `, { strict: true });
  const server = new GrpcServer();
  server.registerService(file.services[0], {
    Ping: (request) => ({ text: `pong:${request.text}` }),
  });
  const channel = createInMemoryChannel(server);
  const client = createClient(file.services[0], channel);
  const reply = await client.ping({ text: 'sata andagi' });
  assert.equal(reply.text, 'pong:sata andagi');
  channel.close();
});
