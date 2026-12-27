// Neighbours, friendship, gifts, quests, festivals, stamp collecting and
// the deer guest who sometimes wanders in from the clouds.
import { clamp, round2 } from "./rng.mjs";
import { getPlant, parseCropId } from "./catalog.mjs";
import { countItem, removeItem, addItem } from "./economy.mjs";
import { dayOfSeason, seasonForDay } from "./weather.mjs";

export const NPCS = Object.freeze([
  { id: "osaka", name: "Osaka", glyph: "☁️", role: "marzycielka",
    loves: ["crop:cloud-cotton", "dish:sata-andagi", "crop:sweet-potato"],
    likes: ["crop:honey-flower", "ribbon"], dislikes: ["crop:chili"],
    lines: ["chmury dzisiaj… wyglądają jak sata andagi, prawda?",
      "jelonek znowu patrzył na mnie przez płot. długo.",
      "podlałam rośliny. chyba. albo myślałam o podlewaniu."] },
  { id: "chiyo", name: "Chiyo-chan", glyph: "🎀", role: "uczennica-ogrodniczka",
    loves: ["crop:strawberry", "crop:sakura", "stamp-album"],
    likes: ["crop:carrot", "seed-pouch"], dislikes: ["crop:mushroom"],
    lines: ["zrobiłam tabelkę podlewania! kolorową!",
      "pieczątki trzeba zbierać równo, w rzędach!",
      "czy mogę nazwać tę grządkę imieniem?"] },
  { id: "tomo", name: "Tomo", glyph: "⚡", role: "energiczna sąsiadka",
    loves: ["crop:chili", "dish:spicy-andagi"], likes: ["crop:pumpkin", "crop:sunflower"],
    dislikes: ["crop:lavender"],
    lines: ["WYŚCIG! kto pierwszy zbierze dynie?!",
      "posadziłam wszystko naraz. wszystko.",
      "nudno? to znaczy, że trzeba więcej chili!"] },
  { id: "yomi", name: "Yomi", glyph: "📚", role: "księgowa ogrodu",
    loves: ["crop:rice", "crop:cabbage"], likes: ["crop:tomato", "honey"],
    dislikes: ["dish:sata-andagi"],
    lines: ["marża na batatach jest… akceptowalna.",
      "nie, nie zjem jeszcze jednego andagi. …może jednego.",
      "zapisałam ceny w zeszycie. dwa razy."] },
  { id: "sakaki", name: "Sakaki", glyph: "🐈", role: "cicha opiekunka zwierząt",
    loves: ["deer-snack", "crop:carrot", "crop:apple-sapling"],
    likes: ["crop:lavender", "crop:moon-herb"], dislikes: ["crop:chili"],
    lines: ["…jelonek przyszedł. nie strasz go.",
      "kot spał w lawendzie. zostawiłam go.",
      "małe łapki. w ziemi. to dobrze."] },
  { id: "kagura", name: "Kagura", glyph: "🏊", role: "sportsmenka",
    loves: ["crop:egg-plant", "crop:sweet-potato"], likes: ["crop:blueberry"],
    dislikes: ["crop:mushroom"],
    lines: ["podlewanie to trening! dziesięć konewek!",
      "przegrałam z Tomo w wyścigu dyni. rewanż!",
      "woda! rośliny! słońce! tak!"] },
]);

export const NPC_BY_ID = new Map(NPCS.map((n) => [n.id, n]));

export function createSocial() {
  const friends = {};
  for (const n of NPCS) friends[n.id] = { points: 0, talkedDay: -99, giftedDay: -99, met: false };
  return { friends, stamps: [], deer: { visits: 0, trust: 0, lastVisitDay: -99, name: null } };
}

export function friendshipLevel(points) {
  if (points >= 400) return { level: 5, label: "rodzina ogrodowa", hearts: 10 };
  if (points >= 250) return { level: 4, label: "najlepsi przyjaciele", hearts: 8 };
  if (points >= 140) return { level: 3, label: "przyjaciele", hearts: 6 };
  if (points >= 60) return { level: 2, label: "dobrzy znajomi", hearts: 4 };
  if (points >= 20) return { level: 1, label: "znajomi", hearts: 2 };
  return { level: 0, label: "nieznajomi", hearts: 0 };
}

