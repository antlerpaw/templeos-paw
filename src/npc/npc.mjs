// NPCs: professions, daily schedules, needs, FSM + utility-AI decisions,
// experience levels and tile movement along A* paths.

import { Rng, clamp, distance } from './rng.mjs';
import { Inventory, OfferBook } from './trading.mjs';
import { PathFollower } from './pathfinding.mjs';

export const DAY_TICKS = 1440;

export function hourOfTick(tick) {
  return Math.floor(((tick % DAY_TICKS) + DAY_TICKS) % DAY_TICKS / 60);
}

export function minuteOfTick(tick) {
  return ((tick % DAY_TICKS) + DAY_TICKS) % DAY_TICKS % 60;
}

export function dayOfTick(tick) {
  return Math.floor(tick / DAY_TICKS);
}

export function phaseForHour(hour) {
  if (hour >= 22 || hour < 6) return 'sleep';
  if (hour < 8) return 'morning';
  if (hour < 12) return 'work';
  if (hour < 13) return 'midday';
  if (hour < 17) return 'work';
  if (hour < 20) return 'social';
  return 'evening';
}

function profession(id, title, station, produces, consumes, schedule = {}) {
  return Object.freeze({
    id, title, station,
    produces: Object.freeze(produces),
    consumes: Object.freeze(consumes),
    wakeHour: schedule.wake ?? 6,
    workStart: schedule.workStart ?? 8,
    workEnd: schedule.workEnd ?? 17,
    sleepHour: schedule.sleep ?? 22,
    sociability: schedule.sociability ?? 0.5,
    workInterval: schedule.workInterval ?? 45,
  });
}

export const PROFESSIONS = Object.freeze({
  fieldwarden: profession('fieldwarden', 'fieldwarden', 'field-plot',
    ['wheat-sheaf', 'turnip', 'pumpkin'], ['sickle', 'rye-loaf'],
    { wake: 5, workStart: 6, workEnd: 16, sociability: 0.4 }),
  forgehand: profession('forgehand', 'forgehand', 'forge',
    ['horseshoe', 'iron-ingot', 'sickle'], ['charcoal-sack', 'iron-ingot'],
    { workStart: 8, workEnd: 18, sociability: 0.35 }),
  pagekeeper: profession('pagekeeper', 'pagekeeper', 'lectern',
    ['paper-sheet', 'bound-ledger'], ['ink-pot', 'candle'],
    { wake: 7, workStart: 9, workEnd: 17, sociability: 0.3 }),
  bellkeeper: profession('bellkeeper', 'bellkeeper', 'bell-shrine',
    ['candle', 'bell-charm'], ['honey-jar', 'berry-basket'],
    { wake: 5, workStart: 7, workEnd: 19, sociability: 0.7 }),
  coinbroker: profession('coinbroker', 'coinbroker', 'market-stall',
    ['clay-pot', 'linen-roll'], ['amber-bead', 'wool-bolt'],
    { wake: 7, workStart: 9, workEnd: 18, sociability: 0.85 }),
  mossmender: profession('mossmender', 'mossmender', 'herb-bench',
    ['moss-poultice', 'tonic-flask', 'herb-bundle'], ['herb-bundle', 'clay-pot'],
    { sociability: 0.55 }),
  stonewright: profession('stonewright', 'stonewright', 'stone-bench',
    ['cut-stone', 'clay-pot'], ['oak-plank', 'dried-fish'],
    { workEnd: 16, sociability: 0.4 }),
  threadweaver: profession('threadweaver', 'threadweaver', 'loom',
    ['wool-bolt', 'linen-roll', 'wool-scarf'], ['wool-bolt', 'candle'],
    { sociability: 0.6 }),
  fishcaller: profession('fishcaller', 'fishcaller', 'dock',
    ['dried-fish'], ['rye-loaf', 'oak-plank'],
    { wake: 5, workStart: 6, workEnd: 15, sociability: 0.45 }),
  beasttender: profession('beasttender', 'beasttender', 'stable',
    ['milk-pail', 'egg-basket', 'cheese-wheel'], ['wheat-sheaf', 'turnip'],
    { wake: 5, workStart: 6, workEnd: 17, sociability: 0.5 }),
  ovenkeeper: profession('ovenkeeper', 'ovenkeeper', 'oven',
    ['rye-loaf', 'sata-andagi'], ['wheat-sheaf', 'rye-sheaf', 'firewood-bundle'],
    { wake: 4, workStart: 5, workEnd: 15, sociability: 0.65 }),
  miller: profession('miller', 'miller', 'millstone',
    ['rye-sheaf', 'paper-sheet'], ['wheat-sheaf', 'rye-sheaf'],
    { workStart: 7, workEnd: 16, sociability: 0.4 }),
});

