import { clamp } from "./util.mjs";
export const FESTIVALS = [
  { id: "andagi-day", name: "Sata Andagi Day", dayOfYear: 42, demandFactor: 1.9, cutenessBonus: 2, costScale: 1.2 },
  { id: "cloud-parade", name: "Cloud Parade", dayOfYear: 120, demandFactor: 1.7, cutenessBonus: 2.4, costScale: 1 },
  { id: "deer-picnic", name: "Jelonek Picnic", dayOfYear: 200, demandFactor: 1.8, cutenessBonus: 2.2, costScale: 0.9 },
  { id: "stamp-fair", name: "Stamp Rally Fair", dayOfYear: 280, demandFactor: 1.6, cutenessBonus: 1.6, costScale: 0.8 },
  { id: "nap-festival", name: "Nap Hill Festival", dayOfYear: 340, demandFactor: 1.5, cutenessBonus: 1.8, costScale: 0.7 },
];
export function festivalOnDay(dayOfYear) {
  return FESTIVALS.find((f) => f.dayOfYear === ((dayOfYear - 1) % 365) + 1) || null;
}
export function nextFestival(dayOfYear) {
  const normalized = ((dayOfYear - 1) % 365) + 1;
  let best = null;
  for (const festival of FESTIVALS) {
    let wait = festival.dayOfYear - normalized;
    if (wait < 0) {
      wait += 365;
    }
    if (!best || wait < best.inDays) {
      best = { festival, inDays: wait };
    }
  }
  return best;
}
const QUEST_TEMPLATES = [
  { kind: "carry-passengers", title: "Carry {target} passengers", metric: "passengersCarried", baseTarget: 120, rewardPer: 1.4 },
  { kind: "sell-andagi", title: "Sell {target} sata andagi", metric: "andagiSold", baseTarget: 60, rewardPer: 1.1 },
  { kind: "collect-stamps", title: "Help collect {target} stamps", metric: "stampsCollected", baseTarget: 25, rewardPer: 3 },
  { kind: "on-time", title: "Finish {target} on-time trips", metric: "onTimeTrips", baseTarget: 18, rewardPer: 5 },
  { kind: "deer-photos", title: "Jelonek poses for {target} photos", metric: "deerPhotos", baseTarget: 8, rewardPer: 7 },
  { kind: "happy-passengers", title: "Delight {target} passengers", metric: "compliments", baseTarget: 20, rewardPer: 4 },
  { kind: "cloud-watch", title: "Spot {target} cute clouds", metric: "cloudsSpotted", baseTarget: 12, rewardPer: 3.5 },
  { kind: "festival-crowd", title: "Welcome {target} festival guests", metric: "festivalGuests", baseTarget: 90, rewardPer: 1.6 },
];
export class QuestBoard {
  constructor(rng) {
    this.quests = [];
    this.counter = 0;
    this.completedCount = 0;
    this.failedCount = 0;
    this.rng = rng;
  }
  generate(count = 3, day = 1, difficulty = 1) {
    const made = [];
    for (let i = 0; i < count; i++) {
      const template = this.rng.pick(QUEST_TEMPLATES);
      const scale = difficulty * this.rng.range(0.8, 1.5);
      const target = Math.max(3, Math.round(template.baseTarget * scale));
      this.counter += 1;
      const quest = {
        id: `quest-${this.counter}`,
        kind: template.kind,
        title: template.title.replace("{target}", String(target)),
        metric: template.metric,
        target,
        progress: 0,
        reward: Math.round(target * template.rewardPer),
        createdDay: day,
        expiresDay: day + this.rng.int(2, 5),
        state: "active",
        chainNext: null,
      };
      this.quests.push(quest);
      made.push(quest);
    }
    return made;
  }
  record(metric, amount = 1) {
    const completed = [];
    for (const quest of this.quests) {
      if (quest.state !== "active" || quest.metric !== metric) {
        continue;
      }
      quest.progress += amount;
      if (quest.progress >= quest.target) {
        quest.state = "completed";
        quest.completedProgress = quest.progress;
        this.completedCount += 1;
        completed.push(quest);
      }
    }
    return completed;
  }
  expire(day) {
    const failed = [];
    for (const quest of this.quests) {
      if (quest.state === "active" && day > quest.expiresDay) {
        quest.state = "failed";
        this.failedCount += 1;
        failed.push(quest);
      }
    }
    return failed;
  }
  active() {
    return this.quests.filter((q) => q.state === "active");
  }
  refresh(day, difficulty = 1) {
    this.expire(day);
    const need = Math.max(0, 3 - this.active().length);
    if (need > 0) {
      return this.generate(need, day, difficulty);
    }
    return [];
  }
  claimRewards() {
    let total = 0;
    const claimed = [];
    for (const quest of this.quests) {
      if (quest.state === "completed" && !quest.claimed) {
        quest.claimed = true;
        total += quest.reward;
        claimed.push(quest);
      }
    }
    return { total, claimed };
  }
  progressShare(quest) {
    return clamp(quest.progress / quest.target, 0, 1);
  }
  summary() {
    return {
      active: this.active().length,
      completed: this.completedCount,
      failed: this.failedCount,
      totalRewardEarned: this.quests.filter((q) => q.claimed).reduce((s, q) => s + q.reward, 0),
    };
  }
  serialize() {
    return { quests: this.quests.map((q) => ({ ...q })), counter: this.counter, completedCount: this.completedCount, failedCount: this.failedCount };
  }
  static deserialize(rng, data) {
    const board = new QuestBoard(rng);
    board.quests = (data.quests || []).map((q) => ({ ...q }));
    board.counter = data.counter ?? 0;
    board.completedCount = data.completedCount ?? 0;
    board.failedCount = data.failedCount ?? 0;
    return board;
  }
}
export class FestivalPlanner {
  constructor() {
    this.held = [];
    this.activeFestival = null;
  }
  checkDay(dayOfYear) {
    const festival = festivalOnDay(dayOfYear);
    this.activeFestival = festival;
    if (festival && !this.held.includes(`${festival.id}-${dayOfYear}`)) {
      this.held.push(`${festival.id}-${dayOfYear}`);
      return festival;
    }
    return festival;
  }
  demandMultiplier() {
    return this.activeFestival ? this.activeFestival.demandFactor : 1;
  }
  cutenessBonus() {
    return this.activeFestival ? this.activeFestival.cutenessBonus : 0;
  }
  scheduleExtraServices(timetable) {
    if (!this.activeFestival) {
      return [];
    }
    return timetable.scaleForFestival(this.activeFestival.demandFactor);
  }
  describe() {
    if (!this.activeFestival) {
      const next = nextFestival(1);
      return `no festival today; next is ${next.festival.name}`;
    }
    return `today is ${this.activeFestival.name}`;
  }
  serialize() {
    return { held: [...this.held], activeFestivalId: this.activeFestival?.id ?? null };
  }
  static deserialize(data) {
    const planner = new FestivalPlanner();
    planner.held = [...(data.held || [])];
    planner.activeFestival = FESTIVALS.find((f) => f.id === data.activeFestivalId) || null;
    return planner;
  }
}
export function questDifficulty(day, completed) {
  return clamp(0.7 + day * 0.02 + completed * 0.05, 0.7, 3);
}
