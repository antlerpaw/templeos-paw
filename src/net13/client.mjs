import { DnsError } from './constants.mjs';
import { decodeMessage, encodeMessage, makeEdns, makeQuery } from './message.mjs';
import { normalizeName } from './names.mjs';
import { dohGetRequest, dohPostRequest, parseDohResponse } from './transport.mjs';
export class DnsClient {
  constructor(options = {}) {
    this.transport = options.transport ?? null;
    this.server = options.server ?? null;
    this.resolver = options.resolver ?? null;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.retries = options.retries ?? 2;
    this.searchDomains = (options.searchDomains ?? []).map((domain) => normalizeName(domain));
    this.ndots = options.ndots ?? 1;
    this.dnssecOk = Boolean(options.dnssecOk);
    this.udpSize = options.udpSize ?? 1232;
  }
  candidateNames(name) {
    const raw = String(name);
    if (raw.endsWith('.')) return [normalizeName(raw)];
    const dots = raw.split('.').filter(Boolean).length - 1;
    const candidates = [];
    if (dots >= this.ndots) candidates.push(normalizeName(raw));
    for (const domain of this.searchDomains) {
      candidates.push(normalizeName(raw, domain));
    }
    if (dots < this.ndots) candidates.push(normalizeName(raw));
    return [...new Set(candidates.map((item) => item.toLowerCase()))]
      .map((lower) => candidates.find((item) => item.toLowerCase() === lower));
  }
  async query(name, type = 'A', options = {}) {
    const candidates = options.search === false
      ? [normalizeName(name)]
      : this.candidateNames(name);
    let lastResponse = null;
    for (const candidate of candidates) {
      const response = await this.queryExact(candidate, type, options);
      lastResponse = response;
      if (response.rcode !== 3) return response;
    }
    return lastResponse;
  }
  async queryExact(name, type = 'A', options = {}) {
    if (this.resolver) {
      const result = await this.resolver.resolve(name, type, options);
      return {
        id: options.id ?? 0,
        qr: true,
        opcode: 0,
        aa: false,
        tc: false,
        rd: true,
        ra: true,
        ad: false,
        cd: false,
        rcode: result.rcode,
        questions: [{ name: normalizeName(name), type: String(type).toUpperCase(), class: 'IN' }],
        answers: result.answers,
        authorities: result.authorities,
        additionals: result.additionals,
        edns: makeEdns({ udpSize: this.udpSize, dnssecOk: this.dnssecOk }),
        fromCache: result.fromCache ?? false,
      };
    }
    const query = makeQuery(name, type, {
      id: options.id,
      rd: options.rd ?? true,
      cd: Boolean(options.checkingDisabled),
      edns: makeEdns({ udpSize: this.udpSize, dnssecOk: this.dnssecOk || Boolean(options.dnssecOk) }),
    });
    let lastError = null;
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      try {
        const response = await this.exchange(query, options);
        if (response.id !== query.id) {
          throw new DnsError('response id mismatch', 'SERVFAIL');
        }
        if (response.tc && !options.allowTruncated && options.transport !== 'tcp') {
          return this.exchange(query, { ...options, transport: 'tcp' });
        }
        return response;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError ?? new DnsError('query failed', 'SERVFAIL');
  }
  async exchange(query, options = {}) {
    if (this.server) {
      return this.server.handleMessage(query, { transport: options.transport ?? 'udp' });
    }
    if (!this.transport) throw new DnsError('client has no transport, server or resolver', 'SERVFAIL');
    const bytes = encodeMessage(query);
    const send = typeof this.transport === 'function'
      ? this.transport
      : this.transport.send.bind(this.transport);
    const responseBytes = await withTimeout(
      Promise.resolve(send(bytes, { transport: options.transport ?? 'udp' })),
      options.timeoutMs ?? this.timeoutMs,
    );
    return decodeMessage(responseBytes);
  }
  async lookup(name, type = 'A', options = {}) {
    const response = await this.query(name, type, options);
    if (response.rcode === 3) throw new DnsError(`NXDOMAIN for ${name}`, 'NXDOMAIN');
    if (response.rcode !== 0) throw new DnsError(`query failed rcode=${response.rcode}`, 'SERVFAIL');
    return response.answers.filter((record) => record.type === String(type).toUpperCase());
  }
  async resolve4(name, options = {}) {
    const records = await this.lookup(name, 'A', options);
    return records.map((record) => record.rdata.address);
  }
  async resolve6(name, options = {}) {
    const records = await this.lookup(name, 'AAAA', options);
    return records.map((record) => record.rdata.address);
  }
  async resolveMx(name, options = {}) {
    const records = await this.lookup(name, 'MX', options);
    return records
      .map((record) => ({ preference: record.rdata.preference, exchange: record.rdata.exchange }))
      .sort((a, b) => a.preference - b.preference);
  }
  async resolveTxt(name, options = {}) {
    const records = await this.lookup(name, 'TXT', options);
    return records.map((record) => record.rdata.strings ?? [record.rdata.text ?? '']);
  }
  async resolveSrv(name, options = {}) {
    const records = await this.lookup(name, 'SRV', options);
    return records
      .map((record) => ({ ...record.rdata }))
      .sort((a, b) => a.priority - b.priority || b.weight - a.weight);
  }
  async resolveCname(name, options = {}) {
    const records = await this.lookup(name, 'CNAME', options);
    return records.map((record) => record.rdata.target);
  }
  async resolveNs(name, options = {}) {
    const records = await this.lookup(name, 'NS', options);
    return records.map((record) => record.rdata.target);
  }
  async resolveSoa(name, options = {}) {
    const records = await this.lookup(name, 'SOA', options);
    return records[0]?.rdata ?? null;
  }
  async resolvePtr(name, options = {}) {
    const records = await this.lookup(name, 'PTR', options);
    return records.map((record) => record.rdata.target);
  }
  async resolveCaa(name, options = {}) {
    const records = await this.lookup(name, 'CAA', options);
    return records.map((record) => ({ ...record.rdata }));
  }
  async resolveHttps(name, options = {}) {
    const records = await this.lookup(name, 'HTTPS', options);
    return records.map((record) => ({ ...record.rdata }));
  }
}
export function withTimeout(promise, timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  return Promise.race([
    promise,
    new Promise((resolve, reject) => {
      void resolve;
      setTimeout(() => reject(new DnsError(`query timed out after ${timeoutMs}ms`, 'SERVFAIL')), timeoutMs);
    }),
  ]);
}
export class DohClient {
  constructor(endpointUrl, fetchImpl, options = {}) {
    this.endpointUrl = endpointUrl;
    this.fetchImpl = fetchImpl;
    this.method = options.method ?? 'POST';
    this.client = new DnsClient(options);
  }
  async query(name, type = 'A', options = {}) {
    const query = makeQuery(name, type, {
      id: options.id ?? 0,
      edns: makeEdns({ dnssecOk: Boolean(options.dnssecOk) }),
    });
    const request = this.method === 'GET'
      ? dohGetRequest(this.endpointUrl, query)
      : dohPostRequest(this.endpointUrl, query);
    const response = await this.fetchImpl(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
    });
    const body = response.body instanceof Uint8Array
      ? response.body
      : new Uint8Array(await response.arrayBuffer());
    return parseDohResponse({
      status: response.status,
      headers: normalizeHeaders(response.headers),
      body,
    });
  }
}
function normalizeHeaders(headers) {
  if (!headers) return {};
  if (typeof headers.get === 'function') {
    return { 'content-type': headers.get('content-type') ?? 'application/dns-message' };
  }
  return headers;
}
export function selectSrvTarget(records, random = Math.random) {
  if (records.length === 0) return null;
  const sorted = [...records].sort((a, b) => a.rdata.priority - b.rdata.priority);
  const bestPriority = sorted[0].rdata.priority;
  const candidates = sorted.filter((record) => record.rdata.priority === bestPriority);
  const totalWeight = candidates.reduce((sum, record) => sum + record.rdata.weight, 0);
  if (totalWeight === 0) return candidates[Math.floor(random() * candidates.length)];
  let ticket = random() * totalWeight;
  for (const candidate of candidates) {
    ticket -= candidate.rdata.weight;
    if (ticket <= 0) return candidate;
  }
  return candidates[candidates.length - 1];
}
