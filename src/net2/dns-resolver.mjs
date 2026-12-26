import { DnsError } from './errors.mjs';
import { rcodeToName } from './dns-constants.mjs';
import { DnsCache } from './dns-cache.mjs';
import { buildQuery, decodeMessage, encodeMessage, isResponseTo } from './dns-message.mjs';
import { isSubdomain, normalizeName } from './dns-name.mjs';
import { reverseName } from './dns-ip.mjs';

export class DnsResolutionError extends DnsError {
  constructor(message, rcode = null, name = null) {
    super(message, 'DNS_RESOLUTION', rcode);
    this.queryName = name;
  }
}

export class StubResolver {
  constructor(options = {}) {
    if (typeof options.transport !== 'function' && typeof options.queryFn !== 'function') {
      throw new DnsError('StubResolver needs a transport(buffer, question) or queryFn(question)');
    }
    this.transport = options.transport ?? null;
    this.queryFn = options.queryFn ?? null;
    this.cache = options.cache ?? new DnsCache(options.cacheOptions);
    this.searchDomains = (options.searchDomains ?? []).map((domain) => normalizeName(domain));
    this.ndots = options.ndots ?? 1;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.maxCnameDepth = options.maxCnameDepth ?? 8;
    this.retries = options.retries ?? 0;
    this.rd = options.rd !== false;
  }

  candidateNames(name) {
    const raw = String(name).trim();
    if (raw.endsWith('.')) {
      return [normalizeName(raw)];
    }
    const dots = raw.split('.').length - 1;
    const absolute = normalizeName(raw);
    const searched = this.searchDomains.map((domain) => normalizeName(raw, domain));
    if (dots >= this.ndots) {
      return [absolute, ...searched];
    }
    return [...searched, absolute];
  }

