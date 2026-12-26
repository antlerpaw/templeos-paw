// gRPC runtime over an in-memory HTTP/2 transport.
// Client and server really exchange connection prefaces, SETTINGS,
// HPACK header blocks, HEADERS/DATA frames and 5-byte gRPC message
// frames; only the socket itself is replaced by an async queue pair.
// Supports unary, server-streaming, client-streaming and bidi calls,
// metadata/trailers, deadlines, cancellation, interceptors, retry
// with backoff, round-robin load balancing, health checking and
// reflection-lite.

import { decodeMessage, encodeMessage } from './codec.mjs';
import {
  DescriptorPool,
  defineEnum,
  defineMessage,
  defineService,
  describeSymbol,
  methodKind,
  parseServicePath,
  servicePath,
} from './descriptor.mjs';
import {
  GrpcError,
  GrpcFrameParser,
  Metadata,
  STATUS,
  buildRequestHeaders,
  buildResponseHeaders,
  frameGrpcMessage,
  isRetryableStatus,
  negotiateEncoding,
  okTrailers,
  parseGrpcTimeout,
  percentDecodeMessage,
  percentEncodeMessage,
  trailersToError,
  validateContentType,
} from './grpc.mjs';
import { HpackDecoder, HpackEncoder, headersToObject } from './hpack.mjs';
import {
  CONNECTION_PREFACE,
  ERROR_CODES,
  FLAG_ACK,
  FRAME_DATA,
  FRAME_GOAWAY,
  FRAME_HEADERS,
  FRAME_PING,
  FRAME_RST_STREAM,
  FRAME_SETTINGS,
  FRAME_WINDOW_UPDATE,
  FrameParser,
  HeaderBlockAssembler,
  SETTINGS,
  decodeDataPayload,
  decodeGoaway,
  decodeHeadersPayload,
  decodeRstStream,
  decodeSettings,
  decodeWindowUpdate,
  encodeDataFrames,
  encodeGoaway,
  encodeHeadersFrame,
  encodePing,
  encodeRstStream,
  encodeSettings,
  encodeSettingsAck,
  nextClientStreamId,
} from './http2.mjs';
import { concatBytes, encodeUtf8 } from './wire.mjs';

export class AsyncQueue {
  constructor() {
    this.items = [];
    this.waiters = [];
    this.closed = false;
    this.failure = null;
  }

  push(item) {
    if (this.closed) {
      return false;
    }
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter.resolve({ value: item, done: false });
    } else {
      this.items.push(item);
    }
    return true;
  }

  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const waiter of this.waiters.splice(0)) {
      waiter.resolve({ value: undefined, done: true });
    }
  }

  error(error) {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.failure = error;
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(error);
    }
  }

  next() {
    if (this.items.length > 0) {
      return Promise.resolve({ value: this.items.shift(), done: false });
    }
    if (this.failure) {
      return Promise.reject(this.failure);
    }
    if (this.closed) {
      return Promise.resolve({ value: undefined, done: true });
    }
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  [Symbol.asyncIterator]() {
    return this;
  }
}

function isAsyncIterable(value) {
  return value && typeof value[Symbol.asyncIterator] === 'function';
}

function isIterable(value) {
  return value && typeof value[Symbol.iterator] === 'function'
    && !ArrayBuffer.isView(value) && typeof value !== 'string';
}

async function* iterateSource(source) {
  if (isAsyncIterable(source)) {
    for await (const item of source) {
      yield item;
    }
    return;
  }
  if (Array.isArray(source)) {
    for (const item of source) {
      yield item;
    }
    return;
  }
  yield source;
}

