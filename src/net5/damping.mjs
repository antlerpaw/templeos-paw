export const DAMPING_DEFAULTS = Object.freeze({
  halfLifeMs: 15 * 60 * 1000,
  reuseThreshold: 750,
  suppressThreshold: 2000,
  maxSuppressMs: 60 * 60 * 1000,
  withdrawPenalty: 1000,
  attributeChangePenalty: 500,
  announcePenalty: 0,
});
export class RouteFlapDamping {
  constructor(options = {}) {
    this.halfLifeMs = options.halfLifeMs ?? DAMPING_DEFAULTS.halfLifeMs;
    this.reuseThreshold = options.reuseThreshold ?? DAMPING_DEFAULTS.reuseThreshold;
    this.suppressThreshold = options.suppressThreshold ?? DAMPING_DEFAULTS.suppressThreshold;
    this.maxSuppressMs = options.maxSuppressMs ?? DAMPING_DEFAULTS.maxSuppressMs;
    this.withdrawPenalty = options.withdrawPenalty ?? DAMPING_DEFAULTS.withdrawPenalty;
    this.attributeChangePenalty = options.attributeChangePenalty
      ?? DAMPING_DEFAULTS.attributeChangePenalty;
    this.enabled = options.enabled !== false;
    if (this.halfLifeMs <= 0) {
      throw new Error('halfLifeMs must be positive');
    }
    if (this.reuseThreshold >= this.suppressThreshold) {
      throw new Error('reuseThreshold must be below suppressThreshold');
    }
    this.maxPenalty = this.suppressThreshold
      * (2 ** (this.maxSuppressMs / this.halfLifeMs));
    this.entries = new Map();
    this.now = options.now ?? 0;
  }
  key(prefix, peerId) {
    return `${peerId ?? ''}|${prefix}`;
  }
  decayed(entry, now) {
    const elapsed = Math.max(0, now - entry.updatedAt);
    const factor = 0.5 ** (elapsed / this.halfLifeMs);
    return entry.penalty * factor;
  }
  entryFor(prefix, peerId, now) {
    const key = this.key(prefix, peerId);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        prefix,
        peerId: peerId ?? null,
        penalty: 0,
        suppressed: false,
        flaps: 0,
        withdraws: 0,
        announces: 0,
        attributeChanges: 0,
        updatedAt: now,
        suppressedSince: null,
        history: [],
      };
      this.entries.set(key, entry);
    }
    return entry;
  }
  refresh(entry, now) {
    entry.penalty = this.decayed(entry, now);
    entry.updatedAt = now;
    if (entry.suppressed && entry.penalty < this.reuseThreshold) {
      entry.suppressed = false;
      entry.suppressedSince = null;
      entry.history.push({ at: now, event: 'reused', penalty: entry.penalty });
      return 'reused';
    }
    return null;
  }
  penalize(prefix, peerId, kind, now = this.now) {
    this.now = Math.max(this.now, now);
    if (!this.enabled) {
      return { suppressed: false, penalty: 0, event: kind };
    }
    const entry = this.entryFor(prefix, peerId, now);
    this.refresh(entry, now);
    let penalty = 0;
    if (kind === 'withdraw') {
      penalty = this.withdrawPenalty;
      entry.withdraws++;
      entry.flaps++;
    } else if (kind === 'attribute-change') {
      penalty = this.attributeChangePenalty;
      entry.attributeChanges++;
      entry.flaps++;
    } else if (kind === 'announce') {
      entry.announces++;
    } else {
      throw new Error(`unknown damping event: ${kind}`);
    }
    entry.penalty = Math.min(this.maxPenalty, entry.penalty + penalty);
    entry.updatedAt = now;
    entry.history.push({ at: now, event: kind, penalty: entry.penalty });
    if (entry.history.length > 64) {
      entry.history.splice(0, entry.history.length - 64);
    }
    if (!entry.suppressed && entry.penalty > this.suppressThreshold) {
      entry.suppressed = true;
      entry.suppressedSince = now;
      entry.history.push({ at: now, event: 'suppressed', penalty: entry.penalty });
    }
    return {
      suppressed: entry.suppressed,
      penalty: entry.penalty,
      event: kind,
      flaps: entry.flaps,
    };
  }
  onWithdraw(prefix, peerId, now) {
    return this.penalize(prefix, peerId, 'withdraw', now);
  }
  onAnnounce(prefix, peerId, now, attributesChanged = false) {
    if (attributesChanged) {
      return this.penalize(prefix, peerId, 'attribute-change', now);
    }
    return this.penalize(prefix, peerId, 'announce', now);
  }
  isSuppressed(prefix, peerId, now = this.now) {
    if (!this.enabled) {
      return false;
    }
    const entry = this.entries.get(this.key(prefix, peerId));
    if (!entry) {
      return false;
    }
    this.refresh(entry, now);
    return entry.suppressed;
  }
  penaltyOf(prefix, peerId, now = this.now) {
    const entry = this.entries.get(this.key(prefix, peerId));
    if (!entry) {
      return 0;
    }
    return this.decayed(entry, now);
  }
  reuseAt(prefix, peerId, now = this.now) {
    const entry = this.entries.get(this.key(prefix, peerId));
    if (!entry || !entry.suppressed) {
      return null;
    }
    const penalty = this.decayed(entry, now);
    if (penalty <= this.reuseThreshold) {
      return now;
    }
    const halfLives = Math.log2(penalty / this.reuseThreshold);
    return now + halfLives * this.halfLifeMs;
  }
  tick(now) {
    this.now = Math.max(this.now, now);
    const reused = [];
    for (const entry of this.entries.values()) {
      const wasSuppressed = entry.suppressed;
      this.refresh(entry, now);
      if (wasSuppressed && !entry.suppressed) {
        reused.push({ prefix: entry.prefix, peerId: entry.peerId });
      }
    }
    return reused;
  }
  clear(prefix, peerId) {
    if (prefix === undefined) {
      this.entries.clear();
      return;
    }
    this.entries.delete(this.key(prefix, peerId));
  }
  snapshot(now = this.now) {
    const rows = [];
    for (const entry of this.entries.values()) {
      rows.push({
        prefix: entry.prefix,
        peerId: entry.peerId,
        penalty: Math.round(this.decayed(entry, now)),
        suppressed: entry.suppressed,
        flaps: entry.flaps,
        withdraws: entry.withdraws,
        announces: entry.announces,
        reuseAt: this.reuseAt(entry.prefix, entry.peerId, now),
      });
    }
    rows.sort((a, b) => b.penalty - a.penalty);
    return rows;
  }
}