  async exchange(question) {
    const query = buildQuery(question.name, question.type, {
      class: question.class,
      rd: this.rd,
    });
    let lastError = null;
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      try {
        const work = (async () => {
          if (this.queryFn) {
            return this.queryFn({ ...question }, query);
          }
          const wire = encodeMessage(query);
          const responseWire = await this.transport(wire, { ...question }, query);
          return Buffer.isBuffer(responseWire) || responseWire instanceof Uint8Array
            ? decodeMessage(responseWire)
            : responseWire;
        })();
        const response = await this.withTimeout(work, question);
        if (!response || typeof response !== 'object') {
          throw new DnsResolutionError('empty DNS response', null, question.name);
        }
        if (response.id !== undefined && !isResponseTo(query, response)) {
          throw new DnsResolutionError(
            `DNS response does not match query for ${question.name}`,
            null,
            question.name,
          );
        }
        return response;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  withTimeout(promise, question) {
    if (!this.timeoutMs || this.timeoutMs <= 0) {
      return promise;
    }
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(
          new DnsResolutionError(
            `DNS query timed out after ${this.timeoutMs}ms: ${question.name} ${question.type}`,
            null,
            question.name,
          ),
        );
      }, this.timeoutMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  async resolveOnce(name, type = 'A', cls = 'IN') {
    const fqdn = normalizeName(name);
    const cached = this.cache.lookup(fqdn, type, cls);
    if (cached) {
      return { ...cached, fromCache: true, answers: cached.records, authorities: [], additionals: [] };
    }
    if (type !== 'CNAME') {
      const cachedCname = this.cache.lookup(fqdn, 'CNAME', cls);
      if (cachedCname && cachedCname.kind === 'positive') {
        return {
          ...cachedCname,
          type,
          rcode: 0,
          fromCache: true,
          answers: cachedCname.records,
          authorities: [],
          additionals: [],
        };
      }
    }
    const response = await this.exchange({ name: fqdn, type, class: cls });
    this.cache.storeMessage(response);
    const rcode = response.rcode ?? 0;
    if (rcode !== 0 && rcode !== 3) {
      throw new DnsResolutionError(
        `DNS ${rcodeToName(rcode)} for ${fqdn} ${type}`,
        rcode,
        fqdn,
      );
    }
    return {
      kind: rcode === 3 ? 'negative' : 'positive',
      name: fqdn,
      type,
      class: cls,
      rcode,
      fromCache: false,
      answers: response.answers ?? [],
      authorities: response.authorities ?? [],
      additionals: response.additionals ?? [],
      records: response.answers ?? [],
      message: response,
    };
  }

  async resolve(name, type = 'A', options = {}) {
    const cls = options.class ?? 'IN';
    const candidates = options.search === false
      ? [normalizeName(name)]
      : this.candidateNames(name);
    let lastNegative = null;
    for (const candidate of candidates) {
      const result = await this.resolveWithCname(candidate, type, cls);
      if (result.records.length > 0) {
        return result;
      }
      lastNegative = result;
      if (result.rcode === 0 && candidates.length === 1) {
        return result;
      }
    }
    return lastNegative;
  }

  async resolveWithCname(name, type, cls) {
    const chain = [];
    const seen = new Set();
    let current = normalizeName(name);
    for (let depth = 0; depth <= this.maxCnameDepth; depth += 1) {
      if (seen.has(current)) {
        throw new DnsResolutionError(`CNAME loop detected at ${current}`, null, name);
      }
      seen.add(current);
      const result = await this.resolveOnce(current, type, cls);
      const answers = result.answers ?? result.records ?? [];
      const wanted = answers.filter(
        (record) => record.name === current && record.type === type,
      );
      if (wanted.length > 0 || type === 'CNAME') {
        return {
          name: normalizeName(name),
          type,
          class: cls,
          rcode: result.rcode ?? 0,
          records: type === 'CNAME' ? answers.filter((r) => r.type === 'CNAME') : wanted,
          chain,
          answers,
          authorities: result.authorities ?? [],
          additionals: result.additionals ?? [],
          fromCache: Boolean(result.fromCache),
        };
      }
      let cname = answers.find(
        (record) => record.name === current && record.type === 'CNAME',
      );
      if (!cname && type !== 'CNAME' && (result.rcode ?? 0) === 0) {
        const cnameResult = await this.resolveOnce(current, 'CNAME', cls).catch(() => null);
        const cnameAnswers = cnameResult?.answers ?? cnameResult?.records ?? [];
        cname = cnameAnswers.find((record) => record.type === 'CNAME');
        if (cname && cnameResult.rcode === 3) {
          cname = null;
        }
      }
      if (!cname) {
        return {
          name: normalizeName(name),
          type,
          class: cls,
          rcode: result.rcode ?? 0,
          records: [],
          chain,
          answers,
          authorities: result.authorities ?? [],
          additionals: result.additionals ?? [],
          fromCache: Boolean(result.fromCache),
        };
      }
      chain.push(cname);
      const inAnswer = answers.filter(
        (record) => record.name === cname.data.target && record.type === type,
      );
      if (inAnswer.length > 0) {
        return {
          name: normalizeName(name),
          type,
          class: cls,
          rcode: 0,
          records: inAnswer,
          chain,
          answers,
          authorities: result.authorities ?? [],
          additionals: result.additionals ?? [],
          fromCache: Boolean(result.fromCache),
        };
      }
      current = cname.data.target;
    }
    throw new DnsResolutionError(
      `CNAME chain too deep (>${this.maxCnameDepth}) for ${name}`,
      null,
      name,
    );
  }

  async resolve4(name, options = {}) {
    const result = await this.resolve(name, 'A', options);
    return result.records.map((record) => record.data.address);
  }

  async resolve6(name, options = {}) {
    const result = await this.resolve(name, 'AAAA', options);
    return result.records.map((record) => record.data.address);
  }

  async resolveMx(name, options = {}) {
    const result = await this.resolve(name, 'MX', options);
    return result.records
      .map((record) => ({ preference: record.data.preference, exchange: record.data.exchange }))
      .sort((a, b) => a.preference - b.preference);
  }

  async resolveTxt(name, options = {}) {
    const result = await this.resolve(name, 'TXT', options);
    return result.records.map((record) => record.data.strings.join(''));
  }

  async resolveSrv(name, options = {}) {
    const result = await this.resolve(name, 'SRV', options);
    return result.records
      .map((record) => ({ ...record.data }))
      .sort((a, b) => a.priority - b.priority || b.weight - a.weight);
  }

  async reverse(address, options = {}) {
    const name = reverseName(address);
    const result = await this.resolve(name, 'PTR', { ...options, search: false });
    return result.records.map((record) => record.data.target);
  }

  flushCache() {
    return this.cache.clear();
  }
}

export function pickWeightedSrv(records, random = Math.random) {
  if (!records || records.length === 0) {
    return null;
  }
  const sorted = [...records].sort((a, b) => a.priority - b.priority);
  const bestPriority = sorted[0].priority;
  const candidates = sorted.filter((record) => record.priority === bestPriority);
  const totalWeight = candidates.reduce((sum, record) => sum + record.weight, 0);
  if (totalWeight === 0) {
    return candidates[Math.floor(random() * candidates.length)];
  }
  let ticket = random() * totalWeight;
  for (const candidate of candidates) {
    ticket -= candidate.weight;
    if (ticket < 0) {
      return candidate;
    }
  }
  return candidates[candidates.length - 1];
}

export function isInBailiwick(recordName, zoneOrigin) {
  return isSubdomain(recordName, zoneOrigin);
}
