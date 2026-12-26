import { HTTP2_ERROR_CODES, Http2Error, HpackError } from './errors.mjs';
import { HpackDecoder, HpackEncoder, validateHeaderList } from './hpack.mjs';
import {
  FRAME_TYPE,
  HTTP2_PREFACE,
} from './http2-constants.mjs';
import {
  FrameDecoder,
  buildDataFrame,
  buildGoawayFrame,
  buildPingFrame,
  buildPriorityFrame,
  buildRstStreamFrame,
  buildSettingsFrame,
  buildWindowUpdateFrame,
  splitHeaderBlock,
} from './http2-frame.mjs';
import { FlowController } from './http2-flow.mjs';
import { PriorityTree } from './http2-priority.mjs';
import { SettingsManager } from './http2-settings.mjs';
import { StreamManager } from './http2-stream.mjs';

export class HeaderBlockAssembler {
  constructor() {
    this.pending = null;
  }

  get inProgress() {
    return this.pending !== null;
  }

  get pendingStreamId() {
    return this.pending?.streamId ?? null;
  }

  start(frame) {
    if (this.pending) {
      throw Http2Error.protocol(
        `new header block on stream ${frame.streamId} while CONTINUATION expected for ${this.pending.streamId}`,
        frame.streamId,
      );
    }
    if (frame.endHeaders) {
      return {
        complete: true,
        streamId: frame.streamId,
        kind: frame.type === FRAME_TYPE.PUSH_PROMISE ? 'push-promise' : 'headers',
        promisedStreamId: frame.promisedStreamId ?? null,
        endStream: Boolean(frame.endStream),
        block: frame.headerBlockFragment,
      };
    }
    this.pending = {
      streamId: frame.streamId,
      kind: frame.type === FRAME_TYPE.PUSH_PROMISE ? 'push-promise' : 'headers',
      promisedStreamId: frame.promisedStreamId ?? null,
      endStream: Boolean(frame.endStream),
      fragments: [frame.headerBlockFragment],
    };
    return { complete: false, streamId: frame.streamId };
  }

  continue(frame) {
    if (!this.pending) {
      throw Http2Error.protocol(
        `CONTINUATION on stream ${frame.streamId} without a preceding HEADERS/PUSH_PROMISE`,
        frame.streamId,
      );
    }
    if (frame.streamId !== this.pending.streamId) {
      throw Http2Error.protocol(
        `CONTINUATION on stream ${frame.streamId}, expected ${this.pending.streamId}`,
        frame.streamId,
      );
    }
    this.pending.fragments.push(frame.headerBlockFragment);
    if (!frame.endHeaders) {
      return { complete: false, streamId: frame.streamId };
    }
    const pending = this.pending;
    this.pending = null;
    return {
      complete: true,
      streamId: pending.streamId,
      kind: pending.kind,
      promisedStreamId: pending.promisedStreamId,
      endStream: pending.endStream,
      block: Buffer.concat(pending.fragments),
    };
  }

  assertNoInterleaving(frame) {
    if (this.pending && frame.type !== FRAME_TYPE.CONTINUATION) {
      throw Http2Error.protocol(
        `frame type ${frame.typeName} interleaved inside header block for stream ${this.pending.streamId}`,
        frame.streamId,
      );
    }
  }

  reset() {
    this.pending = null;
  }
}

export class Http2Connection {
  constructor(role = 'client', options = {}) {
    if (role !== 'client' && role !== 'server') {
      throw Http2Error.protocol(`role must be client or server, got ${role}`);
    }
    this.role = role;
    this.settings = new SettingsManager(options.localSettings ?? {});
    this.streams = new StreamManager(role, options);
    this.flow = new FlowController(options.flow ?? {});
    this.priorities = new PriorityTree();
    this.encoder = new HpackEncoder(options.hpack ?? {});
    this.decoder = new HpackDecoder(options.hpack ?? {});
    this.frameDecoder = new FrameDecoder({
      maxFrameSize: this.settings.localMaxFrameSize,
      enforceMaxFrameSize: true,
    });
    this.assembler = new HeaderBlockAssembler();
    this.prefaceReceived = role === 'client';
    this.prefaceBuffer = Buffer.alloc(0);
    this.remoteSettingsReceived = false;
    this.goawayReceived = null;
    this.goawaySent = null;
    this.lastProcessedStreamId = 0;
  }

