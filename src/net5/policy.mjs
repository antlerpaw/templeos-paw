import {
  parsePrefix, prefixContainsPrefix, PrefixTrie, normalizePrefix,
} from './ip.mjs';
import {
  cloneRoute, normalizeCommunities, addCommunities, removeCommunities,
  formatAsPath, prependAs, normalizeOrigin, parseCommunity, hasCommunity,
} from './attributes.mjs';

export class PolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PolicyError';
  }
}
function fail(message) {
  throw new PolicyError(message);
}
export class PrefixList {
  constructor(name = 'prefix-list') {
    this.name = name;
    this.entries = [];
  }
  add(entry) {
    const seq = entry.seq ?? (this.entries.length + 1) * 10;
    if (!Number.isInteger(seq) || seq < 0) {
      fail(`invalid prefix-list seq: ${seq}`);
    }
    if (this.entries.some((item) => item.seq === seq)) {
      fail(`duplicate prefix-list seq: ${seq}`);
    }
    const action = entry.action ?? 'permit';
    if (action !== 'permit' && action !== 'deny') {
      fail(`invalid prefix-list action: ${action}`);
    }
    const parsed = parsePrefix(entry.prefix);
    const ge = entry.ge ?? null;
    const le = entry.le ?? null;
    if (ge !== null && (ge < parsed.length || ge > parsed.maxLength)) {
      fail(`ge ${ge} invalid for ${entry.prefix}`);
    }
    if (le !== null && (le < parsed.length || le > parsed.maxLength)) {
      fail(`le ${le} invalid for ${entry.prefix}`);
    }
    if (ge !== null && le !== null && ge > le) {
      fail('ge must not exceed le');
    }
    const stored = {
      seq, action, prefix: parsed.text, ge, le,
    };
    this.entries.push(stored);
    this.entries.sort((a, b) => a.seq - b.seq);
    return stored;
  }
  permit(prefix, options = {}) {
    return this.add({ ...options, prefix, action: 'permit' });
  }
  deny(prefix, options = {}) {
    return this.add({ ...options, prefix, action: 'deny' });
  }
  remove(seq) {
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.seq !== seq);
    return this.entries.length !== before;
  }
  matchEntry(prefix) {
    const parsed = parsePrefix(prefix);
    for (const entry of this.entries) {
      if (!prefixContainsPrefix(entry.prefix, parsed.text)) {
        continue;
      }
      if (entry.ge === null && entry.le === null) {
        if (parsed.length === parsePrefix(entry.prefix).length) {
          return entry;
        }
        continue;
      }
      const low = entry.ge ?? parsePrefix(entry.prefix).length;
      const high = entry.le ?? parsePrefix(entry.prefix).maxLength;
      if (parsed.length >= low && parsed.length <= high) {
        return entry;
      }
    }
    return null;
  }
  permits(prefix) {
    const entry = this.matchEntry(prefix);
    return entry !== null && entry.action === 'permit';
  }
  evaluate(prefix) {
    const entry = this.matchEntry(prefix);
    if (entry === null) {
      return { action: 'deny', entry: null, implicit: true };
    }
    return { action: entry.action, entry, implicit: false };
  }
  describe() {
    const lines = [`prefix-list ${this.name}`];
    for (const entry of this.entries) {
      let line = `  seq ${entry.seq} ${entry.action} ${entry.prefix}`;
      if (entry.ge !== null) line += ` ge ${entry.ge}`;
      if (entry.le !== null) line += ` le ${entry.le}`;
      lines.push(line);
    }
    lines.push('  implicit deny');
    return lines.join('\n');
  }
  static from(entries, name) {
    const list = new PrefixList(name);
    for (const entry of entries) {
      list.add(entry);
    }
    return list;
  }
}
export function prefixListPermitAll(name = 'permit-all') {
  const list = new PrefixList(name);
  list.permit('0.0.0.0/0', { seq: 10, le: 32 });
  list.permit('::/0', { seq: 20, le: 128 });
  return list;
}
export class CommunityList {
  constructor(name = 'community-list') {
    this.name = name;
    this.entries = [];
  }
  add(entry) {
    const action = entry.action ?? 'permit';
    if (action !== 'permit' && action !== 'deny') {
      fail(`invalid community-list action: ${action}`);
    }
    const communities = normalizeCommunities(entry.communities || []);
    const stored = {
      seq: entry.seq ?? (this.entries.length + 1) * 10,
      action,
      communities,
      exact: Boolean(entry.exact),
    };
    this.entries.push(stored);
    this.entries.sort((a, b) => a.seq - b.seq);
    return stored;
  }
  matches(route) {
    const routeCommunities = normalizeCommunities(route.communities || []);
    for (const entry of this.entries) {
      let hit;
      if (entry.exact) {
        hit = entry.communities.length === routeCommunities.length
          && entry.communities.every((c) => routeCommunities.includes(c));
      } else {
        hit = entry.communities.every((c) => routeCommunities.includes(c));
      }
      if (hit) {
        return entry.action === 'permit';
      }
    }
    return false;
  }
}
export class AsPathList {
  constructor(name = 'as-path-list') {
    this.name = name;
    this.entries = [];
  }
  add(entry) {
    const action = entry.action ?? 'permit';
    let regex;
    try {
      regex = new RegExp(entry.pattern);
    } catch (error) {
      fail(`invalid AS path regex: ${error.message}`);
    }
    const stored = {
      seq: entry.seq ?? (this.entries.length + 1) * 10,
      action,
      pattern: entry.pattern,
      regex,
    };
    this.entries.push(stored);
    this.entries.sort((a, b) => a.seq - b.seq);
    return stored;
  }
  matches(route) {
    const text = formatAsPath(route.asPath);
    for (const entry of this.entries) {
      if (entry.regex.test(text)) {
        return entry.action === 'permit';
      }
    }
    return false;
  }
}
export function matchClause(route, match = {}) {
  const reasons = [];
  if (match.prefixList) {
    const list = match.prefixList instanceof PrefixList
      ? match.prefixList : PrefixList.from(match.prefixList);
    if (!list.permits(route.prefix)) {
      return { matched: false, reasons: [`prefix-list ${list.name} denied`] };
    }
    reasons.push('prefix-list permit');
  }
  if (match.prefix) {
    if (normalizePrefix(match.prefix) !== route.prefix) {
      return { matched: false, reasons: ['prefix mismatch'] };
    }
    reasons.push('prefix exact');
  }
  if (match.community) {
    const wanted = Array.isArray(match.community) ? match.community : [match.community];
    for (const community of wanted) {
      if (!hasCommunity(route, community)) {
        return { matched: false, reasons: [`missing community ${community}`] };
      }
    }
    reasons.push('community present');
  }
  if (match.communityList) {
    if (!match.communityList.matches(route)) {
      return { matched: false, reasons: ['community-list denied'] };
    }
    reasons.push('community-list permit');
  }
  if (match.asPathList) {
    if (!match.asPathList.matches(route)) {
      return { matched: false, reasons: ['as-path-list denied'] };
    }
    reasons.push('as-path-list permit');
  }
  if (match.asPathRegex) {
    const regex = new RegExp(match.asPathRegex);
    if (!regex.test(formatAsPath(route.asPath))) {
      return { matched: false, reasons: ['as-path regex mismatch'] };
    }
    reasons.push('as-path regex');
  }
  if (match.origin !== undefined) {
    if (route.origin !== normalizeOrigin(match.origin)) {
      return { matched: false, reasons: ['origin mismatch'] };
    }
    reasons.push('origin');
  }
  if (match.med !== undefined && route.med !== match.med) {
    return { matched: false, reasons: ['med mismatch'] };
  }
  if (match.localPref !== undefined && route.localPref !== match.localPref) {
    return { matched: false, reasons: ['local-pref mismatch'] };
  }
  if (match.peerAs !== undefined && route.peerAs !== match.peerAs) {
    return { matched: false, reasons: ['peer-as mismatch'] };
  }
  if (match.nextHop !== undefined && route.nextHop !== match.nextHop) {
    return { matched: false, reasons: ['next-hop mismatch'] };
  }
  return { matched: true, reasons };
}
export function applySet(routeInput, set = {}, context = {}) {
  const route = cloneRoute(routeInput);
  const changes = [];
  if (set.localPref !== undefined) {
    route.localPref = set.localPref;
    changes.push(`local-pref=${set.localPref}`);
  }
  if (set.med !== undefined) {
    if (typeof set.med === 'string' && (set.med.startsWith('+') || set.med.startsWith('-'))) {
      const delta = Number(set.med);
      route.med = Math.max(0, (route.med ?? 0) + delta);
    } else {
      route.med = set.med;
    }
    changes.push(`med=${route.med}`);
  }
  if (set.weight !== undefined) {
    route.weight = set.weight;
    changes.push(`weight=${set.weight}`);
  }
  if (set.community !== undefined) {
    route.communities = normalizeCommunities(set.community);
    changes.push('community set');
  }
  if (set.communityAdd) {
    route.communities = addCommunities(route.communities, set.communityAdd);
    changes.push('community added');
  }
  if (set.communityRemove) {
    route.communities = removeCommunities(route.communities, set.communityRemove);
    changes.push('community removed');
  }
  if (set.communityNone) {
    route.communities = [];
    changes.push('community cleared');
  }
  if (set.nextHop !== undefined) {
    route.nextHop = set.nextHop === 'self' ? (context.selfAddress ?? route.nextHop) : set.nextHop;
    changes.push(`next-hop=${route.nextHop}`);
  }
  if (set.origin !== undefined) {
    route.origin = normalizeOrigin(set.origin);
    changes.push(`origin=${route.origin}`);
  }
  if (set.asPathPrepend) {
    const asn = set.asPathPrependAsn ?? context.localAsn;
    if (asn === undefined) {
      fail('asPathPrepend needs an ASN');
    }
    route.asPath = prependAs(route.asPath, asn, set.asPathPrepend);
    changes.push(`prepend ${asn} x${set.asPathPrepend}`);
  }
  if (set.atomicAggregate !== undefined) {
    route.atomicAggregate = Boolean(set.atomicAggregate);
    changes.push(`atomic-aggregate=${route.atomicAggregate}`);
  }
  return { route, changes };
}
export class RouteMap {
  constructor(name = 'route-map') {
    this.name = name;
    this.clauses = [];
  }
  add(clause) {
    const action = clause.action ?? 'permit';
    if (action !== 'permit' && action !== 'deny') {
      fail(`invalid route-map action: ${action}`);
    }
    const stored = {
      seq: clause.seq ?? (this.clauses.length + 1) * 10,
      action,
      match: clause.match || {},
      set: clause.set || {},
      continueSeq: clause.continueSeq ?? null,
    };
    if (this.clauses.some((item) => item.seq === stored.seq)) {
      fail(`duplicate route-map seq: ${stored.seq}`);
    }
    this.clauses.push(stored);
    this.clauses.sort((a, b) => a.seq - b.seq);
    return stored;
  }
  permit(match = {}, set = {}, seq) {
    return this.add({ action: 'permit', match, set, seq });
  }
  deny(match = {}, seq) {
    return this.add({ action: 'deny', match, seq });
  }
  apply(routeInput, context = {}) {
    let route = cloneRoute(routeInput);
    const trace = [];
    let startIndex = 0;
    let guard = 0;
    while (startIndex < this.clauses.length && guard++ < 100) {
      let continued = false;
      for (let i = startIndex; i < this.clauses.length; i++) {
        const clause = this.clauses[i];
        const verdict = matchClause(route, clause.match);
        trace.push({ seq: clause.seq, matched: verdict.matched, reasons: verdict.reasons });
        if (!verdict.matched) {
          continue;
        }
        if (clause.action === 'deny') {
          return { action: 'deny', route: null, seq: clause.seq, trace };
        }
        const applied = applySet(route, clause.set, context);
        route = applied.route;
        trace[trace.length - 1].changes = applied.changes;
        if (clause.continueSeq !== null) {
          const next = this.clauses.findIndex((item) => item.seq >= clause.continueSeq);
          if (next < 0) {
            return { action: 'permit', route, seq: clause.seq, trace };
          }
          startIndex = next;
          continued = true;
          break;
        }
        return { action: 'permit', route, seq: clause.seq, trace };
      }
      if (!continued) {
        break;
      }
    }
    if (this.clauses.length === 0) {
      return { action: 'permit', route, seq: null, trace };
    }
    return { action: 'deny', route: null, seq: null, trace, implicit: true };
  }
  describe() {
    const lines = [`route-map ${this.name}`];
    for (const clause of this.clauses) {
      lines.push(`  seq ${clause.seq} ${clause.action} match=${JSON.stringify(clause.match)} set=${JSON.stringify(clause.set)}`);
    }
    lines.push('  implicit deny');
    return lines.join('\n');
  }
  static from(clauses, name) {
    const map = new RouteMap(name);
    for (const clause of clauses) {
      map.add(clause);
    }
    return map;
  }
}
export function applyPolicies(route, policies = {}, context = {}) {
  let current = cloneRoute(route);
  const trace = [];
  if (policies.prefixList) {
    const list = policies.prefixList instanceof PrefixList
      ? policies.prefixList : PrefixList.from(policies.prefixList);
    const verdict = list.evaluate(current.prefix);
    trace.push({ policy: 'prefix-list', action: verdict.action });
    if (verdict.action === 'deny') {
      return { action: 'deny', route: null, trace };
    }
  }
  if (policies.routeMap) {
    const map = policies.routeMap instanceof RouteMap
      ? policies.routeMap : RouteMap.from(policies.routeMap);
    const verdict = map.apply(current, context);
    trace.push({ policy: 'route-map', action: verdict.action, seq: verdict.seq });
    if (verdict.action === 'deny') {
      return { action: 'deny', route: null, trace };
    }
    current = verdict.route;
  }
  if (policies.maxPrefixLength !== undefined) {
    if (parsePrefix(current.prefix).length > policies.maxPrefixLength) {
      return { action: 'deny', route: null, trace };
    }
  }
  return { action: 'permit', route: current, trace };
}
export function buildPrefixTrie(routes) {
  const tries = { 4: new PrefixTrie(4), 6: new PrefixTrie(6) };
  for (const route of routes) {
    const version = parsePrefix(route.prefix).version;
    tries[version].insert(route.prefix, route);
  }
  return tries;
}
export function wellKnownCommunityAction(route, peerType) {
  const communities = normalizeCommunities(route.communities || []);
  if (communities.includes(parseCommunity('no-advertise'))) {
    return { advertise: false, reason: 'no-advertise' };
  }
  if (communities.includes(parseCommunity('no-export')) && peerType === 'ebgp') {
    return { advertise: false, reason: 'no-export' };
  }
  if (communities.includes(parseCommunity('no-export-subconfed'))
    && (peerType === 'ebgp' || peerType === 'confed')) {
    return { advertise: false, reason: 'no-export-subconfed' };
  }
  if (communities.includes(parseCommunity('no-peer')) && peerType === 'ebgp') {
    return { advertise: false, reason: 'no-peer' };
  }
  return { advertise: true, reason: 'ok' };
}
