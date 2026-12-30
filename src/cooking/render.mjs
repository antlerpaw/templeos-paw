import { STAMP_SHAPES, recipe } from './data.mjs';
import { gameSummary } from './engine.mjs';
import { customerSummary, patienceRatio } from './customers.mjs';
import { jobProgress, kitchenSummary } from './kitchen.mjs';
import { menuReport, inventoryReport } from './economy.mjs';
import { stampAlbumPage, questReport } from './progression.mjs';
import { clamp, formatClock } from './util.mjs';

// Długie nazwy dań (np. „kulki ośmiornicowe bez ośmiornicy”, 33 znaki) nie
// mieszczą się w 118px między gośćmi na canvasie i etykiety zamówień
// nakładały się na sąsiadów. Zawijamy nazwę w co najwyżej dwie linie
// po słowach, możliwie równo, żeby każda zmieściła się w swoim stoliku.
export function wrapLabel(text, maxChars = 18) {
  const words = String(text).split(/\s+/).filter(Boolean);
  if (words.join(' ').length <= maxChars) return [words.join(' ')];
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const first = words.slice(0, i).join(' ');
    const second = words.slice(i).join(' ');
    const longest = Math.max(first.length, second.length);
    if (!best || longest < best.longest) best = { lines: [first, second], longest };
  }
  return best ? best.lines : [words.join(' ')];
}

export function progressBar(ratio, width = 16, filled = '█', empty = '░') {
  const count = Math.round(clamp(ratio, 0, 1) * width);
  return filled.repeat(count) + empty.repeat(width - count);
}

export function cloudLine(width = 48, seedTick = 0) {
  const clouds = ['( ˘▽˘ )', '☁', '(´꒳`)', '☁☁', '( ˘ω˘ )'];
  let line = '';
  let index = seedTick % clouds.length;
  while (line.length < width) {
    line += `${clouds[index % clouds.length]}   `;
    index += 1;
  }
  return line.slice(0, width);
}

export function renderHud(state) {
  const s = gameSummary(state);
  const lines = [];
  lines.push(cloudLine(52, state.day));
  lines.push(`  kuchnia chmurkowa  dzień ${s.day} (${s.season})  ${s.clock}  ${s.weather}`);
  lines.push(`  monety: ${s.coins}   poziom: ${s.level}   reputacja: ${s.reputation} (${s.reputationTitle})`);
  lines.push(`  pieczątki: ${s.stamps} ${STAMP_SHAPES.cloud}   goście: ${s.customers}/${s.seats}   gotowe dania: ${s.dishesReady}`);
  if (s.festival) lines.push(`  ✿ festiwal: ${s.festival} ✿`);
  if (s.debt > 0) lines.push(`  dług: ${s.debt} monet (babcia czeka cierpliwie)`);
  lines.push(cloudLine(52, state.day + 2));
  return lines.join('\n');
}

export function renderCustomers(state) {
  const lines = ['goście przy stolikach:'];
  if (!state.customers.length) lines.push('  (pusto... tylko jelonek zagląda przez okno 🦌)');
  for (const customer of customerSummary(state)) {
    const bar = progressBar(customer.patienceRatio, 12);
    lines.push(`  ${customer.face} ${customer.name} chce: ${customer.orderName}`);
    lines.push(`     cierpliwość [${bar}] ${customer.mood}${customer.greeted ? ' · przywitany' : ''}`);
  }
  return lines.join('\n');
}

export function renderKitchen(state) {
  const lines = ['stanowiska:'];
  for (const station of kitchenSummary(state)) {
    lines.push(`  ${station.name}: ${station.temp}°C → ${station.targetTemp}°C, wolne miejsca ${station.free}/${station.slots}, zużycie ${Math.round(station.wear * 100)}%`);
  }
  if (state.cooking.length) {
    lines.push('gotuje się:');
    for (const job of state.cooking) {
      const progress = jobProgress(job);
      const marker = progress.inPerfectWindow ? ' ★ TERAZ!' : progress.overcooked ? ' (za długo!)' : '';
      lines.push(`  ${progress.name} [${progressBar(progress.doneness / 1.3, 18)}] ${Math.round(progress.doneness * 100)}%${marker}`);
    }
  }
  if (state.dishes.length) {
    lines.push('gotowe do podania:');
    for (const dish of state.dishes) {
      lines.push(`  ${dish.name} (${dish.grade} · ${dish.gradeLabel}) świeżość [${progressBar(dish.freshness, 10)}]`);
    }
  }
  return lines.join('\n');
}