export const PROFESSION_IDS = Object.freeze(Object.keys(PROFESSIONS));

const NAME_ONSETS = ['br', 'm', 't', 'l', 's', 'k', 'v', 'n', 'p', 'r', 'd', 'f', 'h', 'w'];
const NAME_VOWELS = ['a', 'e', 'i', 'o', 'u', 'ia', 'ei'];
const NAME_CODAS = ['n', 'l', 'r', 'm', 'th', 's', 'k', 'nd', 'la', 'ra', 'mi', 'na'];
const NAME_ENDINGS = ['', 'a', 'o', 'ek', 'ina', 'us', 'a', 'e'];

export function generateName(rng) {
  const syllables = rng.chance(0.72) ? 2 : 3;
  let name = '';
  for (let i = 0; i < syllables; i += 1) {
    name += rng.pick(NAME_ONSETS) + rng.pick(NAME_VOWELS);
    if (i < syllables - 1) name += rng.pick(['', '', 'n', 'l', 'r']);
  }
  name += rng.pick(NAME_CODAS) + rng.pick(NAME_ENDINGS);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export const NpcState = Object.freeze({
  IDLE: 'idle',
  MOVING: 'moving',
  WORKING: 'working',
  SLEEPING: 'sleeping',
  EATING: 'eating',
  SOCIALIZING: 'socializing',
  WANDERING: 'wandering',
  TRADING: 'trading',
  FLEEING: 'fleeing',
});

const XP_PER_LEVEL = [0, 0, 40, 110, 220, 380];

export function levelForXp(xp) {
  let level = 1;
  for (let candidate = 2; candidate < XP_PER_LEVEL.length; candidate += 1) {
    if (xp >= XP_PER_LEVEL[candidate]) level = candidate;
  }
  return level;
}

export class Npc {
  constructor(spec) {
    this.id = spec.id;
    this.name = spec.name;
    this.profession = spec.profession;
    this.professionDef = PROFESSIONS[spec.profession];
    if (!this.professionDef) throw new Error(`unknown profession: ${spec.profession}`);
    this.x = spec.x;
    this.y = spec.y;
    this.homeBuildingId = spec.homeBuildingId ?? null;
    this.bed = null;
    this.workstation = null;
    this.state = NpcState.IDLE;
    this.action = 'idle';
    this.target = null;
    this.follower = new PathFollower();
    this.speed = spec.speed ?? 0.22;
    this.needs = {
      hunger: spec.hunger ?? 25,
      energy: spec.energy ?? 80,
      social: spec.social ?? 55,
      morale: spec.morale ?? 60,
    };
    this.xp = spec.xp ?? 0;
    this.level = levelForXp(this.xp);
    this.pawmarks = spec.pawmarks ?? 60;
    this.inventory = spec.inventory ?? new Inventory(70);
    this.offerBook = new OfferBook(this.profession, this.level);
    this.traits = spec.traits ?? { diligence: 0.5, sociability: 0.5, greed: 0.5, kindness: 0.5 };
    this.memory = {
      conversations: 0,
      lastTalkTick: -Infinity,
      topics: new Map(),
      knownPlayer: false,
      witnessed: [],
    };
    this.workProgress = 0;
    this.actionCooldown = 0;
    this.decisionOffset = spec.decisionOffset ?? 0;
    this.stats = { produced: 0, eaten: 0, sleptTicks: 0, workedTicks: 0, trades: 0, distanceWalked: 0 };
    this.rng = spec.rng ?? new Rng(this.id);
  }

  get position() {
    return { x: this.x, y: this.y };
  }

  get tilePosition() {
    return { x: Math.round(this.x), y: Math.round(this.y) };
  }

  gainXp(amount) {
    const before = this.level;
    this.xp += Math.max(0, amount);
    this.level = levelForXp(this.xp);
    if (this.level > before) {
      this.offerBook.setLevel(this.level);
      return { leveledUp: true, from: before, to: this.level };
    }
    return { leveledUp: false, from: before, to: this.level };
  }

  phaseAt(tick) {
    const hour = hourOfTick(tick);
    const def = this.professionDef;
    if (hour >= def.sleepHour || hour < def.wakeHour) return 'sleep';
    if (hour >= def.workStart && hour < def.workEnd) {
      return hour === 12 ? 'midday' : 'work';
    }
    if (hour >= def.workEnd && hour < def.sleepHour - 2) return 'social';
    if (hour < def.workStart) return 'morning';
    return 'evening';
  }

  decayNeeds(tick) {
    const sleeping = this.state === NpcState.SLEEPING;
    const working = this.state === NpcState.WORKING;
    this.needs.hunger = clamp(this.needs.hunger + (sleeping ? 0.03 : 0.09), 0, 100);
    if (sleeping) {
      this.needs.energy = clamp(this.needs.energy + 0.55, 0, 100);
      this.stats.sleptTicks += 1;
    } else {
      this.needs.energy = clamp(this.needs.energy - (working ? 0.09 : 0.055), 0, 100);
    }
    if (this.state === NpcState.SOCIALIZING) {
      this.needs.social = clamp(this.needs.social + 0.8, 0, 100);
    } else {
      const drain = 0.04 + this.traits.sociability * 0.05;
      this.needs.social = clamp(this.needs.social - drain, 0, 100);
    }
    const comfort = (100 - this.needs.hunger) * 0.3
      + this.needs.energy * 0.3 + this.needs.social * 0.4;
    this.needs.morale += (comfort - this.needs.morale) * 0.01;
    this.needs.morale = clamp(this.needs.morale, 0, 100);
    void tick;
  }

  utilityScores(context) {
    const phase = context.phase;
    const needs = this.needs;
    const scores = {};
    scores.sleep = phase === 'sleep' ? 90 + (100 - needs.energy) * 0.4
      : Math.max(0, (28 - needs.energy) * 2.2);
    scores.eat = needs.hunger > 45 ? (needs.hunger - 40) * 1.9 : needs.hunger * 0.25;
    if (phase === 'midday' || phase === 'morning' || phase === 'evening') scores.eat += 22;
    scores.work = phase === 'work'
      ? 55 + this.traits.diligence * 30 + this.level * 2
      : (phase === 'morning' ? 18 : 4);
    if (needs.energy < 18) scores.work *= 0.35;
    if (needs.hunger > 85) scores.work *= 0.4;
    scores.socialize = (phase === 'social' || phase === 'evening')
      ? 42 + (100 - needs.social) * 0.55 * (0.5 + this.traits.sociability)
      : (100 - needs.social) * 0.18;
    scores.wander = 12 + (phase === 'morning' ? 10 : 0);
    scores.idle = 8;
    if (context.danger) scores.flee = 200;
    if (context.playerNearby && context.shopOpen) {
      scores.trade = 30 + this.traits.greed * 25;
    }
    // Weather and events bend the day: rain keeps folk indoors.
    if (context.weather === 'rain') {
      scores.wander *= 0.3;
      scores.socialize *= 0.7;
      scores.work *= 1.1;
    }
    if (context.festival) {
      scores.socialize += 45;
      scores.work *= 0.25;
    }
    return scores;
  }

  chooseAction(context) {
    const scores = this.utilityScores(context);
    let best = 'idle';
    let bestScore = -Infinity;
    for (const [action, score] of Object.entries(scores)) {
      const jitter = this.rng.range(0, 3);
      if (score + jitter > bestScore) {
        bestScore = score + jitter;
        best = action;
      }
    }
    return { action: best, score: bestScore, scores };
  }

  destinationFor(action, env) {
    const map = env.map;
    if (action === 'sleep') {
      if (!this.bed) this.bed = map.claimBed(this.id, this.tilePosition);
      return this.bed ? { x: this.bed.x, y: this.bed.y } : null;
    }
    if (action === 'work') {
      if (!this.workstation) {
        this.workstation = map.claimWorkstation(
          this.professionDef.station, this.id, this.tilePosition,
        );
      }
      return this.workstation
        ? { x: this.workstation.x, y: this.workstation.y }
        : null;
    }
    if (action === 'socialize' || action === 'trade') {
      const plaza = map.nearestPoi(this.tilePosition, (poi) => poi.kind === 'plaza');
      if (plaza) return map.nearestWalkable({ x: plaza.x + this.rng.int(-2, 2), y: plaza.y + this.rng.int(-2, 2) });
      return null;
    }
    if (action === 'eat') {
      const home = this.bed ?? map.nearestPoi(this.tilePosition, (poi) => poi.kind === 'plaza');
      return home ? { x: home.x, y: home.y } : null;
    }
    if (action === 'wander' || action === 'flee') {
      return map.randomWalkable(this.rng, this.tilePosition, action === 'flee' ? 14 : 9);
    }
    return null;
  }

  startAction(action, env) {
    this.action = action;
    const destination = this.destinationFor(action, env);
    this.target = destination;
    if (!destination) {
      this.state = NpcState.IDLE;
      return { moved: false, reason: 'no-destination' };
    }
    const here = this.tilePosition;
    if (distance(here.x, here.y, destination.x, destination.y) <= 0.6) {
      this.arrive(env);
      return { moved: false, reason: 'already-there' };
    }
    const result = env.pathCache.find(env.map, here, destination, {
      preferPaths: true, doorPenalty: 0.4,
    });
    if (!result) {
      this.state = NpcState.IDLE;
      return { moved: false, reason: 'no-path' };
    }
    this.follower.setPath(result.cells);
    this.state = action === 'flee' ? NpcState.FLEEING : NpcState.MOVING;
    return { moved: true, pathCost: result.cost, cells: result.cells.length };
  }

  arrive(env) {
    const stateByAction = {
      sleep: NpcState.SLEEPING,
      work: NpcState.WORKING,
      eat: NpcState.EATING,
      socialize: NpcState.SOCIALIZING,
      trade: NpcState.TRADING,
      wander: NpcState.WANDERING,
      flee: NpcState.IDLE,
      idle: NpcState.IDLE,
    };
    this.state = stateByAction[this.action] ?? NpcState.IDLE;
    void env;
  }

  tryEat(env) {
    const food = this.inventory.bestFood();
    if (food) {
      this.inventory.remove(food.id, 1);
      this.needs.hunger = clamp(this.needs.hunger - food.def.edible, 0, 100);
      this.stats.eaten += 1;
      env.market?.recordConsumption(food.id, 1);
      return { ate: food.id, hunger: this.needs.hunger };
    }
    // Village pantry: an NPC with coin buys a loaf rather than starving.
    if (this.pawmarks >= 6) {
      this.pawmarks -= 6;
      this.needs.hunger = clamp(this.needs.hunger - 38, 0, 100);
      this.stats.eaten += 1;
      env.market?.recordConsumption('rye-loaf', 1);
      return { ate: 'rye-loaf (bought)', hunger: this.needs.hunger };
    }
    return { ate: null, hunger: this.needs.hunger };
  }

  workTick(env) {
    this.stats.workedTicks += 1;
    this.workProgress += 1 + this.level * 0.12 + this.traits.diligence * 0.4;
    const events = [];
    if (this.workProgress >= this.professionDef.workInterval) {
      this.workProgress = 0;
      const product = this.rng.pick(this.professionDef.produces);
      const qty = 1 + (this.rng.chance(0.18 + this.level * 0.05) ? 1 : 0);
      const added = this.inventory.add(product, qty);
      if (added > 0) {
        this.stats.produced += added;
        env.market?.recordProduction(product, added);
        const levelResult = this.gainXp(3 + this.level);
        events.push({
          type: 'produced', npcId: this.id, itemId: product, qty: added,
          leveledUp: levelResult.leveledUp,
        });
      }
      const ingredient = this.rng.pick(this.professionDef.consumes);
      if (this.inventory.has(ingredient)) {
        this.inventory.remove(ingredient, 1);
        env.market?.recordConsumption(ingredient, 1);
      }
      if (this.workstation) this.workstation.uses += 1;
    }
    return events;
  }

  tick(env) {
    const events = [];
    this.decayNeeds(env.tick);
    if (this.actionCooldown > 0) this.actionCooldown -= 1;

    const moving = this.state === NpcState.MOVING || this.state === NpcState.FLEEING;
    if (moving) {
      if (this.follower.needsReplan(env.map)) {
        const retry = this.startAction(this.action, env);
        if (!retry.moved && retry.reason === 'no-path') {
          this.action = 'idle';
          this.state = NpcState.IDLE;
        }
      } else {
        const before = { x: this.x, y: this.y };
        this.follower.advance(env.map, this, this.speed);
        this.stats.distanceWalked += distance(before.x, before.y, this.x, this.y);
        if (this.follower.done) this.arrive(env);
      }
      return events;
    }

    if (this.state === NpcState.WORKING) events.push(...this.workTick(env));
    if (this.state === NpcState.EATING) {
      const meal = this.tryEat(env);
      if (meal.ate) events.push({ type: 'ate', npcId: this.id, itemId: meal.ate });
      this.state = NpcState.IDLE;
      this.actionCooldown = 20;
    }

    const decisionDue = (env.tick + this.decisionOffset) % 12 === 0;
    const urgent = this.needs.hunger > 92 || this.needs.energy < 6;
    if ((decisionDue || urgent) && this.actionCooldown === 0) {
      const context = {
        phase: this.phaseAt(env.tick),
        weather: env.weather,
        festival: env.festival,
        danger: env.dangerNear?.(this) ?? false,
        playerNearby: env.player
          ? distance(this.x, this.y, env.player.x, env.player.y) < 4
          : false,
        shopOpen: env.shopOpen ?? false,
      };
      const choice = this.chooseAction(context);
      const settled = (choice.action === 'sleep' && this.state === NpcState.SLEEPING)
        || (choice.action === 'work' && this.state === NpcState.WORKING)
        || (choice.action === 'socialize' && this.state === NpcState.SOCIALIZING);
      if (!settled && choice.action !== this.action) {
        this.startAction(choice.action, env);
      } else if (!settled && this.state === NpcState.IDLE) {
        this.startAction(choice.action, env);
      }
    }
    return events;
  }

  moodLabel() {
    const morale = this.needs.morale;
    if (morale >= 78) return 'radiant';
    if (morale >= 62) return 'content';
    if (morale >= 46) return 'steady';
    if (morale >= 30) return 'tired-hearted';
    return 'miserable';
  }

  rememberTopic(topic, tick) {
    const entry = this.memory.topics.get(topic) ?? { count: 0, lastTick: tick };
    entry.count += 1;
    entry.lastTick = tick;
    this.memory.topics.set(topic, entry);
    return entry;
  }

  summary() {
    return {
      id: this.id,
      name: this.name,
      profession: this.profession,
      level: this.level,
      xp: this.xp,
      state: this.state,
      action: this.action,
      x: Math.round(this.x * 100) / 100,
      y: Math.round(this.y * 100) / 100,
      needs: Object.fromEntries(
        Object.entries(this.needs).map(([k, v]) => [k, Math.round(v * 10) / 10]),
      ),
      mood: this.moodLabel(),
      pawmarks: this.pawmarks,
      inventoryItems: this.inventory.totalItems(),
    };
  }

  serialize() {
    return {
      id: this.id, name: this.name, profession: this.profession,
      x: this.x, y: this.y, homeBuildingId: this.homeBuildingId,
      needs: this.needs, xp: this.xp, pawmarks: this.pawmarks,
      traits: this.traits, inventory: this.inventory.serialize(),
      offerBook: this.offerBook.serialize(), stats: this.stats,
      bedId: this.bed?.id ?? null, workstationId: this.workstation?.id ?? null,
      rng: this.rng.serialize(),
    };
  }

  static deserialize(data, map) {
    const npc = new Npc({
      id: data.id, name: data.name, profession: data.profession,
      x: data.x, y: data.y, homeBuildingId: data.homeBuildingId,
      hunger: data.needs.hunger, energy: data.needs.energy,
      social: data.needs.social, morale: data.needs.morale,
      xp: data.xp, pawmarks: data.pawmarks, traits: data.traits,
      inventory: Inventory.deserialize(data.inventory),
      rng: Rng.deserialize(data.rng),
    });
    npc.offerBook = OfferBook.deserialize(data.offerBook);
    npc.stats = data.stats;
    if (map && data.bedId) npc.bed = map.beds.find((b) => b.id === data.bedId) ?? null;
    if (map && data.workstationId) {
      npc.workstation = map.workstations.find((s) => s.id === data.workstationId) ?? null;
    }
    return npc;
  }
}

export function createNpcRoster(rng, map, count = 12) {
  const npcs = [];
  const usedNames = new Set();
  const plaza = map.nearestPoi({ x: map.width / 2, y: map.height / 2 },
    (poi) => poi.kind === 'plaza');
  const spawn = plaza ? { x: plaza.x, y: plaza.y } : { x: 4, y: 4 };
  // Guarantee one of each core profession first, then fill randomly.
  const core = ['fieldwarden', 'forgehand', 'pagekeeper', 'bellkeeper', 'coinbroker',
    'mossmender', 'ovenkeeper', 'beasttender'];
  for (let i = 0; i < count; i += 1) {
    const professionId = i < core.length ? core[i] : rng.pick(PROFESSION_IDS);
    let name = generateName(rng);
    let guard = 0;
    while (usedNames.has(name) && guard < 40) {
      name = generateName(rng);
      guard += 1;
    }
    usedNames.add(name);
    const spot = map.randomWalkable(rng, spawn, 5) ?? spawn;
    const npc = new Npc({
      id: `npc-${i + 1}`,
      name,
      profession: professionId,
      x: spot.x,
      y: spot.y,
      hunger: rng.range(15, 45),
      energy: rng.range(65, 95),
      social: rng.range(40, 75),
      pawmarks: rng.int(40, 140),
      xp: rng.int(0, 130),
      traits: {
        diligence: rng.range(0.25, 0.95),
        sociability: rng.range(0.2, 0.95),
        greed: rng.range(0.1, 0.9),
        kindness: rng.range(0.2, 0.95),
      },
      decisionOffset: i % 12,
      rng: rng.fork(`npc-${i + 1}`),
    });
    npc.bed = map.claimBed(npc.id, spot);
    npc.workstation = map.claimWorkstation(
      PROFESSIONS[professionId].station, npc.id, spot,
    );
    if (npc.bed) npc.homeBuildingId = npc.bed.buildingId;
    // Starting pack: some food plus a couple of profession goods.
    npc.inventory.add('rye-loaf', rng.int(1, 3));
    npc.inventory.add('turnip', rng.int(0, 3));
    for (const product of PROFESSIONS[professionId].produces) {
      npc.inventory.add(product, rng.int(2, 6));
    }
    npcs.push(npc);
  }
  return npcs;
}
