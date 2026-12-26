import {
  normalizeRoute, asPathLength, originRank, firstAs, compareRouterIds, formatAsPath,
} from './attributes.mjs';
import { compareIp } from './ip.mjs';

export const BEST_PATH_STEPS = Object.freeze([
  'valid', 'weight', 'local-pref', 'locally-originated', 'as-path-length',
  'origin', 'med', 'ebgp-over-ibgp', 'igp-metric', 'oldest-ebgp',
  'router-id', 'neighbor-address',
]);
export class BestPathError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BestPathError';
  }
}
function cmpNumber(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
export function peerTypeOf(route) {
  if (route.peerType) {
    return route.peerType;
  }
  if (route.locallyOriginated) {
    return 'local';
  }
  return 'ebgp';
}
export function neighborAs(route) {
  if (route.peerAs !== null && route.peerAs !== undefined) {
    return route.peerAs;
  }
  return firstAs(route.asPath);
}
export function isRouteValid(route, options = {}) {
  const normalized = normalizeRoute(route);
  if (!normalized.valid) {
    return { valid: false, reason: 'marked invalid' };
  }
  if (normalized.suppressed && !options.ignoreSuppressed) {
    return { valid: false, reason: 'suppressed by damping' };
  }
  if (!normalized.nextHop && !normalized.locallyOriginated) {
    return { valid: false, reason: 'missing next hop' };
  }
  if (options.reachableNextHops) {
    const reachable = new Set(options.reachableNextHops);
    if (normalized.nextHop && !reachable.has(normalized.nextHop)) {
      return { valid: false, reason: `next hop ${normalized.nextHop} unreachable` };
    }
  }
  if (options.localAsn !== undefined && !normalized.locallyOriginated) {
    const flat = normalized.asPath.flatMap((segment) => segment.asns);
    if (flat.includes(options.localAsn) && normalized.peerType === 'ebgp') {
      return { valid: false, reason: 'AS loop' };
    }
  }
  return { valid: true, reason: 'ok' };
}
export function compareRoutes(aInput, bInput, options = {}) {
  const a = normalizeRoute(aInput);
  const b = normalizeRoute(bInput);
  const steps = [];
  const decide = (step, result, detail) => {
    steps.push({ step, result, detail });
    return { result, step, steps, winner: result < 0 ? a : b };
  };
  const validA = isRouteValid(a, options).valid;
  const validB = isRouteValid(b, options).valid;
  if (validA !== validB) {
    return decide('valid', validA ? -1 : 1, 'valid route wins');
  }
  if (a.weight !== b.weight) {
    return decide('weight', cmpNumber(b.weight, a.weight),
      `weight ${a.weight} vs ${b.weight}, higher wins`);
  }
  steps.push({ step: 'weight', result: 0, detail: `both ${a.weight}` });
  if (a.localPref !== b.localPref) {
    return decide('local-pref', cmpNumber(b.localPref, a.localPref),
      `localPref ${a.localPref} vs ${b.localPref}, higher wins`);
  }
  steps.push({ step: 'local-pref', result: 0, detail: `both ${a.localPref}` });
  const localA = a.locallyOriginated ? 1 : 0;
  const localB = b.locallyOriginated ? 1 : 0;
  if (localA !== localB) {
    return decide('locally-originated', localA ? -1 : 1, 'locally originated wins');
  }
  const lenA = asPathLength(a.asPath);
  const lenB = asPathLength(b.asPath);
  if (lenA !== lenB) {
    return decide('as-path-length', cmpNumber(lenA, lenB),
      `path length ${lenA} vs ${lenB}, shorter wins`);
  }
  steps.push({ step: 'as-path-length', result: 0, detail: `both ${lenA}` });
  const originA = originRank(a.origin);
  const originB = originRank(b.origin);
  if (originA !== originB) {
    return decide('origin', cmpNumber(originA, originB),
      `origin ${a.origin} vs ${b.origin}, igp<egp<incomplete`);
  }
  steps.push({ step: 'origin', result: 0, detail: `both ${a.origin}` });
  const sameNeighborAs = neighborAs(a) !== null && neighborAs(a) === neighborAs(b);
  const compareMed = options.alwaysCompareMed || sameNeighborAs
    || (a.locallyOriginated && b.locallyOriginated);
  if (compareMed) {
    const medA = a.med === null ? (options.missingMedAsWorst ? 4294967295 : 0) : a.med;
    const medB = b.med === null ? (options.missingMedAsWorst ? 4294967295 : 0) : b.med;
    if (medA !== medB) {
      return decide('med', cmpNumber(medA, medB), `med ${medA} vs ${medB}, lower wins`);
    }
    steps.push({ step: 'med', result: 0, detail: `both ${medA}` });
  } else {
    steps.push({
      step: 'med', result: 0,
      detail: `skipped, neighbor AS ${neighborAs(a)} vs ${neighborAs(b)}`,
    });
  }
  const typeRank = { local: 0, ebgp: 1, confed: 1, ibgp: 2 };
  const rankA = typeRank[peerTypeOf(a)] ?? 2;
  const rankB = typeRank[peerTypeOf(b)] ?? 2;
  if (rankA !== rankB) {
    return decide('ebgp-over-ibgp', cmpNumber(rankA, rankB),
      `${peerTypeOf(a)} vs ${peerTypeOf(b)}`);
  }
  steps.push({ step: 'ebgp-over-ibgp', result: 0, detail: `both ${peerTypeOf(a)}` });
  if (a.igpMetric !== b.igpMetric) {
    return decide('igp-metric', cmpNumber(a.igpMetric, b.igpMetric),
      `igp metric ${a.igpMetric} vs ${b.igpMetric}, lower wins`);
  }
  steps.push({ step: 'igp-metric', result: 0, detail: `both ${a.igpMetric}` });
  if (!options.ignoreOldest && peerTypeOf(a) === 'ebgp' && peerTypeOf(b) === 'ebgp') {
    if (a.receivedAt !== b.receivedAt) {
      return decide('oldest-ebgp', cmpNumber(a.receivedAt, b.receivedAt),
        `received ${a.receivedAt} vs ${b.receivedAt}, oldest wins`);
    }
  }
  steps.push({ step: 'oldest-ebgp', result: 0, detail: 'tie or not both eBGP' });
  const ridA = a.originatorId || a.peerRouterId;
  const ridB = b.originatorId || b.peerRouterId;
  if (ridA && ridB && ridA !== ridB) {
    return decide('router-id', compareRouterIds(ridA, ridB),
      `router-id ${ridA} vs ${ridB}, lower wins`);
  }
  steps.push({ step: 'router-id', result: 0, detail: 'tie or missing' });
  const addrA = a.peerAddress || a.nextHop;
  const addrB = b.peerAddress || b.nextHop;
  if (addrA && addrB && addrA !== addrB) {
    try {
      return decide('neighbor-address', compareIp(addrA, addrB),
        `neighbor ${addrA} vs ${addrB}, lower wins`);
    } catch {
      steps.push({ step: 'neighbor-address', result: 0, detail: 'uncomparable' });
    }
  }
  const peerA = String(a.peerId ?? '');
  const peerB = String(b.peerId ?? '');
  if (peerA !== peerB) {
    return decide('neighbor-address', peerA < peerB ? -1 : 1, 'peer id tie-break');
  }
  return { result: 0, step: 'identical', steps, winner: a };
}
export function deterministicBest(routes, options = {}) {
  const normalized = routes.map((route) => normalizeRoute(route));
  const valid = normalized.filter((route) => isRouteValid(route, options).valid);
  if (valid.length === 0) {
    return { best: null, ranked: [], explanation: [], groups: [] };
  }
  const groups = new Map();
  for (const route of valid) {
    const key = String(neighborAs(route));
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(route);
  }
  const groupWinners = [];
  const groupReport = [];
  for (const [asn, members] of [...groups.entries()].sort()) {
    const sorted = members.slice().sort(
      (x, y) => compareRoutes(x, y, { ...options, alwaysCompareMed: true }).result,
    );
    groupWinners.push(sorted[0]);
    groupReport.push({ neighborAs: asn, candidates: members.length, winner: sorted[0] });
  }
  const ranked = groupWinners.slice().sort(
    (x, y) => compareRoutes(x, y, { ...options, alwaysCompareMed: false }).result,
  );
  const best = ranked[0];
  let explanation = [];
  if (ranked.length > 1) {
    explanation = compareRoutes(best, ranked[1], options).steps;
  }
  const rest = valid.filter((route) => route !== best);
  rest.sort((x, y) => compareRoutes(x, y, options).result);
  return { best, ranked: [best, ...rest], explanation, groups: groupReport };
}
export function selectBest(routes, options = {}) {
  const normalized = routes.map((route) => normalizeRoute(route));
  const valid = normalized.filter((route) => isRouteValid(route, options).valid);
  if (valid.length === 0) {
    return { best: null, ranked: [], explanation: [] };
  }
  if (options.deterministicMed) {
    return deterministicBest(valid, options);
  }
  const ranked = valid.slice().sort((x, y) => compareRoutes(x, y, options).result);
  let explanation = [];
  if (ranked.length > 1) {
    explanation = compareRoutes(ranked[0], ranked[1], options).steps;
  }
  return { best: ranked[0], ranked, explanation };
}
export function multipathCandidates(routes, options = {}) {
  const { best, ranked } = selectBest(routes, options);
  if (!best) {
    return [];
  }
  const maxPaths = options.maxPaths ?? 4;
  const result = [best];
  for (const route of ranked.slice(1)) {
    if (result.length >= maxPaths) {
      break;
    }
    const sameWeight = route.weight === best.weight;
    const sameLocalPref = route.localPref === best.localPref;
    const sameLength = asPathLength(route.asPath) === asPathLength(best.asPath);
    const sameOrigin = route.origin === best.origin;
    const sameMed = (route.med ?? 0) === (best.med ?? 0);
    const sameType = peerTypeOf(route) === peerTypeOf(best);
    const sameNeighbor = options.multipathRelax
      || neighborAs(route) === neighborAs(best);
    if (sameWeight && sameLocalPref && sameLength && sameOrigin
      && sameMed && sameType && sameNeighbor) {
      result.push(route);
    }
  }
  return result;
}
export function explainBest(routes, options = {}) {
  const { best, ranked, explanation } = selectBest(routes, options);
  if (!best) {
    return 'no valid route';
  }
  const lines = [];
  lines.push(`best ${best.prefix} via ${best.nextHop} path ${formatAsPath(best.asPath) || '(local)'}`);
  lines.push(`candidates ${ranked.length}`);
  for (const step of explanation) {
    lines.push(`  ${step.step}: ${step.detail}`);
  }
  for (const route of ranked.slice(1)) {
    const verdict = compareRoutes(best, route, options);
    lines.push(`  beats peer ${route.peerId ?? '?'} at ${verdict.step}`);
  }
  return lines.join('\n');
}
export function groupByPrefix(routes) {
  const groups = new Map();
  for (const route of routes) {
    const normalized = normalizeRoute(route);
    if (!groups.has(normalized.prefix)) {
      groups.set(normalized.prefix, []);
    }
    groups.get(normalized.prefix).push(normalized);
  }
  return groups;
}
export function bestPerPrefix(routes, options = {}) {
  const result = new Map();
  for (const [prefix, members] of groupByPrefix(routes)) {
    const { best } = selectBest(members, options);
    if (best) {
      result.set(prefix, best);
    }
  }
  return result;
}
