// Village simulation: deterministic tick loop tying map, NPCs, market,
// reputation, dialogue and quests together, with an economy ledger,
// weather, village events and statistics.

import { Rng, EventLog, clamp, distance, hashSeed } from './rng.mjs';
import { generateVillageMap } from './world.mjs';
import { PathCache } from './pathfinding.mjs';
import { Market, Inventory, executeTrade } from './trading.mjs';
import {
  createNpcRoster, hourOfTick, dayOfTick, phaseForHour, DAY_TICKS,
} from './npc.mjs';
import { ReputationSystem, deedMagnitude } from './reputation.mjs';
import { DialogueSession, ConversationMemory, villageGrammar } from './dialogue.mjs';
import { QuestGenerator, QuestLog } from './quests.mjs';

export const WEATHERS = Object.freeze(['clear', 'clear', 'clear', 'rain', 'wind', 'snow']);

export class Player {
  constructor(spec = {}) {
    this.id = 'player';
    this.name = spec.name ?? 'Ivi';
    this.x = spec.x ?? 0;
    this.y = spec.y ?? 0;
    this.pawmarks = spec.pawmarks ?? 120;
    this.inventory = spec.inventory ?? new Inventory(80);
  }

  summary() {
    return {
      name: this.name, x: this.x, y: this.y,
      pawmarks: this.pawmarks, items: this.inventory.totalItems(),
    };
  }
}

export class VillageSimulation {
  constructor(seed = 'paw-village', opts = {}) {
    this.seed = seed;
    this.rng = new Rng(seed);
    this.map = opts.map ?? generateVillageMap(seed, opts.mapOpts);
    this.pathCache = new PathCache(opts.pathCacheCapacity ?? 384);
    this.market = new Market();
    this.reputation = new ReputationSystem();
    this.memory = new ConversationMemory();
    this.grammar = villageGrammar();
    this.questGenerator = new QuestGenerator(this.rng.fork('quests'), this.map);
    this.questLog = new QuestLog();
    this.log = new EventLog(opts.eventCapacity ?? 1024);
    this.tickCount = opts.startTick ?? 7 * 60;
    this.weather = 'clear';
    this.festival = false;
    this.eventRng = this.rng.fork('events');
    this.economy = {
      produced: new Map(), consumed: new Map(),
      marksEarnedByNpcs: 0, marksSpentByNpcs: 0,
    };
    const plaza = this.map.nearestPoi(
      { x: this.map.width / 2, y: this.map.height / 2 },
      (poi) => poi.kind === 'plaza',
    );
    this.player = new Player({
      name: opts.playerName,
      x: plaza?.x ?? 4, y: plaza?.y ?? 4,
      pawmarks: opts.playerMarks,
    });
    this.npcs = createNpcRoster(
      this.rng.fork('roster'), this.map, opts.npcCount ?? 12,
    );
    this.reputation.buildVillageWeb(this.npcs, this.rng.fork('web'));
    for (const npc of this.npcs) {
      npc.offerBook.restock(this.tickCount, npc.rng, this.market);
    }
    this.statsHistory = [];
    this.activeEvent = null;
  }

  get hour() {
    return hourOfTick(this.tickCount);
  }

  get day() {
    return dayOfTick(this.tickCount);
  }

  get phase() {
    return phaseForHour(this.hour);
  }

  npcById(id) {
    return this.npcs.find((npc) => npc.id === id) ?? null;
  }

  npcByName(name) {
    return this.npcs.find(
      (npc) => npc.name.toLowerCase() === String(name).toLowerCase(),
    ) ?? null;
  }

  env() {
    return {
      tick: this.tickCount,
      map: this.map,
      pathCache: this.pathCache,
      market: this.market,
      weather: this.weather,
      festival: this.festival,
      player: this.player,
      shopOpen: this.hour >= 8 && this.hour < 19,
      dangerNear: () => false,
    };
  }

  tick() {
    this.tickCount += 1;
    const tick = this.tickCount;
    const env = this.env();
    const events = [];

    this.map.expireObstacles(tick);

    for (const npc of this.npcs) {
      const npcEvents = npc.tick(env);
      for (const event of npcEvents) {
        events.push(event);
        if (event.type === 'produced') {
          this.economy.produced.set(
            event.itemId, (this.economy.produced.get(event.itemId) ?? 0) + event.qty,
          );
        }
        if (event.type === 'ate') {
          const baseItem = event.itemId.replace(' (bought)', '');
          this.economy.consumed.set(
            baseItem, (this.economy.consumed.get(baseItem) ?? 0) + 1,
          );
        }
        if (event.leveledUp) {
          this.log.emit(tick, 'level-up', { npcId: npc.id, level: npc.level });
        }
      }
      if (npc.offerBook.needsRestock(tick) && npc.state !== 'sleeping') {
        const restored = npc.offerBook.restock(tick, npc.rng, this.market);
        if (restored > 0) {
          this.log.emit(tick, 'restock', { npcId: npc.id, restored });
        }
      }
    }

    if (tick % 60 === 0) this.hourlyUpdate(events);
    if (tick % DAY_TICKS === 0) this.dailyUpdate(events);

    const questChanges = this.questLog.updateProgress({
      tick, inventory: this.player.inventory, playerPos: this.player,
    });
    for (const change of questChanges) {
      this.log.emit(tick, `quest-${change.event}`, { questId: change.quest.id });
      if (change.event === 'failed') {
        this.reputation.adjust(
          change.quest.giverId, deedMagnitude('quest-failed'), tick, 'quest-failed',
        );
      }
      events.push({ type: `quest-${change.event}`, questId: change.quest.id });
    }
    return events;
  }

