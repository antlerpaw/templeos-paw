import { assert, clamp, DeterministicRandom, Emitter, fail, isPrivateIp } from "./util.mjs";
import { StunAttr, StunClass, StunMessage, StunMethod, bindingRequest, errorReason } from "./stun.mjs";
import { formatCandidateAttribute, parseCandidateAttribute } from "./sdp.mjs";
export const ICE_TYPE_PREFERENCE = { host: 126, prflx: 110, srflx: 100, relay: 0 };
export const ICE_TRANSPORT_PREFERENCE = { udp: 1, tcp: 0.5 };
export function candidatePriority({ type = "host", localPreference = 65535, component = 1, protocol = "udp" } = {}) {
  const typePref = ICE_TYPE_PREFERENCE[type];
  assert(typePref !== undefined, "BAD_CANDIDATE", "unknown candidate type", { type });
  const transportFactor = protocol === "tcp" ? 0.9 : 1;
  const local = clamp(Math.round(localPreference * transportFactor), 0, 65535);
  return ((typePref << 24) | (local << 8) | (256 - component)) >>> 0;
}
export function foundationFor(candidate) {
  const base = `${candidate.type}|${candidate.protocol}|${candidate.address}|${candidate.relatedAddress || ""}`;
  let hash = 2166136261;
  for (let i = 0; i < base.length; i++) {
    hash ^= base.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return String(hash >>> 0);
}
export function makeCandidate(options) {
  const candidate = {
    foundation: options.foundation || null,
    component: options.component || 1,
    protocol: (options.protocol || "udp").toLowerCase(),
    address: options.address,
    port: options.port,
    type: options.type || "host",
    relatedAddress: options.relatedAddress || null,
    relatedPort: options.relatedPort ?? null,
    extensions: options.extensions || {},
    generation: options.generation || 0,
    networkId: options.networkId ?? 1,
    networkCost: options.networkCost ?? 0,
  };
  assert(candidate.address, "BAD_CANDIDATE", "candidate address required");
  assert(candidate.port >= 0 && candidate.port <= 65535, "BAD_CANDIDATE", "candidate port out of range");
  candidate.priority = options.priority ?? candidatePriority({
    type: candidate.type,
    localPreference: options.localPreference ?? (isPrivateIp(candidate.address) ? 65535 : 64000),
    component: candidate.component,
    protocol: candidate.protocol,
  });
  if (!candidate.foundation) candidate.foundation = foundationFor(candidate);
  return candidate;
}
export function candidateKey(c) {
  return `${c.foundation}/${c.component}/${c.protocol}/${c.address}:${c.port}/${c.type}`;
}
export function sameCandidate(a, b) {
  return candidateKey(a) === candidateKey(b);
}
export function pairPriority(controllingPriority, controlledPriority, controllingIsLocal = true) {
  const g = controllingIsLocal ? BigInt(controllingPriority >>> 0) : BigInt(controlledPriority >>> 0);
  const d = controllingIsLocal ? BigInt(controlledPriority >>> 0) : BigInt(controllingPriority >>> 0);
  const min = g < d ? g : d;
  const max = g > d ? g : d;
  const tie = g > d ? 1n : 0n;
  return (min << 32n) + (max << 1n) + tie;
}
export class CandidatePair {
  constructor(local, remote, controlling) {
    this.local = local;
    this.remote = remote;
    this.controlling = controlling;
    this.priority = pairPriority(local.priority, remote.priority, controlling);
    this.state = "waiting";
    this.nominated = false;
    this.valid = false;
    this.checksSent = 0;
    this.checksReceived = 0;
    this.lastCheckAt = null;
    this.lastConsentAt = null;
    this.rttMs = null;
    this.failures = 0;
    this.foundationPair = `${local.foundation}:${remote.foundation}`;
  }
  get id() {
    return `${candidateKey(this.local)}<->${candidateKey(this.remote)}`;
  }
  toJSON() {
    return {
      local: formatCandidateAttribute(this.local),
      remote: formatCandidateAttribute(this.remote),
      priority: this.priority.toString(),
      state: this.state,
      nominated: this.nominated,
      valid: this.valid,
      rttMs: this.rttMs,
    };
  }
}
export function formPairs(localCandidates, remoteCandidates, controlling, { maxPairs = 100 } = {}) {
  const pairs = [];
  for (const local of localCandidates) {
    for (const remote of remoteCandidates) {
      if (local.component !== remote.component) continue;
      if (local.protocol !== remote.protocol) continue;
      const localV6 = local.address.includes(":");
      const remoteV6 = remote.address.includes(":");
      if (localV6 !== remoteV6) continue;
      pairs.push(new CandidatePair(local, remote, controlling));
    }
  }
  pairs.sort((a, b) => (a.priority === b.priority ? a.id.localeCompare(b.id) : a.priority > b.priority ? -1 : 1));
  const pruned = [];
  const seenFoundations = new Set();
  for (const pair of pairs) {
    const key = `${pair.local.foundation}|${pair.remote.foundation}|${pair.local.component}`;
    if (seenFoundations.has(key) && pruned.length >= 10) continue;
    seenFoundations.add(key);
    pruned.push(pair);
    if (pruned.length >= maxPairs) break;
  }
  return pruned;
}
export class TrickleQueue extends Emitter {
  constructor() {
    super();
    this.pending = [];
    this.delivered = [];
    this.endOfCandidates = false;
    this.remoteEndOfCandidates = false;
  }
  add(candidate) {
    assert(!this.endOfCandidates, "ICE_CLOSED", "cannot trickle after end-of-candidates");
    if (this.pending.some((c) => sameCandidate(c, candidate))) return false;
    if (this.delivered.some((c) => sameCandidate(c, candidate))) return false;
    this.pending.push(candidate);
    this.emit("candidate", candidate);
    return true;
  }
  flush() {
    const out = this.pending.splice(0);
    this.delivered.push(...out);
    return out;
  }
  finish() {
    this.endOfCandidates = true;
    this.emit("endOfCandidates", null);
    return this.flush();
  }
  remoteFinish() {
    this.remoteEndOfCandidates = true;
    this.emit("remoteEndOfCandidates", null);
  }
  get gatheringComplete() {
    return this.endOfCandidates && this.pending.length === 0;
  }
}
export function gatherCandidates({ interfaces = [], srflx = null, relay = null, rng = new DeterministicRandom(11), includeTcp = false } = {}) {
  const candidates = [];
  let localPreference = 65535;
  for (const iface of interfaces) {
    candidates.push(makeCandidate({
      address: iface.address,
      port: iface.port || rng.int(49152, 65535),
      type: "host",
      protocol: "udp",
      localPreference,
      networkId: iface.networkId ?? candidates.length + 1,
    }));
    if (includeTcp) {
      candidates.push(makeCandidate({
        address: iface.address,
        port: iface.tcpPort || rng.int(49152, 65535),
        type: "host",
        protocol: "tcp",
        localPreference: localPreference - 100,
        extensions: { tcptype: "active" },
      }));
    }
    localPreference -= 1000;
  }
  if (srflx) {
    candidates.push(makeCandidate({
      address: srflx.address,
      port: srflx.port,
      type: "srflx",
      relatedAddress: srflx.relatedAddress || interfaces[0]?.address,
      relatedPort: srflx.relatedPort || interfaces[0]?.port,
    }));
  }
  if (relay) {
    candidates.push(makeCandidate({
      address: relay.address,
      port: relay.port,
      type: "relay",
      relatedAddress: relay.relatedAddress || srflx?.address || interfaces[0]?.address,
      relatedPort: relay.relatedPort || srflx?.port,
    }));
  }
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates;
}
export class IceAgent extends Emitter {
  constructor({ role = "controlling", ufrag, pwd, tieBreaker = null, rng = new DeterministicRandom(23), consentIntervalMs = 5000, consentTimeoutMs = 30000, checkIntervalMs = 50 } = {}) {
    super();
    assert(["controlling", "controlled"].includes(role), "BAD_ICE", "role must be controlling or controlled");
    assert(ufrag && ufrag.length >= 4, "BAD_ICE", "ufrag too short");
    assert(pwd && pwd.length >= 22, "BAD_ICE", "pwd too short");
    this.role = role;
    this.ufrag = ufrag;
    this.pwd = pwd;
    this.rng = rng;
    this.tieBreaker = tieBreaker ?? (BigInt(rng.nextU32()) << 32n | BigInt(rng.nextU32()));
    this.remoteUfrag = null;
    this.remotePwd = null;
    this.localCandidates = [];
    this.remoteCandidates = [];
    this.pairs = [];
    this.state = "new";
    this.selectedPair = null;
    this.nominatedPair = null;
    this.trickle = new TrickleQueue();
    this.consentIntervalMs = consentIntervalMs;
    this.consentTimeoutMs = consentTimeoutMs;
    this.checkIntervalMs = checkIntervalMs;
    this.lastConsentSentAt = null;
    this.lastConsentReceivedAt = null;
    this.consentFailures = 0;
    this.roleConflicts = 0;
    this.checkLog = [];
    this.prflxCandidates = [];
  }
  get controlling() {
    return this.role === "controlling";
  }
  setRemoteCredentials(ufrag, pwd) {
    assert(ufrag && pwd, "BAD_ICE", "remote credentials required");
    this.remoteUfrag = ufrag;
    this.remotePwd = pwd;
    this.recomputePairs();
  }
  addLocalCandidate(candidate) {
    const parsed = typeof candidate === "string" ? parseCandidateAttribute(candidate) : candidate;
    if (this.localCandidates.some((c) => sameCandidate(c, parsed))) return false;
    this.localCandidates.push(parsed);
    this.trickle.add(parsed);
    this.recomputePairs();
    return true;
  }
  addRemoteCandidate(candidate) {
    const parsed = typeof candidate === "string" ? parseCandidateAttribute(candidate) : candidate;
    if (this.remoteCandidates.some((c) => sameCandidate(c, parsed))) return false;
    this.remoteCandidates.push(parsed);
    this.recomputePairs();
    this.emit("remoteCandidate", parsed);
    return true;
  }
  addRemoteEndOfCandidates() {
    this.trickle.remoteFinish();
    this.maybeFail();
  }
  recomputePairs() {
    const previous = new Map(this.pairs.map((p) => [p.id, p]));
    const fresh = formPairs(this.localCandidates, this.remoteCandidates, this.controlling);
    this.pairs = fresh.map((pair) => {
      const old = previous.get(pair.id);
      if (old) {
        old.priority = pair.priority;
        return old;
      }
      return pair;
    });
    if (this.state === "new" && this.pairs.length) this.state = "checking";
  }
  usernameForCheck() {
    assert(this.remoteUfrag, "BAD_ICE", "remote ufrag not set");
    return `${this.remoteUfrag}:${this.ufrag}`;
  }
  makeCheck(pair, { useCandidate = false, now = 0 } = {}) {
    assert(this.remotePwd, "BAD_ICE", "remote pwd not set");
    const nominate = useCandidate && this.controlling;
    const { message, bytes } = bindingRequest({
      username: this.usernameForCheck(),
      password: this.remotePwd,
      priority: candidatePriority({ type: "prflx", localPreference: 65535, component: pair.local.component }),
      iceControlling: this.controlling ? this.tieBreaker : null,
      iceControlled: this.controlling ? null : this.tieBreaker,
      useCandidate: nominate,
      transactionId: this.rng.bytes(12),
    });
    pair.state = "in-progress";
    pair.checksSent++;
    pair.lastCheckAt = now;
    if (nominate) pair.nominated = true;
    this.checkLog.push({ at: now, pairId: pair.id, nominate, transactionId: [...message.transactionId] });
    return { message, bytes, pair, nominate };
  }
  handleCheck(bytes, sourceAddress, sourcePort, now = 0) {
    const request = StunMessage.decode(bytes);
    assert(request.method === StunMethod.BINDING && request.cls === StunClass.REQUEST, "BAD_ICE", "expected binding request");
    const username = request.getString(StunAttr.USERNAME);
    assert(username === `${this.ufrag}:${this.remoteUfrag}`, "BAD_ICE_USERNAME", "ice username mismatch", { username });
    assert(request.verifyIntegrity(this.pwd), "BAD_ICE_INTEGRITY", "ice check integrity failed");
    const remoteControlling = request.get(StunAttr.ICE_CONTROLLING);
    const remoteControlled = request.get(StunAttr.ICE_CONTROLLED);
    if (this.controlling && remoteControlling) {
      const remoteTie = remoteControlling.value.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
      this.roleConflicts++;
      if (this.tieBreaker >= remoteTie) {
        const err = request.errorResponse(487, errorReason(487));
        return { bytes: err.encode({ password: this.pwd }), roleConflict: true, switchRole: false };
      }
      this.role = "controlled";
      this.recomputePairs();
      return { bytes: null, roleConflict: true, switchRole: true, retry: true };
    }
    if (!this.controlling && remoteControlled) {
      const remoteTie = remoteControlled.value.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
      this.roleConflicts++;
      if (this.tieBreaker < remoteTie) {
        const err = request.errorResponse(487, errorReason(487));
        return { bytes: err.encode({ password: this.pwd }), roleConflict: true, switchRole: false };
      }
      this.role = "controlling";
      this.recomputePairs();
      return { bytes: null, roleConflict: true, switchRole: true, retry: true };
    }
    let remote = this.remoteCandidates.find((c) => c.address === sourceAddress && c.port === sourcePort);
    if (!remote) {
      const priority = request.getU32(StunAttr.PRIORITY) || candidatePriority({ type: "prflx" });
      remote = makeCandidate({ address: sourceAddress, port: sourcePort, type: "prflx", priority });
      this.prflxCandidates.push(remote);
      this.addRemoteCandidate(remote);
    }
    const useCandidate = Boolean(request.get(StunAttr.USE_CANDIDATE));
    const pair = this.pairs.find((p) => sameCandidate(p.remote, remote)) || this.pairs[0];
    if (pair) {
      pair.checksReceived++;
      pair.valid = true;
      pair.lastConsentAt = now;
      if (useCandidate && !this.controlling) {
        pair.nominated = true;
        this.nominatedPair = pair;
      }
    }
    this.lastConsentReceivedAt = now;
    const response = request.successResponse();
    response.addAddress(StunAttr.XOR_MAPPED_ADDRESS, sourceAddress, sourcePort, true);
    if (useCandidate && !this.controlling && pair) this.selectPair(pair, now);
    return { bytes: response.encode({ password: this.pwd }), pair, useCandidate, remote };
  }
  handleCheckResponse(bytes, pair, now = 0, sentAt = 0) {
    const response = StunMessage.decode(bytes);
    if (response.cls === StunClass.ERROR) {
      const errAttr = response.get(StunAttr.ERROR_CODE);
      const code = errAttr ? (errAttr.value[2] & 7) * 100 + errAttr.value[3] : 500;
      pair.failures++;
      pair.state = code === 487 ? "waiting" : "failed";
      if (code === 487) this.roleConflicts++;
      return { ok: false, code, reason: errorReason(code) };
    }
    assert(response.cls === StunClass.SUCCESS, "BAD_ICE", "expected binding success");
    assert(response.verifyIntegrity(this.remotePwd), "BAD_ICE_INTEGRITY", "check response integrity failed");
    pair.state = "succeeded";
    pair.valid = true;
    pair.rttMs = Math.max(0, now - sentAt);
    pair.lastConsentAt = now;
    this.lastConsentReceivedAt = now;
    if (pair.nominated && this.controlling) this.selectPair(pair, now);
    return { ok: true, pair, mapped: response.getAddress(StunAttr.XOR_MAPPED_ADDRESS, true) };
  }
  selectPair(pair, now = 0) {
    this.selectedPair = pair;
    this.nominatedPair = pair;
    pair.state = "succeeded";
    pair.valid = true;
    this.state = "connected";
    this.lastConsentReceivedAt = now;
    this.lastConsentSentAt = now;
    this.emit("selectedPair", pair);
    this.emit("state", this.state);
  }
  nominateBestPair(now = 0) {
    assert(this.controlling, "BAD_ICE", "only controlling agent nominates");
    const valid = this.pairs.filter((p) => p.valid || p.state === "succeeded");
    const best = (valid.length ? valid : this.pairs)[0];
    assert(best, "ICE_NO_PAIRS", "no candidate pairs to nominate");
    best.nominated = true;
    this.nominatedPair = best;
    return this.makeCheck(best, { useCandidate: true, now });
  }
  runChecksAgainst(peer, { now = 0, rttMs = 12, reachable = null } = {}) {
    assert(peer instanceof IceAgent, "BAD_ICE", "peer must be IceAgent");
    const results = [];
    for (const pair of this.pairs) {
      if (pair.state === "succeeded") continue;
      if (reachable && !reachable(pair)) {
        pair.state = "failed";
        pair.failures++;
        results.push({ pair, ok: false, reason: "unreachable" });
        continue;
      }
      const check = this.makeCheck(pair, { now });
      const handled = peer.handleCheck(check.bytes, pair.local.address, pair.local.port, now + Math.floor(rttMs / 2));
      if (handled.roleConflict && !handled.bytes) {
        results.push({ pair, ok: false, reason: "role-conflict-switch", switchRole: true });
        continue;
      }
      const result = this.handleCheckResponse(handled.bytes, pair, now + rttMs, now);
      results.push({ pair, ...result });
      if (result.ok && this.controlling) break;
    }
    return results;
  }
  consentCheck(now) {
    if (!this.selectedPair) return { ok: false, reason: "no-selected-pair", due: false };
    const due = this.lastConsentSentAt === null || now - this.lastConsentSentAt >= this.consentIntervalMs;
    const expired = this.lastConsentReceivedAt !== null && now - this.lastConsentReceivedAt > this.consentTimeoutMs;
    if (expired) {
      this.state = "disconnected";
      this.consentFailures++;
      this.emit("state", this.state);
      return { ok: false, reason: "consent-expired", due };
    }
    return { ok: true, due, pair: this.selectedPair };
  }
  makeConsentCheck(now) {
    const status = this.consentCheck(now);
    assert(status.ok, "ICE_CONSENT", status.reason);
    this.lastConsentSentAt = now;
    return this.makeCheck(this.selectedPair, { now });
  }
  noteConsentReceived(now) {
    this.lastConsentReceivedAt = now;
    if (this.state === "disconnected") this.state = "connected";
    if (this.selectedPair) this.selectedPair.lastConsentAt = now;
  }
  maybeFail() {
    if (this.trickle.remoteEndOfCandidates && this.pairs.length && this.pairs.every((p) => p.state === "failed")) {
      this.state = "failed";
      this.emit("state", this.state);
      return true;
    }
    return false;
  }
  restart(newUfrag, newPwd) {
    this.ufrag = newUfrag;
    this.pwd = newPwd;
    this.selectedPair = null;
    this.nominatedPair = null;
    this.pairs = [];
    this.remoteCandidates = [];
    this.state = "new";
    this.trickle = new TrickleQueue();
    this.emit("restart", { ufrag: newUfrag });
  }
  stats() {
    return {
      role: this.role,
      state: this.state,
      localCandidates: this.localCandidates.length,
      remoteCandidates: this.remoteCandidates.length,
      pairs: this.pairs.length,
      succeededPairs: this.pairs.filter((p) => p.state === "succeeded").length,
      failedPairs: this.pairs.filter((p) => p.state === "failed").length,
      checksSent: this.pairs.reduce((a, p) => a + p.checksSent, 0),
      roleConflicts: this.roleConflicts,
      selectedPair: this.selectedPair ? this.selectedPair.toJSON() : null,
    };
  }
}
export function simulateIcePair({ controllingCandidates, controlledCandidates, reachable = null, rttMs = 10, rngSeed = 99 } = {}) {
  const rng = new DeterministicRandom(rngSeed);
  const controlling = new IceAgent({ role: "controlling", ufrag: "ctrlUfrag", pwd: "controlling-password-123456", rng: new DeterministicRandom(rngSeed + 1) });
  const controlled = new IceAgent({ role: "controlled", ufrag: "ctldUfrag", pwd: "controlled-password-1234567", rng: new DeterministicRandom(rngSeed + 2) });
  controlling.setRemoteCredentials(controlled.ufrag, controlled.pwd);
  controlled.setRemoteCredentials(controlling.ufrag, controlling.pwd);
  for (const c of controllingCandidates) { controlling.addLocalCandidate(c); controlled.addRemoteCandidate(c); }
  for (const c of controlledCandidates) { controlled.addLocalCandidate(c); controlling.addRemoteCandidate(c); }
  controlling.trickle.finish();
  controlled.trickle.finish();
  const checks = controlling.runChecksAgainst(controlled, { now: 0, rttMs, reachable });
  assert(checks.some((r) => r.ok), "ICE_FAILED", "no connectivity check succeeded");
  const nomination = controlling.nominateBestPair(100);
  const handled = controlled.handleCheck(nomination.bytes, nomination.pair.local.address, nomination.pair.local.port, 105);
  const response = controlling.handleCheckResponse(handled.bytes, nomination.pair, 100 + rttMs, 100);
  assert(response.ok, "ICE_FAILED", "nomination failed");
  void rng;
  return { controlling, controlled, checks, selectedPair: controlling.selectedPair };
}
export { formatCandidateAttribute, parseCandidateAttribute };
export function iceFail(message) {
  fail("ICE_FAILED", message);
}
