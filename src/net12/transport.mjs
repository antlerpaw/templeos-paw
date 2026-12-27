import { toUint8Array, decodeText } from "./text.mjs";
import { FtpClosedError, FtpTimeoutError } from "./errors.mjs";
let endpointCounter = 0;
export class MemoryEndpoint {
  constructor(options = {}) {
    endpointCounter += 1;
    this.id = endpointCounter;
    this.peer = null;
    this.open = true;
    this.chunkSize = options.chunkSize ?? 0;
    this.localAddress = options.localAddress ?? "127.0.0.1";
    this.localPort = options.localPort ?? 0;
    this.remoteAddress = options.remoteAddress ?? "127.0.0.1";
    this.remotePort = options.remotePort ?? 0;
    this.dataHandlers = new Set();
    this.closeHandlers = new Set();
    this.buffered = [];
    this.bytesSent = 0;
    this.bytesReceived = 0;
    this.framesSent = 0;
    this.framesReceived = 0;
    this.history = options.recordHistory ? [] : null;
  }
  link(peer) {
    this.peer = peer;
    peer.peer = this;
  }
  onData(handler) {
    this.dataHandlers.add(handler);
    if (this.buffered.length > 0) {
      const pending = this.buffered.splice(0, this.buffered.length);
      queueMicrotask(() => {
        for (const chunk of pending) {
          handler(chunk);
        }
      });
    }
    return () => this.dataHandlers.delete(handler);
  }
  onClose(handler) {
    this.closeHandlers.add(handler);
    if (!this.open) {
      queueMicrotask(() => handler());
    }
    return () => this.closeHandlers.delete(handler);
  }
  send(data) {
    if (!this.open) {
      throw new FtpClosedError("Cannot send on closed endpoint");
    }
    if (!this.peer || !this.peer.open) {
      throw new FtpClosedError("Peer endpoint is closed");
    }
    const bytes = toUint8Array(data);
    this.bytesSent += bytes.length;
    const frames = this.splitFrames(bytes);
    for (const frame of frames) {
      this.framesSent += 1;
      if (this.history) {
        this.history.push({ direction: "send", bytes: frame.slice() });
      }
      this.peer.deliver(frame);
    }
    return bytes.length;
  }
  splitFrames(bytes) {
    if (!this.chunkSize || this.chunkSize <= 0 || bytes.length <= this.chunkSize) {
      return [bytes];
    }
    const frames = [];
    for (let offset = 0; offset < bytes.length; offset += this.chunkSize) {
      frames.push(bytes.slice(offset, offset + this.chunkSize));
    }
    return frames;
  }
  deliver(bytes) {
    if (!this.open) {
      return;
    }
    this.bytesReceived += bytes.length;
    this.framesReceived += 1;
    if (this.history) {
      this.history.push({ direction: "recv", bytes: bytes.slice() });
    }
    if (this.dataHandlers.size === 0) {
      this.buffered.push(bytes);
      return;
    }
    queueMicrotask(() => {
      for (const handler of [...this.dataHandlers]) {
        handler(bytes);
      }
    });
  }
  close() {
    if (!this.open) {
      return;
    }
    this.open = false;
    const peer = this.peer;
    queueMicrotask(() => {
      for (const handler of [...this.closeHandlers]) {
        handler();
      }
    });
    if (peer && peer.open) {
      peer.open = false;
      queueMicrotask(() => {
        for (const handler of [...peer.closeHandlers]) {
          handler();
        }
      });
    }
  }
  get isOpen() {
    return this.open;
  }
  stats() {
    return {
      id: this.id,
      open: this.open,
      bytesSent: this.bytesSent,
      bytesReceived: this.bytesReceived,
      framesSent: this.framesSent,
      framesReceived: this.framesReceived,
      localPort: this.localPort,
      remotePort: this.remotePort,
    };
  }
}
export function createTransportPair(options = {}) {
  const a = new MemoryEndpoint({ ...options, localPort: options.portA ?? 0, remotePort: options.portB ?? 0 });
  const b = new MemoryEndpoint({ ...options, localPort: options.portB ?? 0, remotePort: options.portA ?? 0 });
  a.link(b);
  return { a, b, client: a, server: b };
}
export class MemoryNetwork {
  constructor(options = {}) {
    this.listeners = new Map();
    this.nextEphemeral = options.ephemeralStart ?? 49152;
    this.chunkSize = options.chunkSize ?? 0;
    this.recordHistory = options.recordHistory ?? false;
    this.connections = [];
    this.host = options.host ?? "127.0.0.1";
  }
  allocatePort() {
    for (let attempts = 0; attempts < 20000; attempts += 1) {
      const port = this.nextEphemeral;
      this.nextEphemeral += 1;
      if (this.nextEphemeral > 65535) {
        this.nextEphemeral = 49152;
      }
      if (!this.listeners.has(port)) {
        return port;
      }
    }
    throw new Error("No ephemeral ports available");
  }
  listen(port, handler) {
    const actualPort = port === 0 ? this.allocatePort() : port;
    if (this.listeners.has(actualPort)) {
      throw new Error(`Port ${actualPort} already in use`);
    }
    this.listeners.set(actualPort, handler);
    const network = this;
    return {
      port: actualPort,
      host: this.host,
      close() {
        network.listeners.delete(actualPort);
      },
    };
  }
  connect(port, host = "127.0.0.1") {
    const handler = this.listeners.get(port);
    if (!handler) {
      throw new FtpClosedError(`Connection refused to ${host}:${port}`);
    }
    const clientPort = this.allocatePort();
    const client = new MemoryEndpoint({
      chunkSize: this.chunkSize,
      recordHistory: this.recordHistory,
      localAddress: this.host,
      localPort: clientPort,
      remoteAddress: host,
      remotePort: port,
    });
    const server = new MemoryEndpoint({
      chunkSize: this.chunkSize,
      recordHistory: this.recordHistory,
      localAddress: host,
      localPort: port,
      remoteAddress: this.host,
      remotePort: clientPort,
    });
    client.link(server);
    this.connections.push({ client, server, port });
    queueMicrotask(() => handler(server));
    return client;
  }
  isListening(port) {
    return this.listeners.has(port);
  }
  listeningPorts() {
    return [...this.listeners.keys()].sort((a, b) => a - b);
  }
  closeAll() {
    for (const connection of this.connections) {
      connection.client.close();
      connection.server.close();
    }
    this.listeners.clear();
  }
  stats() {
    return {
      listening: this.listeningPorts(),
      connections: this.connections.length,
      nextEphemeral: this.nextEphemeral,
    };
  }
}
export function createNetwork(options = {}) {
  return new MemoryNetwork(options);
}
export class LineBuffer {
  constructor() {
    this.buffer = "";
    this.decoder = new TextDecoder("utf-8");
  }
  push(data) {
    const text = typeof data === "string" ? data : this.decoder.decode(toUint8Array(data), { stream: true });
    this.buffer += text;
    const lines = [];
    let index = this.buffer.indexOf("\n");
    while (index !== -1) {
      let line = this.buffer.slice(0, index);
      if (line.endsWith("\r")) {
        line = line.slice(0, -1);
      }
      lines.push(line);
      this.buffer = this.buffer.slice(index + 1);
      index = this.buffer.indexOf("\n");
    }
    return lines;
  }
  flush() {
    const rest = this.buffer;
    this.buffer = "";
    return rest;
  }
  get pending() {
    return this.buffer;
  }
  clear() {
    this.buffer = "";
  }
}
export function collectEndpointData(endpoint, options = {}) {
  const timeoutMs = options.timeoutMs ?? 10000;
  return new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;
    const timer = timeoutMs > 0 ? setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new FtpTimeoutError("Timed out waiting for data connection close", { timeoutMs }));
      }
    }, timeoutMs) : null;
    endpoint.onData((chunk) => {
      chunks.push(toUint8Array(chunk));
      if (options.onChunk) {
        options.onChunk(chunk);
      }
    });
    endpoint.onClose(() => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      let total = 0;
      for (const chunk of chunks) {
        total += chunk.length;
      }
      const result = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
      }
      resolve(result);
    });
  });
}
export function endpointTextHistory(endpoint) {
  if (!endpoint.history) {
    return [];
  }
  return endpoint.history.map((frame) => ({
    direction: frame.direction,
    text: decodeText(frame.bytes),
    bytes: frame.bytes.length,
  }));
}
