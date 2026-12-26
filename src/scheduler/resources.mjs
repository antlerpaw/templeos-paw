import { assertDate, MS_PER_MINUTE } from "./datetime.mjs";
import { mergeIntervals, isFreeAt, totalBusyMinutes, maxConcurrency } from "./freebusy.mjs";
export function normalizeResource(resource) {
  return {
    id: resource.id,
    name: resource.name ?? resource.id,
    kind: resource.kind ?? "room",
    capacity: resource.capacity ?? 1,
    features: resource.features ?? [],
    location: resource.location ?? null,
    busy: mergeIntervals(resource.busy ?? []),
    costPerHour: resource.costPerHour ?? 0,
    availableFrom: resource.availableFrom ? assertDate(resource.availableFrom) : null,
    availableUntil: resource.availableUntil ? assertDate(resource.availableUntil) : null,
  };
}
export function resourceFits(resource, request) {
  const normalized = normalizeResource(resource);
  const reasons = [];
  const headcount = request.headcount ?? request.attendees?.length ?? 1;
  if (normalized.capacity < headcount) reasons.push(`capacity ${normalized.capacity} < headcount ${headcount}`);
  for (const feature of request.requiredFeatures ?? []) {
    if (!normalized.features.includes(feature)) reasons.push(`missing feature ${feature}`);
  }
  if (request.kind && normalized.kind !== request.kind) reasons.push(`kind ${normalized.kind} != ${request.kind}`);
  if (request.location && normalized.location !== request.location) reasons.push(`location ${normalized.location} != ${request.location}`);
  if (request.maxCostPerHour !== undefined && normalized.costPerHour > request.maxCostPerHour) reasons.push("over budget");
  if (request.start && request.end) {
    const start = assertDate(request.start);
    const end = assertDate(request.end);
    if (normalized.availableFrom && start < normalized.availableFrom) reasons.push("before availability window");
    if (normalized.availableUntil && end > normalized.availableUntil) reasons.push("after availability window");
    const unitsNeeded = request.units ?? 1;
    if (concurrencyDuring(normalized.busy, start, end) + unitsNeeded > concurrentCapacity(normalized)) {
      reasons.push("not free for the requested interval");
    }
  }
  return { fits: reasons.length === 0, reasons, resource: normalized };
}
function concurrentCapacity(resource) {
  return resource.kind === "room" ? 1 : resource.capacity;
}
export function concurrencyDuring(busy, start, end) {
  const s = assertDate(start).getTime();
  const e = assertDate(end).getTime();
  const overlapping = (busy ?? []).filter((i) => assertDate(i.start).getTime() < e && s < assertDate(i.end).getTime());
  if (!overlapping.length) return 0;
  return maxConcurrency(overlapping.map((i) => ({
    start: new Date(Math.max(assertDate(i.start).getTime(), s)),
    end: new Date(Math.min(assertDate(i.end).getTime(), e)),
  }))).peak;
}
export function findResources(resources, request) {
  return resources
    .map((resource) => resourceFits(resource, request))
    .filter((result) => result.fits)
    .map((result) => result.resource)
    .sort((a, b) => scoreResource(a, request) - scoreResource(b, request));
}
export function scoreResource(resource, request) {
  const normalized = normalizeResource(resource);
  const headcount = request.headcount ?? request.attendees?.length ?? 1;
  let score = Math.abs(normalized.capacity - headcount) * 2;
  score += normalized.costPerHour * 0.1;
  if (request.preferredResourceId === normalized.id) score -= 100;
  if ((request.preferredFeatures ?? []).some((f) => normalized.features.includes(f))) score -= 5;
  return score;
}
export function allocateGreedy(resources, requests) {
  const state = resources.map(normalizeResource);
  const allocations = [];
  const unallocated = [];
  const ordered = [...requests].sort((a, b) => (b.priority ?? 1) - (a.priority ?? 1) || assertDate(a.start) - assertDate(b.start));
  for (const request of ordered) {
    const candidates = findResources(state, request);
    if (!candidates.length) {
      unallocated.push({ request, reasons: explainNoResource(state, request) });
      continue;
    }
    const chosen = candidates[0];
    const allocation = makeAllocation(request, chosen);
    allocations.push(allocation);
    const target = state.find((r) => r.id === chosen.id);
    target.busy = mergeIntervals([...target.busy, { start: allocation.start, end: allocation.end }]);
  }
  return { allocations, unallocated, resources: state };
}
function makeAllocation(request, resource) {
  const start = assertDate(request.start);
  const end = request.end ? assertDate(request.end) : new Date(start.getTime() + (request.durationMinutes ?? 60) * MS_PER_MINUTE);
  return {
    id: request.id, requestId: request.id, resourceId: resource.id,
    start, end, headcount: request.headcount ?? request.attendees?.length ?? 1,
    cost: ((end - start) / 3600000) * (resource.costPerHour ?? 0),
  };
}
export function explainNoResource(resources, request) {
  return resources.map((resource) => {
    const { reasons } = resourceFits(resource, request);
    return { resourceId: resource.id, reasons };
  }).filter((entry) => entry.reasons.length);
}
export function allocateOptimal(resources, requests, options = {}) {
  const ordered = [...requests].sort((a, b) => (b.priority ?? 1) - (a.priority ?? 1));
  const timeLimitMs = options.timeLimitMs ?? 5000;
  const startedAt = Date.now();
  let best = null;
  let nodes = 0;
  const search = (index, state, allocations, value) => {
    nodes += 1;
    if (Date.now() - startedAt > timeLimitMs) return;
    if (index === ordered.length) {
      if (!best || value > best.value) best = { allocations: [...allocations], value, resources: state };
      return;
    }
    const remainingValue = ordered.slice(index).reduce((sum, r) => sum + (r.priority ?? 1), 0);
    if (best && value + remainingValue <= best.value) return;
    const request = ordered[index];
    const candidates = findResources(state, request);
    for (const candidate of candidates) {
      const nextState = state.map((r) => r.id === candidate.id
        ? { ...r, busy: mergeIntervals([...r.busy, { start: request.start, end: request.end }]) }
        : r);
      allocations.push(makeAllocation(request, candidate));
      search(index + 1, nextState, allocations, value + (request.priority ?? 1));
      allocations.pop();
    }
    search(index + 1, state, allocations, value);
  };
  search(0, resources.map(normalizeResource), [], 0);
  const allocatedIds = new Set((best?.allocations ?? []).map((a) => a.requestId));
  return {
    allocations: best?.allocations ?? [],
    unallocated: requests.filter((r) => !allocatedIds.has(r.id)).map((request) => ({ request })),
    value: best?.value ?? 0,
    nodes,
    resources: best?.resources ?? resources.map(normalizeResource),
  };
}
export class ResourcePool {
  constructor(resources = []) {
    this.resources = new Map(resources.map((r) => [r.id, normalizeResource(r)]));
    this.allocations = new Map();
    this.waitlist = [];
  }
  addResource(resource) {
    this.resources.set(resource.id, normalizeResource(resource));
    return this;
  }
  removeResource(id) {
    return this.resources.delete(id);
  }
  listResources() {
    return [...this.resources.values()];
  }
  available(request) {
    return findResources(this.listResources(), request);
  }
  book(request) {
    const candidates = this.available(request);
    if (!candidates.length) {
      if (request.waitlist) this.waitlist.push(request);
      return { ok: false, reasons: explainNoResource(this.listResources(), request), waitlisted: Boolean(request.waitlist) };
    }
    const allocation = makeAllocation(request, candidates[0]);
    const resource = this.resources.get(allocation.resourceId);
    resource.busy = mergeIntervals([...resource.busy, allocation]);
    this.allocations.set(allocation.id, allocation);
    return { ok: true, allocation };
  }
  bookSpecific(request, resourceId) {
    const resource = this.resources.get(resourceId);
    if (!resource) return { ok: false, reasons: [{ resourceId, reasons: ["unknown resource"] }] };
    const { fits, reasons } = resourceFits(resource, request);
    if (!fits) return { ok: false, reasons: [{ resourceId, reasons }] };
    const allocation = makeAllocation(request, resource);
    resource.busy = mergeIntervals([...resource.busy, allocation]);
    this.allocations.set(allocation.id, allocation);
    return { ok: true, allocation };
  }
  cancel(allocationId) {
    const allocation = this.allocations.get(allocationId);
    if (!allocation) return { ok: false, promoted: [] };
    this.allocations.delete(allocationId);
    this.rebuildBusy(allocation.resourceId);
    return { ok: true, cancelled: allocation, promoted: this.promoteWaitlist() };
  }
  rebuildBusy(resourceId) {
    const resource = this.resources.get(resourceId);
    if (!resource) return;
    const kept = [...this.allocations.values()].filter((a) => a.resourceId === resourceId);
    resource.busy = mergeIntervals(kept);
  }
  promoteWaitlist() {
    const promoted = [];
    const remaining = [];
    for (const request of this.waitlist) {
      const result = this.book({ ...request, waitlist: false });
      if (result.ok) promoted.push(result.allocation);
      else remaining.push(request);
    }
    this.waitlist = remaining;
    return promoted;
  }
  utilization(windowStart, windowEnd) {
    return this.listResources().map((resource) => {
      const allocations = [...this.allocations.values()].filter((a) => a.resourceId === resource.id);
      const busyMinutes = totalBusyMinutes(allocations, { start: windowStart, end: windowEnd });
      const windowMinutes = (assertDate(windowEnd) - assertDate(windowStart)) / MS_PER_MINUTE;
      return { resourceId: resource.id, busyMinutes, ratio: windowMinutes ? busyMinutes / windowMinutes : 0 };
    });
  }
  conflicts() {
    const problems = [];
    for (const resource of this.listResources()) {
      const allocations = [...this.allocations.values()].filter((a) => a.resourceId === resource.id);
      const { peak, peakAt } = maxConcurrency(allocations);
      if (peak > concurrentCapacity(resource)) problems.push({ resourceId: resource.id, peak, peakAt });
    }
    return problems;
  }
  snapshot() {
    return {
      resources: this.listResources().map((r) => ({ ...r, busy: r.busy.map(serializeInterval) })),
      allocations: [...this.allocations.values()].map(serializeInterval),
      waitlist: this.waitlist.map((r) => r.id),
    };
  }
}
function serializeInterval(interval) {
  return { ...interval, start: assertDate(interval.start).toISOString(), end: assertDate(interval.end).toISOString() };
}
export function resourceUtilizationReport(resources, allocations, windowStart, windowEnd) {
  const windowMinutes = (assertDate(windowEnd) - assertDate(windowStart)) / MS_PER_MINUTE;
  return resources.map((resource) => {
    const own = allocations.filter((a) => a.resourceId === resource.id);
    const busyMinutes = totalBusyMinutes(own, { start: windowStart, end: windowEnd });
    const revenue = own.reduce((sum, a) => sum + (a.cost ?? 0), 0);
    return {
      resourceId: resource.id, bookings: own.length, busyMinutes,
      utilizationRatio: windowMinutes ? busyMinutes / windowMinutes : 0,
      idleMinutes: windowMinutes - busyMinutes, revenue,
    };
  }).sort((a, b) => b.utilizationRatio - a.utilizationRatio);
}
export function suggestAlternatives(resources, request, slots = []) {
  const alternatives = [];
  for (const slot of slots) {
    const shifted = { ...request, start: slot.start, end: slot.end };
    const found = findResources(resources, shifted);
    if (found.length) alternatives.push({ start: slot.start, end: slot.end, resourceId: found[0].id });
  }
  const relaxed = { ...request, requiredFeatures: [], headcount: 1 };
  for (const resource of findResources(resources, relaxed)) {
    alternatives.push({ resourceId: resource.id, note: "fits only with relaxed features/headcount" });
  }
  return alternatives;
}
export function checkQuota(allocations, quota) {
  const byOwner = new Map();
  for (const allocation of allocations) {
    const owner = allocation.ownerId ?? allocation.requestId;
    const minutes = (assertDate(allocation.end) - assertDate(allocation.start)) / MS_PER_MINUTE;
    byOwner.set(owner, (byOwner.get(owner) ?? 0) + minutes);
  }
  return [...byOwner].map(([ownerId, minutes]) => ({
    ownerId, minutes, quotaMinutes: quota, over: minutes > quota, remaining: quota - minutes,
  }));
}
