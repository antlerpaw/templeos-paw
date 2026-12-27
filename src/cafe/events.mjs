import { clamp, roundMoney } from "./rng.mjs";
import { payExpense } from "./economy.mjs";
export const CAFE_EVENTS = [
  { id: "jelonek-window", name: "Jelonek pod oknem", weight: 14, traffic: 1.18, reputation: 2, cash: 0, text: "Jelonek stanął pod oknem. Goście robią zdjęcia i zamawiają parfait." },
  { id: "cloud-parade", name: "Parada chmurek", weight: 10, traffic: 1.22, reputation: 1, cash: 0, text: "Chmurki ustawiły się w paradę nad kawiarnią." },
  { id: "sakura-shower", name: "Deszcz sakury", weight: 8, traffic: 1.16, reputation: 2, cash: 0, text: "Płatki sakury spadają na stoliki ogrodowe." },
  { id: "oven-song", name: "Piec śpiewa", weight: 6, traffic: 1.05, reputation: 1, cash: 25, text: "Piec nuci, a sata andagi wychodzą idealnie złote." },
  { id: "cat-viral", name: "Kiko gwiazdą internetu", weight: 7, traffic: 1.28, reputation: 3, cash: 0, text: "Zdjęcie Kiko na sofie obiegło internet." },
  { id: "rain-rush", name: "Deszczowy tłok", weight: 9, traffic: 1.12, reputation: 0, cash: 0, text: "Deszcz zagnał przechodniów pod chmurkowy dach." },
  { id: "supplier-gift", name: "Prezent dostawcy", weight: 6, traffic: 1, reputation: 0, cash: 40, text: "Dostawca dorzucił gratisowe składniki." },
  { id: "broken-lamp", name: "Zepsuta lampa chmurka", weight: 5, traffic: 0.94, reputation: -1, cash: -55, text: "Lampa chmurka zgasła. Trzeba ją naprawić." },
  { id: "stamp-mania", name: "Mania pieczątek", weight: 8, traffic: 1.2, reputation: 2, cash: 0, text: "Wszyscy chcą ósmą pieczątkę jeszcze dziś." },
  { id: "quiet-morning", name: "Cichy poranek", weight: 8, traffic: 0.82, reputation: 1, cash: 0, text: "Poranek jest cichy. Osaka patrzy w pustkę i uśmiecha się." },
  { id: "school-trip", name: "Wycieczka szkolna", weight: 6, traffic: 1.35, reputation: 1, cash: 0, text: "Klasa przyszła na sata andagi i pieczątki." },
  { id: "poetry-night", name: "Wieczór poezji", weight: 5, traffic: 1.1, reputation: 3, cash: 30, text: "Pisarki czytają wiersze o chmurkach przy herbacie." },
];
export function rollEvent(rng, context = {}) {
  const entries = CAFE_EVENTS.map((event) => {
    let weight = event.weight;
    if (event.id === "jelonek-window" && context.jelonekPresent) weight += 16;
    if (event.id === "sakura-shower" && context.season !== "spring") weight = 0;
    if (event.id === "rain-rush" && context.weatherId !== "rainy") weight *= 0.25;
    if (event.id === "cat-viral" && context.decorCute >= 30) weight += 6;
    if (event.id === "quiet-morning" && context.festival) weight *= 0.3;
    return { value: event, weight };
  });
  return rng.weighted(entries);
}
export function applyEvent(state, event) {
  if (event.cash > 0) {
    state.economy.cash = roundMoney(state.economy.cash + event.cash);
    state.economy.ledger.push({ day: state.day, type: "event", amount: event.cash, note: event.id, balanceAfter: state.economy.cash });
  } else if (event.cash < 0) {
    payExpense(state.economy, "event", Math.abs(event.cash), event.id);
  }
  state.economy.reputation = clamp(state.economy.reputation + event.reputation, 0, 100);
  const record = { day: state.day, type: "random-event", id: event.id, name: event.name, text: event.text, traffic: event.traffic };
  state.events.push(record);
  return record;
}
export function rollAndApplyEvent(state, rng) {
  const event = rollEvent(rng, { season: state.season, weatherId: state.weather.id, festival: Boolean(state.quests.festival) });
  return { event, record: applyEvent(state, event) };
}
export function eventHistory(state) {
  return state.events.filter((event) => event.type === "random-event");
}
export function createWeatherFront(rng, days = 7, startDay = 1) {
  const kinds = ["sunny", "cloudy", "rainy", "windy", "sakura-wind", "snowy"];
  const front = [];
  let current = rng.pick(kinds);
  for (let i = 0; i < days; i += 1) {
    if (rng.chance(0.38)) current = rng.pick(kinds);
    front.push({ day: startDay + i, weatherId: current, confidence: Math.round(clamp(0.92 - i * 0.07, 0.35, 0.95) * 100) / 100 });
  }
  return front;
}
export function forecastText(front) {
  const names = { sunny: "słonecznie", cloudy: "chmurkowo", rainy: "deszczowo", windy: "wietrznie", "sakura-wind": "wiatr sakury", snowy: "śnieżnie" };
  return front.map((day) => `dzień ${day.day}: ${names[day.weatherId]} (${Math.round(day.confidence * 100)}%)`).join("\n");
}
export function seasonalMenuAdvice(season) {
  const advice = {
    spring: { tags: ["sakura", "pink", "fresh"], text: "wiosna kocha sakurę, róż i świeżość" },
    summer: { tags: ["cold", "fresh", "signature"], text: "lato kocha zimne sundae i festiwal sata" },
    autumn: { tags: ["warm", "matcha", "stamp"], text: "jesień kocha ciepło, matchę i pieczątki" },
    winter: { tags: ["choco", "warm", "jelonek"], text: "zima kocha kakao i wizyty jelonek" },
  };
  return advice[season] ?? advice.spring;
}
export function holidayCalendar() {
  return [
    { day: 14, name: "Dzień Słodkich Chmurek", traffic: 1.3 },
    { day: 45, name: "Święto Sata Andagi", traffic: 1.45 },
    { day: 90, name: "Piknik Sakury", traffic: 1.35 },
    { day: 160, name: "Noc Jelonek", traffic: 1.5 },
    { day: 230, name: "Rajd Pieczątek Finał", traffic: 1.28 },
    { day: 320, name: "Zimowa Chmurka", traffic: 1.22 },
  ];
}
export function holidayForDay(day) {
  const normalized = ((day % 360) + 360) % 360;
  return holidayCalendar().find((holiday) => holiday.day === normalized) ?? null;
}
export function nextHoliday(day) {
  const normalized = ((day % 360) + 360) % 360;
  const upcoming = holidayCalendar().filter((holiday) => holiday.day >= normalized);
  if (upcoming.length) return { ...upcoming[0], inDays: upcoming[0].day - normalized };
  const first = holidayCalendar()[0];
  return { ...first, inDays: 360 - normalized + first.day };
}
export function rumorMill(rng, reputation) {
  const rumors = [
    "mówią, że jelonek przychodzi, gdy pachnie wanilią",
    "mówią, że ósma pieczątka smakuje jak szczęście",
    "mówią, że Osaka widzi w chmurkach przepisy",
    "mówią, że Kiko wybiera najlepszy stolik",
    "mówią, że sata andagi tu są jak małe słońca",
  ];
  const count = reputation >= 75 ? 3 : reputation >= 50 ? 2 : 1;
  return rng.pickMany(rumors, count);
}
export function communityBoard(state, rng) {
  const posts = [];
  posts.push({ author: "Osaka", text: "dziś chmurki są miękkie. zapraszam na sata andagi (´▽`)" });
  if (state.quests.festival) posts.push({ author: "Sora", text: `festiwal ${state.quests.festival.name} trwa! pieczątki czekają.` });
  posts.push({ author: "Momo", text: "latte art jelonek tylko, gdy jelonek patrzy." });
  for (const rumor of rumorMill(rng, state.economy.reputation)) posts.push({ author: "plotka", text: rumor });
  const holiday = nextHoliday(state.day);
  posts.push({ author: "tablica", text: `${holiday.name} za ${holiday.inDays} dni.` });
  return posts;
}
