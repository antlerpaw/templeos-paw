// Relationship graph, gossip propagation and player reputation.
// Opinions travel along social edges, losing strength (and sometimes
// flipping detail) with every hop, and decay back toward neutral.

import { clamp } from './rng.mjs';

export function reputationTier(score) {
  if (score >= 60) return 'beloved';
  if (score >= 35) return 'trusted';
  if (score >= 12) return 'liked';
  if (score > -12) return 'unknown';
  if (score > -35) return 'distrusted';
  if (score > -60) return 'shunned';
  return 'reviled';
}

export function priceModifierFor(score) {
  // Beloved villagers charge less and pay more; reviled ones the reverse.
  return clamp(1 - score / 350, 0.72, 1.35);
}

export class ReputationSystem {
  constructor() {
    this.playerOpinion = new Map();
    this.edges = new Map();
    this.gossipLog = [];
    this.knownDeeds = [];
  }

  register(npcId) {
    if (!this.playerOpinion.has(npcId)) {
      this.playerOpinion.set(npcId, { score: 0, familiarity: 0, lastChangeTick: 0 });
    }
    if (!this.edges.has(npcId)) this.edges.set(npcId, new Map());
  }

  link(a, b, strength = 0.5) {
    this.register(a);
    this.register(b);
    const clamped = clamp(strength, 0.05, 1);
    this.edges.get(a).set(b, clamped);
    this.edges.get(b).set(a, clamped);
  }

  buildVillageWeb(npcs, rng) {
    for (const npc of npcs) this.register(npc.id);
    for (let i = 0; i < npcs.length; i += 1) {
      const a = npcs[i];
      const b = npcs[(i + 1) % npcs.length];
      this.link(a.id, b.id, rng.range(0.35, 0.8));
      const c = npcs[(i + 3) % npcs.length];
      if (c.id !== a.id) this.link(a.id, c.id, rng.range(0.15, 0.5));
      const partner = rng.pick(npcs);
      if (partner.id !== a.id) this.link(a.id, partner.id, rng.range(0.2, 0.65));
    }
  }

  friendsOf(npcId) {
    const edges = this.edges.get(npcId);
    if (!edges) return [];
    return [...edges.entries()]
      .map(([id, strength]) => ({ id, strength }))
      .sort((a, b) => b.strength - a.strength);
  }

  bondBetween(a, b) {
    return this.edges.get(a)?.get(b) ?? 0;
  }

  opinionOf(npcId) {
    return this.playerOpinion.get(npcId)?.score ?? 0;
  }

  familiarityOf(npcId) {
    return this.playerOpinion.get(npcId)?.familiarity ?? 0;
  }

  adjust(npcId, delta, tick = 0, reason = '') {
    this.register(npcId);
    const entry = this.playerOpinion.get(npcId);
    entry.score = clamp(entry.score + delta, -100, 100);
    entry.familiarity = clamp(entry.familiarity + Math.abs(delta) * 0.4 + 1, 0, 100);
    entry.lastChangeTick = tick;
    return { npcId, score: entry.score, tier: reputationTier(entry.score), reason };
  }

  witnessDeed(spec) {
    // A deed seen by some NPCs; each witness forms an opinion scaled by
    // how strongly they judge it, then gossip carries it onward.
    const { tick, kind, magnitude, witnessIds, rng, subject = 'player' } = spec;
    const deed = { tick, kind, magnitude, witnesses: [...witnessIds], subject };
    this.knownDeeds.push(deed);
    const direct = [];
    for (const witnessId of witnessIds) {
      const judged = magnitude * rng.range(0.75, 1.2);
      direct.push(this.adjust(witnessId, judged, tick, kind));
    }
    const spread = this.propagateGossip({
      tick, kind, magnitude, sourceIds: witnessIds, rng,
    });
    return { deed, direct, spread };
  }