  clientPreface(settingsObject = null) {
    if (this.role !== 'client') {
      throw Http2Error.protocol('only a client sends the HTTP/2 connection preface');
    }
    const payload = this.settings.buildLocalFramePayload(settingsObject);
    return Buffer.concat([HTTP2_PREFACE, buildSettingsFrame(payload)]);
  }

  serverInitialSettings(settingsObject = null) {
    const payload = this.settings.buildLocalFramePayload(settingsObject);
    return buildSettingsFrame(payload);
  }

  receiveBytes(chunk) {
    let buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const outbound = [];
    const events = [];
    if (!this.prefaceReceived) {
      this.prefaceBuffer = Buffer.concat([this.prefaceBuffer, buffer]);
      const prefixLength = Math.min(this.prefaceBuffer.length, HTTP2_PREFACE.length);
      const prefix = this.prefaceBuffer.subarray(0, prefixLength);
      if (!prefix.equals(HTTP2_PREFACE.subarray(0, prefixLength))) {
        throw Http2Error.protocol('invalid HTTP/2 client connection preface');
      }
      if (this.prefaceBuffer.length < HTTP2_PREFACE.length) {
        return { outbound, events, needMore: true };
      }
      const received = this.prefaceBuffer.subarray(0, HTTP2_PREFACE.length);
      if (!received.equals(HTTP2_PREFACE)) {
        throw Http2Error.protocol('invalid HTTP/2 client connection preface');
      }
      this.prefaceReceived = true;
      buffer = this.prefaceBuffer.subarray(HTTP2_PREFACE.length);
      this.prefaceBuffer = Buffer.alloc(0);
      events.push({ type: 'preface' });
    }
    const frames = this.frameDecoder.push(buffer);
    for (const frame of frames) {
      const result = this.receiveFrame(frame);
      outbound.push(...result.outbound);
      events.push(...result.events);
    }
    return { outbound, events, needMore: false };
  }

