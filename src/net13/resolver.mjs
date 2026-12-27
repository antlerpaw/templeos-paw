import { DnsCache } from './cache.mjs';
import { DnsError, ROOT_HINTS } from './constants.mjs';
import { makeEdns, makeQuery } from './message.mjs';
import { isSubdomain, normalizeName } from './names.mjs';
export class RecursiveResolver {
  constructor(options = {}) {
    this.cache = options.cache ?? new DnsCache(options.cacheOptions);
    this.servers = new Map();
    this.rootHints = options.rootHints ?? ROOT_HINTS;
    this.maxCnameDepth = options.maxCnameDepth ?? 8;
    this.maxReferrals = options.maxReferrals ?? 30;
    this.maxQueries = options.maxQueries ?? 64;
    this.dnssecOk = Boolean(options.dnssecOk);
    this.queryLog = [];
    for (const [zone, handler] of Object.entries(options.servers ?? {})) {
      this.registerServer(zone, handler);
    }
  }
  registerServer(zone, handler) {
    this.servers.set(normalizeName(zone).toLowerCase(), handler);
    return this;
  }
  registerAuthoritative(zoneName, server) {
    return this.registerServer(zoneName, (query) => server.handleMessage(query));
  }
  serverFor(name) {
    let best = null;
    let bestZone = null;
    for (const [zone, handler] of this.servers) {
      if (isSubdomain(name, zone)) {
        if (!bestZone || zone.length > bestZone.length) {
          best = handler;
          bestZone = zone;
        }
      }
    }
    return best ? { zone: bestZone, handler: best } : null;
  }
  async resolve(name, type = 'A', options = {}) {
    const qname = normalizeName(name);
    const qtype = String(type).toUpperCase();
    const cached = this.cache.lookup(qname, qtype);
    if (cached && !options.bypassCache) {
      if (cached.kind === 'negative') {
        return {
          status: cached.rcode === 3 ? 'nxdomain' : 'nodata',
          rcode: cached.rcode,
          answers: [],
          authorities: cached.soa ? [cached.soa] : [],
          additionals: [],
          fromCache: true,
          chain: [],
        };
      }
      return {
        status: 'ok',
        rcode: 0,
        answers: cached.records,
        authorities: [],
        additionals: [],
        fromCache: true,
        stale: cached.stale,
        chain: [],
      };
    }
    const chain = [];
    const visitedCnames = new Set();
    let currentName = qname;
    let queries = 0;
    for (let depth = 0; depth <= this.maxCnameDepth; depth += 1) {
      if (visitedCnames.has(currentName.toLowerCase())) {
        throw new DnsError(`CNAME loop at ${currentName}`, 'SERVFAIL');
      }
      visitedCnames.add(currentName.toLowerCase());
      const step = await this.iterate(currentName, qtype, options);
      queries += step.queries;
      if (queries > this.maxQueries) throw new DnsError('too many upstream queries', 'SERVFAIL');
      chain.push(...step.chain);
      const cname = step.answers.find(
        (record) => record.type === 'CNAME'
          && record.name.toLowerCase() === currentName.toLowerCase()
          && qtype !== 'CNAME',
      );
      const direct = step.answers.filter(
        (record) => record.type === qtype
          && record.name.toLowerCase() === currentName.toLowerCase(),
      );
      if (direct.length > 0 || !cname) {
        const answers = [...chain.filter((record) => record.type === 'CNAME'), ...step.answers];
        const deduped = dedupeByIdentity(answers);
        this.cache.storeMessage({
          questions: [{ name: qname, type: qtype, class: 'IN' }],
          answers: deduped,
          authorities: step.authorities,
          additionals: step.additionals,
          rcode: step.rcode,
        });
        return {
          status: step.status,
          rcode: step.rcode,
          answers: deduped,
          authorities: step.authorities,
          additionals: step.additionals,
          fromCache: false,
          chain,
          queries,
        };
      }
      chain.push(cname);
      currentName = normalizeName(cname.rdata.target);
      const cachedTarget = this.cache.lookup(currentName, qtype);
      if (cachedTarget && cachedTarget.kind === 'positive') {
        const answers = dedupeByIdentity([...chain, ...cachedTarget.records]);
        return {
          status: 'ok',
          rcode: 0,
          answers,
          authorities: [],
          additionals: [],
          fromCache: true,
          chain,
          queries,
        };
      }
    }
    throw new DnsError('CNAME chain too deep', 'SERVFAIL');
  }
  async iterate(name, type, options = {}) {
    let zone = '.';
    let handler = this.servers.get('.') ?? this.serverFor(name)?.handler;
    if (!handler) {
      return {
        status: 'servfail',
        rcode: 2,
        answers: [],
        authorities: [],
        additionals: [],
        chain: [],
        queries: 0,
      };
    }
    const chain = [];
    let queries = 0;
    const seenReferrals = new Set();
    for (let referral = 0; referral <= this.maxReferrals; referral += 1) {
      const query = makeQuery(name, type, {
        rd: false,
        cd: Boolean(options.checkingDisabled),
        edns: makeEdns({ dnssecOk: this.dnssecOk || Boolean(options.dnssecOk) }),
        id: options.id,
      });
      queries += 1;
      this.queryLog.push({ name, type, zone, at: Date.now() });
      const response = await handler(query, { resolver: this, zone });
      if (!response || response.id !== query.id) {
        throw new DnsError('upstream response id mismatch', 'SERVFAIL');
      }
      this.cache.storeRecords(response.additionals ?? []);
      if (response.rcode === 3) {
        return {
          status: 'nxdomain', rcode: 3, answers: [], authorities: response.authorities,
          additionals: response.additionals, chain, queries,
        };
      }
      if (response.rcode !== 0) {
        return {
          status: 'error', rcode: response.rcode, answers: response.answers,
          authorities: response.authorities, additionals: response.additionals, chain, queries,
        };
      }
      if ((response.answers ?? []).length > 0) {
        return {
          status: 'ok', rcode: 0, answers: response.answers,
          authorities: response.authorities, additionals: response.additionals, chain, queries,
        };
      }
      const nsRecords = (response.authorities ?? []).filter((record) => record.type === 'NS');
      const soa = (response.authorities ?? []).find((record) => record.type === 'SOA');
      if (nsRecords.length === 0) {
        return {
          status: soa ? 'nodata' : 'servfail',
          rcode: soa ? 0 : 2,
          answers: [],
          authorities: response.authorities,
          additionals: response.additionals,
          chain,
          queries,
        };
      }
      const nextZone = normalizeName(nsRecords[0].name);
      const referralKey = `${nextZone.toLowerCase()}|${name.toLowerCase()}`;
      if (seenReferrals.has(referralKey)) {
        throw new DnsError(`referral loop at ${nextZone}`, 'SERVFAIL');
      }
      seenReferrals.add(referralKey);
      if (!isSubdomain(name, nextZone)) {
        throw new DnsError(`referral to unrelated zone ${nextZone}`, 'SERVFAIL');
      }
      if (nextZone.toLowerCase() === zone.toLowerCase() && referral > 0) {
        throw new DnsError(`referral does not progress at ${nextZone}`, 'SERVFAIL');
      }
      this.cache.storeRecords(nsRecords);
      const nextHandler = this.servers.get(nextZone.toLowerCase())
        ?? this.handlerFromGlue(nsRecords, response.additionals ?? []);
      if (!nextHandler) {
        return {
          status: 'servfail', rcode: 2, answers: [], authorities: nsRecords,
          additionals: response.additionals, chain, queries,
        };
      }
      zone = nextZone;
      handler = nextHandler;
    }
    throw new DnsError('too many referrals', 'SERVFAIL');
  }
  handlerFromGlue(nsRecords, additionals) {
    for (const ns of nsRecords) {
      const glue = additionals.find(
        (record) => record.name.toLowerCase() === ns.rdata.target.toLowerCase()
          && (record.type === 'A' || record.type === 'AAAA'),
      );
      if (glue) {
        const byAddress = this.servers.get(`@${glue.rdata.address}`);
        if (byAddress) return byAddress;
      }
      const byName = this.servers.get(normalizeName(ns.rdata.target).toLowerCase());
      if (byName) return byName;
    }
    return null;
  }
  async resolveMany(requests) {
    const results = [];
    for (const request of requests) {
      try {
        results.push({ ok: true, request, result: await this.resolve(request.name, request.type) });
      } catch (error) {
        results.push({ ok: false, request, error: error.message, code: error.code ?? 'SERVFAIL' });
      }
    }
    return results;
  }
  flushCache() {
    return this.cache.flush();
  }
  stats() {
    return {
      upstreamQueries: this.queryLog.length,
      cache: this.cache.snapshotStats(),
      registeredZones: [...this.servers.keys()],
    };
  }
}
function dedupeByIdentity(records) {
  const seen = new Set();
  const out = [];
  for (const record of records) {
    const key = `${record.name.toLowerCase()}|${record.type}|${JSON.stringify(record.rdata)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(record);
  }
  return out;
}
export function buildSimulatedTree(zoneServers) {
  const resolver = new RecursiveResolver();
  for (const [zone, server] of Object.entries(zoneServers)) {
    resolver.registerAuthoritative(zone, server);
  }
  return resolver;
}
export function rootHintRecords() {
  const records = [];
  for (const hint of ROOT_HINTS) {
    records.push({ name: '.', type: 'NS', class: 'IN', ttl: 518400, rdata: { target: hint.name } });
    records.push({ name: hint.name, type: 'A', class: 'IN', ttl: 518400, rdata: { address: hint.ipv4 } });
    records.push({ name: hint.name, type: 'AAAA', class: 'IN', ttl: 518400, rdata: { address: hint.ipv6 } });
  }
  return records;
}
