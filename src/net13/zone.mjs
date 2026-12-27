import { DnsError, DnsFormatError } from './constants.mjs';
import {
  ancestors, compareCanonicalNames, isStrictSubdomain, isSubdomain, labelCount,
  normalizeName, parentName,
} from './names.mjs';
import { cloneRecord, dedupeRecords, normalizeRecord, rdataEquals } from './records.mjs';
export class Zone {
  constructor(origin, options = {}) {
    this.origin = normalizeName(origin);
    this.defaultTtl = options.defaultTtl ?? 3600;
    this.records = new Map();
    this.names = new Set();
    this.allowAxfr = options.allowAxfr ?? true;
    this.allowIxfr = options.allowIxfr ?? true;
    this.history = [];
  }
  key(name, type) {
    return `${normalizeName(name, this.origin).toLowerCase()}|${String(type).toUpperCase()}`;
  }
  add(record) {
    const normalized = normalizeRecord(
      { ttl: this.defaultTtl, ...record },
      this.origin,
    );
    if (!isSubdomain(normalized.name, this.origin)) {
      throw new DnsFormatError(`${normalized.name} is outside zone ${this.origin}`);
    }
    if (normalized.type === 'SOA' && normalized.name.toLowerCase() !== this.origin.toLowerCase()) {
      throw new DnsFormatError('SOA must be at zone apex');
    }
    if (normalized.type === 'CNAME') {
      for (const existing of this.allAt(normalized.name)) {
        if (existing.type !== 'CNAME' && existing.type !== 'RRSIG' && existing.type !== 'NSEC') {
          throw new DnsFormatError(`CNAME at ${normalized.name} conflicts with ${existing.type}`);
        }
      }
    } else if (normalized.type !== 'RRSIG' && normalized.type !== 'NSEC') {
      if (this.get(normalized.name, 'CNAME').length > 0) {
        throw new DnsFormatError(`${normalized.type} at ${normalized.name} conflicts with CNAME`);
      }
    }
    const key = this.key(normalized.name, normalized.type);
    const existing = this.records.get(key) ?? [];
    if (normalized.type === 'SOA' || normalized.type === 'CNAME') {
      this.records.set(key, [normalized]);
    } else if (!existing.some((item) => rdataEquals(item.rdata, normalized.rdata))) {
      existing.push(normalized);
      this.records.set(key, existing);
    }
    for (const ancestor of ancestors(normalized.name)) {
      if (!isSubdomain(ancestor, this.origin)) break;
      this.names.add(ancestor.toLowerCase());
      if (ancestor.toLowerCase() === this.origin.toLowerCase()) break;
    }
    return normalized;
  }
  addMany(records) {
    return records.map((record) => this.add(record));
  }
  remove(name, type, rdata = undefined) {
    const key = this.key(name, type);
    const existing = this.records.get(key);
    if (!existing) return 0;
    if (rdata === undefined) {
      this.records.delete(key);
      return existing.length;
    }
    const kept = existing.filter((record) => !rdataEquals(record.rdata, rdata));
    const removed = existing.length - kept.length;
    if (kept.length === 0) this.records.delete(key);
    else this.records.set(key, kept);
    return removed;
  }
  get(name, type) {
    const records = this.records.get(this.key(name, type)) ?? [];
    return records.map(cloneRecord);
  }
  allAt(name) {
    const normalized = normalizeName(name, this.origin).toLowerCase();
    const out = [];
    for (const [key, records] of this.records) {
      if (key.startsWith(`${normalized}|`)) out.push(...records.map(cloneRecord));
    }
    return out;
  }
  typesAt(name) {
    return [...new Set(this.allAt(name).map((record) => record.type))].sort();
  }
  exists(name) {
    return this.names.has(normalizeName(name, this.origin).toLowerCase());
  }
  isEmptyNonTerminal(name) {
    const normalized = normalizeName(name, this.origin);
    return this.exists(normalized) && this.allAt(normalized).length === 0;
  }
  soa() {
    const records = this.get(this.origin, 'SOA');
    return records[0] ?? null;
  }
  serial() {
    return this.soa()?.rdata.serial ?? null;
  }
  bumpSerial(nextSerial = undefined) {
    const soa = this.soa();
    if (!soa) throw new DnsError('cannot bump serial without SOA', 'NOTAUTH');
    const serial = nextSerial ?? ((soa.rdata.serial + 1) >>> 0);
    this.add({ ...soa, rdata: { ...soa.rdata, serial } });
    this.history.push({ serial, at: Date.now() });
    return serial;
  }
  delegationFor(name) {
    const normalized = normalizeName(name, this.origin);
    let current = normalized;
    while (current.toLowerCase() !== this.origin.toLowerCase()) {
      const ns = this.get(current, 'NS');
      if (ns.length > 0) return { zoneCut: current, records: ns };
      current = parentName(current);
      if (!isSubdomain(current, this.origin)) break;
    }
    return null;
  }
  wildcardFor(name) {
    const normalized = normalizeName(name, this.origin);
    if (this.exists(normalized)) return null;
    let current = parentName(normalized);
    while (isSubdomain(current, this.origin)) {
      const wildcard = current === '.' ? '*.' : `*.${current}`;
      if (this.allAt(wildcard).length > 0) return wildcard;
      if (current.toLowerCase() === this.origin.toLowerCase()) break;
      current = parentName(current);
    }
    return null;
  }
  lookup(name, type, depth = 0) {
    const normalized = normalizeName(name, this.origin);
    const wanted = String(type).toUpperCase();
    if (!isSubdomain(normalized, this.origin)) {
      return { status: 'out-of-zone', answers: [], authorities: [], additionals: [] };
    }
    const delegation = this.delegationFor(normalized);
    const atCut = delegation && normalized.toLowerCase() === delegation.zoneCut.toLowerCase();
    if (delegation && (!atCut || (wanted !== 'NS' && wanted !== 'DS'))) {
      if (!(atCut && wanted === 'DS')) {
        return {
          status: 'referral',
          answers: [],
          authorities: delegation.records,
          additionals: this.glueFor(delegation.records),
          zoneCut: delegation.zoneCut,
        };
      }
    }
    if (!this.exists(normalized)) {
      const wildcard = this.wildcardFor(normalized);
      if (wildcard) {
        return this.answerFrom(wildcard, wanted, normalized, true, depth);
      }
      return {
        status: 'nxdomain',
        answers: [],
        authorities: this.soa() ? [this.soa()] : [],
        additionals: [],
      };
    }
    return this.answerFrom(normalized, wanted, normalized, false, depth);
  }
  answerFrom(owner, wanted, queryName, synthesized, depth = 0) {
    const rename = (record) => (synthesized ? { ...record, name: queryName } : record);
    if (wanted === 'ANY') {
      const all = this.allAt(owner).map(rename);
      return { status: 'ok', answers: all, authorities: [], additionals: this.additionalFor(all) };
    }
    const direct = this.get(owner, wanted).map(rename);
    if (direct.length > 0) {
      return {
        status: 'ok',
        answers: direct,
        authorities: [],
        additionals: this.additionalFor(direct),
      };
    }
    if (wanted !== 'CNAME') {
      const cname = this.get(owner, 'CNAME').map(rename);
      if (cname.length > 0) {
        const target = cname[0].rdata.target;
        if (depth < 8 && isSubdomain(target, this.origin)) {
          const chased = this.lookup(target, wanted, depth + 1);
          if (chased.status === 'ok') {
            return {
              status: 'ok',
              answers: [...cname, ...chased.answers],
              authorities: chased.authorities,
              additionals: chased.additionals,
            };
          }
        }
        return { status: 'cname', answers: cname, authorities: [], additionals: [] };
      }
    }
    return {
      status: 'nodata',
      answers: [],
      authorities: this.soa() ? [this.soa()] : [],
      additionals: [],
    };
  }
  glueFor(nsRecords) {
    const out = [];
    for (const ns of nsRecords) {
      const target = ns.rdata.target;
      if (isSubdomain(target, this.origin)) {
        out.push(...this.get(target, 'A'));
        out.push(...this.get(target, 'AAAA'));
      }
    }
    return dedupeRecords(out);
  }
  additionalFor(records) {
    const out = [];
    for (const record of records) {
      const targets = [];
      if (record.type === 'MX') targets.push(record.rdata.exchange);
      if (record.type === 'SRV' && record.rdata.target !== '.') targets.push(record.rdata.target);
      if (record.type === 'NS') targets.push(record.rdata.target);
      if (record.type === 'SVCB' || record.type === 'HTTPS') {
        targets.push(record.rdata.target === '.' ? record.name : record.rdata.target);
      }
      for (const target of targets) {
        if (target && isSubdomain(target, this.origin)) {
          out.push(...this.get(target, 'A'));
          out.push(...this.get(target, 'AAAA'));
        }
      }
    }
    return dedupeRecords(out);
  }
  allRecords() {
    const out = [];
    for (const records of this.records.values()) out.push(...records.map(cloneRecord));
    return out.sort((a, b) => {
      const byName = compareCanonicalNames(a.name, b.name);
      if (byName !== 0) return byName;
      return a.type < b.type ? -1 : a.type > b.type ? 1 : 0;
    });
  }
  axfr() {
    if (!this.allowAxfr) throw new DnsError('AXFR refused by zone policy', 'REFUSED');
    const soa = this.soa();
    if (!soa) throw new DnsError('zone has no SOA', 'NOTAUTH');
    const body = this.allRecords().filter((record) => record.type !== 'SOA');
    return [soa, ...body, cloneRecord(soa)];
  }
  ixfr(clientSerial) {
    if (!this.allowIxfr) return { mode: 'axfr', records: this.axfr() };
    const serial = this.serial();
    if (serial === null) throw new DnsError('zone has no SOA', 'NOTAUTH');
    if (clientSerial === serial) {
      return { mode: 'uptodate', records: [this.soa()] };
    }
    if (serialDifference(serial, clientSerial) < 0) {
      return { mode: 'axfr', records: this.axfr() };
    }
    return {
      mode: 'ixfr-lite',
      fromSerial: clientSerial,
      toSerial: serial,
      records: this.axfr(),
      note: 'full zone sent; delta journal not retained in lite mode',
    };
  }
  nsecChain() {
    const owners = [...this.names]
      .map((name) => this.allAt(name).length > 0 ? name : null)
      .filter(Boolean)
      .sort(compareCanonicalNames);
    return owners.map((owner, index) => {
      const next = owners[(index + 1) % owners.length];
      const types = this.typesAt(owner);
      if (!types.includes('NSEC')) types.push('NSEC');
      if (!types.includes('RRSIG')) types.push('RRSIG');
      return {
        name: owner.endsWith('.') ? owner : `${owner}.`,
        type: 'NSEC',
        class: 'IN',
        ttl: this.defaultTtl,
        rdata: { nextDomain: next.endsWith('.') ? next : `${next}.`, types: types.sort() },
      };
    });
  }
  validate() {
    const problems = [];
    const soa = this.soa();
    if (!soa) problems.push('missing SOA at apex');
    const ns = this.get(this.origin, 'NS');
    if (ns.length === 0) problems.push('missing NS at apex');
    for (const record of this.allRecords()) {
      if (record.type === 'MX' && this.get(record.rdata.exchange, 'CNAME').length > 0) {
        problems.push(`MX target ${record.rdata.exchange} is a CNAME`);
      }
      if (record.type === 'NS' && this.get(record.rdata.target, 'CNAME').length > 0) {
        problems.push(`NS target ${record.rdata.target} is a CNAME`);
      }
      if (record.type === 'SRV' && record.rdata.target !== '.'
        && this.get(record.rdata.target, 'CNAME').length > 0) {
        problems.push(`SRV target ${record.rdata.target} is a CNAME`);
      }
      if (record.ttl < 0 || record.ttl > 2147483647) problems.push(`bad TTL on ${record.name}`);
      if (labelCount(record.name) > 127) problems.push(`too many labels on ${record.name}`);
    }
    return problems;
  }
  stats() {
    const byType = {};
    let total = 0;
    for (const records of this.records.values()) {
      for (const record of records) {
        byType[record.type] = (byType[record.type] ?? 0) + 1;
        total += 1;
      }
    }
    return { origin: this.origin, names: this.names.size, records: total, byType };
  }
}
export function serialDifference(a, b) {
  const diff = ((a >>> 0) - (b >>> 0)) >>> 0;
  if (diff === 0) return 0;
  if (diff < 0x80000000) return diff;
  return diff - 0x100000000;
}
export function serialIsNewer(a, b) {
  return serialDifference(a, b) > 0;
}
export class ZoneStore {
  constructor() {
    this.zones = new Map();
  }
  addZone(zone) {
    this.zones.set(zone.origin.toLowerCase(), zone);
    return zone;
  }
  createZone(origin, options = {}) {
    return this.addZone(new Zone(origin, options));
  }
  removeZone(origin) {
    return this.zones.delete(normalizeName(origin).toLowerCase());
  }
  zoneFor(name) {
    let best = null;
    for (const zone of this.zones.values()) {
      if (isSubdomain(name, zone.origin)) {
        if (!best || labelCount(zone.origin) > labelCount(best.origin)) best = zone;
      }
    }
    return best;
  }
  lookup(name, type, depth = 0) {
    const zone = this.zoneFor(name);
    if (!zone) return { status: 'refused', answers: [], authorities: [], additionals: [] };
    return zone.lookup(name, type);
  }
  origins() {
    return [...this.zones.values()].map((zone) => zone.origin);
  }
}
export function isDelegationPoint(zone, name) {
  const normalized = normalizeName(name);
  return isStrictSubdomain(normalized, zone.origin) && zone.get(normalized, 'NS').length > 0;
}
