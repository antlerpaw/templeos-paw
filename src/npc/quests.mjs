// Procedural quests: deliver, collect, visit, clear a target on the map.
// Rewards scale with distance, quantity and giver level; quests can chain.

import { clamp, distance, IdAllocator } from './rng.mjs';
import { ITEMS } from './trading.mjs';

export const QuestType = Object.freeze({
  DELIVER: 'deliver',
  COLLECT: 'collect',
  VISIT: 'visit',
  CLEAR: 'clear',
});

export const QuestState = Object.freeze({
  OFFERED: 'offered',
  ACTIVE: 'active',
  READY: 'ready',
  COMPLETED: 'completed',
  FAILED: 'failed',
  ABANDONED: 'abandoned',
});

const VERB_PHRASES = {
  deliver: (q) => `carry ${q.qty} x ${ITEMS[q.itemId].name} to ${q.targetName}`,
  collect: (q) => `gather ${q.qty} x ${ITEMS[q.itemId].name} and bring them to me`,
  visit: (q) => `walk to ${q.targetName} and see that all is well`,
  clear: (q) => `drive the ${q.targetName} away from the marked spot`,
};

export class Quest {
  constructor(spec) {
    this.id = spec.id;
    this.type = spec.type;
    this.giverId = spec.giverId;
    this.giverName = spec.giverName;
    this.itemId = spec.itemId ?? null;
    this.qty = spec.qty ?? 1;
    this.target = spec.target ?? null;
    this.targetName = spec.targetName ?? 'the marked place';
    this.targetNpcId = spec.targetNpcId ?? null;
    this.rewardMarks = spec.rewardMarks;
    this.rewardItems = spec.rewardItems ?? [];
    this.reputationReward = spec.reputationReward ?? 8;
    this.createdTick = spec.createdTick ?? 0;
    this.deadlineTick = spec.deadlineTick ?? null;
    this.state = QuestState.OFFERED;
    this.progress = 0;
    this.chainId = spec.chainId ?? null;
    this.chainStep = spec.chainStep ?? 0;
    this.chainLength = spec.chainLength ?? 1;
    this.difficulty = spec.difficulty ?? 1;
  }

  describe() {
    return VERB_PHRASES[this.type](this);
  }

  get objectiveMet() {
    return this.progress >= this.qty;
  }

  advance(amount = 1) {
    if (this.state !== QuestState.ACTIVE) return this.state;
    this.progress = Math.min(this.qty, this.progress + amount);
    if (this.objectiveMet) this.state = QuestState.READY;
    return this.state;
  }

  checkInventory(inventory) {
    if (this.type !== QuestType.COLLECT && this.type !== QuestType.DELIVER) {
      return this.objectiveMet;
    }
    if (this.state !== QuestState.ACTIVE) return this.objectiveMet;
    this.progress = Math.min(this.qty, inventory.count(this.itemId));
    if (this.objectiveMet) this.state = QuestState.READY;
    return this.objectiveMet;
  }

  checkPosition(position, radius = 1.6) {
    if (!this.target || this.state !== QuestState.ACTIVE) return false;
    if (this.type !== QuestType.VISIT && this.type !== QuestType.DELIVER) return false;
    if (distance(position.x, position.y, this.target.x, this.target.y) <= radius) {
      if (this.type === QuestType.VISIT) {
        this.progress = this.qty;
        this.state = QuestState.READY;
        return true;
      }
      return true;
    }
    return false;
  }

  reportCleared(targetName) {
    if (this.type !== QuestType.CLEAR || this.state !== QuestState.ACTIVE) return false;
    if (targetName && targetName !== this.targetName) return false;
    this.progress = this.qty;
    this.state = QuestState.READY;
    return true;
  }

  expire(tick) {
    if (this.deadlineTick === null) return false;
    if (this.state !== QuestState.ACTIVE && this.state !== QuestState.OFFERED) return false;
    if (tick > this.deadlineTick) {
      this.state = QuestState.FAILED;
      return true;
    }
    return false;
  }

  serialize() {
    return { ...this };
  }

  static deserialize(data) {
    const quest = new Quest(data);
    quest.state = data.state;
    quest.progress = data.progress;
    return quest;
  }
}

export class QuestGenerator {
  constructor(rng, map) {
    this.rng = rng;
    this.map = map;
    this.ids = new IdAllocator('quest');
    this.chainIds = new IdAllocator('chain');
  }

  rewardFor(base, difficulty, giverLevel, dist) {
    const scaled = base * difficulty
      * (1 + (giverLevel - 1) * 0.18)
      * (1 + Math.min(40, dist) / 90);
    return Math.max(4, Math.round(scaled * this.rng.range(0.9, 1.15)));
  }

  pickCollectItem(giver) {
    const consumes = giver.professionDef.consumes;
    const pool = consumes.length ? consumes : ['turnip'];
    return this.rng.pick(pool);
  }