  propagateGossip(spec) {
    const { tick, kind, magnitude, sourceIds, rng } = spec;
    const maxHops = spec.maxHops ?? 4;
    const visited = new Set(sourceIds);
    let frontier = sourceIds.map((id) => ({ id, strength: 1, hops: 0 }));
    const reached = [];
    while (frontier.length > 0) {
      const next = [];
      for (const node of frontier) {
        if (node.hops >= maxHops) continue;
        for (const friend of this.friendsOf(node.id)) {
          if (visited.has(friend.id)) continue;
          const carry = node.strength * friend.strength * 0.72;
          if (carry < 0.06) continue;
          if (rng && !rng.chance(0.35 + carry)) continue;
          visited.add(friend.id);
          // Distortion: retellings exaggerate or soften the deed.
          const distortion = rng ? rng.range(0.8, 1.25) : 1;
          const delta = magnitude * carry * distortion;
          const result = this.adjust(friend.id, delta, tick, `gossip:${kind}`);
          reached.push({
            npcId: friend.id, hops: node.hops + 1,
            delta: Math.round(delta * 100) / 100, score: result.score,
          });
          next.push({ id: friend.id, strength: carry, hops: node.hops + 1 });
        }
      }
      frontier = next;
    }
    const entry = {
      tick, kind, magnitude,
      sources: [...sourceIds],
      reachedCount: reached.length,
      reached,
    };
    this.gossipLog.push(entry);
    if (this.gossipLog.length > 200) this.gossipLog.shift();
    return entry;
  }

  spreadRumor(rumor, sourceId, tick, rng) {
    // A rumor with no deed behind it: opinions move at half strength.
    return this.propagateGossip({
      tick, kind: `rumor:${rumor}`, magnitude: rumor.magnitude ?? 6,
      sourceIds: [sourceId], rng,
    });
  }

  decay(tick, rate = 0.004) {
    let changed = 0;
    for (const entry of this.playerOpinion.values()) {
      if (Math.abs(entry.score) < 0.01) continue;
      const before = entry.score;
      entry.score -= entry.score * rate;
      if (Math.abs(entry.score) < 0.05) entry.score = 0;
      if (entry.score !== before) changed += 1;
      entry.familiarity = clamp(entry.familiarity - rate * 2, 0, 100);
      void tick;
    }
    return changed;
  }

  villageStanding() {
    const scores = [...this.playerOpinion.values()].map((e) => e.score);
    if (scores.length === 0) return { average: 0, tier: 'unknown', spread: 0 };
    const average = scores.reduce((a, b) => a + b, 0) / scores.length;
    const variance = scores.reduce((acc, s) => acc + (s - average) ** 2, 0) / scores.length;
    return {
      average: Math.round(average * 100) / 100,
      tier: reputationTier(average),
      spread: Math.round(Math.sqrt(variance) * 100) / 100,
      best: Math.max(...scores),
      worst: Math.min(...scores),
    };
  }

  socialClusters() {
    // Connected components of the strong-bond subgraph.
    const seen = new Set();
    const clusters = [];
    for (const id of this.edges.keys()) {
      if (seen.has(id)) continue;
      const cluster = [];
      const queue = [id];
      seen.add(id);
      while (queue.length > 0) {
        const current = queue.pop();
        cluster.push(current);
        for (const friend of this.friendsOf(current)) {
          if (friend.strength >= 0.4 && !seen.has(friend.id)) {
            seen.add(friend.id);
            queue.push(friend.id);
          }
        }
      }
      clusters.push(cluster);
    }
    return clusters.sort((a, b) => b.length - a.length);
  }

  mostInfluential() {
    let best = null;
    for (const id of this.edges.keys()) {
      const influence = this.friendsOf(id)
        .reduce((acc, friend) => acc + friend.strength, 0);
      if (!best || influence > best.influence) best = { id, influence };
    }
    return best;
  }

  dialogueTone(npcId) {
    const score = this.opinionOf(npcId);
    if (score >= 35) return 'warm';
    if (score >= 12) return 'friendly';
    if (score > -12) return 'neutral';
    if (score > -35) return 'wary';
    return 'hostile';
  }

  willTrade(npcId) {
    return this.opinionOf(npcId) > -55;
  }

  serialize() {
    return {
      playerOpinion: [...this.playerOpinion.entries()],
      edges: [...this.edges.entries()].map(([id, map]) => [id, [...map.entries()]]),
      knownDeeds: this.knownDeeds.slice(-50),
    };
  }

  static deserialize(data) {
    const system = new ReputationSystem();
    system.playerOpinion = new Map(data.playerOpinion);
    system.edges = new Map(
      data.edges.map(([id, entries]) => [id, new Map(entries)]),
    );
    system.knownDeeds = data.knownDeeds ?? [];
    return system;
  }
}

export const DEED_KINDS = Object.freeze({
  'gift-given': 8,
  'quest-completed': 14,
  'quest-failed': -10,
  'fair-trade': 3,
  'theft-witnessed': -28,
  'helped-in-danger': 22,
  'insult': -9,
  'festival-help': 10,
  'property-damage': -16,
  'rescued-animal': 12,
});

export function deedMagnitude(kind, scale = 1) {
  return (DEED_KINDS[kind] ?? 0) * scale;
}