export function renderScene(state) {
  const lines = [];
  lines.push(renderHud(state));
  lines.push('');
  lines.push('        ☁        ( ˘▽˘ )          ☁');
  lines.push('   ┌──────────────────────────────────────┐');
  lines.push('   │  sata andagi  ○ ○ ○     🦌 jelonek   │');
  lines.push('   │  frytkownica  ~ ~ ~     przy oknie  │');
  lines.push('   │  stoliki  ♪  ♪  ♪        pieczątki ✿ │');
  lines.push('   └──────────────────────────────────────┘');
  lines.push('');
  lines.push(renderCustomers(state));
  lines.push('');
  lines.push(renderKitchen(state));
  const recent = state.log.slice(-4);
  if (recent.length) {
    lines.push('');
    lines.push('ostatnie chwile:');
    for (const entry of recent) lines.push(`  · ${entry.message}`);
  }
  return lines.join('\n');
}

export function renderMenu(state, limit = 12) {
  const lines = ['menu (najlepsza marża na górze):'];
  for (const item of menuReport(state).slice(0, limit)) {
    const mark = item.canCook ? '○' : '×';
    lines.push(`  ${mark} ${item.name} — ${item.price} monet (koszt ${item.cost}, marża ${item.margin}) [${item.tags.join(', ')}]`);
  }
  return lines.join('\n');
}

export function renderInventory(state, limit = 20) {
  const lines = ['spiżarnia:'];
  const report = inventoryReport(state);
  if (!report.length) lines.push('  (pusto, trzeba na zakupy)');
  for (const item of report.slice(0, limit)) {
    lines.push(`  ${item.name} x${item.qty} (${item.value} monet)${item.expiresSoon ? ' ⚠ kończy się świeżość' : ''}`);
  }
  return lines.join('\n');
}

export function renderStampAlbum(state) {
  const page = stampAlbumPage(state);
  const lines = [`książeczka pieczątek: ${page.total} (następna nagroda przy ${page.nextRewardAt})`];
  lines.push(`  [${progressBar(page.progressToReward, 20, '✿', '·')}]`);
  for (const shape of page.shapes) {
    lines.push(`  ${shape.glyph} ${shape.shape}: ${shape.count}`);
  }
  return lines.join('\n');
}

export function renderQuests(state) {
  const lines = ['questy:'];
  for (const quest of questReport(state)) {
    const mark = quest.claimed ? '✔' : quest.done ? '★ odbierz!' : '·';
    lines.push(`  ${mark} ${quest.name} [${progressBar(quest.progress / quest.goal, 12)}] ${quest.progress}/${quest.goal} → ${quest.rewardCoins} monet, ${quest.rewardStamps} pieczątek`);
  }
  return lines.join('\n');
}

