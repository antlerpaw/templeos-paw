import { DnsError, DnsFormatError } from './errors.mjs';
import { DNS_MAX_UDP_PAYLOAD, DNS_RCODE } from './dns-constants.mjs';
import {
  buildResponse,
  decodeMessage,
  encodeMessage,
  normalizeMessage,
  truncateMessage,
} from './dns-message.mjs';
import { isSubdomain, normalizeName } from './dns-name.mjs';
import { cloneRecord } from './dns-record.mjs';
import { Zone } from './dns-zone.mjs';

export class AuthoritativeServer {
  constructor(zoneOrZones, options = {}) {
    const zones = Array.isArray(zoneOrZones) ? zoneOrZones : [zoneOrZones];
    this.zones = zones.map((zone) => {
      if (zone instanceof Zone) {
        return zone;
      }
      if (typeof zone === 'string') {
        return Zone.fromText(zone, options);
      }
      throw new DnsError('AuthoritativeServer needs Zone instances or zone text');
    });
    if (this.zones.length === 0) {
      throw new DnsError('AuthoritativeServer needs at least one zone');
    }
    this.maxUdpPayload = options.maxUdpPayload ?? DNS_MAX_UDP_PAYLOAD;
    this.allowAxfr = Boolean(options.allowAxfr);
    this.stats = { queries: 0, nxdomain: 0, nodata: 0, referrals: 0, refused: 0, formerr: 0 };
  }

  zoneFor(name) {
    const fqdn = normalizeName(name);
    let best = null;
    for (const zone of this.zones) {
      if (isSubdomain(fqdn, zone.origin)) {
        if (!best || zone.origin.length > best.origin.length) {
          best = zone;
        }
      }
    }
    return best;
  }

  glueFor(zone, nsRecords) {
    const glue = [];
    for (const ns of nsRecords) {
      const target = ns.data.target;
      if (!isSubdomain(target, zone.origin)) {
        continue;
      }
      glue.push(...zone.lookup(target, 'A'));
      glue.push(...zone.lookup(target, 'AAAA'));
    }
    return glue;
  }

  additionalFor(zone, answers) {
    const additionals = [];
    const seen = new Set();
    const push = (record) => {
      const key = `${record.name}|${record.type}|${JSON.stringify(record.data)}`;
      if (!seen.has(key)) {
        seen.add(key);
        additionals.push(record);
      }
    };
    for (const answer of answers) {
      let target = null;
      if (answer.type === 'MX') target = answer.data.exchange;
      if (answer.type === 'SRV') target = answer.data.target;
      if (answer.type === 'NS') target = answer.data.target;
      if (answer.type === 'CNAME') target = answer.data.target;
      if (!target || target === '.' || !isSubdomain(target, zone.origin)) {
        continue;
      }
      for (const record of zone.lookup(target, 'A')) push(record);
      for (const record of zone.lookup(target, 'AAAA')) push(record);
    }
    return additionals;
  }

  chaseCname(zone, startName, type, answers, seen = new Set()) {
    let current = startName;
    for (let depth = 0; depth < 8; depth += 1) {
      if (seen.has(current)) {
        return answers;
      }
      seen.add(current);
      const cname = zone.lookup(current, 'CNAME')[0];
      if (!cname) {
        return answers;
      }
      if (!answers.some((record) => record.name === cname.name && record.type === 'CNAME')) {
        answers.push(cname);
      }
      const target = cname.data.target;
      if (!isSubdomain(target, zone.origin)) {
        return answers;
      }
      const wanted = zone.lookup(target, type);
      if (wanted.length > 0) {
        answers.push(...wanted);
        return answers;
      }
      current = target;
    }
    return answers;
  }

