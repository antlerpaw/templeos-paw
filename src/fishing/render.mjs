import { LAKES_BY_ID, rarityOf } from './catalog.mjs';
import { cloudPositions, environmentSnapshot, sunPosition } from './environment.mjs';
import { currentSpot } from './casting.mjs';
import { describeFish, bagSummary } from './fish.mjs';
import { shopStock } from './economy.mjs';
import { encyclopedia, stampAlbum } from './collection.mjs';
import { questLog } from './quests.mjs';
import { npcDirectory } from './npc.mjs';
import { tackleStats } from './tackle.mjs';
import { clamp } from './rng.mjs';
function blankGrid(width, height, fill = ' ') {
  return Array.from({ length: height }, () => Array.from({ length: width }, () => fill));
}
function put(grid, x, y, text) {
  if (y < 0 || y >= grid.length) return;
  for (let i = 0; i < text.length; i++) {
    const px = x + i;
    if (px >= 0 && px < grid[y].length) grid[y][px] = text[i];
  }
}
export function renderAscii(state, width = 64, height = 18) {
  const w = clamp(Math.floor(width), 32, 120);
  const h = clamp(Math.floor(height), 10, 40);
  const grid = blankGrid(w, h);
  const env = environmentSnapshot(state);
  const horizon = Math.floor(h * 0.55);
  const sun = sunPosition(state.minuteOfDay, w, horizon);
  if (sun.visible) put(grid, sun.x, Math.min(sun.y, horizon - 1), env.weather === 'golden' ? 'O' : '*');
  else put(grid, w - 8, 1, '( )');
  for (const cloud of cloudPositions(state.tick, 5, w)) {
    const shape = cloud.shape === 0 ? '.-~~~-.' : cloud.shape === 1 ? '(~~~~)' : '~~-~~';
    put(grid, cloud.x, cloud.y, shape);
  }
  if (env.weather === 'rain' || env.weather === 'drizzle') {
    for (let x = 2; x < w; x += 5) put(grid, (x + state.tick) % w, 3 + (x % 3), '/');
  }
  if (env.weather === 'snow') {
    for (let x = 1; x < w; x += 4) put(grid, (x + state.tick) % w, 3 + (x % 4), '.');
  }
  for (let x = 0; x < w; x++) {
    grid[horizon][x] = (x + state.tick) % 7 === 0 ? '~' : '-';
  }
  for (let y = horizon + 1; y < h; y++) {
    for (let x = 0; x < w; x++) {
      grid[y][x] = (x * 3 + y + state.tick) % 11 === 0 ? '~' : ' ';
    }
  }
  put(grid, 2, horizon - 3, ' o ');
  put(grid, 2, horizon - 2, '/|\\');
  put(grid, 2, horizon - 1, '/ \\');
  const rodTipX = 12;
  const rodTipY = horizon - 5;
  for (let i = 0; i <= 8; i++) {
    put(grid, 5 + i, horizon - 2 - Math.floor(i / 2), '/');
  }
  let bobberX = rodTipX + 10;
  let bobberY = horizon;
  if (state.cast) {
    bobberX = clamp(Math.round(8 + state.cast.distance), 10, w - 3);
  }
  if (state.phase === 'bite') bobberY = horizon + 1;
  if (state.phase === 'fight' && state.fight) {
    bobberX = clamp(Math.round(10 + state.fight.distance), 10, w - 4);
    bobberY = horizon + 2;
    put(grid, bobberX - 2, bobberY, '><>');
    const tension = Math.round(state.fight.tension);
    put(grid, 2, h - 1, `napięcie ${tension} ${'#'.repeat(clamp(Math.floor(tension / 5), 0, 20))}`);
  } else if (state.phase === 'waiting' || state.phase === 'bite') {
    put(grid, bobberX, bobberY, state.phase === 'bite' ? '!' : 'o');
    put(grid, bobberX - 3, horizon + 2, '><>');
  }
  for (let x = rodTipX; x < bobberX; x++) {
    const y = Math.round(rodTipY + (bobberY - rodTipY) * ((x - rodTipX) / Math.max(1, bobberX - rodTipX)));
    if (grid[y] && grid[y][x] === ' ') grid[y][x] = '.';
  }
  const lake = LAKES_BY_ID.get(state.locationId);
  const header = `${lake?.name ?? state.locationId} | ${currentSpot(state)?.name ?? ''} | `
    + `${env.clock} ${env.phaseLabel} | ${env.weatherLabel} | monety ${state.coins}`;
  const footer = `koszyk ${state.bag.length}/${state.bagCapacity} | ryby ${state.stats.catches} | `
    + `faza ${state.phase} | przynęta ${state.baitId}`;
  return [header, ...grid.map((row) => row.join('').trimEnd()), footer].join('\n');
}
export function renderCanvasCommands(state, width = 640, height = 360) {
  const env = environmentSnapshot(state);
  const commands = [];
  const sky = env.phase === 'night' ? '#1d2440' : env.weather === 'golden' ? '#f6c177'
    : env.weather === 'rain' ? '#8aa3b8' : '#bfe3f2';
  commands.push({ op: 'rect', x: 0, y: 0, w: width, h: height * 0.55, fill: sky });
  commands.push({ op: 'rect', x: 0, y: height * 0.55, w: width, h: height * 0.45, fill: '#5aa7c7' });
  const sun = sunPosition(state.minuteOfDay, width, height * 0.5);
  if (sun.visible) {
    commands.push({ op: 'circle', x: sun.x, y: 30 + sun.y * 0.6, r: 22, fill: '#ffd97a' });
  } else {
    commands.push({ op: 'circle', x: width - 70, y: 52, r: 18, fill: '#e8ecff' });
  }
  for (const cloud of cloudPositions(state.tick, 6, width)) {
    commands.push({ op: 'cloud', x: cloud.x, y: 24 + cloud.y * 26,
      scale: cloud.size / 4, fill: '#ffffff' });
  }
  for (let i = 0; i < 9; i++) {
    commands.push({ op: 'wave', x: (i * 83 + state.tick * 3) % width,
      y: height * 0.62 + (i % 3) * 28, w: 42, stroke: '#dff6ff' });
  }
  commands.push({ op: 'angler', x: 70, y: height * 0.55 - 54, label: state.playerName });
  const bobberX = state.fight
    ? clamp(120 + state.fight.distance * 9, 130, width - 40)
    : state.cast ? clamp(120 + state.cast.distance * 9, 130, width - 40) : 250;
  commands.push({ op: 'line', x1: 118, y1: height * 0.55 - 92,
    x2: bobberX, y2: height * 0.58, stroke: '#334155' });
  commands.push({ op: 'circle', x: bobberX, y: height * 0.58, r: 6,
    fill: state.phase === 'bite' ? '#ef4444' : '#f8fafc' });
  if (state.pendingFish && (state.phase === 'fight' || state.phase === 'bite')) {
    commands.push({ op: 'fish-shadow', x: bobberX, y: height * 0.68,
      size: clamp(state.pendingFish.cm, 8, 90), rarity: state.pendingFish.rarity });
  }
  if (state.fight) {
    const stats = tackleStats(state);
    commands.push({ op: 'tension-bar', x: 24, y: height - 34, w: 240, h: 14,
      ratio: clamp(state.fight.tension / stats.lineStrength, 0, 1.2),
      label: `napięcie ${Math.round(state.fight.tension)}/${stats.lineStrength}` });
    commands.push({ op: 'stamina-bar', x: 24, y: height - 56, w: 240, h: 10,
      ratio: state.fight.stamina / state.fight.maxStamina, label: 'siły ryby' });
  }
  commands.push({ op: 'rect', x: 10, y: 6, w: Math.min(310, width - 20), h: 50,
    fill: 'rgba(255,248,236,.88)' });
  commands.push({ op: 'text', x: 18, y: 24,
    text: `${env.clock} ${env.weatherLabel}, ${env.seasonLabel}`, fill: '#1f2937' });
  commands.push({ op: 'text', x: 18, y: 44,
    text: `monety ${state.coins}, koszyk ${state.bag.length}/${state.bagCapacity}`,
    fill: '#1f2937' });
  return commands;
}
export function renderHud(state) {
  const env = environmentSnapshot(state);
  const summary = bagSummary(state.bag);
  return [
    `${state.playerName} | dzień ${env.day} ${env.clock} (${env.phaseLabel})`,
    `${env.seasonLabel}, ${env.weatherLabel}, woda ${env.waterTemp} C, księżyca ${env.moon.name}`,
    `monety ${state.coins}, koszyk ${summary.count} ryb (${summary.totalKg} kg, ~${summary.totalValue} monet)`,
    `złapane ${state.stats.catches}, gatunki ${Object.keys(state.collection).length}, `
      + `pieczątki ${Object.keys(state.stamps).length}`,
  ].join('\n');
}
export function renderBag(state) {
  if (!state.bag.length) return 'koszyk pusty, tylko zapach sata andagi';
  return state.bag.map((fish, i) => `${i + 1}. ${describeFish(fish)} [${fish.uid}]`).join('\n');
}
export function renderShop(state) {
  const lines = ['sklep nad wodą (ceny dzienne):'];
  for (const item of shopStock(state)) {
    const mark = item.index < 0.9 ? ' *okazja*' : item.index > 1.15 ? ' (drogo)' : '';
    lines.push(`${item.kind} ${item.id}: ${item.name} — ${item.price} monet, masz ${item.owned}${mark}`);
  }
  return lines.join('\n');
}
export function renderEncyclopedia(state) {
  return encyclopedia(state).map((page) => {
    const mark = page.found ? '[x]' : '[ ]';
    return `${mark} ${page.name} (${page.rarity}) ${page.sizeRange[0]}-${page.sizeRange[1]} cm; `
      + `złapane ${page.entry.count}; ${page.blurb}`;
  }).join('\n');
}
export function renderStamps(state) {
  return stampAlbum(state).map((stamp) => {
    const mark = stamp.owned ? `[${stamp.icon}]` : '[ ]';
    return `${mark} ${stamp.name}: ${stamp.progress}/${stamp.target}`;
  }).join('\n');
}
export function renderQuests(state) {
  return questLog(state).map((quest) => {
    return `${quest.status.padEnd(9)} ${quest.title}: ${quest.progress}/${quest.amount} `
      + `(${quest.percent}%) nagroda ${quest.reward} — ${quest.text}`;
  }).join('\n');
}
export function renderNpcs(state) {
  return npcDirectory(state).map((npc) => {
    const here = npc.here ? ' *tutaj*' : '';
    return `${npc.name} (${npc.role}) @ ${npc.locationName}${here}; `
      + `przyjaźń ${npc.friendship.points} (${npc.friendship.level})`;
  }).join('\n');
}
export function renderFight(state) {
  if (!state.fight) return 'brak walki; woda jest spokojna';
  const stats = tackleStats(state);
  const ratio = clamp(state.fight.tension / stats.lineStrength, 0, 1);
  const bar = '#'.repeat(Math.round(ratio * 24)).padEnd(24, '-');
  return [
    `walka: ${state.pendingFish?.name ?? 'ryba'} (${rarityOf(state.pendingFish?.rarity ?? 1).label})`,
    `dystans ${state.fight.distance} m, kierunek ${state.fight.direction}`,
    `napięcie [${bar}] ${Math.round(state.fight.tension)}/${stats.lineStrength}`,
    `siły ryby ${Math.round(state.fight.stamina / state.fight.maxStamina * 100)}%`,
  ].join('\n');
}