  hourlyUpdate(events) {
    this.market.decayTowardEquilibrium(0.015);
    this.market.snapshotPrices(this.tickCount);
    this.reputation.decay(this.tickCount, 0.003);
    if (this.eventRng.chance(0.16)) {
      const next = this.eventRng.pick(WEATHERS);
      if (next !== this.weather) {
        this.weather = next;
        this.log.emit(this.tickCount, 'weather', { weather: next });
        events.push({ type: 'weather', weather: next });
      }
    }
    if (this.activeEvent && this.tickCount >= this.activeEvent.endsTick) {
      this.log.emit(this.tickCount, 'event-ended', { kind: this.activeEvent.kind });
      if (this.activeEvent.kind === 'festival') this.festival = false;
      this.activeEvent = null;
    }
    if (!this.activeEvent && this.hour === 9 && this.eventRng.chance(0.22)) {
      this.startVillageEvent(events);
    }
    // Ambient gossip: two neighbours exchange a small opinion drift.
    if (this.eventRng.chance(0.5)) {
      const talker = this.eventRng.pick(this.npcs);
      const friends = this.reputation.friendsOf(talker.id);
      if (friends.length > 0) {
        const friend = this.npcById(this.eventRng.pick(friends).id);
        if (friend) {
          talker.needs.social = clamp(talker.needs.social + 4, 0, 100);
          friend.needs.social = clamp(friend.needs.social + 4, 0, 100);
          const drift = (this.reputation.opinionOf(talker.id)
            - this.reputation.opinionOf(friend.id)) * 0.05;
          this.reputation.adjust(friend.id, drift, this.tickCount, 'ambient-gossip');
        }
      }
    }
  }

  startVillageEvent(events) {
    const kind = this.eventRng.pickWeighted([
      { value: 'festival', weight: 2 },
      { value: 'shortage', weight: 2 },
      { value: 'visitor', weight: 2 },
      { value: 'bumper-crop', weight: 1 },
      { value: 'bell-day', weight: 1 },
    ]);
    const duration = this.eventRng.int(240, 720);
    this.activeEvent = { kind, startedTick: this.tickCount, endsTick: this.tickCount + duration };
    if (kind === 'festival' || kind === 'bell-day') this.festival = true;
    if (kind === 'shortage') {
      const scarce = this.market.mostScarce(3);
      for (const entry of scarce) this.market.recordConsumption(entry.id, 14);
    }
    if (kind === 'bumper-crop') {
      this.market.recordProduction('wheat-sheaf', 30);
      this.market.recordProduction('turnip', 24);
    }
    if (kind === 'visitor') {
      for (const npc of this.npcs) {
        if (this.eventRng.chance(0.4)) npc.pawmarks += this.eventRng.int(2, 9);
      }
    }
    this.log.emit(this.tickCount, 'event-started', { kind, duration });
    events.push({ type: 'event-started', kind });
    return this.activeEvent;
  }

  dailyUpdate(events) {
    for (const npc of this.npcs) {
      const spoiled = npc.inventory.spoilPerishables(npc.rng, 0.08);
      if (spoiled > 0) {
        this.log.emit(this.tickCount, 'spoilage', { npcId: npc.id, spoiled });
      }
      npc.gainXp(2);
    }
    const snapshot = this.statistics();
    this.statsHistory.push(snapshot);
    if (this.statsHistory.length > 60) this.statsHistory.shift();
    this.log.emit(this.tickCount, 'new-day', { day: this.day });
    events.push({ type: 'new-day', day: this.day });
  }

  run(ticks) {
    const all = [];
    for (let i = 0; i < ticks; i += 1) {
      const events = this.tick();
      for (const event of events) all.push(event);
    }
    return all;
  }

  tradeWith(npcId, itemId, qty, side) {
    const npc = this.npcById(npcId);
    if (!npc) return { ok: false, reason: 'unknown-npc' };
    if (!this.reputation.willTrade(npcId)) {
      return { ok: false, reason: 'refuses-to-trade' };
    }
    const result = executeTrade({
      npc, player: this.player, market: this.market, itemId, qty, side,
      reputation: this.reputation.opinionOf(npcId),
    });
    if (result.ok) {
      npc.stats.trades += 1;
      npc.gainXp(2);
      this.reputation.adjust(npcId, deedMagnitude('fair-trade') * 0.5, this.tickCount, 'trade');
      this.log.emit(this.tickCount, 'trade', {
        npcId, itemId, qty, side, total: result.total,
      });
    }
    return result;
  }

