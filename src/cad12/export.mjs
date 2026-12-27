import { createNetwork, addBus, addBranch, addGenerator, addLoad, addShunt, networkSummary } from './network.mjs';
export function escapeXml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
export function escapeCsv(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (text.includes(',') || text.includes('"') || text.includes('\n')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}
export function rowsToCsv(headers, rows) {
  const lines = [headers.map(escapeCsv).join(',')];
  for (const row of rows) lines.push(row.map(escapeCsv).join(','));
  return lines.join('\n') + '\n';
}
export function busesToCsv(net, result = null) {
  const headers = ['id', 'name', 'kv', 'type', 'vPu', 'angleDeg', 'pMw', 'qMvar'];
  const rows = net.buses.map((bus) => {
    const solved = result ? result.buses.find((b) => b.id === bus.id) : null;
    return [bus.id, bus.name, bus.kv, bus.type, solved ? solved.vPu.toFixed(6) : bus.vPu, solved ? solved.angleDeg.toFixed(4) : bus.angleDeg, solved ? solved.pMw.toFixed(4) : '', solved ? solved.qMvar.toFixed(4) : ''];
  });
  return rowsToCsv(headers, rows);
}
export function branchesToCsv(net, result = null) {
  const headers = ['id', 'kind', 'from', 'to', 'rPu', 'xPu', 'bPu', 'ratingMva', 'pFromMw', 'qFromMvar', 'loadingPercent'];
  const rows = net.branches.map((branch) => {
    const flow = result ? result.flows.find((f) => f.id === branch.id) : null;
    return [branch.id, branch.kind, branch.from, branch.to, branch.rPu, branch.xPu, branch.bPu, Number.isFinite(branch.ratingMva) ? branch.ratingMva : '', flow ? flow.pFromMw.toFixed(4) : '', flow ? flow.qFromMvar.toFixed(4) : '', flow ? flow.loadingPercent.toFixed(2) : ''];
  });
  return rowsToCsv(headers, rows);
}
export function loadFlowToCsv(result) {
  const headers = ['bus', 'name', 'kv', 'type', 'vPu', 'vKv', 'angleDeg', 'pMw', 'qMvar', 'voltageViolation'];
  const rows = result.buses.map((b) => [b.id, b.name, b.kv, b.type, b.vPu.toFixed(6), b.vKv.toFixed(4), b.angleDeg.toFixed(4), b.pMw.toFixed(4), b.qMvar.toFixed(4), b.voltageViolation]);
  return rowsToCsv(headers, rows);
}
export function flowsToCsv(result) {
  const headers = ['branch', 'kind', 'from', 'to', 'pFromMw', 'qFromMvar', 'pToMw', 'qToMvar', 'pLossMw', 'loadingPercent'];
  const rows = result.flows.map((f) => [f.id, f.kind, f.from, f.to, f.pFromMw.toFixed(4), f.qFromMvar.toFixed(4), f.pToMw.toFixed(4), f.qToMvar.toFixed(4), f.pLossMw.toFixed(4), f.loadingPercent.toFixed(2)]);
  return rowsToCsv(headers, rows);
}
export function faultLevelsToCsv(levels) {
  const headers = ['bus', 'kv', 'ikKa', 'ipKa', 'faultMva'];
  const rows = levels.map((level) => [level.bus, level.kv, level.ikKa.toFixed(4), level.ipKa.toFixed(4), level.faultMva.toFixed(2)]);
  return rowsToCsv(headers, rows);
}
export function harmonicsToCsv(spectrum) {
  const headers = ['order', 'magnitude', 'angleDeg'];
  const rows = spectrum.map((entry) => [entry.order, entry.magnitude, entry.angleDeg ?? 0]);
  return rowsToCsv(headers, rows);
}
export function networkToJson(net, pretty = true) {
  const replacer = (key, value) => (value === Infinity ? 'Infinity' : value === -Infinity ? '-Infinity' : value);
  return JSON.stringify(net, replacer, pretty ? 2 : 0);
}
export function networkFromJson(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  const restore = (value) => (value === 'Infinity' ? Infinity : value === '-Infinity' ? -Infinity : value);
  const net = createNetwork({ name: data.name, mvaBase: data.mvaBase, frequencyHz: data.frequencyHz });
  for (const bus of data.buses) addBus(net, bus);
  for (const branch of data.branches) {
    addBranch(net, { ...branch, ratingMva: restore(branch.ratingMva) });
  }
  net.transformers = (data.transformers ?? []).map((t) => ({ ...t }));
  for (const gen of data.generators ?? []) {
    addGenerator(net, { ...gen, qMinMvar: restore(gen.qMinMvar), qMaxMvar: restore(gen.qMaxMvar), pMaxMw: restore(gen.pMaxMw) });
  }
  for (const load of data.loads ?? []) addLoad(net, load);
  for (const shunt of data.shunts ?? []) addShunt(net, shunt);
  return net;
}
export function resultToJson(result, pretty = true) {
  const replacer = (key, value) => (value === Infinity ? 'Infinity' : value === -Infinity ? '-Infinity' : value);
  const payload = {
    converged: result.converged,
    method: result.method,
    iterations: result.iterations,
    maxMismatchPu: result.maxMismatchPu,
    pLossMw: result.pLossMw,
    qLossMvar: result.qLossMvar,
    buses: result.buses,
    flows: result.flows,
  };
  return JSON.stringify(payload, replacer, pretty ? 2 : 0);
}
export function layoutBuses(net, width = 900, height = 600, padding = 70) {
  const hasCoords = net.buses.every((b) => b.x !== null && b.y !== null);
  const positions = new Map();
  if (hasCoords) {
    const xs = net.buses.map((b) => b.x);
    const ys = net.buses.map((b) => b.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(maxX - minX, 1e-9);
    const spanY = Math.max(maxY - minY, 1e-9);
    for (const bus of net.buses) {
      const x = padding + (bus.x - minX) / spanX * (width - 2 * padding);
      const y = height - padding - (bus.y - minY) / spanY * (height - 2 * padding);
      positions.set(bus.id, { x, y });
    }
    return positions;
  }
  const count = net.buses.length;
  const cols = Math.ceil(Math.sqrt(count));
  net.buses.forEach((bus, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const rows = Math.ceil(count / cols);
    const x = padding + (cols === 1 ? 0.5 : col / (cols - 1)) * (width - 2 * padding);
    const y = padding + (rows === 1 ? 0.5 : row / (rows - 1)) * (height - 2 * padding);
    positions.set(bus.id, { x, y });
  });
  return positions;
}
export function voltageColor(vPu) {
  if (vPu < 0.9) return '#c0392b';
  if (vPu < 0.95) return '#e67e22';
  if (vPu <= 1.05) return '#27ae60';
  if (vPu <= 1.1) return '#e67e22';
  return '#c0392b';
}
export function loadingColor(percent) {
  if (percent > 100) return '#c0392b';
  if (percent > 80) return '#e67e22';
  if (percent > 50) return '#d4ac0d';
  return '#2e86c1';
}
export function networkToSvg(net, result = null, options = {}) {
  const width = options.width ?? 900;
  const height = options.height ?? 600;
  const title = options.title ?? net.name;
  const positions = layoutBuses(net, width, height);
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#fdfefe"/>`);
  parts.push(`<text x="${width / 2}" y="28" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="bold">${escapeXml(title)}</text>`);
  for (const branch of net.branches) {
    const a = positions.get(branch.from);
    const b = positions.get(branch.to);
    const flow = result ? result.flows.find((f) => f.id === branch.id) : null;
    const color = flow ? loadingColor(flow.loadingPercent) : '#5d6d7e';
    const dash = branch.inService ? '' : ' stroke-dasharray="6 4"';
    const strokeWidth = branch.kind === 'transformer' ? 3 : 2;
    parts.push(`<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${color}" stroke-width="${strokeWidth}"${dash}/>`);
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const label = flow ? `${branch.id} ${flow.loadingPercent.toFixed(0)}%` : String(branch.id);
    parts.push(`<text x="${midX.toFixed(1)}" y="${(midY - 4).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#2c3e50">${escapeXml(label)}</text>`);
    if (branch.kind === 'transformer') {
      parts.push(`<circle cx="${midX.toFixed(1)}" cy="${midY.toFixed(1)}" r="9" fill="none" stroke="${color}" stroke-width="2"/>`);
      parts.push(`<circle cx="${(midX + 10).toFixed(1)}" cy="${midY.toFixed(1)}" r="9" fill="none" stroke="${color}" stroke-width="2"/>`);
    }
  }
  for (const bus of net.buses) {
    const pos = positions.get(bus.id);
    const solved = result ? result.buses.find((b) => b.id === bus.id) : null;
    const vPu = solved ? solved.vPu : bus.vPu;
    const color = voltageColor(vPu);
    parts.push(`<circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="13" fill="${color}" stroke="#1b2631" stroke-width="2"/>`);
    parts.push(`<text x="${pos.x.toFixed(1)}" y="${(pos.y + 4).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#ffffff" font-weight="bold">${escapeXml(bus.id)}</text>`);
    const label = solved ? `${bus.name} ${bus.kv}kV ${vPu.toFixed(3)}pu` : `${bus.name} ${bus.kv}kV`;
    parts.push(`<text x="${pos.x.toFixed(1)}" y="${(pos.y + 28).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#1b2631">${escapeXml(label)}</text>`);
    const gens = net.generators.filter((g) => g.bus === bus.id && g.inService);
    if (gens.length > 0) {
      parts.push(`<circle cx="${(pos.x - 24).toFixed(1)}" cy="${(pos.y - 24).toFixed(1)}" r="10" fill="none" stroke="#7d3c98" stroke-width="2"/>`);
      parts.push(`<text x="${(pos.x - 24).toFixed(1)}" y="${(pos.y - 20).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#7d3c98">G</text>`);
    }
    const loads = net.loads.filter((l) => l.bus === bus.id && l.inService);
    if (loads.length > 0) {
      const loadMw = loads.reduce((s, l) => s + l.pMw, 0);
      parts.push(`<path d="M ${pos.x.toFixed(1)} ${(pos.y + 34).toFixed(1)} l 7 12 l -14 0 z" fill="#b7950b"/>`);
      parts.push(`<text x="${pos.x.toFixed(1)}" y="${(pos.y + 60).toFixed(1)}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#7e5109">${loadMw.toFixed(0)} MW</text>`);
    }
  }
  const summary = networkSummary(net);
  parts.push(`<text x="12" y="${height - 12}" font-family="sans-serif" font-size="11" fill="#5d6d7e">${summary.buses} buses, ${summary.branches} branches, load ${summary.loadMw.toFixed(1)} MW, base ${summary.mvaBase} MVA</text>`);
  parts.push('</svg>');
  return parts.join('\n');
}
export function networkToDot(net, result = null) {
  const lines = [`graph "${net.name}" {`, '  rankdir=LR;'];
  for (const bus of net.buses) {
    const solved = result ? result.buses.find((b) => b.id === bus.id) : null;
    const label = solved ? `${bus.name}\\n${solved.vPu.toFixed(3)} pu` : `${bus.name}\\n${bus.kv} kV`;
    lines.push(`  "${bus.id}" [label="${label}", shape=circle];`);
  }
  for (const branch of net.branches) {
    const flow = result ? result.flows.find((f) => f.id === branch.id) : null;
    const label = flow ? `${branch.id} ${flow.pFromMw.toFixed(1)}MW` : String(branch.id);
    lines.push(`  "${branch.from}" -- "${branch.to}" [label="${label}"];`);
  }
  lines.push('}');
  return lines.join('\n');
}
export function markdownReport(net, result, extra = {}) {
  const lines = [];
  lines.push(`# ${net.name}`);
  lines.push('');
  lines.push(`- Base: ${net.mvaBase} MVA, ${net.frequencyHz} Hz`);
  lines.push(`- Converged: ${result.converged} (${result.method}, ${result.iterations} iterations)`);
  lines.push(`- Max mismatch: ${result.maxMismatchPu.toExponential(3)} pu`);
  lines.push(`- Losses: ${result.pLossMw.toFixed(3)} MW, ${result.qLossMvar.toFixed(3)} Mvar`);
  lines.push('');
  lines.push('## Buses');
  lines.push('');
  lines.push('| Bus | kV | V pu | Angle deg | P MW | Q Mvar |');
  lines.push('|---|---|---|---|---|---|');
  for (const bus of result.buses) {
    lines.push(`| ${bus.id} ${bus.name} | ${bus.kv} | ${bus.vPu.toFixed(4)} | ${bus.angleDeg.toFixed(2)} | ${bus.pMw.toFixed(2)} | ${bus.qMvar.toFixed(2)} |`);
  }
  lines.push('');
  lines.push('## Branches');
  lines.push('');
  lines.push('| Branch | From | To | P from MW | Q from Mvar | Loss MW | Loading % |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const flow of result.flows) {
    lines.push(`| ${flow.id} | ${flow.from} | ${flow.to} | ${flow.pFromMw.toFixed(2)} | ${flow.qFromMvar.toFixed(2)} | ${flow.pLossMw.toFixed(3)} | ${flow.loadingPercent.toFixed(1)} |`);
  }
  if (extra.faultLevels) {
    lines.push('');
    lines.push('## Fault levels');
    lines.push('');
    lines.push('| Bus | kV | Ik kA | ip kA | MVA |');
    lines.push('|---|---|---|---|---|');
    for (const level of extra.faultLevels) {
      lines.push(`| ${level.bus} | ${level.kv} | ${level.ikKa.toFixed(2)} | ${level.ipKa.toFixed(2)} | ${level.faultMva.toFixed(1)} |`);
    }
  }
  return lines.join('\n') + '\n';
}
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}
export function csvToObjects(text) {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const headers = rows[0];
  return rows.slice(1).map((row) => {
    const obj = {};
    headers.forEach((header, i) => {
      obj[header] = row[i] ?? '';
    });
    return obj;
  });
}