export function talkTo(social, npcId, day, rng, weather = null) {
  const npc = NPC_BY_ID.get(npcId);
  if (!npc) return { ok: false, reason: "unknown-npc" };
  const f = social.friends[npcId];
  const firstToday = f.talkedDay !== day;
  f.met = true;
  f.talkedDay = day;
  const gained = firstToday ? 6 : 1;
  f.points += gained;
  let line = rng.pick(npc.lines);
  if (weather?.type === "rain") line = "deszcz… rośliny się cieszą, prawda?";
  if (weather?.type === "rainbow") line = "tęcza! szybko, życzenie!";
  if (friendshipLevel(f.points).level >= 3 && rng.chance(0.4)) {
    line = `${npc.name} uśmiecha się: „z tobą ogród jest cieplejszy.”`;
  }
  return { ok: true, npc: npc.name, line, gained, points: f.points,
    level: friendshipLevel(f.points) };
}

export function giftTo(social, npcId, inv, itemId, day) {
  const npc = NPC_BY_ID.get(npcId);
  if (!npc) return { ok: false, reason: "unknown-npc" };
  if (countItem(inv, itemId) < 1) return { ok: false, reason: "not-owned" };
  const f = social.friends[npcId];
  removeItem(inv, itemId, 1);
  let reaction = "neutral";
  let gained = 8;
  if (npc.loves.includes(itemId)) { reaction = "loved"; gained = 45; }
  else if (npc.likes.includes(itemId)) { reaction = "liked"; gained = 22; }
  else if (npc.dislikes.includes(itemId)) { reaction = "disliked"; gained = -12; }
  if (f.giftedDay === day) gained = Math.round(gained * 0.4);
  f.giftedDay = day;
  f.met = true;
  f.points = Math.max(0, f.points + gained);
  const text = { loved: `${npc.glyph} ${npc.name}: „to moje ulubione!!”`,
    liked: `${npc.glyph} ${npc.name}: „o, dziękuję!”`,
    neutral: `${npc.glyph} ${npc.name}: „dziękuję.”`,
    disliked: `${npc.glyph} ${npc.name}: „…hm. dziękuję?”` }[reaction];
  return { ok: true, reaction, gained, text, points: f.points,
    level: friendshipLevel(f.points) };
}

export function birthdayGift(social, npcId, day) {
  // Each neighbour has a birthday on a fixed day-of-year.
  const idx = NPCS.findIndex((n) => n.id === npcId);
  if (idx < 0) return false;
  return day % 112 === idx * 17 + 5;
}

// --- Stamps (pieczątki) ---------------------------------------------------
export const STAMP_KINDS = Object.freeze([
  { id: "cloud", name: "pieczątka chmury", glyph: "☁️" },
  { id: "deer", name: "pieczątka jelonka", glyph: "🦌" },
  { id: "andagi", name: "pieczątka sata andagi", glyph: "🍩" },
  { id: "sakura", name: "pieczątka sakury", glyph: "🌸" },
  { id: "moon", name: "pieczątka księżyca", glyph: "🌕" },
  { id: "rainbow", name: "pieczątka tęczy", glyph: "🌈" },
  { id: "bee", name: "pieczątka pszczoły", glyph: "🐝" },
  { id: "pumpkin", name: "pieczątka dyni", glyph: "🎃" },
]);

export function awardStamp(social, kindId, day, source) {
  const kind = STAMP_KINDS.find((s) => s.id === kindId);
  if (!kind) return { ok: false, reason: "unknown-stamp" };
  const stamp = { kind: kindId, day, source, glyph: kind.glyph, name: kind.name };
  social.stamps.push(stamp);
  const unique = new Set(social.stamps.map((s) => s.kind)).size;
  return { ok: true, stamp, total: social.stamps.length, unique,
    completeSet: unique >= STAMP_KINDS.length };
}

export function stampAlbum(social) {
  const byKind = {};
  for (const s of social.stamps) byKind[s.kind] = (byKind[s.kind] || 0) + 1;
  return STAMP_KINDS.map((k) => ({ ...k, count: byKind[k.id] || 0,
    owned: (byKind[k.id] || 0) > 0 }));
}