  capReward(quest, giver) {
    // A giver never promises more pawmarks than they actually hold.
    const purse = Math.max(4, giver.pawmarks ?? 4);
    quest.rewardMarks = Math.min(quest.rewardMarks, purse);
    return quest;
  }

  generate(giver, context = {}) {
    return this.capReward(this.generateRaw(giver, context), giver);
  }

  generateRaw(giver, context = {}) {
    const tick = context.tick ?? 0;
    const playerPos = context.playerPos ?? { x: giver.x, y: giver.y };
    const type = context.type ?? this.rng.pickWeighted([
      { value: QuestType.COLLECT, weight: 3 },
      { value: QuestType.DELIVER, weight: 3 },
      { value: QuestType.VISIT, weight: 2 },
      { value: QuestType.CLEAR, weight: 2 },
    ]);
    const difficulty = clamp(
      0.8 + giver.level * 0.22 + this.rng.range(0, 0.5), 0.8, 3,
    );
    const base = {
      id: this.ids.allocate(),
      type,
      giverId: giver.id,
      giverName: giver.name,
      createdTick: tick,
      deadlineTick: tick + this.rng.int(1440, 4320),
      difficulty,
      chainId: context.chainId ?? null,
      chainStep: context.chainStep ?? 0,
      chainLength: context.chainLength ?? 1,
    };

    if (type === QuestType.COLLECT) {
      const itemId = this.pickCollectItem(giver);
      const qty = Math.max(1, Math.round(this.rng.int(2, 6) * difficulty));
      const reward = this.rewardFor(ITEMS[itemId].basePrice * qty * 1.35, difficulty, giver.level, 0);
      return new Quest({ ...base, itemId, qty, rewardMarks: reward, targetName: giver.name });
    }

    if (type === QuestType.DELIVER) {
      const itemId = this.rng.pick(giver.professionDef.produces);
      const recipients = (context.npcs ?? []).filter((n) => n.id !== giver.id);
      const recipient = recipients.length ? this.rng.pick(recipients) : null;
      const target = recipient
        ? { x: Math.round(recipient.x), y: Math.round(recipient.y) }
        : this.map.randomWalkable(this.rng);
      const qty = this.rng.int(1, 4);
      const dist = distance(playerPos.x, playerPos.y, target.x, target.y);
      const reward = this.rewardFor(10 + ITEMS[itemId].basePrice * qty, difficulty, giver.level, dist);
      return new Quest({
        ...base, itemId, qty, target, rewardMarks: reward,
        targetName: recipient ? recipient.name : 'the marked cottage',
        targetNpcId: recipient?.id ?? null,
      });
    }

    if (type === QuestType.VISIT) {
      const pois = this.map.pois.filter((poi) => poi.kind === 'landmark' || poi.kind === 'fields');
      const poi = pois.length ? this.rng.pick(pois) : null;
      const target = poi ? { x: poi.x, y: poi.y } : this.map.randomWalkable(this.rng);
      const dist = distance(playerPos.x, playerPos.y, target.x, target.y);
      const reward = this.rewardFor(9 + dist * 0.7, difficulty, giver.level, dist);
      return new Quest({
        ...base, qty: 1, target, rewardMarks: reward,
        targetName: poi ? poi.name : 'the far path',
      });
    }

    // CLEAR: a nuisance creature/object at a map spot.
    const spot = this.map.randomWalkable(this.rng, playerPos, 18)
      ?? this.map.randomWalkable(this.rng);
    const nuisances = ['briar-wolf', 'bell-thief crow', 'mud imp', 'thistle boar', 'ditch sprite'];
    const targetName = this.rng.pick(nuisances);
    const dist = distance(playerPos.x, playerPos.y, spot.x, spot.y);
    const reward = this.rewardFor(26 + dist, difficulty, giver.level, dist);
    return new Quest({
      ...base, qty: 1, target: spot, rewardMarks: reward, targetName,
      rewardItems: this.rng.chance(0.4)
        ? [{ itemId: this.rng.pick(['honey-jar', 'amber-bead', 'tonic-flask']), qty: 1 }]
        : [],
    });
  }

  generateChain(giver, context = {}, length = 3) {
    const chainId = this.chainIds.allocate();
    const quests = [];
    for (let step = 0; step < length; step += 1) {
      const quest = this.generate(giver, {
        ...context, chainId, chainStep: step, chainLength: length,
      });
      quest.rewardMarks = Math.round(quest.rewardMarks * (1 + step * 0.35));
      this.capReward(quest, giver);
      quest.reputationReward = 8 + step * 4;
      quests.push(quest);
    }
    return quests;
  }
}

export class QuestLog {
  constructor() {
    this.quests = new Map();
    this.completedCount = 0;
    this.failedCount = 0;
    this.totalEarned = 0;
  }

  offer(quest) {
    this.quests.set(quest.id, quest);
    return quest;
  }

