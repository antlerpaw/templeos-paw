export class Economy {
  constructor(cfg) {
    this.gold = cfg.startingGold;
    this.lives = cfg.startingLives;
    this.interestRate = cfg.interestRate;
    this.interestCap = cfg.interestCap;
    this.sellRefundRate = cfg.sellRefundRate;
    this.waveClearBase = cfg.waveClearBase;
    this.waveClearPerWave = cfg.waveClearPerWave;
    this.totalEarned = 0;
    this.totalSpent = 0;
    this.totalInterest = 0;
    this.totalBounty = 0;
    this.ledger = [];
  }
  record(kind, amount, tick, note = "") {
    this.ledger.push({ kind, amount, tick, goldAfter: this.gold, note });
    if (this.ledger.length > 500) this.ledger.splice(0, this.ledger.length - 500);
  }
  canAfford(cost) {
    return this.gold >= cost;
  }
  spend(cost, tick = 0, note = "") {
    if (!this.canAfford(cost)) return false;
    this.gold -= cost;
    this.totalSpent += cost;
    this.record("spend", -cost, tick, note);
    return true;
  }
  earn(amount, tick = 0, kind = "earn", note = "") {
    const value = Math.max(0, Math.round(amount));
    this.gold += value;
    this.totalEarned += value;
    if (kind === "bounty") this.totalBounty += value;
    this.record(kind, value, tick, note);
    return value;
  }
  bountyFor(enemy, multiplier = 1) {
    return Math.max(1, Math.round(enemy.bounty * multiplier));
  }
  awardBounty(enemy, tick, multiplier = 1) {
    return this.earn(this.bountyFor(enemy, multiplier), tick, "bounty", enemy.type);
  }
  interestDue() {
    return Math.min(this.interestCap, Math.floor(this.gold * this.interestRate));
  }
  applyInterest(tick) {
    const due = this.interestDue();
    if (due > 0) {
      this.gold += due;
      this.totalEarned += due;
      this.totalInterest += due;
      this.record("interest", due, tick);
    }
    return due;
  }
  waveClearBonus(wave) {
    return this.waveClearBase + this.waveClearPerWave * wave;
  }
  awardWaveClear(wave, tick) {
    const bonus = this.waveClearBonus(wave);
    this.earn(bonus, tick, "waveClear", "wave " + wave);
    const interest = this.applyInterest(tick);
    return { bonus, interest };
  }
  sellRefund(invested) {
    return Math.floor(invested * this.sellRefundRate);
  }
  awardSell(invested, tick) {
    const refund = this.sellRefund(invested);
    this.earn(refund, tick, "sell");
    return refund;
  }
  loseLives(amount, tick = 0) {
    this.lives -= amount;
    this.record("leak", -amount, tick);
    return this.lives;
  }
  gainLives(amount, tick = 0) {
    this.lives += amount;
    this.record("lifeGain", amount, tick);
    return this.lives;
  }
  netWorth(towers) {
    const towerValue = towers.reduce((a, t) => a + this.sellRefund(t.invested), 0);
    return this.gold + towerValue;
  }
  summary() {
    return {
      gold: this.gold, lives: this.lives, totalEarned: this.totalEarned,
      totalSpent: this.totalSpent, totalInterest: this.totalInterest,
      totalBounty: this.totalBounty, interestDue: this.interestDue(),
    };
  }
  serialize() {
    return {
      gold: this.gold, lives: this.lives, totalEarned: this.totalEarned,
      totalSpent: this.totalSpent, totalInterest: this.totalInterest,
      totalBounty: this.totalBounty, ledger: this.ledger.slice(-100),
    };
  }
  restore(data) {
    this.gold = data.gold;
    this.lives = data.lives;
    this.totalEarned = data.totalEarned;
    this.totalSpent = data.totalSpent;
    this.totalInterest = data.totalInterest;
    this.totalBounty = data.totalBounty;
    this.ledger = (data.ledger || []).slice();
  }
}
export function paybackTicks(tower, bountyPerKillEstimate = 8) {
  const killsPerMinute = tower.stats.dps / 120;
  const income = killsPerMinute * bountyPerKillEstimate;
  if (income <= 0) return Infinity;
  return Math.round((tower.invested / income) * 600);
}
export function interestProjection(gold, waves, rate, cap, incomePerWave) {
  const out = [];
  let current = gold;
  for (let i = 0; i < waves; i++) {
    const interest = Math.min(cap, Math.floor(current * rate));
    current += interest + incomePerWave;
    out.push({ waveOffset: i + 1, interest, gold: current });
  }
  return out;
}
export function affordableTowers(gold, towerTypes) {
  return Object.entries(towerTypes)
    .filter(([, def]) => def.cost <= gold)
    .map(([type, def]) => ({ type, cost: def.cost }))
    .sort((a, b) => a.cost - b.cost);
}