// --- Quests ---------------------------------------------------------------
let nextQuestId = 1;
const QUEST_TEMPLATES = [
  { kind: "harvest", text: (q) => `zbierz ${q.qty}× ${getPlant(q.plantId).name}` },
  { kind: "deliver", text: (q) => `przynieś ${q.qty}× ${getPlant(q.plantId).name}` },
  { kind: "water", text: (q) => `podlej grządki ${q.qty} razy` },
  { kind: "plant", text: (q) => `posadź ${q.qty}× ${getPlant(q.plantId).name}` },
  { kind: "cook", text: (q) => `ugotuj ${q.qty}× sata andagi` },
  { kind: "friend", text: (q) => `porozmawiaj z sąsiadami ${q.qty} razy` },
];

export function generateQuest(day, season, rng, social) {
  const npc = rng.pick(NPCS);
  const template = rng.pick(QUEST_TEMPLATES);
  const seasonal = ["strawberry", "carrot", "sata-wheat", "honey-flower", "cabbage", "mint"];
  const plantId = rng.pick(seasonal);
  const quest = {
    id: nextQuestId++, npcId: npc.id, kind: template.kind, plantId,
    qty: rng.int(2, 6), progress: 0, issuedDay: day, dueDay: day + rng.int(4, 9),
    status: "open", rewardCoins: rng.int(40, 140),
    rewardStamp: rng.chance(0.35) ? rng.pick(STAMP_KINDS).id : null,
    rewardFriendship: rng.int(15, 40),
  };
  quest.text = template.text(quest);
  quest.title = `${npc.glyph} ${npc.name}: ${quest.text}`;
  return quest;
}

export function questProgress(quests, event) {
  const updated = [];
  for (const q of quests) {
    if (q.status !== "open") continue;
    let match = false;
    if (q.kind === "harvest" && event.kind === "harvest" && event.plantId === q.plantId) match = true;
    if (q.kind === "plant" && event.kind === "plant" && event.plantId === q.plantId) match = true;
    if (q.kind === "water" && event.kind === "water") match = true;
    if (q.kind === "cook" && event.kind === "cook") match = true;
    if (q.kind === "friend" && event.kind === "talk") match = true;
    if (match) {
      q.progress += event.qty || 1;
      updated.push(q);
      if (q.progress >= q.qty && q.kind !== "deliver") q.status = "ready";
    }
  }
  return updated;
}

export function completeQuest(quest, social, wallet, inv, day) {
  if (quest.status === "done") return { ok: false, reason: "done" };
  if (day > quest.dueDay) { quest.status = "expired"; return { ok: false, reason: "expired" }; }
  if (quest.kind === "deliver") {
    const cropId = `crop:${quest.plantId}`;
    if (countItem(inv, cropId) < quest.qty) return { ok: false, reason: "not-enough" };
    removeItem(inv, cropId, quest.qty);
  } else if (quest.status !== "ready" && quest.progress < quest.qty) {
    return { ok: false, reason: "incomplete", progress: quest.progress, qty: quest.qty };
  }
  quest.status = "done";
  wallet.coins += quest.rewardCoins;
  wallet.earned += quest.rewardCoins;
  const f = social.friends[quest.npcId];
  if (f) f.points += quest.rewardFriendship;
  let stamp = null;
  if (quest.rewardStamp) stamp = awardStamp(social, quest.rewardStamp, day, `quest-${quest.id}`);
  return { ok: true, coins: quest.rewardCoins, stamp, npcId: quest.npcId };
}

export function expireQuests(quests, day) {
  const out = [];
  for (const q of quests) {
    if ((q.status === "open" || q.status === "ready") && day > q.dueDay) {
      q.status = "expired";
      out.push(q);
    }
  }
  return out;
}

