import { SPECIES, PERSONALITIES, WEATHERS, ILLNESSES, getSpecies, getPersonality, getWeather } from "./data.mjs";
import { clamp, clampNeed, round2, seedToInt, nextRandom, pick, chance, chainHash, hashString } from "./rng.mjs";

export const NEED_KEYS = ["hunger", "energy", "hygiene", "fun", "health"];
export const STAGE_LEVELS = [1, 3, 6, 10, 16];
export const STAGE_NAMES = ["baby", "child", "teen", "adult", "elder"];

export function emptyStats() {
  return {
    feeds: 0, sataFed: 0, cooks: 0, plays: 0, cloudScore: 0, rhythmScore: 0,
    memoryScore: 0, trainings: 0, cleans: 0, sleeps: 0, purchases: 0, sales: 0,
    npcVisits: 0, heals: 0, festivals: 0, daysLived: 1, coinsEarned: 0,
    coinsSpent: 0, evolutions: 0, illnessesCaught: 0, giftsReceived: 0,
    questsClaimed: 0, minutesPlayed: 0, weatherSeenCount: 1,
  };
}
export function starterInventory() {
  return {
    flour: 6, sugar: 4, egg: 4, milk: 4, rice: 4, anko: 3, yuzu: 3,
    honey: 3, plum: 2, bread: 3, miso: 2, berry: 2,
    "herb-tea": 2, "soap-bubbles": 2, "warm-towel": 1,
  };
}
export function createPet(options = {}) {
  const seed = options.seed ?? "mofu-1";
  const rngBox = { rngState: seedToInt(seed) };
  const rolledSpecies = pick(rngBox, SPECIES);
  const rolledPersonality = pick(rngBox, PERSONALITIES);
  const species = options.speciesId ? getSpecies(options.speciesId) : rolledSpecies;
  const personality = options.personalityId
    ? getPersonality(options.personalityId)
    : rolledPersonality;
  const weather = pick(rngBox, WEATHERS);
  const state = {
    version: 1,
    seed: String(seed),
    rngState: rngBox.rngState,
    tick: 0,
    day: 1,
    minuteOfDay: 8 * 60,
    weatherId: weather.id,
    weatherSeen: [weather.id],
    coins: options.coins ?? 120,
    stamps: [],
    inventory: { ...starterInventory(), ...(options.inventory ?? {}) },
    pet: {
      name: options.name ?? "Mofuko",
      speciesId: species.id,
      personalityId: personality.id,
      stage: 0,
      branch: null,
      level: 1,
      xp: 0,
      affection: 10,
      mood: "content",
      moodScore: 70,
      illnessId: null,
      illnessDays: 0,
      needs: { hunger: 75, energy: 80, hygiene: 85, fun: 70, health: 95 },
      skills: {},
    },
    quests: {},
    npcFriendship: {},
    stats: emptyStats(),
    log: [],
    events: [],
    hash: hashString(`genesis:${seed}:${species.id}:${personality.id}`),
  };
  pushEvent(state, "born", `${state.pet.name} the ${species.name} arrived on the cloud porch.`);
  recomputeMood(state);
  return state;
}
export function pushEvent(state, kind, text) {
  state.events.push({ tick: state.tick, day: state.day, minuteOfDay: state.minuteOfDay, kind, text });
  if (state.events.length > 400) state.events.splice(0, state.events.length - 400);
}
export function logAction(state, type, args, summary) {
  const entry = {
    seq: state.log.length,
    tick: state.tick,
    day: state.day,
    type,
    args: args ?? {},
    summary: summary ?? "",
    prev: state.hash,
  };
  entry.hash = chainHash(state.hash, { seq: entry.seq, tick: entry.tick, type, args: entry.args });
  state.hash = entry.hash;
  state.log.push(entry);
  return entry;
}
export function verifyHashChain(state) {
  let previous = null;
  for (const entry of state.log) {
    if (previous !== null && entry.prev !== previous) return false;
    const expected = chainHash(entry.prev, {
      seq: entry.seq, tick: entry.tick, type: entry.type, args: entry.args,
    });
    if (expected !== entry.hash) return false;
    previous = entry.hash;
  }
  if (state.log.length > 0 && state.hash !== previous) return false;
  return true;
}
export function isNight(state) {
  return state.minuteOfDay < 6 * 60 || state.minuteOfDay >= 20 * 60;
}
export function timeLabel(state) {
  const hours = Math.floor(state.minuteOfDay / 60);
  const minutes = state.minuteOfDay % 60;
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  const phase = hours < 6 ? "night" : hours < 12 ? "morning" : hours < 18 ? "afternoon" : hours < 21 ? "evening" : "night";
  return { clock: `${hh}:${mm}`, phase, isNight: isNight(state) };
}
export function formName(state) {
  const species = getSpecies(state.pet.speciesId);
  if (state.pet.branch && state.pet.stage >= 3) {
    const index = ["cloud", "stamp", "festival"].indexOf(state.pet.branch);
    if (index >= 0) return species.branchForms[index];
  }
  return species.forms[state.pet.stage + 1] ?? species.forms[species.forms.length - 1];
}
export function stageName(state) {
  return STAGE_NAMES[state.pet.stage] ?? "elder";
}
export function xpForLevel(level) {
  return 40 + (level - 1) * 35;
}
export function dominantBranch(state) {
  const totals = { cloud: 0, stamp: 0, festival: 0 };
  for (const [skillId, entry] of Object.entries(state.pet.skills)) {
    totals[entry.branch] = (totals[entry.branch] ?? 0) + entry.xp;
  }
  let best = "cloud";
  for (const branch of Object.keys(totals)) {
    if (totals[branch] > totals[best]) best = branch;
  }
  if (totals[best] === 0) {
    const personality = state.pet.personalityId;
    if (personality === "dreamy" || personality === "sleepy" || personality === "calm") return "cloud";
    if (personality === "proud" || personality === "brave") return "stamp";
    return "festival";
  }
  return best;
}
export function addXp(state, amount) {
  const personality = getPersonality(state.pet.personalityId);
  const species = getSpecies(state.pet.speciesId);
  const gained = Math.max(0, Math.round(amount * personality.xpMod * species.growthRate));
  state.pet.xp += gained;
  let leveled = false;
  while (state.pet.xp >= xpForLevel(state.pet.level)) {
    state.pet.xp -= xpForLevel(state.pet.level);
    state.pet.level += 1;
    leveled = true;
    pushEvent(state, "level", `${state.pet.name} reached level ${state.pet.level}.`);
    checkEvolution(state);
  }
  return { gained, leveled, level: state.pet.level };
}
export function checkEvolution(state) {
  let target = 0;
  for (let i = 0; i < STAGE_LEVELS.length; i += 1) {
    if (state.pet.level >= STAGE_LEVELS[i]) target = i;
  }
  if (target > state.pet.stage) {
    state.pet.stage = target;
    state.stats.evolutions += 1;
    if (target >= 3 && !state.pet.branch) state.pet.branch = dominantBranch(state);
    pushEvent(state, "evolution", `${state.pet.name} evolved into ${formName(state)}!`);
    state.pet.needs.fun = clampNeed(state.pet.needs.fun + 10);
    return true;
  }
  return false;
}
export function addAffection(state, amount) {
  const personality = getPersonality(state.pet.personalityId);
  const species = getSpecies(state.pet.speciesId);
  const delta = amount * personality.affectionMod * species.affectionRate;
  state.pet.affection = clampNeed(state.pet.affection + delta);
  return state.pet.affection;
}
export function adjustNeed(state, key, delta) {
  if (!NEED_KEYS.includes(key)) throw new Error(`unknown need: ${key}`);
  state.pet.needs[key] = clampNeed(state.pet.needs[key] + delta);
  return state.pet.needs[key];
}
export function adjustNeeds(state, deltas) {
  for (const [key, delta] of Object.entries(deltas ?? {})) {
    if (NEED_KEYS.includes(key) && Number.isFinite(delta)) adjustNeed(state, key, delta);
  }
}
export function recomputeMood(state) {
  const needs = state.pet.needs;
  let score = needs.hunger * 0.22 + needs.energy * 0.2 + needs.hygiene * 0.14
    + needs.fun * 0.24 + needs.health * 0.2;
  score += Math.min(8, state.pet.affection * 0.06);
  if (state.pet.illnessId) score -= 18;
  if (isNight(state) && needs.energy < 35) score -= 6;
  state.pet.moodScore = round2(clamp(score, 0, 100));
  let mood = "content";
  if (state.pet.illnessId) mood = "sick";
  else if (needs.hunger < 25) mood = "hungry";
  else if (needs.energy < 25) mood = "sleepy";
  else if (needs.hygiene < 25) mood = "grumpy";
  else if (score >= 85) mood = "ecstatic";
  else if (score >= 70) mood = "happy";
  else if (score >= 50) mood = "content";
  else if (score >= 35) mood = "bored";
  else mood = "sad";
  state.pet.mood = mood;
  return { mood, score: state.pet.moodScore };
}
export function lowestNeed(state) {
  let worst = "hunger";
  for (const key of NEED_KEYS) {
    if (state.pet.needs[key] < state.pet.needs[worst]) worst = key;
  }
  return { key: worst, value: state.pet.needs[worst] };
}
export function addCoins(state, amount, reason) {
  const delta = Math.round(amount);
  state.coins += delta;
  if (delta > 0) state.stats.coinsEarned += delta;
  if (delta < 0) state.stats.coinsSpent += -delta;
  if (reason) pushEvent(state, "coins", `${delta >= 0 ? "+" : ""}${delta} coins (${reason}).`);
  return state.coins;
}
export function addItem(state, itemId, qty = 1) {
  state.inventory[itemId] = (state.inventory[itemId] ?? 0) + qty;
  if (state.inventory[itemId] <= 0) delete state.inventory[itemId];
  return state.inventory[itemId] ?? 0;
}
export function countItem(state, itemId) {
  return state.inventory[itemId] ?? 0;
}
export function addStamp(state, stampId) {
  if (!state.stamps.includes(stampId)) {
    state.stamps.push(stampId);
    pushEvent(state, "stamp", `Collected pieczątka stamp: ${stampId}.`);
    return true;
  }
  return false;
}
function decayChunk(state, hours, mode) {
  const species = getSpecies(state.pet.speciesId);
  const personality = getPersonality(state.pet.personalityId);
  const weather = getWeather(state.weatherId);
  const needs = state.pet.needs;
  const nightFactor = isNight(state) && !species.nightOwl ? 1.25 : 1;
  if (mode === "sleep") {
    needs.energy = clampNeed(needs.energy + 14 * hours);
    needs.hunger = clampNeed(needs.hunger - species.baseHungerDecay * 0.45 * hours);
    needs.hygiene = clampNeed(needs.hygiene - species.baseHygieneDecay * 0.4 * hours);
    needs.fun = clampNeed(needs.fun - species.baseFunDecay * 0.3 * hours);
    needs.health = clampNeed(needs.health + 1.6 * hours);
  } else {
    needs.hunger = clampNeed(needs.hunger - species.baseHungerDecay * personality.hungerMod * hours);
    needs.energy = clampNeed(needs.energy - species.baseEnergyDecay * personality.energyMod * nightFactor * hours);
    needs.hygiene = clampNeed(needs.hygiene - species.baseHygieneDecay * weather.hygieneMod * hours);
    needs.fun = clampNeed(needs.fun - species.baseFunDecay * personality.funMod * (2 - weather.funMod) * hours);
  }
  const neglected = NEED_KEYS.filter((key) => key !== "health" && needs[key] < 20).length;
  if (neglected > 0) needs.health = clampNeed(needs.health - neglected * 1.4 * hours);
  else if (needs.hunger > 55 && needs.energy > 55 && needs.hygiene > 55) {
    needs.health = clampNeed(needs.health + 0.8 * hours);
  }
  if (state.pet.illnessId) {
    const illness = ILLNESSES.find((entry) => entry.id === state.pet.illnessId);
    if (illness) {
      needs.health = clampNeed(needs.health - illness.healthDrain * 0.35 * hours);
      needs.energy = clampNeed(needs.energy - illness.energyDrain * 0.4 * hours);
    }
  }
}
function maybeCatchIllness(state, hours) {
  if (state.pet.illnessId) return;
  const weather = getWeather(state.weatherId);
  const needs = state.pet.needs;
  let risk = 0.0015 * hours * weather.illnessMod;
  if (needs.hygiene < 30) risk += 0.012 * hours;
  if (needs.health < 45) risk += 0.01 * hours;
  if (needs.hunger < 20) risk += 0.006 * hours;
  if (chance(state, risk)) {
    const illness = pick(state, ILLNESSES);
    state.pet.illnessId = illness.id;
    state.pet.illnessDays = 0;
    state.stats.illnessesCaught += 1;
    pushEvent(state, "illness", `${state.pet.name} caught ${illness.name}. Rest and care, please.`);
  }
}
function rolloverDay(state) {
  state.day += 1;
  state.stats.daysLived = state.day;
  const weather = pick(state, WEATHERS);
  state.weatherId = weather.id;
  if (!state.weatherSeen.includes(weather.id)) {
    state.weatherSeen.push(weather.id);
    state.stats.weatherSeenCount = state.weatherSeen.length;
  }
  const allowance = 10 + state.pet.level * 2;
  addCoins(state, allowance, "daily allowance");
  if (state.pet.illnessId) {
    state.pet.illnessDays += 1;
    if (state.pet.illnessDays >= 3 && state.pet.needs.health > 55 && chance(state, 0.6)) {
      pushEvent(state, "recovery", `${state.pet.name} recovered naturally.`);
      state.pet.illnessId = null;
      state.pet.illnessDays = 0;
      state.stats.heals += 1;
    }
  }
  pushEvent(state, "day", `Day ${state.day} begins. Weather: ${weather.name} ${weather.symbol}.`);
}
export function advanceInternal(state, minutes, mode = "awake") {
  const total = Math.max(0, Math.round(minutes));
  let remaining = total;
  while (remaining > 0) {
    const step = Math.min(30, remaining);
    const hours = step / 60;
    decayChunk(state, hours, mode);
    maybeCatchIllness(state, hours);
    state.tick += step;
    state.minuteOfDay += step;
    remaining -= step;
    if (state.minuteOfDay >= 1440) {
      state.minuteOfDay -= 1440;
      rolloverDay(state);
    }
  }
  recomputeMood(state);
  return { tick: state.tick, day: state.day, minuteOfDay: state.minuteOfDay };
}
export function advanceTime(state, minutes) {
  const result = advanceInternal(state, minutes, "awake");
  logAction(state, "advance", { minutes: Math.round(minutes) }, `advanced ${Math.round(minutes)} minutes`);
  return result;
}
export function advanceDays(state, days) {
  return advanceTime(state, Math.round(days) * 1440);
}
export function metricValue(state, metric) {
  if (metric === "level") return state.pet.level;
  if (metric === "affection") return Math.floor(state.pet.affection);
  if (metric === "stamps") return state.stamps.length;
  if (metric === "weatherSeen") return state.weatherSeen.length;
  return state.stats[metric] ?? 0;
}
export function snapshot(state) {
  const species = getSpecies(state.pet.speciesId);
  const weather = getWeather(state.weatherId);
  const time = timeLabel(state);
  return {
    name: state.pet.name,
    species: species.name,
    form: formName(state),
    stage: stageName(state),
    branch: state.pet.branch,
    level: state.pet.level,
    xp: state.pet.xp,
    xpNeeded: xpForLevel(state.pet.level),
    affection: round2(state.pet.affection),
    mood: state.pet.mood,
    moodScore: state.pet.moodScore,
    illness: state.pet.illnessId,
    needs: { ...state.pet.needs },
    day: state.day,
    clock: time.clock,
    phase: time.phase,
    weather: weather.name,
    weatherSymbol: weather.symbol,
    coins: state.coins,
    stamps: [...state.stamps],
    hash: state.hash,
    tick: state.tick,
  };
}