function camelCase(name) {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

export function normalizeRetryPolicy(policy) {
  if (!policy) {
    return null;
  }
  return {
    maxAttempts: Math.max(1, policy.maxAttempts ?? 3),
    initialBackoffMs: policy.initialBackoffMs ?? 100,
    maxBackoffMs: policy.maxBackoffMs ?? 5000,
    backoffMultiplier: policy.backoffMultiplier ?? 2,
    retryableStatusCodes: policy.retryableStatusCodes
      ?? [STATUS.UNAVAILABLE, STATUS.RESOURCE_EXHAUSTED, STATUS.ABORTED],
    jitter: policy.jitter ?? 0.2,
    random: policy.random ?? Math.random,
    sleep: policy.sleep
      ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    onRetry: policy.onRetry ?? null,
  };
}

export function computeBackoff(attempt, policy) {
  const normalized = normalizeRetryPolicy(policy);
  const exponential = normalized.initialBackoffMs
    * (normalized.backoffMultiplier ** attempt);
  const capped = Math.min(exponential, normalized.maxBackoffMs);
  const jitterSpan = capped * normalized.jitter;
  const offset = (normalized.random() * 2 - 1) * jitterSpan;
  return Math.max(0, Math.round(capped + offset));
}

export function shouldRetry(error, attempt, policy) {
  const normalized = normalizeRetryPolicy(policy);
  if (!normalized || attempt + 1 >= normalized.maxAttempts) {
    return false;
  }
  const grpcError = GrpcError.fromUnknown(error);
  return isRetryableStatus(grpcError.code, normalized.retryableStatusCodes);
}

class ServerStream {
  constructor(connection, streamId, headers) {
    this.connection = connection;
    this.streamId = streamId;
    this.headers = headers;
    this.headerObject = headersToObject(headers);
    this.requestQueue = new AsyncQueue();
    this.frameParser = new GrpcFrameParser({
      encoding: this.headerObject['grpc-encoding'] ?? 'identity',
      maxMessageBytes: connection.server.maxMessageBytes,
    });
    this.abortController = new AbortController();
    this.responseHeadersSent = false;
    this.finished = false;
    this.resetByClient = false;
    this.responseMetadata = new Metadata();
    this.trailers = new Metadata();
    this.deadlineTimer = null;
    this.deadlineAt = null;
    const timeoutHeader = this.headerObject['grpc-timeout'];
    if (timeoutHeader) {
      try {
        const timeoutMs = parseGrpcTimeout(timeoutHeader);
        this.deadlineAt = Date.now() + timeoutMs;
      } catch {
        this.deadlineAt = null;
      }
    }
  }

  get cancelled() {
    return this.abortController.signal.aborted;
  }

  sendHeaders() {
    if (this.responseHeadersSent || this.finished) {
      return;
    }
    this.responseHeadersSent = true;
    const encoding = negotiateEncoding(
      this.connection.server.encoding,
      this.headerObject['grpc-accept-encoding'],
    );
    this.responseEncoding = encoding;
    const headers = buildResponseHeaders({
      encoding,
      metadata: this.responseMetadata,
    });
    const block = this.connection.hpackEncoder.encode(headers);
    for (const frame of encodeHeadersFrame(this.streamId, block, {})) {
      this.connection.send(frame);
    }
  }

  sendMessage(bytes) {
    if (this.finished || this.resetByClient) {
      return false;
    }
    this.sendHeaders();
    const { frame } = frameGrpcMessage(bytes, {
      encoding: this.responseEncoding ?? 'identity',
    });
    for (const dataFrame of encodeDataFrames(this.streamId, frame, {})) {
      this.connection.send(dataFrame);
    }
    return true;
  }

  finishOk() {
    if (this.finished) {
      return;
    }
    this.finished = true;
    this.clearDeadline();
    const trailers = okTrailers(this.trailers);
    if (!this.responseHeadersSent) {
      this.responseHeadersSent = true;
      const headers = [
        ...buildResponseHeaders({}),
        ...trailers.toHeaders(),
      ];
      const block = this.connection.hpackEncoder.encode(headers);
      const frames = encodeHeadersFrame(this.streamId, block, {
        endStream: true,
      });
      for (const frame of frames) {
        this.connection.send(frame);
      }
      return;
    }
    const block = this.connection.hpackEncoder.encode(trailers.toHeaders());
    const frames = encodeHeadersFrame(this.streamId, block, {
      endStream: true,
    });
    for (const frame of frames) {
      this.connection.send(frame);
    }
  }

  finishError(error) {
    if (this.finished) {
      return;
    }
    this.finished = true;
    this.clearDeadline();
    if (this.resetByClient) {
      return;
    }
    const grpcError = GrpcError.fromUnknown(error);
    const trailers = grpcError.toTrailers();
    for (const [key, value] of this.trailers.entries()) {
      if (!trailers.has(key)) {
        trailers.add(key, value);
      }
    }
    if (!this.responseHeadersSent) {
      this.responseHeadersSent = true;
      const headers = [
        ...buildResponseHeaders({}),
        ...trailers.toHeaders(),
      ];
      const block = this.connection.hpackEncoder.encode(headers);
      const frames = encodeHeadersFrame(this.streamId, block, {
        endStream: true,
      });
      for (const frame of frames) {
        this.connection.send(frame);
      }
      return;
    }
    const block = this.connection.hpackEncoder.encode(trailers.toHeaders());
    const frames = encodeHeadersFrame(this.streamId, block, {
      endStream: true,
    });
    for (const frame of frames) {
      this.connection.send(frame);
    }
  }

  clearDeadline() {
    if (this.deadlineTimer) {
      clearTimeout(this.deadlineTimer);
      this.deadlineTimer = null;
    }
  }

  armDeadline() {
    if (!this.deadlineAt) {
      return;
    }
    const remaining = this.deadlineAt - Date.now();
    this.deadlineTimer = setTimeout(() => {
      this.abortController.abort(
        GrpcError.deadlineExceeded('deadline exceeded on the server'),
      );
      this.requestQueue.error(
        GrpcError.deadlineExceeded('deadline exceeded on the server'),
      );
      this.finishError(
        GrpcError.deadlineExceeded('deadline exceeded on the server'),
      );
    }, Math.max(0, remaining));
    if (this.deadlineTimer.unref) {
      this.deadlineTimer.unref();
    }
  }
}

class ServerConnection {
  constructor(server, send) {
    this.server = server;
    this.sendRaw = send;
    this.parser = new FrameParser({ expectPreface: true });
    this.assembler = new HeaderBlockAssembler();
    this.hpackDecoder = new HpackDecoder();
    this.hpackEncoder = new HpackEncoder();
    this.streams = new Map();
    this.settings = {};
    this.closed = false;
    this.sentSettings = false;
  }

  send(bytes) {
    if (!this.closed) {
      this.sendRaw(bytes);
    }
  }

  receive(chunk) {
    let frames;
    try {
      frames = this.parser.push(chunk);
    } catch (error) {
      this.send(encodeGoaway(0, ERROR_CODES.PROTOCOL_ERROR, error.message));
      this.close();
      return;
    }
    for (const rawFrame of frames) {
      let frame;
      try {
        frame = this.assembler.push(rawFrame);
      } catch (error) {
        this.send(encodeGoaway(0, ERROR_CODES.PROTOCOL_ERROR, error.message));
        continue;
      }
      if (!frame) {
        continue;
      }
      this.handleFrame(frame);
    }
  }

  handleFrame(frame) {
    if (frame.type === FRAME_SETTINGS) {
      if ((frame.flags & FLAG_ACK) !== 0) {
        return;
      }
      try {
        this.settings = decodeSettings(frame.payload);
      } catch (error) {
        this.send(encodeGoaway(0, ERROR_CODES.PROTOCOL_ERROR, error.message));
        return;
      }
      const tableSize = this.settings[SETTINGS.HEADER_TABLE_SIZE];
      if (tableSize !== undefined) {
        this.hpackEncoder.setMaxTableSize(tableSize);
      }
      if (!this.sentSettings) {
        this.sentSettings = true;
        this.send(encodeSettings({
          [SETTINGS.MAX_CONCURRENT_STREAMS]: this.server.maxConcurrentStreams,
          [SETTINGS.INITIAL_WINDOW_SIZE]: 1048576,
        }));
      }
      this.send(encodeSettingsAck());
      return;
    }
    if (frame.type === FRAME_PING) {
      if ((frame.flags & FLAG_ACK) === 0 && frame.payload.length === 8) {
        this.send(encodePing(frame.payload, true));
      }
      return;
    }
    if (frame.type === FRAME_WINDOW_UPDATE) {
      try {
        decodeWindowUpdate(frame.payload);
      } catch {
        this.send(encodeGoaway(0, ERROR_CODES.FLOW_CONTROL_ERROR, ''));
      }
      return;
    }
    if (frame.type === FRAME_GOAWAY) {
      this.close();
      return;
    }
    if (frame.type === FRAME_RST_STREAM) {
      const stream = this.streams.get(frame.streamId);
      if (stream) {
        stream.resetByClient = true;
        stream.abortController.abort(GrpcError.cancelled());
        stream.requestQueue.error(GrpcError.cancelled());
        stream.clearDeadline();
        this.streams.delete(frame.streamId);
      }
      return;
    }
    if (frame.type === FRAME_HEADERS) {
      this.handleHeaders(frame);
      return;
    }
    if (frame.type === FRAME_DATA) {
      const stream = this.streams.get(frame.streamId);
      if (!stream) {
        this.send(encodeRstStream(frame.streamId, ERROR_CODES.STREAM_CLOSED));
        return;
      }
      const { data, endStream } = decodeDataPayload(frame);
      try {
        for (const message of stream.frameParser.push(data)) {
          stream.requestQueue.push(message);
        }
        if (endStream) {
          stream.frameParser.finish();
          stream.requestQueue.close();
        }
      } catch (error) {
        stream.requestQueue.error(GrpcError.fromUnknown(error));
        stream.finishError(error);
      }
    }
  }

  handleHeaders(frame) {
    const { headerBlock, endStream } = decodeHeadersPayload(frame);
    let headers;
    try {
      headers = this.hpackDecoder.decode(headerBlock);
    } catch (error) {
      this.send(encodeGoaway(0, ERROR_CODES.COMPRESSION_ERROR, error.message));
      return;
    }
    const existing = this.streams.get(frame.streamId);
    if (existing) {
      if (endStream) {
        existing.requestQueue.close();
      }
      return;
    }
    const stream = new ServerStream(this, frame.streamId, headers);
    this.streams.set(frame.streamId, stream);
    if (endStream) {
      stream.requestQueue.close();
    }
    stream.armDeadline();
    this.server.dispatch(stream).catch((error) => {
      stream.finishError(error);
    }).finally(() => {
      this.streams.delete(frame.streamId);
    });
  }

  close() {
    this.closed = true;
    for (const stream of this.streams.values()) {
      stream.abortController.abort(GrpcError.unavailable('connection closed'));
      stream.requestQueue.error(GrpcError.unavailable('connection closed'));
      stream.clearDeadline();
    }
    this.streams.clear();
  }
}

export class GrpcServer {
  constructor(options = {}) {
    this.services = new Map();
    this.interceptors = [];
    this.encoding = options.encoding ?? 'identity';
    this.maxMessageBytes = options.maxMessageBytes ?? 4194304;
    this.maxConcurrentStreams = options.maxConcurrentStreams ?? 100;
    this.pool = new DescriptorPool();
  }

  registerService(serviceDesc, implementation) {
    this.services.set(serviceDesc.fullName, {
      desc: serviceDesc,
      implementation,
    });
    this.pool.addService(serviceDesc);
    return this;
  }

  addInterceptor(interceptor) {
    this.interceptors.push(interceptor);
    return this;
  }

  listServices() {
    return [...this.services.keys()];
  }

  createTransport() {
    const toClient = new AsyncQueue();
    const connection = new ServerConnection(this, (bytes) => {
      toClient.push(bytes);
    });
    const transport = {
      incoming: toClient,
      send: (bytes) => {
        queueMicrotask(() => connection.receive(bytes));
      },
      close: () => {
        connection.close();
        toClient.close();
      },
    };
    return transport;
  }

  async dispatch(stream) {
    const headerObject = stream.headerObject;
    const path = headerObject[':path'] ?? '';
    const parsed = parseServicePath(path);
    if (headerObject[':method'] !== 'POST') {
      throw new GrpcError(STATUS.UNIMPLEMENTED, 'gRPC requires POST');
    }
    if (!validateContentType(headerObject['content-type'])) {
      throw new GrpcError(
        STATUS.UNIMPLEMENTED,
        `bad content-type ${headerObject['content-type']}`,
      );
    }
    if (!parsed) {
      throw new GrpcError(STATUS.UNIMPLEMENTED, `bad gRPC path ${path}`);
    }
    const registered = this.services.get(parsed.fullService);
    if (!registered) {
      throw new GrpcError(
        STATUS.UNIMPLEMENTED,
        `unknown service ${parsed.fullService}`,
      );
    }
    const method = registered.desc.methodsByName.get(parsed.method);
    if (!method) {
      throw new GrpcError(
        STATUS.UNIMPLEMENTED,
        `unknown method ${parsed.fullService}/${parsed.method}`,
      );
    }
    const handler = registered.implementation[method.name]
      ?? registered.implementation[camelCase(method.name)];
    if (typeof handler !== 'function') {
      throw new GrpcError(
        STATUS.UNIMPLEMENTED,
        `method ${method.name} is not implemented`,
      );
    }
    const metadata = Metadata.fromHeaders(stream.headers);
    for (const reserved of [
      'content-type', 'te', 'user-agent', 'grpc-encoding',
      'grpc-accept-encoding', 'grpc-timeout',
    ]) {
      metadata.remove(reserved);
    }
    const context = {
      metadata,
      path,
      service: registered.desc,
      method,
      deadlineAt: stream.deadlineAt,
      signal: stream.abortController.signal,
      get cancelled() {
        return stream.cancelled;
      },
      timeRemainingMs: () => (stream.deadlineAt
        ? Math.max(0, stream.deadlineAt - Date.now())
        : Infinity),
      sendMetadata: (extra) => {
        for (const [key, value] of extra.entries()) {
          stream.responseMetadata.add(key, value);
        }
      },
      setTrailer: (key, value) => {
        stream.trailers.add(key, value);
      },
      trailers: stream.trailers,
    };

    const decodedRequests = async function* decoded() {
      for await (const bytes of stream.requestQueue) {
        yield method.input
          ? decodeMessage(method.input, bytes)
          : bytes;
      }
    };

    const invokeHandler = async (input) => handler.call(
      registered.implementation,
      input,
      context,
    );

    const runInterceptors = async (input) => {
      let index = -1;
      const next = async (nextInput) => {
        index += 1;
        if (index < this.interceptors.length) {
          const interceptor = this.interceptors[index];
          return interceptor(
            {
              service: registered.desc,
              method,
              context,
              request: nextInput,
            },
            (replacement) => next(replacement ?? nextInput),
          );
        }
        return invokeHandler(nextInput);
      };
      return next(input);
    };

    try {
      let result;
      if (method.clientStreaming) {
        result = await runInterceptors(decodedRequests());
      } else {
        const iterator = decodedRequests();
        const first = await iterator.next();
        if (first.done) {
          throw new GrpcError(
            STATUS.INVALID_ARGUMENT,
            'missing request message',
          );
        }
        result = await runInterceptors(first.value);
      }
      if (method.serverStreaming) {
        const responses = isAsyncIterable(result) || isIterable(result)
          ? result
          : [result];
        for await (const response of iterateSource(responses)) {
          if (stream.finished || stream.resetByClient) {
            break;
          }
          const bytes = method.output
            ? encodeMessage(method.output, response ?? {})
            : response;
          stream.sendMessage(bytes);
        }
      } else {
        const response = isAsyncIterable(result)
          ? await firstOf(result)
          : result;
        const bytes = method.output
          ? encodeMessage(method.output, response ?? {})
          : response;
        stream.sendMessage(bytes);
      }
      stream.finishOk();
    } catch (error) {
      if (!stream.resetByClient) {
        stream.finishError(error);
      }
    }
  }
}

async function firstOf(asyncIterable) {
  for await (const item of asyncIterable) {
    return item;
  }
  return undefined;
}

export class StreamingCall {
  constructor(call) {
    this.call = call;
    this.metadata = call.metadata;
    this.trailers = call.trailers;
    this.status = call.status;
  }

  cancel() {
    this.call.cancel();
  }

  [Symbol.asyncIterator]() {
    return this.call.responses[Symbol.asyncIterator]();
  }
}

class ClientStream {
  constructor(channel, streamId, method, options) {
    this.channel = channel;
    this.streamId = streamId;
    this.method = method;
    this.options = options;
    this.responses = new AsyncQueue();
    this.frameParser = new GrpcFrameParser({
      maxMessageBytes: channel.maxMessageBytes,
    });
    this.responseHeadersSeen = false;
    this.finished = false;
    this.metadata = new Promise((resolve, reject) => {
      this.resolveMetadata = resolve;
      this.rejectMetadata = reject;
    });
    this.trailers = new Promise((resolve) => {
      this.resolveTrailers = resolve;
    });
    this.status = new Promise((resolve, reject) => {
      this.resolveStatus = resolve;
      this.rejectStatus = reject;
    });
    this.metadata.catch(() => {});
    this.status.catch(() => {});
    this.deadlineTimer = null;
    this.abortListener = null;
  }

  finishOk(trailers) {
    if (this.finished) {
      return;
    }
    this.finished = true;
    this.cleanup();
    if (!this.responseHeadersSeen) {
      this.responseHeadersSeen = true;
      this.resolveMetadata(new Metadata());
    }
    try {
      this.frameParser.finish();
    } catch (error) {
      this.finishError(GrpcError.fromUnknown(error), trailers);
      return;
    }
    this.resolveTrailers(trailers);
    this.resolveStatus({ code: STATUS.OK, trailers });
    this.responses.close();
    this.channel.streams.delete(this.streamId);
  }

  finishError(error, trailers = null) {
    if (this.finished) {
      return;
    }
    this.finished = true;
    this.cleanup();
    const grpcError = GrpcError.fromUnknown(error);
    const finalTrailers = trailers ?? grpcError.toTrailers();
    if (!this.responseHeadersSeen) {
      this.responseHeadersSeen = true;
      this.rejectMetadata(grpcError);
    }
    this.resolveTrailers(finalTrailers);
    this.rejectStatus(grpcError);
    this.responses.error(grpcError);
    this.channel.streams.delete(this.streamId);
  }

  cleanup() {
    if (this.deadlineTimer) {
      clearTimeout(this.deadlineTimer);
      this.deadlineTimer = null;
    }
    if (this.abortListener && this.options.signal) {
      this.options.signal.removeEventListener('abort', this.abortListener);
    }
  }

  cancel(error = GrpcError.cancelled()) {
    if (this.finished) {
      return;
    }
    try {
      this.channel.transport.send(
        encodeRstStream(this.streamId, ERROR_CODES.CANCEL),
      );
    } catch {
      // Transport already gone; local cancellation still applies.
    }
    this.finishError(error);
  }
}

export class Channel {
  constructor(transport, options = {}) {
    this.transport = transport;
    this.authority = options.authority ?? 'localhost';
    this.encoding = options.encoding ?? 'identity';
    this.acceptEncodings = options.acceptEncodings
      ?? ['identity', 'gzip', 'deflate'];
    this.maxMessageBytes = options.maxMessageBytes ?? 4194304;
    this.defaultDeadlineMs = options.deadlineMs ?? null;
    this.defaultRetry = options.retry ?? null;
    this.interceptors = [...(options.interceptors ?? [])];
    this.streams = new Map();
    this.nextStreamIdValue = 0;
    this.hpackEncoder = new HpackEncoder();
    this.hpackDecoder = new HpackDecoder();
    this.parser = new FrameParser();
    this.assembler = new HeaderBlockAssembler();
    this.closed = false;
    this.healthState = 'READY';
    this.goawayLastStreamId = null;
    this.transport.send(concatBytes([
      encodeUtf8(CONNECTION_PREFACE),
      encodeSettings({
        [SETTINGS.HEADER_TABLE_SIZE]: 4096,
        [SETTINGS.ENABLE_PUSH]: 0,
        [SETTINGS.INITIAL_WINDOW_SIZE]: 1048576,
      }),
    ]));
    this.pumpPromise = this.pump();
    this.pumpPromise.catch(() => {});
  }

  addInterceptor(interceptor) {
    this.interceptors.push(interceptor);
    return this;
  }

  setHealthState(state) {
    this.healthState = state;
    return this;
  }

  isHealthy() {
    return !this.closed && this.healthState === 'READY';
  }

  async pump() {
    try {
      for await (const chunk of this.transport.incoming) {
        const frames = this.parser.push(chunk);
        for (const rawFrame of frames) {
          const frame = this.assembler.push(rawFrame);
          if (frame) {
            this.handleFrame(frame);
          }
        }
      }
      if (!this.closed) {
        this.failAll(GrpcError.unavailable('transport closed'));
      }
    } catch (error) {
      if (!this.closed) {
        this.failAll(GrpcError.unavailable(
          `transport failed: ${error.message}`,
        ));
      }
    }
  }

  failAll(error) {
    for (const stream of [...this.streams.values()]) {
      stream.finishError(error);
    }
  }

  handleFrame(frame) {
    if (frame.type === FRAME_SETTINGS) {
      if ((frame.flags & FLAG_ACK) === 0) {
        try {
          const settings = decodeSettings(frame.payload);
          const tableSize = settings[SETTINGS.HEADER_TABLE_SIZE];
          if (tableSize !== undefined) {
            this.hpackEncoder.setMaxTableSize(tableSize);
          }
        } catch {
          // A malformed SETTINGS frame is fatal in real HTTP/2; the
          // lite transport simply refuses to apply it.
        }
        this.transport.send(encodeSettingsAck());
      }
      return;
    }
    if (frame.type === FRAME_PING) {
      if ((frame.flags & FLAG_ACK) === 0 && frame.payload.length === 8) {
        this.transport.send(encodePing(frame.payload, true));
      }
      return;
    }
    if (frame.type === FRAME_GOAWAY) {
      const goaway = decodeGoaway(frame.payload);
      this.goawayLastStreamId = goaway.lastStreamId;
      for (const stream of [...this.streams.values()]) {
        if (stream.streamId > goaway.lastStreamId) {
          stream.finishError(GrpcError.unavailable(
            'server sent GOAWAY before processing the call',
          ));
        }
      }
      return;
    }
    if (frame.type === FRAME_WINDOW_UPDATE) {
      return;
    }
    const stream = this.streams.get(frame.streamId);
    if (!stream) {
      return;
    }
    if (frame.type === FRAME_RST_STREAM) {
      const { errorCode } = decodeRstStream(frame.payload);
      const code = errorCode === ERROR_CODES.CANCEL
        ? STATUS.CANCELLED
        : STATUS.UNAVAILABLE;
      stream.finishError(new GrpcError(
        code,
        `stream reset by peer (HTTP/2 error ${errorCode})`,
      ));
      return;
    }
    if (frame.type === FRAME_HEADERS) {
      const { headerBlock, endStream } = decodeHeadersPayload(frame);
      let headers;
      try {
        headers = this.hpackDecoder.decode(headerBlock);
      } catch (error) {
        stream.finishError(new GrpcError(
          STATUS.INTERNAL,
          `HPACK decode failed: ${error.message}`,
        ));
        return;
      }
      const headerObject = headersToObject(headers);
      const metadata = Metadata.fromHeaders(headers);
      const encoding = headerObject['grpc-encoding'];
      if (encoding) {
        stream.frameParser.setEncoding(encoding);
      }
      const hasStatus = metadata.has('grpc-status');
      if (!stream.responseHeadersSeen && !hasStatus) {
        stream.responseHeadersSeen = true;
        stream.resolveMetadata(metadata);
        if (endStream) {
          stream.finishError(new GrpcError(
            STATUS.INTERNAL,
            'response ended without grpc-status trailer',
          ), metadata);
        }
        return;
      }
      const error = trailersToError(metadata);
      if (!stream.responseHeadersSeen) {
        stream.responseHeadersSeen = true;
        if (error) {
          stream.rejectMetadata(error);
        } else {
          stream.resolveMetadata(new Metadata());
        }
      }
      if (error) {
        stream.finishError(error, metadata);
      } else {
        stream.finishOk(metadata);
      }
      return;
    }
    if (frame.type === FRAME_DATA) {
      const { data, endStream } = decodeDataPayload(frame);
      try {
        for (const bytes of stream.frameParser.push(data)) {
          const message = stream.method.output
            ? decodeMessage(stream.method.output, bytes)
            : bytes;
          stream.responses.push(message);
        }
      } catch (error) {
        stream.finishError(GrpcError.fromUnknown(error));
        return;
      }
      if (endStream) {
        stream.finishError(new GrpcError(
          STATUS.INTERNAL,
          'DATA frame ended the stream without trailers',
        ));
      }
    }
  }

  invoke(serviceDesc, method, requestSource, options = {}) {
    const callInfo = {
      service: serviceDesc,
      method,
      path: servicePath(serviceDesc, method.name),
      options,
    };
    let index = -1;
    const next = (source, nextOptions) => {
      index += 1;
      if (index < this.interceptors.length) {
        const interceptor = this.interceptors[index];
        return interceptor(
          { ...callInfo, options: nextOptions ?? options },
          (replacementSource, replacementOptions) => next(
            replacementSource ?? source,
            replacementOptions ?? nextOptions ?? options,
          ),
          source,
        );
      }
      return this.startCall(
        serviceDesc,
        method,
        source,
        nextOptions ?? options,
      );
    };
    return next(requestSource, options);
  }

  startCall(serviceDesc, method, requestSource, options = {}) {
    if (this.closed) {
      throw GrpcError.unavailable('channel is closed');
    }
    this.nextStreamIdValue = nextClientStreamId(this.nextStreamIdValue);
    const streamId = this.nextStreamIdValue;
    const stream = new ClientStream(this, streamId, method, options);
    this.streams.set(streamId, stream);

    const deadlineMs = options.deadlineMs
      ?? (options.deadlineAt
        ? Math.max(0, options.deadlineAt - Date.now())
        : this.defaultDeadlineMs);
    const metadata = options.metadata instanceof Metadata
      ? options.metadata.clone()
      : new Metadata(options.metadata ?? {});
    const headers = buildRequestHeaders({
      path: servicePath(serviceDesc, method.name),
      authority: options.authority ?? this.authority,
      timeoutMs: deadlineMs,
      encoding: options.encoding ?? this.encoding,
      acceptEncodings: this.acceptEncodings,
      metadata,
      userAgent: options.userAgent,
    });
    const block = this.hpackEncoder.encode(headers);
    for (const frame of encodeHeadersFrame(streamId, block, {})) {
      this.transport.send(frame);
    }

    if (deadlineMs !== null && deadlineMs !== undefined) {
      stream.deadlineTimer = setTimeout(() => {
        stream.cancel(GrpcError.deadlineExceeded(
          `deadline of ${deadlineMs}ms exceeded`,
        ));
      }, Math.max(0, deadlineMs));
      if (stream.deadlineTimer.unref) {
        stream.deadlineTimer.unref();
      }
    }
    if (options.signal) {
      if (options.signal.aborted) {
        queueMicrotask(() => stream.cancel());
      } else {
        stream.abortListener = () => stream.cancel();
        options.signal.addEventListener('abort', stream.abortListener, {
          once: true,
        });
      }
    }

    const writeRequests = async () => {
      try {
        for await (const request of iterateSource(requestSource)) {
          if (stream.finished) {
            return;
          }
          const bytes = method.input
            ? encodeMessage(method.input, request ?? {})
            : request;
          const { frame } = frameGrpcMessage(bytes, {
            encoding: options.encoding ?? this.encoding,
          });
          for (const dataFrame of encodeDataFrames(streamId, frame, {})) {
            this.transport.send(dataFrame);
          }
        }
        if (!stream.finished) {
          for (const dataFrame of encodeDataFrames(
            streamId,
            new Uint8Array(0),
            { endStream: true },
          )) {
            this.transport.send(dataFrame);
          }
        }
      } catch (error) {
        if (!stream.finished) {
          stream.cancel(GrpcError.fromUnknown(error));
        }
      }
    };
    writeRequests();

    return {
      responses: stream.responses,
      metadata: stream.metadata,
      trailers: stream.trailers,
      status: stream.status,
      cancel: () => stream.cancel(),
      streamId,
    };
  }

  close() {
    if (this.closed) {
      return;
    }
    this.closed = true;
    try {
      this.transport.send(encodeGoaway(
        this.nextStreamIdValue,
        ERROR_CODES.NO_ERROR,
        'client closing',
      ));
    } catch {
      // Closing anyway.
    }
    this.failAll(GrpcError.cancelled('channel closed'));
    if (this.transport.close) {
      this.transport.close();
    }
  }
}

export class LoadBalancedChannel {
  constructor(channels, options = {}) {
    if (!channels || channels.length === 0) {
      throw new GrpcError(
        STATUS.INVALID_ARGUMENT,
        'load balancer needs at least one channel',
      );
    }
    this.channels = channels;
    this.cursor = options.startIndex ?? 0;
    this.policy = options.policy ?? 'round_robin';
    this.pickCount = 0;
  }

  addChannel(channel) {
    this.channels.push(channel);
    return this;
  }

  removeChannel(channel) {
    this.channels = this.channels.filter((entry) => entry !== channel);
    return this;
  }

  pick() {
    const healthy = this.channels.filter((channel) => channel.isHealthy());
    const candidates = healthy.length > 0 ? healthy : this.channels;
    if (this.policy === 'pick_first') {
      this.pickCount += 1;
      return candidates[0];
    }
    const chosen = candidates[this.cursor % candidates.length];
    this.cursor += 1;
    this.pickCount += 1;
    return chosen;
  }

  invoke(serviceDesc, method, requestSource, options = {}) {
    const channel = this.pick();
    return channel.invoke(serviceDesc, method, requestSource, options);
  }

  close() {
    for (const channel of this.channels) {
      channel.close();
    }
  }
}

export function roundRobin(channels) {
  return new LoadBalancedChannel(channels, { policy: 'round_robin' });
}

export function pickFirst(channels) {
  return new LoadBalancedChannel(channels, { policy: 'pick_first' });
}

async function collectUnary(call) {
  let response;
  let seen = false;
  for await (const message of call.responses) {
    if (!seen) {
      response = message;
      seen = true;
    }
  }
  await call.status;
  if (!seen) {
    throw new GrpcError(STATUS.INTERNAL, 'unary call returned no message');
  }
  return response;
}

async function withRetry(operation, policy) {
  const normalized = normalizeRetryPolicy(policy);
  if (!normalized) {
    return operation(0);
  }
  let attempt = 0;
  for (;;) {
    try {
      return await operation(attempt);
    } catch (error) {
      if (!shouldRetry(error, attempt, normalized)) {
        throw error;
      }
      const backoff = computeBackoff(attempt, normalized);
      if (normalized.onRetry) {
        normalized.onRetry(error, attempt, backoff);
      }
      await normalized.sleep(backoff);
      attempt += 1;
    }
  }
}

export function createClient(serviceDesc, channel, options = {}) {
  const client = { $service: serviceDesc, $channel: channel };
  for (const method of serviceDesc.methods) {
    const kind = methodKind(method);
    const invokeOnce = (requestSource, callOptions) => channel.invoke(
      serviceDesc,
      method,
      requestSource,
      { ...options, ...callOptions },
    );
    let fn;
    if (kind === 'unary' || kind === 'clientStreaming') {
      fn = async (request, callOptions = {}) => {
        const retry = callOptions.retry ?? options.retry
          ?? channel.defaultRetry ?? null;
        return withRetry(async () => {
          const call = invokeOnce(request, callOptions);
          try {
            const response = await collectUnary(call);
            if (callOptions.onMetadata) {
              callOptions.onMetadata(await call.metadata);
            }
            if (callOptions.onTrailers) {
              callOptions.onTrailers(await call.trailers);
            }
            return response;
          } catch (error) {
            if (callOptions.onTrailers) {
              callOptions.onTrailers(await call.trailers);
            }
            throw error;
          }
        }, retry);
      };
    } else {
      fn = (request, callOptions = {}) => {
        const call = invokeOnce(request, callOptions);
        return new StreamingCall(call);
      };
    }
    client[camelCase(method.name)] = fn;
    client[method.name] = fn;
  }
  return client;
}

export function metadataInterceptor(extra) {
  return (call, next, source) => {
    const metadata = call.options.metadata instanceof Metadata
      ? call.options.metadata.clone()
      : new Metadata(call.options.metadata ?? {});
    const additions = typeof extra === 'function' ? extra(call) : extra;
    for (const [key, value] of Object.entries(additions ?? {})) {
      metadata.set(key, value);
    }
    return next(source, { ...call.options, metadata });
  };
}

export function authInterceptor(tokenProvider) {
  return (call, next, source) => {
    const token = typeof tokenProvider === 'function'
      ? tokenProvider(call)
      : tokenProvider;
    const metadata = call.options.metadata instanceof Metadata
      ? call.options.metadata.clone()
      : new Metadata(call.options.metadata ?? {});
    metadata.set('authorization', `Bearer ${token}`);
    return next(source, { ...call.options, metadata });
  };
}

export function loggingInterceptor(log = console.log) {
  return (call, next, source) => {
    const started = Date.now();
    const result = next(source, call.options);
    if (result && result.status) {
      result.status.then(
        () => log(
          `${call.path} OK ${Date.now() - started}ms`,
        ),
        (error) => log(
          `${call.path} ${error.statusName ?? 'ERROR'} `
          + `${Date.now() - started}ms`,
        ),
      );
    }
    return result;
  };
}

export function serverAuthInterceptor(verify) {
  return async (call, next) => {
    const authorization = call.context.metadata.getOne('authorization');
    const ok = await verify(authorization, call);
    if (!ok) {
      throw new GrpcError(
        STATUS.UNAUTHENTICATED,
        'missing or invalid authorization metadata',
      );
    }
    return next(call.request);
  };
}

export const HealthStatus = defineEnum('ServingStatus', {
  UNKNOWN: 0,
  SERVING: 1,
  NOT_SERVING: 2,
  SERVICE_UNKNOWN: 3,
}, { fullName: 'grpc.health.v1.HealthCheckResponse.ServingStatus' });

export const HealthCheckRequest = defineMessage('HealthCheckRequest', [
  { name: 'service', number: 1, type: 'string' },
], { fullName: 'grpc.health.v1.HealthCheckRequest' });

export const HealthCheckResponse = defineMessage('HealthCheckResponse', [
  {
    name: 'status',
    number: 1,
    type: 'enum',
    enum: HealthStatus,
    typeName: 'grpc.health.v1.HealthCheckResponse.ServingStatus',
  },
], { fullName: 'grpc.health.v1.HealthCheckResponse' });

export const HealthService = defineService('Health', [
  {
    name: 'Check',
    input: HealthCheckRequest,
    output: HealthCheckResponse,
  },
  {
    name: 'Watch',
    input: HealthCheckRequest,
    output: HealthCheckResponse,
    serverStreaming: true,
  },
], { fullName: 'grpc.health.v1.Health', package: 'grpc.health.v1' });

export class HealthChecker {
  constructor() {
    this.statuses = new Map();
    this.watchers = new Map();
  }

  setStatus(service, status) {
    const previous = this.statuses.get(service);
    this.statuses.set(service, status);
    if (previous !== status) {
      const watchers = this.watchers.get(service) ?? new Set();
      for (const notify of [...watchers]) {
        notify(status);
      }
    }
    return this;
  }

  getStatus(service) {
    if (this.statuses.has(service)) {
      return this.statuses.get(service);
    }
    if (service === '' && this.statuses.has('')) {
      return this.statuses.get('');
    }
    return HealthStatus.values.SERVICE_UNKNOWN;
  }

  async check(request) {
    const status = this.getStatus(request.service ?? '');
    if (status === HealthStatus.values.SERVICE_UNKNOWN
      && request.service) {
      throw new GrpcError(
        STATUS.NOT_FOUND,
        `unknown service ${request.service}`,
      );
    }
    return { status };
  }

  async *watch(request, context) {
    const service = request.service ?? '';
    yield { status: this.getStatus(service) };
    const queue = new AsyncQueue();
    const notify = (status) => queue.push(status);
    if (!this.watchers.has(service)) {
      this.watchers.set(service, new Set());
    }
    this.watchers.get(service).add(notify);
    const onAbort = () => queue.close();
    if (context?.signal) {
      context.signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      for await (const status of queue) {
        yield { status };
      }
    } finally {
      this.watchers.get(service)?.delete(notify);
      if (context?.signal) {
        context.signal.removeEventListener('abort', onAbort);
      }
    }
  }

  registerOn(server) {
    this.setStatus('', HealthStatus.values.SERVING);
    for (const serviceName of server.listServices()) {
      if (!this.statuses.has(serviceName)) {
        this.setStatus(serviceName, HealthStatus.values.SERVING);
      }
    }
    server.registerService(HealthService, {
      Check: (request) => this.check(request),
      Watch: (request, context) => this.watch(request, context),
    });
    return this;
  }
}

export async function checkHealth(channel, service = '', options = {}) {
  const client = createClient(HealthService, channel);
  const response = await client.check({ service }, options);
  return response.status;
}

const ReflectionServiceResponse = defineMessage('ServiceResponse', [
  { name: 'name', number: 1, type: 'string' },
], {
  fullName: 'grpc.reflection.v1.ServerReflectionResponse.ListServiceResponse.ServiceResponse',
});

const ListServiceResponse = defineMessage('ListServiceResponse', [
  {
    name: 'service',
    number: 1,
    type: 'message',
    label: 'repeated',
    message: ReflectionServiceResponse,
  },
], {
  fullName: 'grpc.reflection.v1.ServerReflectionResponse.ListServiceResponse',
});

const FileDescriptorResponse = defineMessage('FileDescriptorResponse', [
  {
    name: 'file_descriptor_proto',
    number: 1,
    type: 'bytes',
    label: 'repeated',
  },
], {
  fullName: 'grpc.reflection.v1.ServerReflectionResponse.FileDescriptorResponse',
});

const ErrorResponse = defineMessage('ErrorResponse', [
  { name: 'error_code', number: 1, type: 'int32' },
  { name: 'error_message', number: 2, type: 'string' },
], {
  fullName: 'grpc.reflection.v1.ServerReflectionResponse.ErrorResponse',
});

export const ServerReflectionRequest = defineMessage(
  'ServerReflectionRequest',
  [
    { name: 'host', number: 1, type: 'string' },
    {
      name: 'file_by_filename',
      number: 3,
      type: 'string',
      oneof: 'message_request',
    },
    {
      name: 'file_containing_symbol',
      number: 4,
      type: 'string',
      oneof: 'message_request',
    },
    {
      name: 'list_services',
      number: 7,
      type: 'string',
      oneof: 'message_request',
    },
  ],
  { fullName: 'grpc.reflection.v1.ServerReflectionRequest' },
);

export const ServerReflectionResponse = defineMessage(
  'ServerReflectionResponse',
  [
    { name: 'valid_host', number: 1, type: 'string' },
    {
      name: 'original_request',
      number: 2,
      type: 'message',
      message: ServerReflectionRequest,
    },
    {
      name: 'file_descriptor_response',
      number: 4,
      type: 'message',
      message: FileDescriptorResponse,
      oneof: 'message_response',
    },
    {
      name: 'list_services_response',
      number: 6,
      type: 'message',
      message: ListServiceResponse,
      oneof: 'message_response',
    },
    {
      name: 'error_response',
      number: 7,
      type: 'message',
      message: ErrorResponse,
      oneof: 'message_response',
    },
  ],
  { fullName: 'grpc.reflection.v1.ServerReflectionResponse' },
);

export const ReflectionService = defineService('ServerReflection', [
  {
    name: 'ServerReflectionInfo',
    input: ServerReflectionRequest,
    output: ServerReflectionResponse,
    clientStreaming: true,
    serverStreaming: true,
  },
], {
  fullName: 'grpc.reflection.v1.ServerReflection',
  package: 'grpc.reflection.v1',
});

export class ReflectionLite {
  constructor(server) {
    this.server = server;
  }

  listServices() {
    return this.server.listServices();
  }

  describeSymbol(name) {
    const pool = this.server.pool;
    const symbol = pool.findSymbol(name)
      ?? this.server.services.get(name)?.desc
      ?? null;
    if (!symbol) {
      const registered = [...this.server.services.values()]
        .find((entry) => entry.desc.name === name);
      return registered ? describeSymbol(registered.desc) : null;
    }
    return describeSymbol(symbol);
  }

  fileDescriptorBytes(symbolName) {
    const described = this.describeSymbol(symbolName);
    if (!described) {
      return null;
    }
    return encodeUtf8(JSON.stringify(described));
  }

  async *serverReflectionInfo(requests) {
    for await (const request of requests) {
      const response = {
        valid_host: request.host ?? '',
        original_request: request,
      };
      if (request.list_services !== undefined) {
        response.list_services_response = {
          service: this.listServices().map((name) => ({ name })),
        };
      } else if (request.file_containing_symbol !== undefined) {
        const bytes = this.fileDescriptorBytes(
          request.file_containing_symbol,
        );
        if (bytes) {
          response.file_descriptor_response = {
            file_descriptor_proto: [bytes],
          };
        } else {
          response.error_response = {
            error_code: STATUS.NOT_FOUND,
            error_message:
              `symbol not found: ${request.file_containing_symbol}`,
          };
        }
      } else if (request.file_by_filename !== undefined) {
        response.error_response = {
          error_code: STATUS.NOT_FOUND,
          error_message:
            'file descriptors by filename are not stored in lite mode',
        };
      } else {
        response.error_response = {
          error_code: STATUS.INVALID_ARGUMENT,
          error_message: 'empty reflection request',
        };
      }
      yield response;
    }
  }

  registerOn(server) {
    server.registerService(ReflectionService, {
      ServerReflectionInfo: (requests) => this.serverReflectionInfo(requests),
    });
    return this;
  }
}

export function createInMemoryChannel(server, options = {}) {
  return new Channel(server.createTransport(), options);
}

export {
  percentDecodeMessage,
  percentEncodeMessage,
};
