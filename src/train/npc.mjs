import { cuteName } from "./rng.mjs";
import { clamp } from "./util.mjs";
export const NPC_ROLES = ["driver", "conductor", "station-master", "andagi-baker", "deer-keeper", "stamp-clerk", "cloud-watcher"];
const LINES = {
  greeting: ["oh... hello. the clouds are slow today, so we are too.", "welcome aboard, mind the tiny step.", "good morning. sata andagi is warm."],
  delay: ["sorry, a cloud sat on the signal for a while.", "we are a little late, but the view is nice, right?", "jelonek crossed slowly. we waited."],
  deer: ["jelonek is visiting. please take photos gently.", "the deer guest has arrived. bowing is optional but cute."],
  festival: ["festival day. extra trains, extra andagi, extra naps later.", "so many ribbons today. the station is blushing."],
  andagi: ["fresh sata andagi, still warm from the pan.", "today's andagi came out round. very round."],
  stamp: ["stamp desk is open. collect them slowly.", "a new stamp makes the whole book happy."],
  tired: ["my eyes keep closing like little doors.", "after this shift, a long nap under a cloud."],
  happy: ["everyone smiled today. even the timetable.", "the train hummed a good song."],
};
export function createNpc(rng, role, stationId = "mofumofu") {
  if (!NPC_ROLES.includes(role)) {
    throw new Error(`unknown npc role ${role}`);
  }
  return {
    id: `npc-${role}-${cuteName(rng, 2).toLowerCase()}`,
    name: cuteName(rng, rng.int(2, 3)),
    role,
    stationId,
    mood: rng.range(0.45, 0.9),
    energy: rng.range(0.6, 1),
    kindness: rng.range(0.5, 1),
    skill: rng.range(0.5, 1),
    shiftStart: 360,
    shiftEnd: 840,
    relationships: {},
    giftsReceived: 0,
    announcements: 0,
    favoriteFlavor: rng.pick(["classic", "matcha", "sakura", "honey", "strawberry"]),
  };
}
export class NpcCrew {
  constructor(rng, stationIds = ["mofumofu"]) {
    this.npcs = [];
    for (const role of NPC_ROLES) {
      this.npcs.push(createNpc(rng, role, rng.pick(stationIds)));
    }
    this.rng = rng;
  }
  byRole(role) {
    return this.npcs.filter((n) => n.role === role);
  }
  atStation(stationId) {
    return this.npcs.filter((n) => n.stationId === stationId);
  }
  onShift(minute) {
    return this.npcs.filter((n) => minute >= n.shiftStart && minute <= n.shiftEnd);
  }
  tick(minute, context = {}) {
    const events = [];
    for (const npc of this.npcs) {
      const working = minute >= npc.shiftStart && minute <= npc.shiftEnd;
      if (working) {
        npc.energy = clamp(npc.energy - 0.004, 0, 1);
      } else {
        npc.energy = clamp(npc.energy + 0.01, 0, 1);
      }
      let moodDelta = 0;
      if (context.deerPresent) {
        moodDelta += 0.004;
      }
      if (context.festival) {
        moodDelta += 0.003;
      }
      if (context.delayMinutes > 10) {
        moodDelta -= 0.006;
      }
      if (npc.energy < 0.25) {
        moodDelta -= 0.005;
      }
      npc.mood = clamp(npc.mood + moodDelta + this.rng.range(-0.002, 0.002), 0, 1);
      if (working && npc.energy < 0.15 && this.rng.chance(0.05)) {
        events.push({ type: "npc-tired", npcId: npc.id, role: npc.role });
      }
    }
    return events;
  }
  speak(npc, topic = "greeting") {
    const pool = LINES[topic] || LINES.greeting;
    let chosen = this.rng.pick(pool);
    if (npc.energy < 0.3 && topic === "greeting") {
      chosen = this.rng.pick(LINES.tired);
    }
    if (npc.mood > 0.85 && topic === "greeting" && this.rng.chance(0.5)) {
      chosen = this.rng.pick(LINES.happy);
    }
    npc.announcements += 1;
    return { npcId: npc.id, name: npc.name, role: npc.role, topic, text: chosen };
  }
  announcement(topic = "greeting") {
    const conductors = this.byRole("conductor");
    const speaker = conductors[0] || this.npcs[0];
    return this.speak(speaker, topic);
  }
  gift(npcId, flavorId) {
    const npc = this.npcs.find((n) => n.id === npcId);
    if (!npc) {
      throw new Error(`unknown npc ${npcId}`);
    }
    npc.giftsReceived += 1;
    const loved = flavorId === npc.favoriteFlavor;
    npc.mood = clamp(npc.mood + (loved ? 0.18 : 0.07), 0, 1);
    return { npcId, loved, mood: npc.mood, thanks: loved ? "my favorite... thank you." : "thank you, warm and round." };
  }
  befriend(aId, bId, amount = 0.1) {
    const a = this.npcs.find((n) => n.id === aId);
    const b = this.npcs.find((n) => n.id === bId);
    if (!a || !b) {
      throw new Error("unknown npc in befriend");
    }
    a.relationships[bId] = clamp((a.relationships[bId] || 0) + amount, -1, 1);
    b.relationships[aId] = clamp((b.relationships[aId] || 0) + amount, -1, 1);
    return a.relationships[bId];
  }
  gossip() {
    if (this.npcs.length < 2) {
      return null;
    }
    const [a, b] = this.rng.pickMany(this.npcs, 2);
    const topics = ["a cloud shaped like andagi", "jelonek napped by the sign", "the stamp ink is extra blue", "someone left a tiny umbrella"];
    this.befriend(a.id, b.id, 0.03);
    return { from: a.name, to: b.name, topic: this.rng.pick(topics) };
  }
  serviceQuality() {
    const working = this.npcs;
    let total = 0;
    for (const npc of working) {
      total += npc.skill * 0.5 + npc.kindness * 0.3 + npc.mood * 0.2;
    }
    return working.length ? clamp(total / working.length, 0, 1) : 0.5;
  }
  bakerQuality() {
    const baker = this.byRole("andagi-baker")[0];
    if (!baker) {
      return 0;
    }
    return (baker.skill - 0.6) * 0.4 + (baker.mood - 0.5) * 0.2;
  }
  rotateShifts(day) {
    for (const npc of this.npcs) {
      const offset = (day % 3) * 120;
      npc.shiftStart = 300 + offset;
      npc.shiftEnd = npc.shiftStart + 480;
      npc.energy = clamp(npc.energy + 0.35, 0, 1);
    }
  }
  serialize() {
    return { npcs: this.npcs.map((n) => ({ ...n, relationships: { ...n.relationships } })) };
  }
  static deserialize(rng, data) {
    const crew = new NpcCrew(rng);
    crew.npcs = (data.npcs || []).map((n) => ({ ...n, relationships: { ...(n.relationships || {}) } }));
    return crew;
  }
}
export function moodLabel(mood) {
  if (mood > 0.85) {
    return "sparkling";
  }
  if (mood > 0.65) {
    return "cozy";
  }
  if (mood > 0.45) {
    return "sleepy-ok";
  }
  if (mood > 0.25) {
    return "droopy";
  }
  return "needs a nap";
}