export function canvasCommands(state, width = 960, height = 540) {
  const commands = [];
  const sky = state.weather.id === 'rainy' ? '#b8c9d9' : state.weather.id === 'snowy' ? '#eef4fb' : '#cdeffd';
  commands.push({ op: 'fillRect', x: 0, y: 0, w: width, h: height, colour: sky });
  for (let i = 0; i < 7; i++) {
    const x = ((i * 173 + state.tick * 2) % (width + 160)) - 80;
    const y = 36 + (i % 3) * 34;
    commands.push({ op: 'cloud', x, y, scale: 1 + (i % 3) * 0.35, colour: '#ffffff' });
  }
  commands.push({ op: 'fillRect', x: 60, y: height - 150, w: width - 120, h: 110, colour: '#f7e3c3' });
  commands.push({ op: 'fillRect', x: 60, y: height - 170, w: width - 120, h: 24, colour: '#e5989b' });
  commands.push({ op: 'text', x: 80, y: 52, text: `dzień ${state.day} · ${formatClock(state.tickInDay)} · ${state.weather.name}`, size: 24, colour: '#5a4632' });
  commands.push({ op: 'text', x: 80, y: 84, text: `monety ${state.coins} · poziom ${state.level} · pieczątki ${state.stamps.total}`, size: 20, colour: '#5a4632' });
  if (state.festival) {
    commands.push({ op: 'text', x: width / 2, y: 52, text: `✿ ${state.festival.name} ✿`, size: 26, colour: '#c94f7c', align: 'center' });
    for (let i = 0; i < 9; i++) {
      commands.push({ op: 'circle', x: 90 + i * ((width - 180) / 8), y: 118 + Math.sin(i) * 8, r: 11, colour: i % 2 ? '#ffb7c5' : '#ffe29a' });
    }
  }
  state.stations.forEach((station, index) => {
    const x = 90 + index * ((width - 180) / Math.max(1, state.stations.length - 1 || 1));
    const y = height - 215;
    commands.push({ op: 'roundRect', x: x - 52, y, w: 104, h: 62, r: 14, colour: '#fff8ee' });
    commands.push({ op: 'text', x, y: y + 24, text: station.name, size: 13, colour: '#5a4632', align: 'center' });
    commands.push({ op: 'text', x, y: y + 46, text: `${Math.round(station.temp)}°C`, size: 15, colour: '#c96f4a', align: 'center' });
  });
  state.cooking.forEach((job, index) => {
    const progress = jobProgress(job);
    const x = 110 + index * 92;
    const y = height - 285;
    commands.push({ op: 'circle', x, y, r: 26, colour: progress.inPerfectWindow ? '#ffd166' : '#f4c7a1' });
    commands.push({ op: 'arc', x, y, r: 32, start: -Math.PI / 2, end: -Math.PI / 2 + clamp(progress.doneness, 0, 1.3) / 1.3 * Math.PI * 2, colour: '#7fb069', width: 5 });
    // Ta sama nazwa co zamówienie gościa rysuje się tu drugi raz pod paskiem
    // cierpliwości; bez zawijania długie nazwy zlewały się z sąsiadami.
    wrapLabel(recipe(job.recipeId).name).forEach((line, lineIndex) => {
      commands.push({ op: 'text', x, y: y + 48 + lineIndex * 12, text: line, size: 10, colour: '#5a4632', align: 'center' });
    });
  });
  state.customers.forEach((customer, index) => {
    const x = 110 + index * 118;
    const y = 205;
    commands.push({ op: 'circle', x, y, r: 30, colour: customer.archetypeId === 'deer_guest' ? '#d9a066' : '#ffe0ec' });
    // Szerokie twarze, np. kocia (=^･ω･^=), wystawały poza kółko gościa.
    const faceSize = customer.face.length > 6 ? 13 : customer.face.length > 4 ? 15 : 18;
    commands.push({ op: 'text', x, y: y + 6, text: customer.face, size: faceSize, colour: '#5a4632', align: 'center' });
    commands.push({ op: 'text', x, y: y + 50, text: customer.name, size: 13, colour: '#5a4632', align: 'center' });
    wrapLabel(customer.orderName).forEach((line, lineIndex) => {
      commands.push({ op: 'text', x, y: y + 64 + lineIndex * 12, text: line, size: 10, colour: '#8a6d4f', align: 'center' });
    });
    commands.push({ op: 'fillRect', x: x - 38, y: y + 82, w: 76, h: 8, colour: '#e8dcc3' });
    commands.push({ op: 'fillRect', x: x - 38, y: y + 82, w: 76 * patienceRatio(customer), h: 8, colour: patienceRatio(customer) > 0.3 ? '#7fb069' : '#ef476f' });
  });
  state.dishes.forEach((dish, index) => {
    const x = width - 110 - index * 84;
    const y = height - 300;
    commands.push({ op: 'circle', x, y, r: 24, colour: '#ffffff' });
    commands.push({ op: 'circle', x, y, r: 15, colour: dish.grade === 'S' ? '#ffd166' : '#f4c7a1' });
    wrapLabel(`${dish.name} (${dish.grade})`).forEach((line, lineIndex) => {
      commands.push({ op: 'text', x, y: y + 40 + lineIndex * 11, text: line, size: 9, colour: '#5a4632', align: 'center' });
    });
  });
  commands.push({ op: 'text', x: width - 80, y: 84, text: STAMP_SHAPES.cloud, size: 20, colour: '#ffffff', align: 'right' });
  return commands;
}

export function drawCanvasCommands(ctx, commands) {
  for (const command of commands) {
    if (command.op === 'fillRect') {
      ctx.fillStyle = command.colour;
      ctx.fillRect(command.x, command.y, command.w, command.h);
    } else if (command.op === 'circle') {
      ctx.fillStyle = command.colour;
      ctx.beginPath();
      ctx.arc(command.x, command.y, command.r, 0, Math.PI * 2);
      ctx.fill();
    } else if (command.op === 'arc') {
      ctx.strokeStyle = command.colour;
      ctx.lineWidth = command.width ?? 3;
      ctx.beginPath();
      ctx.arc(command.x, command.y, command.r, command.start, command.end);
      ctx.stroke();
    } else if (command.op === 'text') {
      ctx.fillStyle = command.colour;
      ctx.font = `${command.size}px sans-serif`;
      ctx.textAlign = command.align ?? 'left';
      ctx.fillText(command.text, command.x, command.y);
    } else if (command.op === 'cloud') {
      ctx.fillStyle = command.colour;
      for (const [dx, dy, r] of [[0, 0, 26], [28, 4, 20], [-28, 5, 19], [8, -12, 20]]) {
        ctx.beginPath();
        ctx.arc(command.x + dx * command.scale, command.y + dy * command.scale, r * command.scale, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (command.op === 'roundRect') {
      ctx.fillStyle = command.colour;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(command.x, command.y, command.w, command.h, command.r);
      else ctx.rect(command.x, command.y, command.w, command.h);
      ctx.fill();
    }
  }
  return commands.length;
}
