import { DnsError } from './constants.mjs';
import { decodeMessage, encodeMessage, makeEdns, makeResponse } from './message.mjs';
import { ZoneStore } from './zone.mjs';
import { TcpFrameDecoder, frameTcpMessage, prepareUdpResponse } from './transport.mjs';
import { normalizeName } from './names.mjs';
export class AuthoritativeServer {
  constructor(options = {}) {
    this.store = options.store ?? new ZoneStore();
    this.recursionAvailable = Boolean(options.recursionAvailable);
    this.recursiveHandler = options.recursiveHandler ?? null;
    this.identity = options.identity ?? 'net13-auth';
    this.version = options.version ?? 'templeos-paw net13 dns2';
    this.allowAxfrFrom = options.allowAxfrFrom ?? null;
    this.stats = {
      queries: 0,
      nxdomain: 0,
      nodata: 0,
      referrals: 0,
      refused: 0,
      formerr: 0,
      axfr: 0,
      truncated: 0,
    };
  }
  addZone(zone) {
    return this.store.addZone(zone);
  }
  handleMessage(query, context = {}) {
    this.stats.queries += 1;
    if (query.qr) {
      this.stats.formerr += 1;
      return makeResponse(query, { rcode: 'FORMERR' });
    }
    if (query.opcode !== 0) {
      return makeResponse(query, { rcode: 'NOTIMP', ra: this.recursionAvailable });
    }
    if (!query.questions || query.questions.length !== 1) {
      this.stats.formerr += 1;
      return makeResponse(query, { rcode: 'FORMERR' });
    }
    if (query.edns && query.edns.version > 0) {
      const response = makeResponse(query, { rcode: 'BADVERS' });
      response.edns = makeEdns({ udpSize: query.edns.udpSize });
      return response;
    }
    const question = query.questions[0];
    if (question.class === 'CH' && question.type === 'TXT') {
      return this.chaosAnswer(query, question);
    }
    if (question.type === 'AXFR' || question.type === 'IXFR') {
      return this.transferAnswer(query, question, context);
    }
    const zone = this.store.zoneFor(question.name);
    if (!zone) {
      if (this.recursionAvailable && this.recursiveHandler && query.rd) {
        return this.recursiveHandler(query, context);
      }
      this.stats.refused += 1;
      return makeResponse(query, { rcode: 'REFUSED', ra: this.recursionAvailable });
    }
    const result = zone.lookup(question.name, question.type);
    return this.resultToResponse(query, zone, result);
  }
  resultToResponse(query, zone, result) {
    const base = {
      aa: result.status !== 'referral',
      ra: this.recursionAvailable,
      answers: result.answers ?? [],
      authorities: result.authorities ?? [],
      additionals: result.additionals ?? [],
    };
    if (result.status === 'nxdomain') {
      this.stats.nxdomain += 1;
      return makeResponse(query, { ...base, rcode: 'NXDOMAIN' });
    }
    if (result.status === 'nodata') {
      this.stats.nodata += 1;
      return makeResponse(query, { ...base, rcode: 'NOERROR' });
    }
    if (result.status === 'referral') {
      this.stats.referrals += 1;
      return makeResponse(query, { ...base, aa: false, rcode: 'NOERROR' });
    }
    if (result.status === 'refused' || result.status === 'out-of-zone') {
      this.stats.refused += 1;
      return makeResponse(query, { rcode: 'REFUSED', ra: this.recursionAvailable });
    }
    void zone;
    return makeResponse(query, { ...base, rcode: 'NOERROR' });
  }
  chaosAnswer(query, question) {
    const name = normalizeName(question.name).toLowerCase();
    const values = {
      'version.bind.': this.version,
      'hostname.bind.': this.identity,
      'id.server.': this.identity,
      'version.server.': this.version,
      'authors.bind.': 'templeos-paw swarm',
    };
    const value = values[name];
    if (value === undefined) {
      return makeResponse(query, { rcode: 'NXDOMAIN', aa: true });
    }
    return makeResponse(query, {
      aa: true,
      answers: [{
        name: question.name,
        type: 'TXT',
        class: 'CH',
        ttl: 0,
        rdata: { strings: [value] },
      }],
    });
  }
  transferAnswer(query, question, context) {
    const zone = this.store.zoneFor(question.name);
    if (!zone || zone.origin.toLowerCase() !== normalizeName(question.name).toLowerCase()) {
      this.stats.refused += 1;
      return makeResponse(query, { rcode: 'NOTAUTH' });
    }
    if (this.allowAxfrFrom && context.remoteAddress
      && !this.allowAxfrFrom.includes(context.remoteAddress)) {
      this.stats.refused += 1;
      return makeResponse(query, { rcode: 'REFUSED' });
    }
    try {
      let records;
      if (question.type === 'AXFR') {
        records = zone.axfr();
      } else {
        const clientSerial = context.clientSerial ?? query.ixfrSerial ?? 0;
        records = zone.ixfr(clientSerial).records;
      }
      this.stats.axfr += 1;
      return makeResponse(query, { aa: true, answers: records });
    } catch (error) {
      if (error instanceof DnsError) return makeResponse(query, { rcode: error.code });
      throw error;
    }
  }
  handleWire(bytes, context = {}) {
    let query;
    try {
      query = decodeMessage(bytes);
    } catch {
      this.stats.formerr += 1;
      const fallback = {
        id: bytes.length >= 2 ? (bytes[0] << 8) | bytes[1] : 0,
        qr: false,
        opcode: 0,
        rd: false,
        cd: false,
        questions: [],
        edns: null,
      };
      return encodeMessage(makeResponse(fallback, { rcode: 'FORMERR' }));
    }
    const response = this.handleMessage(query, context);
    if (context.transport === 'tcp' || context.transport === 'dot') {
      return encodeMessage(response);
    }
    const prepared = prepareUdpResponse(response, query.edns);
    if (prepared.truncated) this.stats.truncated += 1;
    return prepared.bytes;
  }
  handleTcpStream(chunks, context = {}) {
    const decoder = new TcpFrameDecoder();
    const outFrames = [];
    for (const chunk of chunks) {
      for (const frame of decoder.push(chunk)) {
        const response = this.handleWire(frame, { ...context, transport: 'tcp' });
        outFrames.push(frameTcpMessage(response));
      }
    }
    const total = outFrames.reduce((sum, frame) => sum + frame.length, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const frame of outFrames) {
      merged.set(frame, offset);
      offset += frame.length;
    }
    return merged;
  }
  axfrMessages(zoneName, queryId = 0, recordsPerMessage = 100) {
    const zone = this.store.zoneFor(zoneName);
    if (!zone) throw new DnsError(`no zone for ${zoneName}`, 'NOTAUTH');
    const records = zone.axfr();
    const messages = [];
    for (let i = 0; i < records.length; i += recordsPerMessage) {
      messages.push({
        id: queryId,
        qr: true,
        aa: true,
        rd: false,
        ra: false,
        rcode: 0,
        questions: [{ name: zone.origin, type: 'AXFR', class: 'IN' }],
        answers: records.slice(i, i + recordsPerMessage),
        authorities: [],
        additionals: [],
        edns: null,
      });
    }
    return messages;
  }
  snapshotStats() {
    return { ...this.stats, zones: this.store.origins() };
  }
}
export function makeAuthoritativeServer(zones = [], options = {}) {
  const server = new AuthoritativeServer(options);
  for (const zone of zones) server.addZone(zone);
  return server;
}
