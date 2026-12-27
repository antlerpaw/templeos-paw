import { DnsFormatError, clampUdpSize } from './constants.mjs';
import { decodeMessage, encodeMessage, truncateMessage } from './message.mjs';
import { base64UrlToBytes, bytesToBase64Url } from './wire.mjs';
export function frameTcpMessage(bytes) {
  const payload = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  if (payload.length > 65535) throw new DnsFormatError('TCP DNS message too large');
  const framed = new Uint8Array(payload.length + 2);
  framed[0] = payload.length >> 8;
  framed[1] = payload.length & 0xff;
  framed.set(payload, 2);
  return framed;
}
export class TcpFrameDecoder {
  constructor(options = {}) {
    this.buffer = new Uint8Array(0);
    this.maxMessage = options.maxMessage ?? 65535;
  }
  push(chunk) {
    const incoming = chunk instanceof Uint8Array ? chunk : Uint8Array.from(chunk);
    const merged = new Uint8Array(this.buffer.length + incoming.length);
    merged.set(this.buffer);
    merged.set(incoming, this.buffer.length);
    this.buffer = merged;
    const messages = [];
    for (;;) {
      if (this.buffer.length < 2) break;
      const length = (this.buffer[0] << 8) | this.buffer[1];
      if (length > this.maxMessage) throw new DnsFormatError(`framed message too large: ${length}`);
      if (this.buffer.length < 2 + length) break;
      messages.push(this.buffer.slice(2, 2 + length));
      this.buffer = this.buffer.slice(2 + length);
    }
    return messages;
  }
  pendingBytes() {
    return this.buffer.length;
  }
  reset() {
    this.buffer = new Uint8Array(0);
  }
}
export function encodeDotMessage(message) {
  return frameTcpMessage(encodeMessage(message));
}
export function decodeDotFrames(chunks) {
  const decoder = new TcpFrameDecoder();
  const messages = [];
  for (const chunk of chunks) {
    for (const frame of decoder.push(chunk)) messages.push(decodeMessage(frame));
  }
  return { messages, pendingBytes: decoder.pendingBytes() };
}
export const DOT_PORT = 853;
export const DOH_PORT = 443;
export const DNS_PORT = 53;
export function dotEndpoint(host, port = DOT_PORT, authName = undefined) {
  return {
    scheme: 'dot',
    host,
    port,
    authName: authName ?? host,
    alpn: ['dot'],
    url: `tls://${host}:${port}`,
  };
}
export function dohEndpoint(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new DnsFormatError(`DoH endpoint must be http(s), got ${parsed.protocol}`);
  }
  return {
    scheme: 'doh',
    url: parsed.toString(),
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : DOH_PORT,
    alpn: ['h2', 'http/1.1'],
  };
}
export function dohGetRequest(endpointUrl, message) {
  const bytes = encodeMessage(message);
  const url = new URL(endpointUrl);
  url.searchParams.set('dns', bytesToBase64Url(bytes));
  return {
    method: 'GET',
    url: url.toString(),
    headers: { accept: 'application/dns-message' },
    body: null,
  };
}
export function dohPostRequest(endpointUrl, message) {
  const bytes = encodeMessage(message);
  return {
    method: 'POST',
    url: new URL(endpointUrl).toString(),
    headers: {
      accept: 'application/dns-message',
      'content-type': 'application/dns-message',
      'content-length': String(bytes.length),
    },
    body: bytes,
  };
}
export function parseDohGetUrl(url) {
  const parsed = new URL(url);
  const dns = parsed.searchParams.get('dns');
  if (!dns) throw new DnsFormatError('DoH GET request missing dns parameter');
  return decodeMessage(base64UrlToBytes(dns));
}
export function parseDohResponse(response) {
  const contentType = response.headers?.['content-type'] ?? response.headers?.['Content-Type'];
  if (contentType && !contentType.includes('application/dns-message')) {
    throw new DnsFormatError(`unexpected DoH content-type ${contentType}`);
  }
  if (response.status && (response.status < 200 || response.status >= 300)) {
    throw new DnsFormatError(`DoH HTTP status ${response.status}`);
  }
  return decodeMessage(response.body);
}
export function dohResponseFor(message, options = {}) {
  const bytes = encodeMessage(message);
  return {
    status: options.status ?? 200,
    headers: {
      'content-type': 'application/dns-message',
      'content-length': String(bytes.length),
      ...(options.cacheControl ? { 'cache-control': options.cacheControl } : {}),
    },
    body: bytes,
  };
}
export function dohCacheControl(message) {
  const ttls = [...(message.answers ?? []), ...(message.authorities ?? [])]
    .map((record) => record.ttl ?? 0);
  if (ttls.length === 0) return 'no-store';
  return `max-age=${Math.min(...ttls)}`;
}
export function prepareUdpResponse(message, queryEdns = null) {
  const limit = queryEdns ? clampUdpSize(queryEdns.udpSize) : 512;
  return truncateMessage(message, limit);
}
export class SimulatedTransport {
  constructor(handler, options = {}) {
    this.handler = handler;
    this.latencyMs = options.latencyMs ?? 0;
    this.dropRate = options.dropRate ?? 0;
    this.random = options.random ?? Math.random;
    this.requests = [];
  }
  async send(bytes, meta = {}) {
    this.requests.push({ bytes: Uint8Array.from(bytes), meta, at: Date.now() });
    if (this.random() < this.dropRate) {
      throw new DnsFormatError('simulated packet loss');
    }
    if (this.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
    }
    const response = await this.handler(bytes, meta);
    if (response === null || response === undefined) {
      throw new DnsFormatError('simulated timeout: no response');
    }
    return response instanceof Uint8Array ? response : Uint8Array.from(response);
  }
  async exchangeMessage(message, meta = {}) {
    const responseBytes = await this.send(encodeMessage(message), meta);
    return decodeMessage(responseBytes);
  }
}
export function multiplexedDotSession(sendFrame) {
  const pending = new Map();
  let sequence = 0;
  return {
    async query(message) {
      sequence += 1;
      const id = message.id ?? (sequence & 0xffff);
      const wire = encodeDotMessage({ ...message, id });
      const promise = new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
      });
      const frames = await sendFrame(wire);
      const decoder = new TcpFrameDecoder();
      for (const frame of decoder.push(frames)) {
        const response = decodeMessage(frame);
        const waiter = pending.get(response.id);
        if (waiter) {
          pending.delete(response.id);
          waiter.resolve(response);
        }
      }
      return promise;
    },
    pendingCount() {
      return pending.size;
    },
  };
}
export function chooseTransport(options = {}) {
  if (options.privacy === 'strict') return options.dohUrl ? 'doh' : 'dot';
  if (options.messageSize && options.messageSize > 1232) return 'tcp';
  if (options.axfr) return 'tcp';
  return 'udp';
}
