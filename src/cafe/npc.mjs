import { clamp } from "./rng.mjs";
export const NPC_DEFS = [
  { id: "osaka", name: "Osaka", role: "właścicielka-marzycielka", species: "człowiek", cute: 1, skill: 0.72, speed: 0.62, wage: 0, tags: ["sata", "cloud", "dream"] },
  { id: "jelonek", name: "Jelonek", role: "gość specjalny", species: "jelonek", cute: 1, skill: 0.4, speed: 0.5, wage: 0, tags: ["jelonek", "forest", "stamp"] },
  { id: "momo", name: "Momo", role: "baristka", species: "człowiek", cute: 0.9, skill: 0.88, speed: 0.95, wage: 40, tags: ["coffee", "latte-art"] },
  { id: "piko", name: "Piko", role: "cukierniczka", species: "człowiek", cute: 0.85, skill: 0.92, speed: 0.78, wage: 44, tags: ["cake", "sata"] },
  { id: "sora", name: "Sora", role: "kelnerka", species: "człowiek", cute: 0.8, skill: 0.8, speed: 1.05, wage: 34, tags: ["service", "stamp"] },
  { id: "babcia-yuki", name: "Babcia Yuki", role: "mentorka", species: "człowiek", cute: 0.75, skill: 0.96, speed: 0.55, wage: 24, tags: ["tea", "wisdom"] },
  { id: "kiko-cat", name: "Kiko", role: "kotka kawiarniana", species: "kot", cute: 0.98, skill: 0.3, speed: 0.7, wage: 6, tags: ["cat", "cozy"] },
  { id: "rin", name: "Rin", role: "dostawczyni", species: "człowiek", cute: 0.7, skill: 0.84, speed: 1.2, wage: 32, tags: ["delivery", "bike"] },
];
const LINES = {
  osaka: ["chmurki dziś płyną powoli... jak ciasto w misce (´-ω-`)", "sata andagi to małe słońca, prawda?", "jelonek znów patrzy w okno... może widzi las w herbacie.", "pieczątka... stuk... brzmi jak kropla."],
  jelonek: ["*jelonek delikatnie stuka kopytkiem o podłogę*", "*jelonek wącha sata andagi i kiwa uszami*", "*jelonek zostawia ślad kopytka jak pieczątkę*", "*jelonek patrzy na chmurkę z mleka, jakby to był księżyc*"],
  momo: ["latte art gotowe! dziś chmurka z uszami.", "kawa, mleko, cisza. w tej kolejności.", "ktoś zamawiał jelonka na piance?"],
  piko: ["piec mówi, że jeszcze minutka.", "cukier puder jak pierwszy śnieg, tylko smaczniejszy.", "sata andagi muszą być złote, nie brązowe. złote!"],
  sora: ["zapraszam do stolika przy oknie!", "pieczątka za zakup, uśmiech gratis.", "kolejka rusza, spokojnie, po kolei."],
  "babcia-yuki": ["herbata uczy cierpliwości lepiej niż zegar.", "gość, który czeka, też jest gościem.", "słodkie bez pośpiechu smakuje dłużej."],
  "kiko-cat": ["miau. (to znaczy: ten stolik jest mój)", "*Kiko śpi na poduszce chmurce*", "mrrr..."],
  rin: ["dostawa przyjechała, jeszcze ciepła!", "rower, koszyk, sata andagi. idealny zestaw.", "ktoś czeka na paczkę pachnącą wanilią?"],
};
const QUEST_HINTS = {
  osaka: "zbierz pieczątki, a chmurki same pokażą drogę.",
  jelonek: "*jelonek prowadzi wzrokiem do ściany pieczątek*",
  momo: "spróbuj latte art, gdy jelonek jest w środku.",
  piko: "festiwal kocha sata andagi. upiecz ich dużo wcześniej.",
  sora: "stali goście wracają po ósmą pieczątkę.",
  "babcia-yuki": "nie marnuj składników bliskich końca. zrób promocję.",
  "kiko-cat": "miau. (poduszka to zadanie)",
  rin: "zamawiaj wcześniej, dostawca też ma pogodę.",
};
export function createNpc(defId, overrides = {}) {
  const def = NPC_DEFS.find((item) => item.id === defId);
  if (!def) throw new RangeError(`unknown npc: ${defId}`);
  return {
    ...def,
    affection: overrides.affection ?? 10,
    energy: overrides.energy ?? 100,
    mood: overrides.mood ?? 0.4,
    level: overrides.level ?? 1,
    xp: overrides.xp ?? 0,
    station: overrides.station ?? null,
    present: overrides.present ?? true,
    talks: 0,
    giftsReceived: 0,
    schedule: overrides.schedule ?? defaultSchedule(defId),
    memory: [],
  };
}
export function createStaff() {
  return NPC_DEFS.map((def) => createNpc(def.id));
}
export function defaultSchedule(npcId) {
  if (npcId === "jelonek") return [{ from: 10, to: 13, place: "window" }, { from: 16, to: 19, place: "stamp-wall" }];
  if (npcId === "kiko-cat") return [{ from: 8, to: 20, place: "sofa" }];
  if (npcId === "osaka") return [{ from: 8, to: 12, place: "fryer" }, { from: 12, to: 20, place: "dream-corner" }];
  if (npcId === "momo") return [{ from: 8, to: 16, place: "bar" }];
  if (npcId === "piko") return [{ from: 8, to: 17, place: "oven" }];
  if (npcId === "sora") return [{ from: 9, to: 19, place: "floor" }];
  if (npcId === "rin") return [{ from: 8, to: 11, place: "delivery" }, { from: 15, to: 18, place: "delivery" }];
  return [{ from: 9, to: 15, place: "tea-corner" }];
}
export function npcAtHour(npc, hour) {
  const slot = npc.schedule.find((entry) => hour >= entry.from && hour < entry.to);
  return slot ? slot.place : "away";
}
export function isPresent(npc, hour) {
  return npc.present && npcAtHour(npc, hour) !== "away";
}
export function jelonekPresentAt(hour, day = 1) {
  const weekday = ((day % 7) + 7) % 7;
  if (weekday === 0 && hour >= 11 && hour < 15) return true;
  if (hour >= 10 && hour < 13) return true;
  if (hour >= 16 && hour < 19) return true;
  return false;
}
export function talkTo(npc, rng, context = {}) {
  npc.talks += 1;
  const lines = LINES[npc.id] ?? ["..."];
  let line = rng.pick(lines);
  if (context.festival && npc.id === "osaka") line = "festiwal... chmurki mają dziś więcej gości niż zwykle.";
  if (context.rainy && npc.id === "jelonek") line = "*jelonek otrząsa krople deszczu jak małe gwiazdki*";
  if (context.lowStock && npc.id === "babcia-yuki") line = "spiżarnia cicho płacze. zamów mąkę, dziecko.";
  const affectionGain = npc.id === "jelonek" ? 2 : 1;
  npc.affection = clamp(npc.affection + affectionGain, 0, 100);
  npc.memory.push({ type: "talk", line, day: context.day ?? 1 });
  if (npc.memory.length > 40) npc.memory.shift();
  return { npcId: npc.id, name: npc.name, line, affection: npc.affection, hint: QUEST_HINTS[npc.id] ?? null };
}
export function giveGift(npc, giftId) {
  const likes = {
    osaka: ["sata-andagi", "cloud-cake", "stamp-cookie"],
    jelonek: ["jelonek-parfait", "apple-pie", "pear-tart"],
    momo: ["cloud-latte", "jelonek-latte-art"],
    piko: ["stamp-cookie", "matcha-roll"],
    sora: ["strawberry-milk", "cloud-soda"],
    "babcia-yuki": ["sakura-tea", "honey-toast"],
    "kiko-cat": ["caramel-pudding", "strawberry-milk"],
    rin: ["sata-andagi", "honey-toast"],
  };
  const loved = (likes[npc.id] ?? []).includes(giftId);
  const gain = loved ? 8 : 3;
  npc.affection = clamp(npc.affection + gain, 0, 100);
  npc.giftsReceived += 1;
  npc.memory.push({ type: "gift", giftId, loved });
  return { npcId: npc.id, giftId, loved, affection: npc.affection, reaction: loved ? "oczy jak gwiazdki (☆▽☆)" : "dziękuję, miło." };
}
export function affectionTier(npc) {
  if (npc.affection >= 80) return { id: "best-friend", name: "najlepsza przyjaciółka", bonus: 0.18 };
  if (npc.affection >= 55) return { id: "friend", name: "przyjaciółka", bonus: 0.11 };
  if (npc.affection >= 30) return { id: "warm", name: "ciepła znajomość", bonus: 0.06 };
  if (npc.affection >= 12) return { id: "known", name: "znajoma", bonus: 0.02 };
  return { id: "stranger", name: "nowa twarz", bonus: 0 };
}
export function workTick(npc, minutes = 60, intensity = 1) {
  const drain = minutes * 0.09 * intensity * (npc.species === "kot" ? 0.25 : 1);
  npc.energy = clamp(npc.energy - drain, 0, 100);
  npc.mood = clamp(npc.mood - (npc.energy < 25 ? 0.08 : 0.01), -1, 1);
  const productivity = npc.speed * npc.skill * clamp(npc.energy / 100, 0.25, 1) * (1 + affectionTier(npc).bonus);
  return { npcId: npc.id, energy: Math.round(npc.energy), productivity: Math.round(productivity * 1000) / 1000, tired: npc.energy < 25 };
}
export function restNpc(npc, hours = 8) {
  npc.energy = clamp(npc.energy + hours * 13, 0, 100);
  npc.mood = clamp(npc.mood + hours * 0.05, -1, 1);
  return npc;
}
export function gainXp(npc, amount) {
  npc.xp += amount;
  const needed = npc.level * 100;
  let leveled = false;
  while (npc.xp >= needed) {
    npc.xp -= needed;
    npc.level += 1;
    npc.skill = clamp(npc.skill + 0.015, 0, 1);
    npc.speed = clamp(npc.speed + 0.02, 0, 1.6);
    leveled = true;
  }
  return { npcId: npc.id, level: npc.level, xp: npc.xp, leveled };
}
export function assignStation(npc, stationId) {
  const allowed = {
    osaka: ["fryer", "bar", "cold", "oven", "floor"],
    momo: ["bar", "cold"],
    piko: ["oven", "fryer", "cold"],
    sora: ["floor", "bar", "cold"],
    rin: ["delivery", "floor"],
    "babcia-yuki": ["bar", "floor"],
    jelonek: ["window", "stamp-wall"],
    "kiko-cat": ["sofa"],
  };
  if (!(allowed[npc.id] ?? []).includes(stationId)) return { ok: false, reason: "not-allowed", npcId: npc.id, stationId };
  npc.station = stationId;
  return { ok: true, npcId: npc.id, stationId };
}
export function autoAssignStaff(staff, demand = {}) {
  const assignments = [];
  const bySkill = [...staff].filter((npc) => npc.species === "człowiek").sort((a, b) => b.skill * b.speed - a.skill * a.speed);
  const stations = Object.entries(demand).sort((a, b) => b[1] - a[1]).map(([station]) => station);
  const used = new Set();
  for (const station of stations) {
    const candidate = bySkill.find((npc) => !used.has(npc.id) && assignStation({ ...npc }, station).ok);
    if (candidate) {
      assignStation(candidate, station);
      used.add(candidate.id);
      assignments.push({ npcId: candidate.id, station });
    }
  }
  for (const npc of staff) {
    if (npc.id === "jelonek") assignments.push({ npcId: npc.id, station: "window" });
    if (npc.id === "kiko-cat") assignments.push({ npcId: npc.id, station: "sofa" });
  }
  return assignments;
}
export function staffWageTotal(staff, presentOnly = true) {
  return staff.filter((npc) => !presentOnly || npc.present).reduce((acc, npc) => acc + npc.wage, 0);
}
export function staffMorale(staff) {
  if (!staff.length) return 0;
  const avgEnergy = staff.reduce((acc, n) => acc + n.energy, 0) / staff.length;
  const avgMood = staff.reduce((acc, n) => acc + n.mood, 0) / staff.length;
  const avgAffection = staff.reduce((acc, n) => acc + n.affection, 0) / staff.length;
  return Math.round(clamp(avgEnergy * 0.45 + (avgMood + 1) * 22 + avgAffection * 0.18, 0, 100));
}
export function dialogueTree(npcId) {
  const def = NPC_DEFS.find((item) => item.id === npcId);
  if (!def) throw new RangeError(`unknown npc: ${npcId}`);
  return {
    npcId,
    start: "hello",
    nodes: {
      hello: { text: LINES[npcId][0], choices: [{ label: "opowiedz o kawiarni", next: "cafe" }, { label: "masz wskazówkę?", next: "hint" }, { label: "do zobaczenia", next: "bye" }] },
      cafe: { text: `${def.name}: tu czas płynie jak mleczna pianka.`, choices: [{ label: "a pieczątki?", next: "stamps" }, { label: "wróć", next: "hello" }] },
      hint: { text: QUEST_HINTS[npcId], choices: [{ label: "dziękuję", next: "bye" }] },
      stamps: { text: "osiem pieczątek i sata andagi gratis. jelonek pilnuje uczciwości.", choices: [{ label: "rozumiem", next: "bye" }] },
      bye: { text: npcId === "jelonek" ? "*jelonek kiwa uszami na pożegnanie*" : "pa pa, do zobaczenia pod chmurką.", choices: [] },
    },
  };
}
export function walkDialogue(npcId, choices) {
  const tree = dialogueTree(npcId);
  let nodeId = tree.start;
  const visited = [];
  for (const choiceIndex of choices) {
    const node = tree.nodes[nodeId];
    visited.push({ nodeId, text: node.text });
    const choice = node.choices[choiceIndex];
    if (!choice) break;
    nodeId = choice.next;
  }
  visited.push({ nodeId, text: tree.nodes[nodeId].text });
  return { npcId, visited, endedAt: nodeId };
}
export function relationshipGraph(staff) {
  const edges = [];
  for (let i = 0; i < staff.length; i += 1) {
    for (let j = i + 1; j < staff.length; j += 1) {
      const a = staff[i];
      const b = staff[j];
      const shared = a.tags.filter((tag) => b.tags.includes(tag)).length;
      const warmth = Math.round(((a.affection + b.affection) / 2 + shared * 12) * 10) / 10;
      if (warmth >= 18) edges.push({ from: a.id, to: b.id, warmth, sharedTags: shared });
    }
  }
  return edges.sort((x, y) => y.warmth - x.warmth);
}
export function dailyNpcEvents(staff, rng, context = {}) {
  const events = [];
  for (const npc of staff) {
    if (!npc.present) continue;
    if (npc.id === "jelonek" && rng.chance(context.jelonekChance ?? 0.75)) {
      events.push({ type: "jelonek-visit", npcId: npc.id, text: "Jelonek przyszedł pod okno i zostawił pieczątkę kopytka." });
    }
    if (npc.id === "kiko-cat" && rng.chance(0.5)) events.push({ type: "cat-nap", npcId: npc.id, text: "Kiko zasnęła na sofie. Goście mówią ciszej." });
    if (npc.energy < 30) events.push({ type: "tired", npcId: npc.id, text: `${npc.name} potrzebuje przerwy.` });
    if (npc.affection >= 55 && rng.chance(0.3)) events.push({ type: "friendship", npcId: npc.id, text: `${npc.name} przyniosła mały prezent dla kawiarni.` });
  }
  return events;
}
export function serializeStaff(staff) {
  return staff.map((npc) => ({ id: npc.id, affection: npc.affection, energy: npc.energy, mood: npc.mood, level: npc.level, xp: npc.xp, station: npc.station, present: npc.present, talks: npc.talks, giftsReceived: npc.giftsReceived, memory: npc.memory.slice(-40) }));
}
export function deserializeStaff(data) {
  if (!Array.isArray(data)) return createStaff();
  return data.map((entry) => {
    const npc = createNpc(entry.id, entry);
    npc.memory = entry.memory ?? [];
    npc.talks = entry.talks ?? 0;
    npc.giftsReceived = entry.giftsReceived ?? 0;
    return npc;
  });
}