// --- Festivals ------------------------------------------------------------
export const FESTIVALS = Object.freeze([
  { id: "sakura-picnic", name: "Piknik pod sakurą", season: "spring", day: 14,
    glyph: "🌸", stamp: "sakura", priceBoost: 1.2, contest: "prettiest-flower" },
  { id: "andagi-fair", name: "Jarmark Sata Andagi", season: "summer", day: 18,
    glyph: "🍩", stamp: "andagi", priceBoost: 1.35, contest: "best-andagi" },
  { id: "pumpkin-night", name: "Noc Dyniowych Lampionów", season: "autumn", day: 21,
    glyph: "🎃", stamp: "pumpkin", priceBoost: 1.25, contest: "biggest-pumpkin" },
  { id: "cloud-stamp-rally", name: "Rajd Pieczątek Chmurowych", season: "autumn", day: 7,
    glyph: "☁️", stamp: "cloud", priceBoost: 1.1, contest: "stamp-rally" },
  { id: "moon-tea", name: "Herbatka Pełni Księżyca", season: "winter", day: 14,
    glyph: "🌕", stamp: "moon", priceBoost: 1.15, contest: "moon-herb" },
  { id: "deer-welcome", name: "Powitanie Jelonka", season: "spring", day: 3,
    glyph: "🦌", stamp: "deer", priceBoost: 1.1, contest: "deer-snack" },
]);

export function festivalOn(day) {
  const season = seasonForDay(day);
  const dos = dayOfSeason(day);
  return FESTIVALS.find((f) => f.season === season && f.day === dos) || null;
}

export function upcomingFestivals(day, within = 28) {
  const out = [];
  for (let i = 0; i <= within; i++) {
    const f = festivalOn(day + i);
    if (f) out.push({ ...f, inDays: i, onDay: day + i });
  }
  return out;
}

export function enterContest(festival, entry, rng) {
  // entry: {quality 0..1, qty, friendship}
  const score = clamp(entry.quality * 0.65 + Math.min(entry.qty, 10) / 10 * 0.2
    + clamp(entry.friendship / 300, 0, 1) * 0.15 + rng.gaussian(0, 0.06), 0, 1.2);
  const place = score >= 0.85 ? 1 : score >= 0.65 ? 2 : score >= 0.45 ? 3 : 0;
  const prize = [0, 300, 180, 90][place];
  return { festival: festival.id, contest: festival.contest, score: round2(score),
    place, prize, stamp: place > 0 ? festival.stamp : null,
    text: place === 1 ? "🥇 pierwsze miejsce!!" : place === 2 ? "🥈 drugie miejsce!"
      : place === 3 ? "🥉 trzecie miejsce!" : "udział też się liczy ☁️" };
}

// --- Deer guest -----------------------------------------------------------
export function deerVisitChance(state, weather) {
  let p = 0.06 + state.social.deer.trust * 0.004;
  const favs = state.grid.plots.filter((pl) => pl.plant
    && getPlant(pl.plant.plantId).traits.includes("deer-favourite")).length;
  p += Math.min(0.2, favs * 0.03);
  if (weather.type === "fog" || weather.type === "cloudy") p += 0.05;
  if (weather.type === "storm") p = 0;
  if (weather.season === "winter") p += 0.04;
  if (countItem(state.inventory, "deer-snack") > 0) p += 0.08;
  return round2(clamp(p, 0, 0.65));
}

export function rollDeerVisit(state, weather, rng) {
  const deer = state.social.deer;
  if (state.day - deer.lastVisitDay < 2) return null;
  if (!rng.chance(deerVisitChance(state, weather))) return null;
  deer.visits++;
  deer.lastVisitDay = state.day;
  const giftRoll = rng.next();
  let gift = null;
  if (giftRoll < 0.35) gift = { id: "seed:cloud-cotton", qty: 1 };
  else if (giftRoll < 0.55) gift = { id: "seed:moon-herb", qty: 1 };
  else if (giftRoll < 0.8) gift = { id: "compost", qty: 2 };
  const nibbled = [];
  const favPlots = state.grid.plots.filter((pl) => pl.plant
    && getPlant(pl.plant.plantId).traits.includes("deer-favourite")
    && pl.plant.progress > 0.5);
  if (favPlots.length && deer.trust < 30 && rng.chance(0.5)) {
    const plot = rng.pick(favPlots);
    plot.plant.progress = round2(clamp(plot.plant.progress - 0.15, 0, 1));
    nibbled.push({ x: plot.x, y: plot.y, plantId: plot.plant.plantId });
  }
  if (gift) addItem(state.inventory, gift.id, gift.qty);
  const stamp = deer.visits === 1 || deer.visits % 5 === 0
    ? awardStamp(state.social, "deer", state.day, "deer-visit") : null;
  return { kind: "deer-visit", visits: deer.visits, gift, nibbled, stamp,
    text: nibbled.length ? "🦌 jelonek-gość podgryzł trochę smakołyków…"
      : "🦌 jelonek-gość zajrzał do ogrodu i zostawił coś miłego" };
}

