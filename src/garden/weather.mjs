// Seasons, weather simulation, forecast and sky events (clouds, moon).
import { clamp, lerp, noise1d, round2 } from "./rng.mjs";
import { SEASONS } from "./catalog.mjs";

export const DAYS_PER_SEASON = 28;
export const DAYS_PER_YEAR = DAYS_PER_SEASON * 4;

export const WEATHER_TYPES = Object.freeze({
  sunny: { glyph: "☀️", name: "słonecznie", rain: 0, sun: 1, cloud: 0.1, wind: 0.2 },
  cloudy: { glyph: "☁️", name: "pochmurno", rain: 0, sun: 0.55, cloud: 0.8, wind: 0.3 },
  drizzle: { glyph: "🌦️", name: "mżawka", rain: 0.18, sun: 0.45, cloud: 0.85, wind: 0.35 },
  rain: { glyph: "🌧️", name: "deszcz", rain: 0.45, sun: 0.25, cloud: 1, wind: 0.5 },
  storm: { glyph: "⛈️", name: "burza", rain: 0.8, sun: 0.1, cloud: 1, wind: 1 },
  snow: { glyph: "🌨️", name: "śnieg", rain: 0.3, sun: 0.35, cloud: 0.9, wind: 0.45 },
  fog: { glyph: "🌫️", name: "mgła", rain: 0.05, sun: 0.3, cloud: 0.7, wind: 0.1 },
  rainbow: { glyph: "🌈", name: "tęcza po deszczu", rain: 0.05, sun: 0.85, cloud: 0.4, wind: 0.25 },
  heatwave: { glyph: "🥵", name: "upał", rain: 0, sun: 1, cloud: 0, wind: 0.15 },
  frost: { glyph: "🥶", name: "przymrozek", rain: 0, sun: 0.6, cloud: 0.2, wind: 0.3 },
});

// Markov transition weights per season: [type, weight] rows.
const TRANSITIONS = {
  spring: [["sunny", 3], ["cloudy", 3], ["drizzle", 2.4], ["rain", 2], ["rainbow", 1],
    ["fog", 1], ["storm", 0.5], ["frost", 0.6]],
  summer: [["sunny", 5], ["cloudy", 2], ["drizzle", 1], ["rain", 1.4], ["storm", 1.2],
    ["heatwave", 1.1], ["rainbow", 0.8], ["fog", 0.4]],
  autumn: [["sunny", 2], ["cloudy", 3.4], ["drizzle", 2.4], ["rain", 2.6], ["fog", 1.8],
    ["storm", 0.8], ["rainbow", 0.7], ["frost", 0.5]],
  winter: [["sunny", 1.6], ["cloudy", 3], ["snow", 3.4], ["fog", 1.6], ["frost", 2],
    ["rain", 0.6], ["drizzle", 0.5]],
};

const SEASON_TEMP = {
  spring: { base: 13, swing: 6 }, summer: { base: 24, swing: 5 },
  autumn: { base: 12, swing: 6 }, winter: { base: 1, swing: 5 },
};
const WEATHER_TEMP_MOD = { sunny: 2, cloudy: 0, drizzle: -1, rain: -2, storm: -3,
  snow: -3, fog: -1, rainbow: 1, heatwave: 7, frost: -6 };