  talkTo(npcId) {
    const npc = this.npcById(npcId);
    if (!npc) return null;
    npc.memory.knownPlayer = true;
    return new DialogueSession({
      npc,
      player: this.player,
      grammar: this.grammar,
      reputation: this.reputation,
      memory: this.memory,
      rng: this.rng.fork(`talk-${npcId}-${this.tickCount}`),
      tick: this.tickCount,
      hour: this.hour,
      weather: this.weather,
    });
  }

  offerQuestFrom(npcId, opts = {}) {
    const npc = this.npcById(npcId);
    if (!npc) return null;
    const quest = opts.chain
      ? this.questGenerator.generateChain(npc, this.questContext(), opts.chain)[0]
      : this.questGenerator.generate(npc, { ...this.questContext(), type: opts.type });
    this.questLog.offer(quest);
    this.log.emit(this.tickCount, 'quest-offered', { questId: quest.id, npcId });
    return quest;
  }

  questContext() {
    return { tick: this.tickCount, playerPos: this.player, npcs: this.npcs };
  }

  completeQuest(questId) {
    const quest = this.questLog.quests.get(questId);
    if (!quest) return { ok: false, reason: 'unknown-quest' };
    const giver = this.npcById(quest.giverId);
    const result = this.questLog.complete(questId, this.player, giver);
    if (result.ok) {
      const witnesses = this.npcs
        .filter((npc) => distance(npc.x, npc.y, this.player.x, this.player.y) < 9)
        .map((npc) => npc.id);
      this.reputation.witnessDeed({
        tick: this.tickCount,
        kind: 'quest-completed',
        magnitude: quest.reputationReward,
        witnessIds: witnesses.length ? witnesses : [quest.giverId],
        rng: this.rng.fork(`deed-${questId}`),
      });
      const next = this.questLog.nextInChain(
        quest, this.questGenerator, giver, this.questContext(),
      );
      if (next) result.nextQuest = next;
      this.log.emit(this.tickCount, 'quest-completed', { questId });
    }
    return result;
  }

  recordDeed(kind, witnessIds, scale = 1) {
    return this.reputation.witnessDeed({
      tick: this.tickCount,
      kind,
      magnitude: deedMagnitude(kind, scale),
      witnessIds,
      rng: this.rng.fork(`deed-${kind}-${this.tickCount}`),
    });
  }

  statistics() {
    const needsAvg = { hunger: 0, energy: 0, social: 0, morale: 0 };
    const stateCounts = {};
    let totalMarks = 0;
    let totalLevel = 0;
    for (const npc of this.npcs) {
      for (const key of Object.keys(needsAvg)) needsAvg[key] += npc.needs[key];
      stateCounts[npc.state] = (stateCounts[npc.state] ?? 0) + 1;
      totalMarks += npc.pawmarks;
      totalLevel += npc.level;
    }
    const n = Math.max(1, this.npcs.length);
    for (const key of Object.keys(needsAvg)) {
      needsAvg[key] = Math.round((needsAvg[key] / n) * 10) / 10;
    }
    return {
      tick: this.tickCount,
      day: this.day,
      hour: this.hour,
      phase: this.phase,
      weather: this.weather,
      festival: this.festival,
      npcCount: this.npcs.length,
      needsAvg,
      stateCounts,
      totalNpcMarks: totalMarks,
      averageLevel: Math.round((totalLevel / n) * 100) / 100,
      standing: this.reputation.villageStanding(),
      marketTrades: this.market.totalTrades,
      marketVolume: this.market.totalVolumeMarks,
      quests: this.questLog.summary(),
      producedTotal: [...this.economy.produced.values()].reduce((a, b) => a + b, 0),
      consumedTotal: [...this.economy.consumed.values()].reduce((a, b) => a + b, 0),
      pathCache: this.pathCache.stats(),
      scarcest: this.market.mostScarce(3),
    };
  }

  hashState() {
    const parts = [String(this.tickCount), this.weather];
    for (const npc of this.npcs) {
      parts.push([
        npc.id, npc.x.toFixed(3), npc.y.toFixed(3), npc.state,
        npc.needs.hunger.toFixed(2), npc.needs.energy.toFixed(2),
        npc.needs.social.toFixed(2), npc.pawmarks, npc.xp,
        npc.inventory.totalItems(),
      ].join(':'));
    }
    parts.push(String(this.market.totalTrades));
    parts.push(String(this.reputation.villageStanding().average));
    return hashSeed(parts.join('|')).toString(16);
  }

  snapshot() {
    return {
      seed: this.seed,
      tick: this.tickCount,
      day: this.day,
      hour: this.hour,
      weather: this.weather,
      player: this.player.summary(),
      npcs: this.npcs.map((npc) => npc.summary()),
      statistics: this.statistics(),
      hash: this.hashState(),
    };
  }
}

export function simulate(seed, ticks, opts = {}) {
  const village = new VillageSimulation(seed, opts);
  village.run(ticks);
  return village;
}
