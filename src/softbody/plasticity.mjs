// plasticity.mjs - tearing (strain/fatigue) and plastic creep / hardening / recovery
export class TearingManager {
  constructor(options = {}) {
    this.defaultBreakStrain = options.breakStrain ?? 0.5;
    this.fatigueRate = options.fatigueRate ?? 0;
    this.events = [];
    this.fatigue = new Map();
    this.maxBreaksPerStep = options.maxBreaksPerStep ?? Infinity;
  }
  fatigueOf(constraint) { return this.fatigue.get(constraint.id) ?? 0; }
  // Returns constraints that should be removed from the solver.
  scan(constraints, dt = 1 / 60, time = 0) {
    const broken = [];
    for (const constraint of constraints) {
      if (!constraint.enabled) continue;
      if (!constraint.tearable && constraint.breakStrain === Infinity) continue;
      const threshold = Math.min(
        constraint.breakStrain ?? Infinity, this.defaultBreakStrain === Infinity
          ? Infinity : Math.max(this.defaultBreakStrain, 0),
      );
      const effectiveThreshold = constraint.breakStrain !== Infinity
        ? constraint.breakStrain : threshold;
      const strain = Math.abs(constraint.strain ? constraint.strain() : 0);
      if (this.fatigueRate > 0 && strain > effectiveThreshold * 0.5) {
        const accumulated = this.fatigueOf(constraint)
          + this.fatigueRate * (strain / Math.max(1e-9, effectiveThreshold)) * dt;
        this.fatigue.set(constraint.id, accumulated);
        if (accumulated >= 1) {
          broken.push(constraint);
          this.events.push({
            type: 'fatigue-tear', constraintId: constraint.id,
            constraintType: constraint.type, strain, time,
          });
          continue;
        }
      }
      if (strain > effectiveThreshold) {
        broken.push(constraint);
        this.events.push({
          type: 'tear', constraintId: constraint.id,
          constraintType: constraint.type, strain, time,
        });
      }
      if (broken.length >= this.maxBreaksPerStep) break;
    }
    for (const constraint of broken) constraint.enabled = false;
    return broken;
  }
  clearEvents() { this.events.length = 0; }
  resetFatigue() { this.fatigue.clear(); }
}
export class PlasticityManager {
  constructor(options = {}) {
    this.yieldStrain = options.yieldStrain ?? 0.05;
    this.creepRate = options.creepRate ?? 2; // 1/s toward current length beyond yield
    this.maxPlasticStrain = options.maxPlasticStrain ?? 1;
    this.recoveryRate = options.recoveryRate ?? 0;
    this.hardening = options.hardening ?? 0;
    this.plasticStrain = new Map();
  }
  plasticStrainOf(constraint) { return this.plasticStrain.get(constraint.id) ?? 0; }
  update(constraints, dt) {
    let changed = 0;
    let maxPlastic = 0;
    for (const constraint of constraints) {
      if (!constraint.enabled || !constraint.plastic) continue;
      if (constraint.type !== 'distance' && constraint.type !== 'bending') continue;
      const current = constraint.currentLength();
      const elasticStrain = (current - constraint.rest) / Math.max(1e-12, constraint.restOriginal);
      const alreadyPlastic = this.plasticStrainOf(constraint);
      const effectiveYield = this.yieldStrain * (1 + this.hardening * Math.abs(alreadyPlastic));
      if (Math.abs(elasticStrain) > effectiveYield) {
        const excess = Math.abs(elasticStrain) - effectiveYield;
        const direction = Math.sign(elasticStrain);
        const deltaStrain = Math.min(excess, this.creepRate * excess * dt + excess * 0.01);
        const newPlastic = Math.max(
          -this.maxPlasticStrain,
          Math.min(this.maxPlasticStrain, alreadyPlastic + direction * deltaStrain),
        );
        this.plasticStrain.set(constraint.id, newPlastic);
        constraint.rest = constraint.restOriginal * (1 + newPlastic);
        changed++;
        maxPlastic = Math.max(maxPlastic, Math.abs(newPlastic));
      } else if (this.recoveryRate > 0 && Math.abs(alreadyPlastic) > 1e-9) {
        const recovered = alreadyPlastic * Math.max(0, 1 - this.recoveryRate * dt);
        this.plasticStrain.set(constraint.id, recovered);
        constraint.rest = constraint.restOriginal * (1 + recovered);
        changed++;
      }
    }
    return { changed, maxPlastic };
  }
  reset(constraints) {
    this.plasticStrain.clear();
    for (const constraint of constraints) {
      if (constraint.restOriginal !== undefined) constraint.rest = constraint.restOriginal;
    }
  }
}
export function markTearable(constraints, breakStrain) {
  for (const constraint of constraints) {
    constraint.tearable = true;
    constraint.breakStrain = breakStrain;
  }
  return constraints;
}
export function markPlastic(constraints) {
  for (const constraint of constraints) constraint.plastic = true;
  return constraints;
}
export function strainHistogram(constraints, buckets = 5) {
  const counts = new Array(buckets).fill(0);
  let maxStrain = 0;
  const strains = constraints.map((constraint) => {
    const strain = Math.abs(constraint.strain ? constraint.strain() : 0);
    maxStrain = Math.max(maxStrain, strain);
    return strain;
  });
  for (const strain of strains) {
    const index = maxStrain > 0
      ? Math.min(buckets - 1, Math.floor((strain / maxStrain) * buckets)) : 0;
    counts[index]++;
  }
  return { counts, maxStrain };
}
export function weakestConstraints(constraints, count = 5) {
  return [...constraints]
    .sort((a, b) => Math.abs(b.strain()) - Math.abs(a.strain()))
    .slice(0, count)
    .map((constraint) => ({
      id: constraint.id, type: constraint.type, strain: constraint.strain(),
    }));
}
export class DamageTracker {
  constructor() {
    this.damage = new Map();
    this.totalDamage = 0;
  }
  addDamage(constraintId, amount) {
    const next = Math.min(1, (this.damage.get(constraintId) ?? 0) + amount);
    this.damage.set(constraintId, next);
    this.totalDamage = [...this.damage.values()].reduce((sum, value) => sum + value, 0);
    return next;
  }
  damageOf(constraintId) { return this.damage.get(constraintId) ?? 0; }
  failed(threshold = 1) {
    return [...this.damage.entries()]
      .filter(([, value]) => value >= threshold)
      .map(([id]) => id);
  }
  heal(rate, dt) {
    for (const [id, value] of this.damage.entries()) {
      this.damage.set(id, Math.max(0, value - rate * dt));
    }
  }
  clear() { this.damage.clear(); this.totalDamage = 0; }
}