  receiveFrame(frame) {
    const outbound = [];
    const events = [];
    if (!this.remoteSettingsReceived && frame.type !== FRAME_TYPE.SETTINGS) {
      if (this.role === 'server' || this.prefaceReceived) {
        throw Http2Error.protocol(
          `first frame from peer must be SETTINGS, got ${frame.typeName}`,
        );
      }
    }
    this.assembler.assertNoInterleaving(frame);
    switch (frame.type) {
      case FRAME_TYPE.SETTINGS: {
        if (frame.ack) {
          this.settings.receiveAck();
          events.push({ type: 'settings-ack' });
        } else {
          const previousInitial = this.settings.remoteInitialWindow;
          const changes = this.settings.receiveRemote(frame.settings);
          this.remoteSettingsReceived = true;
          const newInitial = this.settings.remoteInitialWindow;
          if (newInitial !== previousInitial) {
            this.flow.setSendInitialWindow(newInitial);
          }
          const tableSize = this.settings.remote.get('HEADER_TABLE_SIZE');
          if (tableSize !== this.encoder.table.maxDynamicSize) {
            this.encoder.setMaxTableSize(tableSize);
          }
          outbound.push(buildSettingsFrame(null, { ack: true }));
          events.push({ type: 'settings', changes });
        }
        break;
      }
      case FRAME_TYPE.PING: {
        if (frame.ack) {
          events.push({ type: 'ping-ack', opaque: frame.opaque });
        } else {
          outbound.push(buildPingFrame(frame.opaque, { ack: true }));
          events.push({ type: 'ping', opaque: frame.opaque });
        }
        break;
      }
      case FRAME_TYPE.GOAWAY: {
        this.goawayReceived = {
          lastStreamId: frame.lastStreamId,
          errorCode: frame.errorCode,
          debugData: frame.debugData,
        };
        events.push({ type: 'goaway', ...this.goawayReceived });
        break;
      }
      case FRAME_TYPE.WINDOW_UPDATE: {
        if (frame.streamId !== 0 && this.streams.isIdle(frame.streamId)) {
          throw Http2Error.protocol(
            `WINDOW_UPDATE on idle stream ${frame.streamId}`,
            frame.streamId,
          );
        }
        this.flow.grantSend(frame.streamId, frame.increment);
        events.push({
          type: 'window-update',
          streamId: frame.streamId,
          increment: frame.increment,
        });
        break;
      }
      case FRAME_TYPE.PRIORITY: {
        this.priorities.setPriority(frame.streamId, frame.priority);
        const stream = this.streams.getOrCreateIdle(frame.streamId);
        stream.applyFrame('receive', FRAME_TYPE.PRIORITY, {});
        events.push({ type: 'priority', streamId: frame.streamId, priority: frame.priority });
        break;
      }
      case FRAME_TYPE.RST_STREAM: {
        if (this.streams.isIdle(frame.streamId)) {
          throw Http2Error.protocol(`RST_STREAM on idle stream ${frame.streamId}`, frame.streamId);
        }
        const stream = this.streams.get(frame.streamId);
        if (stream) {
          stream.reset(frame.errorCode, 'receive');
          this.streams.noteClosed(frame.streamId);
          this.flow.removeStream(frame.streamId);
        }
        events.push({ type: 'rst-stream', streamId: frame.streamId, errorCode: frame.errorCode });
        break;
      }
      case FRAME_TYPE.HEADERS:
      case FRAME_TYPE.PUSH_PROMISE: {
        const assembled = this.assembler.start(frame);
        if (frame.priority) {
          this.priorities.setPriority(frame.streamId, frame.priority);
        }
        if (!assembled.complete) {
          events.push({ type: 'header-block-start', streamId: frame.streamId });
          break;
        }
        events.push(this.completeHeaderBlock(assembled));
        break;
      }
      case FRAME_TYPE.CONTINUATION: {
        const assembled = this.assembler.continue(frame);
        if (!assembled.complete) {
          events.push({ type: 'header-block-continuation', streamId: frame.streamId });
          break;
        }
        events.push(this.completeHeaderBlock(assembled));
        break;
      }
      case FRAME_TYPE.DATA: {
        if (this.streams.isIdle(frame.streamId)) {
          throw Http2Error.protocol(`DATA on idle stream ${frame.streamId}`, frame.streamId);
        }
        const stream = this.streams.get(frame.streamId);
        if (!stream) {
          throw Http2Error.streamClosed(`DATA on unknown stream ${frame.streamId}`, frame.streamId);
        }
        this.flow.consumeReceive(frame.streamId, frame.flowBytes);
        stream.receiveData(frame.data.length, { endStream: frame.endStream });
        if (stream.isClosed) {
          this.streams.noteClosed(frame.streamId);
        }
        this.lastProcessedStreamId = Math.max(this.lastProcessedStreamId, frame.streamId);
        events.push({
          type: 'data',
          streamId: frame.streamId,
          data: frame.data,
          endStream: frame.endStream,
          padding: frame.padding,
        });
        break;
      }
      default: {
        events.push({ type: 'unknown-frame', frameType: frame.type, streamId: frame.streamId });
        break;
      }
    }
    return { outbound, events };
  }

  completeHeaderBlock(assembled) {
    let headers;
    try {
      headers = this.decoder.decode(assembled.block);
    } catch (error) {
      if (error instanceof HpackError) {
        throw Http2Error.compression(error.message);
      }
      throw error;
    }
    const validation = validateHeaderList(headers);
    if (!validation.valid) {
      throw Http2Error.protocol(`invalid header list: ${validation.errors.join('; ')}`, assembled.streamId);
    }
    if (assembled.kind === 'push-promise') {
      if (this.settings.local.get('ENABLE_PUSH') === 0) {
        throw Http2Error.protocol('received PUSH_PROMISE while ENABLE_PUSH is 0', assembled.streamId);
      }
      const promised = this.streams.openRemote(assembled.promisedStreamId);
      promised.receivePushPromise();
      return {
        type: 'push-promise',
        streamId: assembled.streamId,
        promisedStreamId: assembled.promisedStreamId,
        headers,
      };
    }
    let stream = this.streams.get(assembled.streamId);
    if (!stream || stream.state === 'idle') {
      stream = this.streams.openRemote(assembled.streamId);
    }
    stream.receiveHeaders({ endStream: assembled.endStream });
    if (stream.isClosed) {
      this.streams.noteClosed(assembled.streamId);
    }
    this.lastProcessedStreamId = Math.max(this.lastProcessedStreamId, assembled.streamId);
    return {
      type: 'headers',
      streamId: assembled.streamId,
      headers,
      endStream: assembled.endStream,
    };
  }