export function feedDeer(state, inv) {
  if (countItem(inv, "deer-snack") < 1) return { ok: false, reason: "no-snack" };
  removeItem(inv, "deer-snack", 1);
  state.social.deer.trust = clamp(state.social.deer.trust + 12, 0, 100);
  const named = state.social.deer.trust >= 60 && !state.social.deer.name;
  if (named) state.social.deer.name = "Mofu";
  return { ok: true, trust: state.social.deer.trust, named,
    text: named ? "🦌 jelonek ma już imię: Mofu!" : "🦌 jelonek chrupie szczęśliwie" };
}

export function socialSummary(social) {
  const friends = NPCS.map((n) => ({ id: n.id, name: n.name, glyph: n.glyph,
    points: social.friends[n.id].points,
    ...friendshipLevel(social.friends[n.id].points) }));
  return { friends, stamps: social.stamps.length,
    uniqueStamps: new Set(social.stamps.map((s) => s.kind)).size,
    deer: { ...social.deer } };
}

// --- Daily schedules, hangouts and group events. --------------------------
const SCHEDULES = {
  osaka: [[6, "ogród"], [10, "ławka pod chmurami"], [14, "herbaciarnia"], [18, "ogród"]],
  chiyo: [[7, "ogród"], [9, "szkoła"], [15, "biblioteka"], [17, "ogród"]],
  tomo: [[8, "boisko"], [12, "ogród"], [16, "sklepik"], [19, "boisko"]],
  yomi: [[7, "księgowość"], [11, "sklepik"], [15, "herbaciarnia"], [18, "dom"]],
  sakaki: [[6, "las jelonków"], [11, "ogród"], [16, "las jelonków"], [19, "dom"]],
  kagura: [[6, "basen"], [10, "boisko"], [15, "ogród"], [18, "basen"]],
};

export function npcLocation(npcId, hour) {
  const rows = SCHEDULES[npcId];
  if (!rows) return null;
  let place = rows[rows.length - 1][1];
  for (const [from, name] of rows) if (hour >= from) place = name;
  return place;
}

export function whoIsInGarden(hour) {
  return NPCS.filter((n) => npcLocation(n.id, hour) === "ogród")
    .map((n) => ({ id: n.id, name: n.name, glyph: n.glyph }));
}

export function groupEvent(social, day, rng) {
  const friends = NPCS.filter((n) => social.friends[n.id].points >= 60);
  if (friends.length < 2) return null;
  if (!rng.chance(0.3)) return null;
  const kind = rng.pick(["picnic", "stamp-swap", "andagi-party", "cloud-watching"]);
  const texts = {
    picnic: "🧺 piknik w ogrodzie! wszyscy przynieśli coś pysznego",
    "stamp-swap": "📔 wymiana pieczątek na ławce — ooo, rzadka chmura!",
    "andagi-party": "🍩 przyjęcie sata andagi. Tomo zjadła siedem.",
    "cloud-watching": "☁️ wspólne gapienie się w chmury. Osaka wygrała.",
  };
  for (const n of friends) social.friends[n.id].points += 8;
  const stamp = kind === "stamp-swap" ? awardStamp(social, "cloud", day, "stamp-swap") : null;
  return { kind, text: texts[kind], attendees: friends.map((n) => n.id), stamp };
}

export function bestFriend(social) {
  let best = null;
  for (const n of NPCS) {
    const points = social.friends[n.id].points;
    if (!best || points > best.points) best = { id: n.id, name: n.name, points };
  }
  return best;
}

export function giftSuggestions(social, inv) {
  const out = [];
  for (const npc of NPCS) {
    for (const loved of npc.loves) {
      if (countItem(inv, loved) > 0) {
        out.push({ npcId: npc.id, npcName: npc.name, itemId: loved, reaction: "loved" });
      }
    }
  }
  return out;
}
