import { SEASONS, WEATHERS, WEATHER_BY_ID, seasonOfDay } from './catalog.mjs';
import { clamp, hashString, smoothstep } from './rng.mjs';
export function minuteLabel(minuteOfDay) {
  const m = ((Math.floor(minuteOfDay) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}
export function dayPhase(minuteOfDay) {
  const hour = (((minuteOfDay / 60) % 24) + 24) % 24;
  if (hour < 4.5) return 'night';
  if (hour < 6.5) return 'dawn';
  if (hour < 11) return 'morning';
  if (hour < 14) return 'midday';
  if (hour < 17.5) return 'afternoon';
  if (hour < 20) return 'evening';
  if (hour < 22) return 'dusk';
  return 'night';
}
export function phaseLabel(phase) {
  return { night: 'noc', dawn: 'świt', morning: 'rano', midday: 'południe',
    afternoon: 'popołudnie', evening: 'wieczor', dusk: 'zmierzch' }[phase] ?? phase;
}
export function hourInWindow(hour, window) {
  const [start, end] = window;
  if (start === end) return true;
  if (start < end) return hour >= start && hour <= end;
  return hour >= start || hour <= end;
}
export function hourWindowScore(hour, window) {
  if (hourInWindow(hour, window)) return 1;
  const [start, end] = window;
  const distToStart = Math.min(Math.abs(hour - start), 24 - Math.abs(hour - start));
  const distToEnd = Math.min(Math.abs(hour - end), 24 - Math.abs(hour - end));
  const dist = Math.min(distToStart, distToEnd);
  return clamp(0.55 - dist * 0.09, 0.04, 0.55);
}
export function moonPhase(day) {
  const cycle = ((day % 28) + 28) % 28;
  const illumination = 0.5 - 0.5 * Math.cos((cycle / 28) * Math.PI * 2);
  let name = 'now';
  if (illumination > 0.92) name = 'pelnia';
  else if (illumination > 0.65) name = 'garbaty księżyca';
  else if (illumination > 0.35) name = 'polksiezyc';
  else if (illumination > 0.08) name = 'sierp';
  return { cycle, illumination, name };
}
const WEATHER_TRANSITIONS = {
  sunny: [['sunny', 5], ['cloudy', 3], ['golden', 1.2], ['windy', 1.4]],
  cloudy: [['cloudy', 4], ['sunny', 2.4], ['drizzle', 2.2], ['fog', 1], ['golden', 0.8]],
  drizzle: [['drizzle', 3], ['rain', 2.4], ['cloudy', 2.6], ['fog', 1.2]],
  rain: [['rain', 3], ['drizzle', 2.6], ['storm', 0.9], ['cloudy', 2]],
  windy: [['windy', 3], ['cloudy', 2.6], ['sunny', 2], ['rain', 1]],
  fog: [['fog', 2.6], ['cloudy', 3], ['drizzle', 1.4], ['sunny', 1.2]],
  storm: [['storm', 1.6], ['rain', 4], ['windy', 2.4], ['cloudy', 1.6]],
  snow: [['snow', 3], ['cloudy', 2.6], ['fog', 1.4], ['sunny', 1]],
  golden: [['golden', 1.4], ['cloudy', 3], ['sunny', 2.6], ['drizzle', 0.8]],
};
export function rollWeather(rng, seasonId, previousId = 'cloudy', minuteOfDay = 600) {
  const season = SEASONS.find((s) => s.id === seasonId) ?? SEASONS[0];
  const base = WEATHER_TRANSITIONS[previousId] ?? WEATHER_TRANSITIONS.cloudy;
  const entries = base.map(([id, weight]) => {
    let w = weight;
    if (season.id === 'winter' && (id === 'rain' || id === 'drizzle')) w *= 0.35;
    if (season.id === 'winter' && id === 'cloudy') w *= 1.3;
    if (season.id === 'summer' && id === 'sunny') w *= 1.5;
    if (season.id === 'autumn' && (id === 'fog' || id === 'drizzle')) w *= 1.45;
    if (id === 'golden' && !(minuteOfDay >= 840 && minuteOfDay <= 1140)) w *= 0.08;
    return { value: id, weight: w };
  });
  if (season.id === 'winter') entries.push({ value: 'snow', weight: 2.6 });
  if (season.id === 'summer') entries.push({ value: 'storm', weight: 0.7 });
  const id = rng.weighted(entries);
  const intensity = clamp(rng.normal(0.55, 0.22), 0.1, 1);
  const durationTicks = rng.int(18, 60);
  return { id, intensity: Math.round(intensity * 100) / 100, ticksLeft: durationTicks };
}
export function advanceWeather(state, rng) {
  state.weather.ticksLeft -= 1;
  if (state.weather.ticksLeft > 0) return null;
  const season = seasonOfDay(state.day);
  const next = rollWeather(rng, season.id, state.weather.id, state.minuteOfDay);
  const changed = next.id !== state.weather.id;
  state.weather = next;
  return changed ? { type: 'weather', weather: next.id } : null;
}
export function waterTemperature(state) {
  const season = seasonOfDay(state.day);
  const weather = WEATHER_BY_ID.get(state.weather.id) ?? WEATHERS[1];
  const hour = state.minuteOfDay / 60;
  const daily = Math.sin(((hour - 9) / 24) * Math.PI * 2) * 2.2;
  const depthCooling = 0;
  return Math.round((season.tempBase + weather.tempDelta + daily - depthCooling) * 10) / 10;
}
export function environmentSnapshot(state) {
  const season = seasonOfDay(state.day);
  const weather = WEATHER_BY_ID.get(state.weather.id) ?? WEATHERS[1];
  const phase = dayPhase(state.minuteOfDay);
  const moon = moonPhase(state.day);
  return {
    day: state.day,
    minuteOfDay: state.minuteOfDay,
    clock: minuteLabel(state.minuteOfDay),
    season: season.id,
    seasonLabel: season.label,
    weather: weather.id,
    weatherLabel: weather.label,
    weatherIcon: weather.icon,
    intensity: state.weather.intensity,
    phase,
    phaseLabel: phaseLabel(phase),
    waterTemp: waterTemperature(state),
    moon,
    biteMul: biteMultiplier(state),
  };
}
export function biteMultiplier(state) {
  const season = seasonOfDay(state.day);
  const weather = WEATHER_BY_ID.get(state.weather.id) ?? WEATHERS[1];
  const phase = dayPhase(state.minuteOfDay);
  const phaseMul = { dawn: 1.3, morning: 1.12, midday: 0.82, afternoon: 1.18,
    evening: 1.28, dusk: 1.22, night: 0.9 }[phase] ?? 1;
  const intensityEffect = weather.id === 'storm' ? 1 - state.weather.intensity * 0.4
    : 1 + (state.weather.intensity - 0.5) * 0.12;
  const moon = moonPhase(state.day);
  const moonMul = phase === 'night' ? 0.9 + moon.illumination * 0.3 : 1;
  return season.biteMul * weather.biteMul * phaseMul * intensityEffect * moonMul;
}
export function cloudPositions(tick, count = 5, width = 60) {
  const clouds = [];
  for (let i = 0; i < count; i++) {
    const seed = hashString(`cloud-${i}`);
    const speed = 0.02 + (seed % 7) * 0.006;
    const baseX = seed % width;
    const x = Math.floor((baseX + tick * speed) % (width + 12)) - 6;
    const y = i % 3;
    const size = 3 + (seed % 5);
    clouds.push({ x, y, size, shape: i % 3 });
  }
  return clouds;
}
export function sunPosition(minuteOfDay, width = 60, height = 8) {
  const t = clamp((minuteOfDay - 330) / (1230 - 330), 0, 1);
  const x = Math.round(t * (width - 1));
  const arc = Math.sin(t * Math.PI);
  const y = Math.round((1 - arc) * (height - 1));
  return { x, y, visible: minuteOfDay >= 330 && minuteOfDay <= 1230, arc };
}
export function isNight(minuteOfDay) {
  return dayPhase(minuteOfDay) === 'night';
}
export function lightLevel(state) {
  const sun = sunPosition(state.minuteOfDay);
  const weather = WEATHER_BY_ID.get(state.weather.id);
  let light = sun.visible ? 0.25 + sun.arc * 0.75 : 0.08;
  if (weather?.id === 'storm') light *= 0.55;
  if (weather?.id === 'fog') light *= 0.75;
  if (weather?.id === 'golden') light = Math.min(1, light + 0.2);
  return clamp(light, 0.03, 1);
}
export function seasonalFishActivity(species, seasonId) {
  if (species.seasons.includes(seasonId)) return 1;
  return 0.12;
}
export function depthScore(species, depth) {
  if (depth >= species.depth.min && depth <= species.depth.max) return 1;
  const dist = depth < species.depth.min ? species.depth.min - depth : depth - species.depth.max;
  return clamp(1 - dist * 0.28, 0.05, 0.9);
}
export function temperatureScore(species, temp) {
  const ideal = species.seasons.includes('winter') && species.seasons.length === 1 ? 4
    : species.seasons.includes('summer') ? 19 : 14;
  const diff = Math.abs(temp - ideal);
  return clamp(1 - diff * 0.035, 0.35, 1);
}
export function describeEnvironment(state) {
  const env = environmentSnapshot(state);
  const parts = [
    `dzień ${env.day}, ${env.clock} (${env.phaseLabel})`,
    `${env.seasonLabel}, ${env.weatherLabel}`,
    `woda ${env.waterTemp} C`,
    `księżyca: ${env.moon.name}`,
  ];
  if (env.weather === 'golden') parts.push('pani popołudnie pewnie pije herbate');
  if (env.weather === 'cloudy') parts.push('chmury płyną nisko i miękko');
  if (env.phase === 'afternoon') parts.push('to dobry czas na sata andagi');
  return parts.join(', ');
}
export function forecast(state, rng, steps = 4) {
  const fork = rng.fork('forecast');
  const season = seasonOfDay(state.day);
  let current = state.weather.id;
  const out = [];
  for (let i = 0; i < steps; i++) {
    const next = rollWeather(fork, season.id, current, state.minuteOfDay + (i + 1) * 180);
    out.push({ inHours: (i + 1) * 3, weather: next.id,
      label: WEATHER_BY_ID.get(next.id)?.label ?? next.id });
    current = next.id;
  }
  return out;
}
export function goldenAfternoonBonus(state) {
  const phase = dayPhase(state.minuteOfDay);
  if (phase !== 'afternoon') return 1;
  const t = smoothstep(840, 960, state.minuteOfDay) * (1 - smoothstep(1020, 1140, state.minuteOfDay));
  return 1 + t * 0.35;
}