  openStream() {
    if (this.goawayReceived) {
      throw new Http2Error(
        'cannot open a new stream after receiving GOAWAY',
        HTTP2_ERROR_CODES.REFUSED_STREAM,
        0,
      );
    }
    return this.streams.allocateLocal();
  }

  sendHeaders(streamId, headers, options = {}) {
    let stream = this.streams.get(streamId);
    if (!stream) {
      stream = this.streams.getOrCreateIdle(streamId);
    }
    const block = this.encoder.encode(headers, options);
    const maxFrameSize = this.settings.remoteMaxFrameSize;
    const frames = splitHeaderBlock(streamId, block, maxFrameSize, {
      endStream: Boolean(options.endStream),
      priority: options.priority ?? null,
      padding: options.padding ?? 0,
    });
    stream.sendHeaders({ endStream: Boolean(options.endStream) });
    if (options.priority) {
      this.priorities.setPriority(streamId, options.priority);
    }
    return frames;
  }

  sendData(streamId, data, options = {}) {
    const stream = this.streams.get(streamId);
    if (!stream) {
      throw Http2Error.protocol(`sendData on unknown stream ${streamId}`, streamId);
    }
    const body = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    const maxFrameSize = this.settings.remoteMaxFrameSize;
    const plan = this.flow.planDataFrames(streamId, body.length, maxFrameSize, options.padding ?? 0);
    if (plan.blocked && !options.allowPartial) {
      throw Http2Error.flowControl(
        `insufficient flow-control window to send ${body.length} bytes on stream ${streamId}`,
        streamId,
      );
    }
    const frames = [];
    let offset = 0;
    plan.chunks.forEach((chunk, index) => {
      const slice = body.subarray(offset, offset + chunk.dataBytes);
      offset += chunk.dataBytes;
      const isLast = index === plan.chunks.length - 1;
      const endStream = Boolean(options.endStream) && isLast && !plan.blocked;
      frames.push(buildDataFrame(streamId, slice, { endStream, padding: chunk.padding }));
      this.flow.consumeSend(streamId, chunk.flowBytes);
      stream.sendData(chunk.dataBytes, { endStream });
    });
    if (body.length === 0 && options.endStream) {
      frames.push(buildDataFrame(streamId, Buffer.alloc(0), { endStream: true }));
      stream.sendData(0, { endStream: true });
    }
    return { frames, sentBytes: offset, remainingBytes: body.length - offset };
  }

  sendPriority(streamId, priority) {
    this.priorities.setPriority(streamId, priority);
    return buildPriorityFrame(streamId, priority);
  }

  sendWindowUpdate(streamId, increment) {
    this.flow.grantReceive(streamId, increment);
    return buildWindowUpdateFrame(streamId, increment);
  }

  sendPing(opaque = Buffer.alloc(8)) {
    return buildPingFrame(opaque, { ack: false });
  }

  sendRstStream(streamId, errorCode = HTTP2_ERROR_CODES.CANCEL) {
    const stream = this.streams.get(streamId);
    if (stream) {
      stream.reset(errorCode, 'send');
      this.streams.noteClosed(streamId);
      this.flow.removeStream(streamId);
    }
    return buildRstStreamFrame(streamId, errorCode);
  }

  sendGoaway(errorCode = HTTP2_ERROR_CODES.NO_ERROR, debugData = Buffer.alloc(0)) {
    this.goawaySent = { lastStreamId: this.lastProcessedStreamId, errorCode };
    return buildGoawayFrame(this.lastProcessedStreamId, errorCode, debugData);
  }

  snapshot() {
    return {
      role: this.role,
      prefaceReceived: this.prefaceReceived,
      remoteSettingsReceived: this.remoteSettingsReceived,
      localSettings: this.settings.local.toObject(),
      remoteSettings: this.settings.remote.toObject(),
      streams: this.streams.snapshot(),
      flow: this.flow.snapshot(),
      priorities: this.priorities.snapshot(),
      goawayReceived: this.goawayReceived,
      goawaySent: this.goawaySent,
    };
  }
}
