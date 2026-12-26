import { parseIPv4, formatIPv4, normalizePrefix, ipVersion } from './ip.mjs';

export const ORIGINS = Object.freeze({ igp: 0, egp: 1, incomplete: 2 });
export const ORIGIN_NAMES = Object.freeze(['igp', 'egp', 'incomplete']);
export const ATTR = Object.freeze({
  ORIGIN: 1,
  AS_PATH: 2,
  NEXT_HOP: 3,
  MED: 4,
  LOCAL_PREF: 5,
  ATOMIC_AGGREGATE: 6,
  AGGREGATOR: 7,
  COMMUNITY: 8,
  ORIGINATOR_ID: 9,
  CLUSTER_LIST: 10,
  MP_REACH: 14,
  MP_UNREACH: 15,
  EXTENDED_COMMUNITY: 16,
  AS4_PATH: 17,
  AS4_AGGREGATOR: 18,
  LARGE_COMMUNITY: 32,
});
export const WELL_KNOWN_COMMUNITIES = Object.freeze({
  '65535:65281': 'no-export',
  '65535:65282': 'no-advertise',
  '65535:65283': 'no-export-subconfed',
  '65535:65284': 'no-peer',
  '65535:0': 'graceful-shutdown',
  '65535:666': 'blackhole',
});
export const COMMUNITY_BY_NAME = Object.freeze({
  'no-export': '65535:65281',
  'no-advertise': '65535:65282',
  'no-export-subconfed': '65535:65283',
  'no-peer': '65535:65284',
  'graceful-shutdown': '65535:0',
  blackhole: '65535:666',
});
export class AttributeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AttributeError';
  }
}
function fail(message) {
  throw new AttributeError(message);
}
export function validateAsn(asn, label = 'ASN') {
  if (!Number.isInteger(asn) || asn < 0 || asn > 4294967295) {
    fail(`${label} out of range: ${asn}`);
  }
  return asn;
}
export function isPrivateAsn(asn) {
  validateAsn(asn);
  if (asn >= 64512 && asn <= 65534) {
    return true;
  }
  if (asn >= 4200000000 && asn <= 4294967294) {
    return true;
  }
  return false;
}
export function isReservedAsn(asn) {
  validateAsn(asn);
  return asn === 0 || asn === 23456 || asn === 65535 || asn === 4294967295;
}
export function asDotNotation(asn) {
  validateAsn(asn);
  if (asn <= 65535) {
    return String(asn);
  }
  return `${Math.floor(asn / 65536)}.${asn % 65536}`;
}
export function parseAsn(text) {
  if (typeof text === 'number') {
    return validateAsn(text);
  }
  if (typeof text !== 'string') {
    fail(`invalid ASN: ${text}`);
  }
  const trimmed = text.trim();
  if (/^[0-9]+$/.test(trimmed)) {
    return validateAsn(Number(trimmed));
  }
  const match = /^([0-9]+)\.([0-9]+)$/.exec(trimmed);
  if (match) {
    const hi = Number(match[1]);
    const lo = Number(match[2]);
    if (hi > 65535 || lo > 65535) {
      fail(`invalid asdot ASN: ${text}`);
    }
    return validateAsn(hi * 65536 + lo);
  }
  fail(`invalid ASN: ${text}`);
}
export function normalizeOrigin(origin) {
  if (typeof origin === 'number') {
    if (origin < 0 || origin > 2 || !Number.isInteger(origin)) {
      fail(`invalid origin code: ${origin}`);
    }
    return ORIGIN_NAMES[origin];
  }
  const lower = String(origin).toLowerCase();
  if (lower === 'i') return 'igp';
  if (lower === 'e') return 'egp';
  if (lower === '?') return 'incomplete';
  if (!(lower in ORIGINS)) {
    fail(`invalid origin: ${origin}`);
  }
  return lower;
}
export function originCode(origin) {
  return ORIGINS[normalizeOrigin(origin)];
}
export function originRank(origin) {
  return originCode(origin);
}
export function originSymbol(origin) {
  const name = normalizeOrigin(origin);
  if (name === 'igp') return 'i';
  if (name === 'egp') return 'e';
  return '?';
}
export const SEGMENT_TYPES = Object.freeze({
  'as-set': 1,
  'as-sequence': 2,
  'confed-sequence': 3,
  'confed-set': 4,
});
export const SEGMENT_NAMES = Object.freeze({
  1: 'as-set',
  2: 'as-sequence',
  3: 'confed-sequence',
  4: 'confed-set',
});
export function normalizeSegmentType(type) {
  if (typeof type === 'number') {
    const name = SEGMENT_NAMES[type];
    if (!name) {
      fail(`invalid AS_PATH segment type: ${type}`);
    }
    return name;
  }
  const aliases = {
    set: 'as-set',
    seq: 'as-sequence',
    sequence: 'as-sequence',
    'confed-seq': 'confed-sequence',
    'confed-set': 'confed-set',
  };
  const name = aliases[type] || type;
  if (!(name in SEGMENT_TYPES)) {
    fail(`invalid AS_PATH segment type: ${type}`);
  }
  return name;
}
export function makeSegment(type, asns) {
  const name = normalizeSegmentType(type);
  if (!Array.isArray(asns)) {
    fail('segment ASNs must be an array');
  }
  const clean = asns.map((asn) => validateAsn(asn));
  if (name === 'as-set' || name === 'confed-set') {
    const unique = [...new Set(clean)].sort((a, b) => a - b);
    return { type: name, asns: unique };
  }
  return { type: name, asns: clean };
}
export function normalizeAsPath(path) {
  if (path === undefined || path === null) {
    return [];
  }
  if (!Array.isArray(path)) {
    fail('AS_PATH must be an array');
  }
  if (path.length === 0) {
    return [];
  }
  if (typeof path[0] === 'number') {
    return [makeSegment('as-sequence', path)];
  }
  const segments = [];
  for (const segment of path) {
    if (Array.isArray(segment)) {
      segments.push(makeSegment('as-sequence', segment));
    } else if (segment && typeof segment === 'object') {
      segments.push(makeSegment(segment.type || 'as-sequence', segment.asns || []));
    } else {
      fail(`invalid AS_PATH segment: ${segment}`);
    }
  }
  return segments.filter((segment) => segment.asns.length > 0);
}
export function cloneAsPath(path) {
  return normalizeAsPath(path).map((segment) => ({
    type: segment.type,
    asns: segment.asns.slice(),
  }));
}
export function flattenAsPath(path, includeConfed = true) {
  const result = [];
  for (const segment of normalizeAsPath(path)) {
    if (!includeConfed && segment.type.startsWith('confed')) {
      continue;
    }
    for (const asn of segment.asns) {
      result.push(asn);
    }
  }
  return result;
}
export function asPathLength(path) {
  let length = 0;
  for (const segment of normalizeAsPath(path)) {
    if (segment.type === 'as-sequence') {
      length += segment.asns.length;
    } else if (segment.type === 'as-set') {
      length += 1;
    }
  }
  return length;
}
export function asPathContains(path, asn) {
  validateAsn(asn);
  return flattenAsPath(path, true).includes(asn);
}
export function asPathContainsNonConfed(path, asn) {
  validateAsn(asn);
  return flattenAsPath(path, false).includes(asn);
}
export function countAsInPath(path, asn) {
  let count = 0;
  for (const value of flattenAsPath(path, true)) {
    if (value === asn) {
      count++;
    }
  }
  return count;
}
export function firstAs(path) {
  const flat = flattenAsPath(path, false);
  return flat.length === 0 ? null : flat[0];
}
export function originAs(path) {
  const segments = normalizeAsPath(path).filter((s) => !s.type.startsWith('confed'));
  if (segments.length === 0) {
    return null;
  }
  const last = segments[segments.length - 1];
  if (last.type === 'as-set') {
    return last.asns.length === 1 ? last.asns[0] : null;
  }
  return last.asns[last.asns.length - 1];
}
export function prependAs(path, asn, times = 1, confed = false) {
  validateAsn(asn);
  if (!Number.isInteger(times) || times < 0 || times > 64) {
    fail(`invalid prepend count: ${times}`);
  }
  const segments = cloneAsPath(path);
  const wanted = confed ? 'confed-sequence' : 'as-sequence';
  const additions = [];
  for (let i = 0; i < times; i++) {
    additions.push(asn);
  }
  if (segments.length > 0 && segments[0].type === wanted) {
    segments[0] = makeSegment(wanted, [...additions, ...segments[0].asns]);
  } else if (times > 0) {
    segments.unshift(makeSegment(wanted, additions));
  }
  return segments;
}
export function stripConfedSegments(path) {
  return cloneAsPath(path).filter((segment) => !segment.type.startsWith('confed'));
}
export function stripPrivateAs(path, keepIfAllPrivate = true) {
  const segments = cloneAsPath(path);
  const result = [];
  for (const segment of segments) {
    const kept = segment.asns.filter((asn) => !isPrivateAsn(asn));
    if (kept.length > 0) {
      result.push(makeSegment(segment.type, kept));
    }
  }
  if (result.length === 0 && keepIfAllPrivate) {
    return segments;
  }
  return result;
}
export function formatAsPath(path) {
  const parts = [];
  for (const segment of normalizeAsPath(path)) {
    if (segment.type === 'as-sequence') {
      parts.push(segment.asns.join(' '));
    } else if (segment.type === 'as-set') {
      parts.push(`{${segment.asns.join(',')}}`);
    } else if (segment.type === 'confed-sequence') {
      parts.push(`(${segment.asns.join(' ')})`);
    } else {
      parts.push(`[{${segment.asns.join(',')}}]`);
    }
  }
  return parts.filter((part) => part.length > 0).join(' ');
}
export function parseAsPath(text) {
  if (typeof text !== 'string') {
    fail('AS_PATH text must be a string');
  }
  const trimmed = text.trim();
  if (trimmed === '') {
    return [];
  }
  const tokens = trimmed.match(/\{[^}]*\}|\([^)]*\)|[0-9.]+/g) || [];
  const segments = [];
  let pendingSeq = [];
  const flush = () => {
    if (pendingSeq.length > 0) {
      segments.push(makeSegment('as-sequence', pendingSeq));
      pendingSeq = [];
    }
  };
  for (const token of tokens) {
    if (token.startsWith('{')) {
      flush();
      const inner = token.slice(1, -1).trim();
      const asns = inner === '' ? [] : inner.split(',').map((part) => parseAsn(part.trim()));
      segments.push(makeSegment('as-set', asns));
    } else if (token.startsWith('(')) {
      flush();
      const inner = token.slice(1, -1).trim();
      const asns = inner === '' ? [] : inner.split(/\s+/).map((part) => parseAsn(part));
      segments.push(makeSegment('confed-sequence', asns));
    } else {
      pendingSeq.push(parseAsn(token));
    }
  }
  flush();
  return segments;
}
export function asPathsEqual(a, b) {
  return formatAsPath(a) === formatAsPath(b);
}
export function parseCommunity(text) {
  if (typeof text === 'number') {
    if (!Number.isInteger(text) || text < 0 || text > 4294967295) {
      fail(`community out of range: ${text}`);
    }
    return `${Math.floor(text / 65536)}:${text % 65536}`;
  }
  if (typeof text !== 'string') {
    fail(`invalid community: ${text}`);
  }
  const trimmed = text.trim().toLowerCase();
  if (COMMUNITY_BY_NAME[trimmed]) {
    return COMMUNITY_BY_NAME[trimmed];
  }
  const match = /^([0-9]+):([0-9]+)$/.exec(trimmed);
  if (!match) {
    fail(`invalid community: ${text}`);
  }
  const hi = Number(match[1]);
  const lo = Number(match[2]);
  if (hi > 65535 || lo > 65535) {
    fail(`community part out of range: ${text}`);
  }
  return `${hi}:${lo}`;
}
export function communityToInt(community) {
  const normalized = parseCommunity(community);
  const [hi, lo] = normalized.split(':').map(Number);
  return hi * 65536 + lo;
}
export function normalizeCommunities(list) {
  if (list === undefined || list === null) {
    return [];
  }
  if (!Array.isArray(list)) {
    fail('communities must be an array');
  }
  const unique = [...new Set(list.map((item) => parseCommunity(item)))];
  unique.sort((a, b) => communityToInt(a) - communityToInt(b));
  return unique;
}
export function hasCommunity(route, community) {
  const wanted = parseCommunity(community);
  return normalizeCommunities(route.communities || []).includes(wanted);
}
export function communityName(community) {
  const normalized = parseCommunity(community);
  return WELL_KNOWN_COMMUNITIES[normalized] || normalized;
}
export function formatCommunities(list) {
  return normalizeCommunities(list).map((community) => communityName(community)).join(' ');
}
export function addCommunities(list, additions) {
  return normalizeCommunities([...(list || []), ...(additions || [])]);
}
export function removeCommunities(list, removals) {
  const banned = new Set(normalizeCommunities(removals || []));
  return normalizeCommunities(list || []).filter((community) => !banned.has(community));
}
export function parseLargeCommunity(text) {
  if (typeof text !== 'string') {
    fail(`invalid large community: ${text}`);
  }
  const parts = text.trim().split(':');
  if (parts.length !== 3) {
    fail(`large community needs three parts: ${text}`);
  }
  const values = parts.map((part) => {
    if (!/^[0-9]+$/.test(part)) {
      fail(`invalid large community part: ${part}`);
    }
    const value = Number(part);
    if (value > 4294967295) {
      fail(`large community part out of range: ${part}`);
    }
    return value;
  });
  return values.join(':');
}
export function normalizeLargeCommunities(list) {
  if (!list) {
    return [];
  }
  return [...new Set(list.map((item) => parseLargeCommunity(item)))].sort();
}
export function validateRouterId(text) {
  const octets = parseIPv4(text);
  if (octets.every((octet) => octet === 0)) {
    fail('router-id must not be 0.0.0.0');
  }
  return formatIPv4(octets);
}
export function compareRouterIds(a, b) {
  const aa = parseIPv4(a);
  const bb = parseIPv4(b);
  for (let i = 0; i < 4; i++) {
    if (aa[i] !== bb[i]) {
      return aa[i] - bb[i];
    }
  }
  return 0;
}
export function normalizeRoute(input) {
  if (!input || typeof input !== 'object') {
    fail('route must be an object');
  }
  if (!input.prefix) {
    fail('route needs a prefix');
  }
  const prefix = normalizePrefix(input.prefix);
  const version = ipVersion(prefix.split('/')[0]);
  const route = {
    prefix,
    version,
    origin: normalizeOrigin(input.origin ?? 'igp'),
    asPath: normalizeAsPath(input.asPath ?? []),
    nextHop: input.nextHop ?? null,
    med: input.med ?? null,
    localPref: input.localPref ?? 100,
    weight: input.weight ?? 0,
    communities: normalizeCommunities(input.communities ?? []),
    largeCommunities: normalizeLargeCommunities(input.largeCommunities ?? []),
    atomicAggregate: Boolean(input.atomicAggregate),
    aggregator: normalizeAggregator(input.aggregator),
    originatorId: input.originatorId ? validateRouterId(input.originatorId) : null,
    clusterList: (input.clusterList || []).map((id) => validateRouterId(id)),
    peerId: input.peerId ?? null,
    peerAs: input.peerAs ?? null,
    peerType: input.peerType ?? null,
    peerRouterId: input.peerRouterId ? validateRouterId(input.peerRouterId) : null,
    peerAddress: input.peerAddress ?? null,
    igpMetric: input.igpMetric ?? 0,
    age: input.age ?? 0,
    receivedAt: input.receivedAt ?? 0,
    locallyOriginated: Boolean(input.locallyOriginated),
    suppressed: Boolean(input.suppressed),
    valid: input.valid !== false,
    unknownAttributes: (input.unknownAttributes || []).map((attr) => ({ ...attr })),
  };
  if (route.med !== null && (!Number.isInteger(route.med) || route.med < 0 || route.med > 4294967295)) {
    fail(`MED out of range: ${route.med}`);
  }
  if (!Number.isInteger(route.localPref) || route.localPref < 0 || route.localPref > 4294967295) {
    fail(`LOCAL_PREF out of range: ${route.localPref}`);
  }
  if (!Number.isInteger(route.weight) || route.weight < 0 || route.weight > 65535) {
    fail(`weight out of range: ${route.weight}`);
  }
  if (route.peerAs !== null) {
    validateAsn(route.peerAs, 'peer ASN');
  }
  if (route.nextHop !== null && ipVersion(route.nextHop) === 0) {
    fail(`invalid next hop: ${route.nextHop}`);
  }
  return route;
}
export function normalizeAggregator(aggregator) {
  if (aggregator === undefined || aggregator === null) {
    return null;
  }
  if (typeof aggregator !== 'object') {
    fail('aggregator must be an object');
  }
  return {
    asn: validateAsn(aggregator.asn, 'aggregator ASN'),
    address: validateRouterId(aggregator.address),
  };
}
export function cloneRoute(route) {
  const normalized = normalizeRoute(route);
  normalized.asPath = cloneAsPath(normalized.asPath);
  normalized.communities = normalized.communities.slice();
  normalized.largeCommunities = normalized.largeCommunities.slice();
  normalized.clusterList = normalized.clusterList.slice();
  normalized.unknownAttributes = normalized.unknownAttributes.map((attr) => ({ ...attr }));
  if (normalized.aggregator) {
    normalized.aggregator = { ...normalized.aggregator };
  }
  return normalized;
}
export function routeKey(route) {
  const normalized = normalizeRoute(route);
  return [
    normalized.prefix,
    normalized.peerId ?? '',
    formatAsPath(normalized.asPath),
    normalized.nextHop ?? '',
  ].join('|');
}
export function routesEqual(a, b) {
  if (!a || !b) {
    return a === b;
  }
  const left = normalizeRoute(a);
  const right = normalizeRoute(b);
  const fields = ['prefix', 'origin', 'nextHop', 'med', 'localPref', 'atomicAggregate'];
  for (const field of fields) {
    if (left[field] !== right[field]) {
      return false;
    }
  }
  if (!asPathsEqual(left.asPath, right.asPath)) {
    return false;
  }
  if (left.communities.join(',') !== right.communities.join(',')) {
    return false;
  }
  return true;
}
export function describeRoute(route) {
  const normalized = normalizeRoute(route);
  const med = normalized.med === null ? '-' : String(normalized.med);
  const path = formatAsPath(normalized.asPath) || '(local)';
  const communities = formatCommunities(normalized.communities);
  const suffix = communities ? ` communities ${communities}` : '';
  return `${normalized.prefix} via ${normalized.nextHop ?? 'direct'} path ${path} origin ${originSymbol(normalized.origin)} localPref ${normalized.localPref} med ${med}${suffix}`;
}
export function aggregateRoutes(prefix, routes, aggregator) {
  if (!Array.isArray(routes) || routes.length === 0) {
    fail('aggregation needs at least one route');
  }
  const normalized = routes.map((route) => normalizeRoute(route));
  const asSet = new Set();
  let atomic = false;
  for (const route of normalized) {
    for (const asn of flattenAsPath(route.asPath, false)) {
      asSet.add(asn);
    }
    if (route.atomicAggregate) {
      atomic = true;
    }
  }
  const communities = normalizeCommunities(normalized.flatMap((route) => route.communities));
  return normalizeRoute({
    prefix,
    origin: 'incomplete',
    asPath: asSet.size > 0 ? [makeSegment('as-set', [...asSet])] : [],
    nextHop: normalized[0].nextHop,
    localPref: Math.min(...normalized.map((route) => route.localPref)),
    communities,
    atomicAggregate: atomic || normalized.length > 1,
    aggregator: aggregator || null,
    locallyOriginated: true,
  });
}