  handleMessage(input) {
    this.stats.queries += 1;
    let query;
    try {
      query = normalizeMessage(input);
    } catch (error) {
      this.stats.formerr += 1;
      return buildResponse(
        { id: input?.id ?? 0, questions: [] },
        { rcode: 'FORMERR', aa: false, ra: false },
      );
    }
    if (query.qr) {
      this.stats.formerr += 1;
      return buildResponse(query, { rcode: 'FORMERR', aa: false, ra: false });
    }
    if (query.opcode !== 0) {
      return buildResponse(query, { rcode: 'NOTIMP', aa: false, ra: false });
    }
    if (query.questions.length !== 1) {
      this.stats.formerr += 1;
      return buildResponse(query, { rcode: 'FORMERR', aa: false, ra: false });
    }
    const question = query.questions[0];
    const zone = this.zoneFor(question.name);
    if (!zone) {
      this.stats.refused += 1;
      return buildResponse(query, { rcode: 'REFUSED', aa: false, ra: false });
    }
    if (question.class !== 'IN' && question.class !== 'ANY') {
      this.stats.refused += 1;
      return buildResponse(query, { rcode: 'REFUSED', aa: true, ra: false });
    }
    if (question.type === 'AXFR') {
      if (!this.allowAxfr) {
        this.stats.refused += 1;
        return buildResponse(query, { rcode: 'REFUSED', aa: true, ra: false });
      }
      const records = zone.allRecords();
      const soa = zone.soa();
      const answers = soa ? [soa, ...records.filter((r) => r.type !== 'SOA'), soa] : records;
      return buildResponse(query, { rcode: 'NOERROR', aa: true, ra: false, answers });
    }
    const name = question.name;
    const delegation = name === zone.origin ? null : zone.delegationFor(name);
    if (delegation && !(delegation.name === name && question.type === 'NS')) {
      this.stats.referrals += 1;
      return buildResponse(query, {
        rcode: 'NOERROR',
        aa: false,
        ra: false,
        authorities: delegation.records,
        additionals: this.glueFor(zone, delegation.records),
      });
    }
    const soa = zone.soa();
    const negativeAuthority = soa
      ? [cloneRecord(soa, Math.min(soa.ttl, soa.data.minimum))]
      : [];
    if (!zone.exists(name)) {
      const wildcard = zone.wildcardFor(name);
      if (!wildcard) {
        this.stats.nxdomain += 1;
        return buildResponse(query, {
          rcode: 'NXDOMAIN',
          aa: true,
          ra: false,
          authorities: negativeAuthority,
        });
      }
      const wildcardRecords = zone.lookup(wildcard, question.type);
      if (wildcardRecords.length === 0 && question.type !== 'CNAME') {
        const wildcardCname = zone.lookup(wildcard, 'CNAME');
        if (wildcardCname.length === 0) {
          this.stats.nodata += 1;
          return buildResponse(query, {
            rcode: 'NOERROR',
            aa: true,
            ra: false,
            authorities: negativeAuthority,
          });
        }
        const synthesized = wildcardCname.map((record) => ({ ...cloneRecord(record), name }));
        const answers = this.chaseCname(zone, wildcard, question.type, [...synthesized]);
        return buildResponse(query, {
          rcode: 'NOERROR',
          aa: true,
          ra: false,
          answers,
          additionals: this.additionalFor(zone, answers),
        });
      }
      const answers = wildcardRecords.map((record) => ({ ...cloneRecord(record), name }));
      return buildResponse(query, {
        rcode: 'NOERROR',
        aa: true,
        ra: false,
        answers,
        additionals: this.additionalFor(zone, answers),
      });
    }
    let answers = zone.lookup(name, question.type);
    if (answers.length === 0 && question.type !== 'CNAME' && question.type !== 'ANY') {
      const cname = zone.lookup(name, 'CNAME');
      if (cname.length > 0) {
        answers = this.chaseCname(zone, name, question.type, [...cname]);
      }
    }
    if (answers.length === 0) {
      this.stats.nodata += 1;
      return buildResponse(query, {
        rcode: 'NOERROR',
        aa: true,
        ra: false,
        authorities: negativeAuthority,
      });
    }
    return buildResponse(query, {
      rcode: 'NOERROR',
      aa: true,
      ra: false,
      answers,
      additionals: this.additionalFor(zone, answers),
    });
  }

  handleBuffer(buffer, options = {}) {
    let query;
    try {
      query = decodeMessage(buffer);
    } catch (error) {
      this.stats.formerr += 1;
      const id = buffer && buffer.length >= 2 ? buffer.readUInt16BE(0) : 0;
      const response = {
        id,
        qr: true,
        opcode: 0,
        aa: false,
        tc: false,
        rd: false,
        ra: false,
        rcode: DNS_RCODE.FORMERR,
        questions: [],
        answers: [],
        authorities: [],
        additionals: [],
      };
      return encodeMessage(response);
    }
    const response = this.handleMessage(query);
    const opt = (query.additionals ?? []).find((record) => record.type === 'OPT');
    const limit = options.maxBytes ?? (opt ? Math.max(512, opt.class) : this.maxUdpPayload);
    if (options.tcp) {
      return encodeMessage(response);
    }
    return truncateMessage(response, limit).buffer;
  }

  transport() {
    return async (wire) => this.handleBuffer(wire);
  }

  statsSnapshot() {
    return { ...this.stats, zones: this.zones.map((zone) => zone.origin) };
  }
}

export function createAuthoritativeServer(zoneText, options = {}) {
  return new AuthoritativeServer(Zone.fromText(zoneText, options), options);
}