  accept(questId) {
    const quest = this.quests.get(questId);
    if (!quest || quest.state !== QuestState.OFFERED) {
      return { ok: false, reason: 'not-offered' };
    }
    quest.state = QuestState.ACTIVE;
    return { ok: true, quest };
  }

  abandon(questId) {
    const quest = this.quests.get(questId);
    if (!quest || quest.state !== QuestState.ACTIVE) return { ok: false };
    quest.state = QuestState.ABANDONED;
    return { ok: true, quest };
  }

  active() {
    return [...this.quests.values()].filter(
      (q) => q.state === QuestState.ACTIVE || q.state === QuestState.READY,
    );
  }

  offered() {
    return [...this.quests.values()].filter((q) => q.state === QuestState.OFFERED);
  }

  byGiver(giverId) {
    return [...this.quests.values()].filter((q) => q.giverId === giverId);
  }

  updateProgress(context) {
    const changed = [];
    for (const quest of this.active()) {
      const before = quest.state;
      if (quest.type === QuestType.COLLECT) quest.checkInventory(context.inventory);
      if (context.playerPos) quest.checkPosition(context.playerPos);
      if (quest.expire(context.tick)) {
        this.failedCount += 1;
        changed.push({ quest, event: 'failed' });
      } else if (quest.state !== before) {
        changed.push({ quest, event: quest.state });
      }
    }
    return changed;
  }

  complete(questId, player, giver, opts = {}) {
    // Atomic hand-in: goods and reward move only if every check passes.
    const quest = this.quests.get(questId);
    if (!quest) return { ok: false, reason: 'unknown-quest' };
    if (quest.state === QuestState.ACTIVE) {
      quest.checkInventory(player.inventory);
      if (contextPositionOk(quest, player)) quest.checkPosition(player);
    }
    if (quest.state !== QuestState.READY) {
      return { ok: false, reason: `not-ready:${quest.state}` };
    }
    const needsItems = quest.type === QuestType.COLLECT || quest.type === QuestType.DELIVER;
    if (needsItems && !player.inventory.has(quest.itemId, quest.qty)) {
      return { ok: false, reason: 'items-missing' };
    }
    if (quest.type === QuestType.DELIVER && quest.target
      && typeof player.x === 'number'
      && distance(player.x, player.y, quest.target.x, quest.target.y) > 3) {
      return { ok: false, reason: 'not-at-recipient' };
    }
    if (giver && giver.pawmarks < quest.rewardMarks && !opts.villagePays) {
      return { ok: false, reason: 'giver-cannot-pay' };
    }
    for (const reward of quest.rewardItems) {
      if (!player.inventory.canAdd(reward.itemId, reward.qty)) {
        return { ok: false, reason: 'inventory-full' };
      }
    }
    if (needsItems) {
      player.inventory.remove(quest.itemId, quest.qty);
      if (giver) giver.inventory.add(quest.itemId, quest.qty);
    }
    if (giver && !opts.villagePays) giver.pawmarks -= quest.rewardMarks;
    player.pawmarks += quest.rewardMarks;
    for (const reward of quest.rewardItems) {
      player.inventory.addExact(reward.itemId, reward.qty);
    }
    quest.state = QuestState.COMPLETED;
    this.completedCount += 1;
    this.totalEarned += quest.rewardMarks;
    if (giver) giver.gainXp(6);
    return {
      ok: true, quest, rewardMarks: quest.rewardMarks,
      rewardItems: quest.rewardItems,
    };
  }

  nextInChain(completedQuest, generator, giver, context = {}) {
    if (!completedQuest.chainId) return null;
    if (completedQuest.chainStep + 1 >= completedQuest.chainLength) return null;
    const next = generator.generate(giver, {
      ...context,
      chainId: completedQuest.chainId,
      chainStep: completedQuest.chainStep + 1,
      chainLength: completedQuest.chainLength,
    });
    next.rewardMarks = Math.round(next.rewardMarks * (1 + next.chainStep * 0.35));
    generator.capReward(next, giver);
    this.offer(next);
    return next;
  }

  summary() {
    const counts = {};
    for (const quest of this.quests.values()) {
      counts[quest.state] = (counts[quest.state] ?? 0) + 1;
    }
    return {
      counts,
      completed: this.completedCount,
      failed: this.failedCount,
      totalEarned: this.totalEarned,
    };
  }

  serialize() {
    return {
      quests: [...this.quests.values()].map((q) => q.serialize()),
      completedCount: this.completedCount,
      failedCount: this.failedCount,
      totalEarned: this.totalEarned,
    };
  }

  static deserialize(data) {
    const log = new QuestLog();
    for (const questData of data.quests) {
      const quest = Quest.deserialize(questData);
      log.quests.set(quest.id, quest);
    }
    log.completedCount = data.completedCount;
    log.failedCount = data.failedCount;
    log.totalEarned = data.totalEarned;
    return log;
  }
}

function contextPositionOk(quest, player) {
  return quest.target && typeof player.x === 'number';
}
