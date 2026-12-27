import { Rng, clamp, mean } from "./rng.mjs";
import { dayIndexToCalendar } from "./schedule.mjs";
export function specialDay(dayIndex) {
  const cal = dayIndexToCalendar(dayIndex);
  const specials = [];
  if (cal.weekInTerm === 0 && cal.weekday === 0) specials.push({ id: "opening", name: "Opening Ceremony", mood: 6 });
  if (cal.isFestivalWeek && cal.weekday === 4) specials.push({ id: "festival", name: "School Festival", mood: 12 });
  if (cal.isExamWeek && cal.weekday === 0) specials.push({ id: "exams", name: "Exams Begin", mood: -4 });
  if (cal.weekInTerm === 9 && cal.weekday === 4) specials.push({ id: "closing", name: "Closing Ceremony", mood: 8 });
  if (cal.weekday === 2) specials.push({ id: "deer-day", name: "Guest Deer Day", mood: 3 });
  if (dayIndex % 13 === 7) specials.push({ id: "stamp-day", name: "Stamp Rally Day", mood: 4 });
  if (dayIndex % 17 === 5) specials.push({ id: "library-day", name: "Library Morning", mood: 2 });
  return specials;
}
export function eventDeck() {
  return [
    { id: "cloud-parade", kind: "cloud", weight: 14, mood: 6, energy: 2, text: "a parade of round clouds passed over the roof" },
    { id: "deer-visit", kind: "deer", weight: 10, mood: 10, energy: 2, text: "Piko the guest deer peeked into the courtyard" },
    { id: "lost-stamp", kind: "search", weight: 8, mood: -2, energy: -4, text: "someone lost a stamp near the stairs" },
    { id: "sata-smell", kind: "cook", weight: 12, mood: 7, energy: 4, text: "the kitchen smelled of warm sata andagi" },
    { id: "pop-quiz", kind: "study", weight: 9, mood: -3, energy: -5, text: "a tiny pop quiz appeared, like a small rain cloud" },
    { id: "kind-note", kind: "help", weight: 11, mood: 8, energy: 1, text: "a kind note was tucked into a notebook" },
    { id: "rain-puddles", kind: "cloud", weight: 8, mood: 3, energy: -2, text: "puddles mirrored the whole sky" },
    { id: "bell-song", kind: "music", weight: 9, mood: 6, energy: 3, text: "the tiny bell band practiced at lunch" },
    { id: "paper-plane", kind: "play", weight: 10, mood: 5, energy: -3, text: "a paper plane landed on the teacher desk" },
    { id: "sleepy-afternoon", kind: "rest", weight: 9, mood: 1, energy: -7, text: "the afternoon felt very slow and warm" },
  ];
}
export function rollDailyEvent(rng, context = {}) {
  const deck = eventDeck().map((e) => {
    let weight = e.weight;
    if (e.id === "deer-visit" && context.weekday === 2) weight *= 2.4;
    if (e.id === "rain-puddles" && context.weatherId !== "rain" && context.weatherId !== "rainbow") weight *= 0.25;
    if (e.id === "pop-quiz" && context.examSoon) weight *= 1.8;
    if (e.id === "sata-smell" && context.clubDay) weight *= 1.4;
    return { ...e, weight };
  });
  return rng.weighted(deck);
}
export function applyEventToPlayer(player, event) {
  player.energy = clamp(player.energy + event.energy, 0, 100);
  player.mood = clamp(player.mood + event.mood, 0, 100);
  return { energy: player.energy, mood: player.mood, text: event.text };
}
export function deerVisitChance(weekday, weatherId, invited = false) {
  let p = weekday === 2 ? 0.72 : 0.28;
  if (weatherId === "rain") p *= 0.55;
  if (weatherId === "rainbow") p *= 1.25;
  if (weatherId === "sunny") p *= 1.12;
  if (invited) p += 0.22;
  return clamp(p, 0.02, 0.96);
}
export function cloudShape(rng) {
  const shapes = ["deer", "sata andagi", "sleepy cat", "tiny train", "whale", "stamp", "umbrella", "bunny", "teapot", "slow turtle"];
  const shape = rng.pick(shapes);
  return { shape, rarity: shape === "whale" ? "rare" : "common", text: "that cloud looks like a " + shape + "..." };
}
const LUNCH_MENUS = [
  { id: "sata-day", name: "sata andagi + cloud milk", energy: 30, mood: 10, price: 0 },
  { id: "bento-day", name: "courtyard bento", energy: 34, mood: 6, price: 0 },
  { id: "soup-day", name: "gentle vegetable soup", energy: 24, mood: 5, price: 0 },
  { id: "noodle-day", name: "soft noodles", energy: 28, mood: 7, price: 0 },
  { id: "fruit-day", name: "fruit and yogurt clouds", energy: 22, mood: 8, price: 0 },
];
export function lunchForDay(dayIndex, weatherId = "cloudy") {
  const menu = LUNCH_MENUS[Math.abs(dayIndex) % LUNCH_MENUS.length];
  const weatherBonus = weatherId === "sunny" ? 3 : weatherId === "rain" ? -2 : 0;
  return { ...menu, energy: menu.energy + weatherBonus, outdoor: weatherId !== "rain" };
}
export function createGarden(plots = 6) {
  return { plots: Array.from({ length: plots }, (_, i) => ({ id: i, crop: null, growth: 0, water: 50, health: 80 })) };
}
export function plantCrop(garden, plotId, crop = "sunflower") {
  const plot = garden.plots[plotId];
  if (!plot) return { ok: false, reason: "no such plot" };
  if (plot.crop) return { ok: false, reason: "plot already planted" };
  plot.crop = crop;
  plot.growth = 0;
  plot.health = 85;
  return { ok: true, plot };
}
export function waterGarden(garden, amount = 25) {
  for (const plot of garden.plots) plot.water = clamp(plot.water + amount, 0, 100);
  return garden;
}
export function tickGarden(garden, weatherId = "cloudy", rng = new Rng(1)) {
  const rain = weatherId === "rain" ? 34 : weatherId === "rainbow" ? 16 : 0;
  const sun = weatherId === "sunny" ? 1.35 : weatherId === "fog" ? 0.6 : 1;
  const harvested = [];
  for (const plot of garden.plots) {
    plot.water = clamp(plot.water + rain - 13, 0, 100);
    if (!plot.crop) continue;
    const waterFactor = plot.water < 18 ? 0.35 : plot.water > 88 ? 0.7 : 1;
    plot.growth = clamp(plot.growth + rng.float(6, 11) * sun * waterFactor, 0, 120);
    plot.health = clamp(plot.health + (waterFactor === 1 ? 2 : -6), 0, 100);
    if (plot.growth >= 100) {
      harvested.push({ plotId: plot.id, crop: plot.crop, quality: Math.round(plot.health), coins: Math.round(40 + plot.health * 0.8) });
      plot.crop = null;
      plot.growth = 0;
    }
  }
  return { harvested, avgWater: mean(garden.plots, (p) => p.water) };
}
export function createLibrary(seed = 1) {
  const rng = new Rng("library:" + seed);
  const titles = ["The Slow Cloud", "Stamps of the River Town", "A Deer Visits School", "Tiny Bells", "Maps for Dreamers", "How Rainbows Work", "The Sata Andagi Recipe Book", "Stars Over the Roof", "Puzzle Garden", "Letters Never Sent"];
  return { books: titles.map((title, i) => ({ id: "book-" + i, title, borrowedBy: null, dueDay: null, popularity: rng.int(1, 10), pages: rng.int(60, 280) })), fines: 0 };
}
export function borrowBook(library, bookId, borrower, day = 0) {
  const book = library.books.find((b) => b.id === bookId);
  if (!book) return { ok: false, reason: "unknown book" };
  if (book.borrowedBy) return { ok: false, reason: "already borrowed by " + book.borrowedBy };
  book.borrowedBy = borrower;
  book.dueDay = day + 7;
  return { ok: true, book, dueDay: book.dueDay };
}
export function returnBook(library, bookId, day = 0) {
  const book = library.books.find((b) => b.id === bookId);
  if (!book || !book.borrowedBy) return { ok: false, reason: "book is not borrowed" };
  const lateDays = Math.max(0, day - book.dueDay);
  const fine = lateDays * 5;
  library.fines += fine;
  const borrower = book.borrowedBy;
  book.borrowedBy = null;
  book.dueDay = null;
  return { ok: true, borrower, lateDays, fine };
}
export function libraryRecommendations(library, mood = 60) {
  return [...library.books]
    .filter((b) => !b.borrowedBy)
    .sort((a, b) => b.popularity + (mood < 45 ? (a.pages < 140 ? 3 : 0) : 0) - (a.popularity + (mood < 45 ? (b.pages < 140 ? 3 : 0) : 0)))
    .slice(0, 3);
}
export function createLostAndFound() {
  return { items: [], returned: 0 };
}
export function reportLost(box, item, ownerHint, day = 0) {
  const entry = { id: "lost-" + (box.items.length + 1), item, ownerHint, day, claimed: false };
  box.items.push(entry);
  return entry;
}
export function claimLost(box, entryId, claimant) {
  const entry = box.items.find((i) => i.id === entryId);
  if (!entry) return { ok: false, reason: "unknown item" };
  if (entry.claimed) return { ok: false, reason: "already claimed" };
  entry.claimed = true;
  entry.claimant = claimant;
  box.returned++;
  return { ok: true, entry, rewardCoins: 30 };
}
export function assemblyTopic(dayIndex, rng = new Rng(dayIndex)) {
  const topics = ["how to greet the guest deer politely", "stamp book manners", "cloud safety on the roof", "festival teamwork", "kind words week", "saving pocket money slowly"];
  return topics[Math.abs(dayIndex + rng.int(0, 2)) % topics.length];
}
export function termCalendar(term = 0) {
  const out = [];
  for (let d = term * 50; d < term * 50 + 50; d++) {
    const specials = specialDay(d);
    if (specials.length) out.push({ day: d, calendar: dayIndexToCalendar(d), specials });
  }
  return out;
}