export function seasonForDay(day) {
  const d = ((day % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR;
  return SEASONS[Math.floor(d / DAYS_PER_SEASON)];
}

export function dayOfSeason(day) {
  const d = ((day % DAYS_PER_YEAR) + DAYS_PER_YEAR) % DAYS_PER_YEAR;
  return (d % DAYS_PER_SEASON) + 1;
}

export function yearForDay(day) {
  return Math.floor(day / DAYS_PER_YEAR) + 1;
}

export function dateLabel(day) {
  return `rok ${yearForDay(day)}, ${seasonForDay(day)} ${dayOfSeason(day)}`;
}

export function moonPhase(day) {
  const cycle = ((day % 28) + 28) % 28;
  const illum = 0.5 - 0.5 * Math.cos((cycle / 28) * Math.PI * 2);
  let name = "nów";
  if (cycle >= 2 && cycle < 6) name = "sierp rosnący";
  else if (cycle >= 6 && cycle < 9) name = "pierwsza kwadra";
  else if (cycle >= 9 && cycle < 13) name = "garbaty rosnący";
  else if (cycle >= 13 && cycle < 16) name = "pełnia";
  else if (cycle >= 16 && cycle < 20) name = "garbaty malejący";
  else if (cycle >= 20 && cycle < 23) name = "ostatnia kwadra";
  else if (cycle >= 23) name = "sierp malejący";
  const glyph = illum < 0.1 ? "🌑" : illum < 0.4 ? "🌒" : illum < 0.6 ? "🌓"
    : illum < 0.9 ? "🌔" : "🌕";
  return { cycle, illumination: round2(illum), name, glyph, isFull: name === "pełnia" };
}

export function createWeather(day = 0, type = "sunny") {
  const season = seasonForDay(day);
  const spec = WEATHER_TYPES[type] || WEATHER_TYPES.sunny;
  return {
    day, season, type, glyph: spec.glyph, name: spec.name,
    temp: SEASON_TEMP[season].base, rain: spec.rain, sun: spec.sun,
    cloud: spec.cloud, wind: spec.wind, humidity: 0.5, streak: 1,
  };
}

function pickTransition(rng, season, prevType) {
  const rows = TRANSITIONS[season].map(([type, w]) => ({
    type, weight: type === prevType ? w * 1.7 : w,
  }));
  return rng.pickWeighted(rows).type;
}

export function advanceWeather(prev, day, rng) {
  const season = seasonForDay(day);
  let type = pickTransition(rng, season, prev?.type);
  // Snow only when cold, heatwave only in summer, frost not in summer.
  const rough = SEASON_TEMP[season].base + rng.gaussian(0, 3);
  if (type === "snow" && rough > 5) type = "rain";
  if (type === "rain" && season === "winter" && rough < 0) type = "snow";
  if (type === "heatwave" && season !== "summer") type = "sunny";
  if (type === "frost" && season === "summer") type = "cloudy";
  if (prev?.type === "rain" && rng.chance(0.22)) type = "rainbow";
  const spec = WEATHER_TYPES[type];
  const seasonalCurve = Math.sin((dayOfSeason(day) / DAYS_PER_SEASON) * Math.PI) * 2 - 1;
  const temp = round2(SEASON_TEMP[season].base + seasonalCurve * 2
    + (WEATHER_TEMP_MOD[type] || 0) + rng.gaussian(0, 1.8));
  const rain = clamp(spec.rain * rng.range(0.7, 1.35), 0, 1);
  const sun = clamp(spec.sun * rng.range(0.85, 1.1), 0, 1);
  const humidity = clamp(0.35 + rain * 0.55 + spec.cloud * 0.15 - sun * 0.12, 0.05, 1);
  return {
    day, season, type, glyph: spec.glyph, name: spec.name, temp,
    rain: round2(rain), sun: round2(sun), cloud: spec.cloud,
    wind: round2(clamp(spec.wind * rng.range(0.6, 1.4), 0, 1)),
    humidity: round2(humidity),
    streak: prev && prev.type === type ? prev.streak + 1 : 1,
  };
}

// Forecast peeks ahead with growing error; uses a forked rng so it does not
// disturb the main simulation stream.
export function forecast(current, days, rng) {
  const peek = rng.fork(`forecast-${current.day}`);
  const out = [];
  let w = current;
  for (let i = 1; i <= days; i++) {
    w = advanceWeather(w, current.day + i, peek);
    const confidence = clamp(1 - i * 0.13, 0.25, 0.95);
    const shownType = peek.chance(confidence) ? w.type : pickTransition(peek, w.season, w.type);
    out.push({ day: w.day, season: w.season, type: shownType,
      glyph: WEATHER_TYPES[shownType].glyph, temp: Math.round(w.temp),
      rainChance: round2(clamp(WEATHER_TYPES[shownType].rain + 0.15, 0, 1)),
      confidence: round2(confidence) });
  }
  return out;
}

export function evaporationRate(weather) {
  const heat = clamp((weather.temp - 5) / 30, 0, 1);
  return round2(clamp(0.04 + weather.sun * 0.16 + heat * 0.12
    + weather.wind * 0.05 - weather.humidity * 0.06, 0.01, 0.45));
}

export function growthSunFactor(weather, sunNeed) {
  const diff = Math.abs(weather.sun - sunNeed);
  return clamp(1 - diff * 0.9, 0.15, 1);
}

export function isHarsh(weather) {
  return ["storm", "heatwave", "frost"].includes(weather.type);
}

export function weatherEvents(weather, rng) {
  const events = [];
  if (weather.type === "storm" && rng.chance(0.5)) {
    events.push({ kind: "storm-damage", severity: round2(rng.range(0.05, 0.25)),
      text: "burza potargała liście…" });
  }
  if (weather.type === "rainbow") {
    events.push({ kind: "rainbow", severity: 0, text: "tęcza nad grządkami! rośliny błyszczą" });
  }
  if (weather.type === "frost") {
    events.push({ kind: "frost", severity: round2(rng.range(0.1, 0.4)),
      text: "przymrozek szczypie w listki" });
  }
  if (weather.type === "heatwave") {
    events.push({ kind: "heat", severity: round2(rng.range(0.1, 0.3)),
      text: "upał… ziemia pęka z pragnienia" });
  }
  if (weather.cloud > 0.7 && rng.chance(0.3)) {
    events.push({ kind: "cloud-shape", severity: 0,
      text: `chmura wygląda jak ${rng.pick(["sata andagi", "jelonek", "kotek", "statek", "serce"])}` });
  }
  const moon = moonPhase(weather.day);
  if (moon.isFull) events.push({ kind: "full-moon", severity: 0, text: "pełnia księżyca 🌕" });
  return events;
}

// Drifting cloud shadows: a moving noise field that shades some plots.
export function cloudShade(seed, day, x, y, cloudCover) {
  if (cloudCover <= 0.05) return 0;
  const n = noise1d(seed, x * 0.35 + day * 0.7 + y * 0.21);
  return round2(clamp((n - (1 - cloudCover)) * 1.6, 0, 0.7));
}

export function seasonProgress(day) {
  return round2(dayOfSeason(day) / DAYS_PER_SEASON);
}

export function daysUntilSeason(day, target) {
  for (let i = 1; i <= DAYS_PER_YEAR; i++) {
    if (seasonForDay(day + i) === target && dayOfSeason(day + i) === 1) return i;
  }
  return DAYS_PER_YEAR;
}

export function climateSummary(history) {
  if (!history.length) return { days: 0, avgTemp: 0, rainyDays: 0, sunniest: null };
  const avgTemp = history.reduce((a, w) => a + w.temp, 0) / history.length;
  const rainy = history.filter((w) => w.rain > 0.1).length;
  const counts = {};
  for (const w of history) counts[w.type] = (counts[w.type] || 0) + 1;
  const common = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return { days: history.length, avgTemp: round2(avgTemp), rainyDays: rainy,
    mostCommon: common ? common[0] : null, counts,
    totalRain: round2(history.reduce((a, w) => a + w.rain, 0)) };
}

export function describeWeather(w) {
  const moon = moonPhase(w.day);
  return `${w.glyph} ${w.name}, ${Math.round(w.temp)}°C, słońce ${Math.round(w.sun * 100)}%, `
    + `deszcz ${Math.round(w.rain * 100)}%, wiatr ${Math.round(w.wind * 100)}% ${moon.glyph}`;
}

export function interpolateTemp(w, hour) {
  // Diurnal curve: coldest at 5h, warmest at 15h.
  const phase = ((hour - 5) / 24) * Math.PI * 2;
  const amp = lerp(2, 6, w.sun);
  return round2(w.temp + Math.sin(phase - Math.PI / 2) * -amp * -1 - amp * 0.2);
}

// --- Almanac: planting calendar advice derived from climate normals. ----
export function climateNormal(season) {
  const t = SEASON_TEMP[season];
  const rows = TRANSITIONS[season];
  const total = rows.reduce((a, [, w]) => a + w, 0);
  const rainChance = rows.reduce((a, [type, w]) =>
    a + (WEATHER_TYPES[type].rain > 0.1 ? w : 0), 0) / total;
  const sunAvg = rows.reduce((a, [type, w]) => a + WEATHER_TYPES[type].sun * w, 0) / total;
  return { season, avgTemp: t.base, swing: t.swing,
    rainChance: round2(rainChance), avgSun: round2(sunAvg) };
}

export function plantingAdvice(day, plantDef) {
  const season = seasonForDay(day);
  const inSeason = plantDef.seasons.includes(season);
  const finishDay = day + plantDef.growDays;
  const finishSeason = seasonForDay(finishDay);
  const finishesInSeason = plantDef.seasons.includes(finishSeason);
  const normal = climateNormal(season);
  const frostRisk = season === "winter" || (season === "spring" && dayOfSeason(day) < 6)
    ? "wysokie" : season === "autumn" && dayOfSeason(day) > 22 ? "średnie" : "niskie";
  let verdict = "sadź śmiało ☁️";
  if (!inSeason) verdict = "poza sezonem — ryzyko";
  else if (!finishesInSeason && !plantDef.perennial) verdict = "zdążysz, ale na styk";
  else if (normal.avgTemp < plantDef.tempMin) verdict = "za zimno dla tej rośliny";
  return { season, inSeason, finishDay, finishSeason, finishesInSeason,
    frostRisk, verdict, rainChance: normal.rainChance };
}

export function bestPlantingWindow(plantDef, fromDay, horizon = 112) {
  let best = null;
  for (let d = fromDay; d < fromDay + horizon; d++) {
    const advice = plantingAdvice(d, plantDef);
    let score = 0;
    if (advice.inSeason) score += 3;
    if (advice.finishesInSeason) score += 2;
    if (advice.frostRisk === "niskie") score += 1;
    score += advice.rainChance;
    if (!best || score > best.score) best = { day: d, score: round2(score), advice };
  }
  return best;
}

export function yearCalendar(year = 1) {
  const out = [];
  for (let s = 0; s < 4; s++) {
    const startDay = (year - 1) * DAYS_PER_YEAR + s * DAYS_PER_SEASON;
    out.push({ season: SEASONS[s], startDay, endDay: startDay + DAYS_PER_SEASON - 1,
      normal: climateNormal(SEASONS[s]) });
  }
  return out;
}
