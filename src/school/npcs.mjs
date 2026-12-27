import { Rng, clamp, mean, approach } from "./rng.mjs";
import { FIRST_NAMES, LAST_NAMES, TRAITS, HOBBIES, SUBJECT_DEFS, CLUB_DEFS } from "./content.mjs";
export function generateNpc(rng, index = 0) {
  const first = rng.pick(FIRST_NAMES);
  const last = rng.pick(LAST_NAMES);
  const traits = rng.sample(TRAITS, 2);
  const favoriteSubject = rng.pick(SUBJECT_DEFS).id;
  let weakSubject = rng.pick(SUBJECT_DEFS).id;
  if (weakSubject === favoriteSubject) weakSubject = rng.pick(SUBJECT_DEFS.filter((s) => s.id !== favoriteSubject)).id;
  const club = rng.bool(0.78) ? rng.pick(CLUB_DEFS).id : null;
  return {
    id: "npc-" + index + "-" + first.toLowerCase(),
    firstName: first,
    lastName: last,
    name: first + " " + last,
    traits,
    hobby: rng.pick(HOBBIES),
    favoriteSubject,
    weakSubject,
    clubId: club,
    sociability: clamp(rng.gaussian(0.58, 0.2), 0.05, 0.98),
    kindness: clamp(rng.gaussian(0.68, 0.18), 0.05, 0.99),
    energy: clamp(rng.gaussian(72, 14), 20, 100),
    mood: clamp(rng.gaussian(64, 15), 10, 100),
    skill: clamp(rng.gaussian(55, 16), 10, 96),
    affinity: clamp(rng.gaussian(18, 9), 0, 55),
    trust: clamp(rng.gaussian(14, 8), 0, 50),
    memories: [],
    giftsReceived: 0,
    chats: 0,
    lastSeenDay: -1,
    seat: { row: rng.int(0, 4), col: rng.int(0, 5) },
  };
}
export function generateClass(seed = 1, count = 18) {
  const rng = new Rng("class:" + seed);
  const npcs = [];
  const usedNames = new Set();
  let guard = 0;
  while (npcs.length < count && guard++ < count * 40) {
    const npc = generateNpc(rng, npcs.length);
    if (usedNames.has(npc.name)) continue;
    usedNames.add(npc.name);
    npcs.push(npc);
  }
  assignSeats(npcs, rng);
  return npcs;
}
export function assignSeats(npcs, rng = new Rng(3)) {
  const seats = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) seats.push({ row: r, col: c });
  const shuffled = rng.shuffle(seats);
  npcs.forEach((npc, i) => {
    npc.seat = shuffled[i % shuffled.length];
  });
  return npcs;
}
export function seatNeighbors(npcs, npcId) {
  const me = npcs.find((n) => n.id === npcId);
  if (!me) return [];
  return npcs.filter((n) => n.id !== npcId && Math.abs(n.seat.row - me.seat.row) + Math.abs(n.seat.col - me.seat.col) === 1);
}
export function affinityBand(affinity) {
  if (affinity >= 85) return "best friend";
  if (affinity >= 65) return "close friend";
  if (affinity >= 45) return "friend";
  if (affinity >= 28) return "friendly";
  if (affinity >= 12) return "classmate";
  return "stranger";
}
export function compatibility(a, b) {
  let score = 0.35;
  if (a.favoriteSubject === b.favoriteSubject) score += 0.16;
  if (a.clubId && a.clubId === b.clubId) score += 0.18;
  if (a.hobby === b.hobby) score += 0.12;
  const sharedTraits = a.traits.filter((t) => b.traits.includes(t)).length;
  score += sharedTraits * 0.07;
  score += (1 - Math.abs(a.sociability - b.sociability)) * 0.12;
  score += ((a.kindness + b.kindness) / 2) * 0.1;
  return clamp(score, 0, 1);
}
export function playerCompatibility(npc, playerTraits = []) {
  let score = 0.3 + npc.kindness * 0.25 + npc.sociability * 0.15;
  for (const t of playerTraits) if (npc.traits.includes(t)) score += 0.09;
  return clamp(score, 0, 1);
}
export function interact(npc, kind, opts = {}) {
  const day = opts.day ?? 0;
  const compat = playerCompatibility(npc, opts.playerTraits ?? []);
  const base = { chat: 6.2, gift: 11, help: 9, study: 7.5, play: 8, snack: 9.5, apologize: 2.8, ignore: -2.4, tease: -5 }[kind] ?? 1;
  const moodFactor = 0.65 + (npc.mood / 100) * 0.6;
  const repeatPenalty = npc.lastSeenDay === day && kind === "chat" ? 0.45 : 1;
  const delta = base * compat * moodFactor * repeatPenalty * (opts.multiplier ?? 1);
  npc.affinity = clamp(npc.affinity + delta, 0, 100);
  npc.trust = clamp(npc.trust + delta * (kind === "help" || kind === "apologize" ? 0.9 : 0.45), 0, 100);
  npc.mood = clamp(npc.mood + delta * 0.7, 0, 100);
  if (kind === "chat") npc.chats++;
  if (kind === "gift" || kind === "snack") npc.giftsReceived++;
  npc.lastSeenDay = day;
  npc.memories.push({ day, kind, delta: Math.round(delta * 10) / 10 });
  if (npc.memories.length > 40) npc.memories.splice(0, npc.memories.length - 40);
  return { npcId: npc.id, kind, delta, affinity: npc.affinity, band: affinityBand(npc.affinity), line: dialogueFor(npc, kind, delta) };
}
export function dialogueFor(npc, kind, delta = 1) {
  const happy = delta >= 0;
  const byKind = {
    chat: happy ? ["oh... that cloud looks like a bun.", "mm, tell me more, slowly.", "hehe, that is a nice thought."] : ["...hmm.", "maybe later."],
    gift: ["wah, for me? thank you...", "this is so cute. i will keep it by my stamps."],
    help: ["you saved me. really.", "thank you, thank you."],
    study: ["ohh, now it makes sense.", "let us go one page at a time."],
    play: ["again, again!", "that was fun, like floating."],
    snack: ["sata andagi... my favorite cloud-food.", "warm and round. perfect."],
    apologize: ["it is okay. clouds move on.", "thank you for saying that."],
    ignore: ["...", "oh. okay."],
    tease: ["hey... that was not kind.", "hmph."],
  };
  const lines = byKind[kind] ?? byKind.chat;
  const idx = Math.abs(Math.floor(npc.affinity + npc.chats)) % lines.length;
  return npc.firstName + ": " + lines[idx];
}
export function dailyNpcTick(npcs, rng, weather = { mood: 0, energy: 0 }) {
  const events = [];
  for (const npc of npcs) {
    npc.energy = clamp(approach(npc.energy, 74, 0.35) + rng.gaussian(0, 5) + (weather.energy ?? 0), 5, 100);
    npc.mood = clamp(approach(npc.mood, 63, 0.28) + rng.gaussian(0, 6) + (weather.mood ?? 0), 5, 100);
    npc.affinity = clamp(npc.affinity - (npc.affinity > 60 ? 0.06 : 0.14), 0, 100);
    if (rng.bool(0.06 * npc.sociability)) events.push({ kind: "npc-chat", npcId: npc.id, text: npc.firstName + " waved from the courtyard." });
    if (rng.bool(0.03)) events.push({ kind: "npc-find", npcId: npc.id, text: npc.firstName + " found a pretty stamp." });
  }
  return events;
}
export function friendshipGraph(npcs, seed = 1) {
  const rng = new Rng("graph:" + seed);
  const edges = [];
  for (let i = 0; i < npcs.length; i++) {
    for (let j = i + 1; j < npcs.length; j++) {
      const c = compatibility(npcs[i], npcs[j]);
      if (c > 0.52 && rng.bool(c)) edges.push({ a: npcs[i].id, b: npcs[j].id, strength: Math.round(c * 100) / 100 });
    }
  }
  return edges;
}
export function graphStats(npcs, edges) {
  const degree = Object.fromEntries(npcs.map((n) => [n.id, 0]));
  for (const e of edges) {
    degree[e.a]++;
    degree[e.b]++;
  }
  const degrees = Object.values(degree);
  const mostSocial = npcs.reduce((best, n) => (degree[n.id] > (degree[best?.id] ?? -1) ? n : best), null);
  return { nodes: npcs.length, edges: edges.length, avgDegree: mean(degrees), isolated: degrees.filter((d) => d === 0).length, mostSocialId: mostSocial?.id ?? null, degree };
}
export function closeFriends(npcs, threshold = 65) {
  return npcs.filter((n) => n.affinity >= threshold).sort((a, b) => b.affinity - a.affinity);
}
export function bestFriend(npcs) {
  if (npcs.length === 0) return null;
  return [...npcs].sort((a, b) => b.affinity + b.trust * 0.4 - (a.affinity + a.trust * 0.4))[0];
}
export function npcById(npcs, id) {
  return npcs.find((n) => n.id === id) ?? null;
}
export function suggestSocialTarget(npcs, day = 0) {
  const scored = npcs.map((n) => {
    let score = n.affinity * 0.55 + n.sociability * 26 + n.kindness * 20;
    if (n.lastSeenDay === day) score -= 25;
    if (n.affinity >= 32 && n.affinity < 70) score += 26;
    return { npc: n, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.npc ?? null;
}
export function birthdayOn(npcs, dayIndex) {
  return npcs.filter((n, i) => (i * 17 + 9) % 50 === dayIndex % 50);
}
export function classMood(npcs) {
  return { mood: mean(npcs, (n) => n.mood), energy: mean(npcs, (n) => n.energy), affinity: mean(npcs, (n) => n.affinity) };
}
export function rumorSpread(npcs, edges, sourceId, rng, steps = 3) {
  const reached = new Set([sourceId]);
  let frontier = [sourceId];
  for (let s = 0; s < steps; s++) {
    const next = [];
    for (const id of frontier) {
      for (const e of edges) {
        const other = e.a === id ? e.b : e.b === id ? e.a : null;
        if (other && !reached.has(other) && rng.bool(e.strength * 0.8)) {
          reached.add(other);
          next.push(other);
        }
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }
  return [...reached];
}
