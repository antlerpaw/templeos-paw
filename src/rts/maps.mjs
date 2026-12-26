// Map analysis: validation, chokepoints (articulation), expansions, distances.
import { TILE, floodFillReachable } from './grid.mjs';
import { computeFlowField, astar, pathLength } from './flowfield.mjs';
export function validateMap(grid) {
  const problems = [];
  const starts = grid.startPositions || [];
  if (starts.length < 2) problems.push('fewer than 2 start positions');
  for (const [i, s] of starts.entries()) {
    if (!grid.passable(s.x, s.y)) problems.push(`start ${i} impassable`);
    const gold = grid.resourceNodes.filter(n => n.kind === 'gold' && Math.hypot(n.x - s.x, n.y - s.y) < 10);
    if (!gold.length) problems.push(`start ${i} has no nearby gold`);
    const wood = grid.resourceNodes.filter(n => n.kind === 'wood' && Math.hypot(n.x - s.x, n.y - s.y) < 12);
    if (!wood.length) problems.push(`start ${i} has no nearby wood`);
  }
  if (starts.length >= 2) {
    const reach = floodFillReachable(grid, starts[0].x, starts[0].y);
    if (!reach[grid.idx(starts[1].x, starts[1].y)]) problems.push('starts not connected');
    const path = astar(grid, starts[0].x, starts[0].y, starts[1].x, starts[1].y);
    if (!path) problems.push('no A* path between starts');
  }
  const passable = grid.tiles.reduce((s, t) => s + (t !== TILE.WATER && t !== TILE.MOUNTAIN && t !== TILE.CLIFF ? 1 : 0), 0);
  if (passable / grid.tiles.length < 0.35) problems.push('map mostly impassable');
  return { ok: problems.length === 0, problems, passableFraction: +(passable / grid.tiles.length).toFixed(3) };
}
// Chokepoints: passable cells whose removal disconnects large areas.
// Approximation: cells with high flow-field traffic between the two starts.
export function findChokepoints(grid, topN = 8) {
  const starts = grid.startPositions || [{ x: 8, y: 8 }, { x: grid.w - 9, y: grid.h - 9 }];
  const fieldA = computeFlowField(grid, [starts[0]]);
  const fieldB = computeFlowField(grid, [starts[1]]);
  const total = fieldA.distanceAt(starts[1].x, starts[1].y);
  const scored = [];
  for (let y = 1; y < grid.h - 1; y++) for (let x = 1; x < grid.w - 1; x++) {
    if (!grid.passable(x, y)) continue;
    const da = fieldA.dist[grid.idx(x, y)], db = fieldB.dist[grid.idx(x, y)];
    if (!isFinite(da) || !isFinite(db)) continue;
    const detour = da + db - total; // ~0 on the main route
    if (detour > 2) continue;
    // narrowness: impassable neighbours
    let walls = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
      if (!grid.passable(x + dx, y + dy)) walls++;
    if (walls >= 3) scored.push({ x, y, walls, detour: +detour.toFixed(2), score: walls * 2 - detour });
  }
  scored.sort((a, b) => b.score - a.score);
  // de-duplicate clustered points
  const out = [];
  for (const s of scored) {
    if (out.some(o => Math.hypot(o.x - s.x, o.y - s.y) < 5)) continue;
    out.push(s);
    if (out.length >= topN) break;
  }
  return out;
}
export function findExpansions(grid) {
  const starts = grid.startPositions || [];
  const goldClusters = [];
  const used = new Set();
  for (const node of grid.resourceNodes.filter(n => n.kind === 'gold')) {
    if (used.has(node.id)) continue;
    const cluster = grid.resourceNodes.filter(n => n.kind === 'gold' &&
      Math.hypot(n.x - node.x, n.y - node.y) < 7);
    cluster.forEach(n => used.add(n.id));
    const cx = cluster.reduce((s, n) => s + n.x, 0) / cluster.length;
    const cy = cluster.reduce((s, n) => s + n.y, 0) / cluster.length;
    const distToStarts = starts.map(s => {
      const path = astar(grid, s.x, s.y, Math.floor(cx), Math.floor(cy));
      return path ? +pathLength(path).toFixed(1) : Infinity;
    });
    goldClusters.push({
      x: +cx.toFixed(1), y: +cy.toFixed(1), nodes: cluster.length,
      totalGold: cluster.reduce((s, n) => s + n.amount, 0),
      distToStarts,
      contested: distToStarts.length >= 2 && Math.abs(distToStarts[0] - distToStarts[1]) < 12,
      isMain: distToStarts.some(d => d < 12),
    });
  }
  return goldClusters.sort((a, b) => Math.min(...a.distToStarts) - Math.min(...b.distToStarts));
}
export function rushDistance(grid) {
  const starts = grid.startPositions;
  if (!starts || starts.length < 2) return null;
  const path = astar(grid, starts[0].x, starts[0].y, starts[1].x, starts[1].y);
  if (!path) return null;
  const len = pathLength(path);
  return {
    tiles: +len.toFixed(1),
    infantrySeconds: +(len / 3.0).toFixed(1),
    cavalrySeconds: +(len / 5.2).toFixed(1),
    classification: len < 45 ? 'rush map' : len < 75 ? 'standard' : 'macro map',
  };
}
export function highGroundSpots(grid, topN = 6) {
  const spots = [];
  for (let y = 2; y < grid.h - 2; y++) for (let x = 2; x < grid.w - 2; x++) {
    if (grid.get(x, y) !== TILE.CLIFF && grid.height(x, y) < 2) continue;
    spots.push({ x, y, height: grid.height(x, y) });
  }
  return spots.slice(0, topN);
}
export function mapReport(grid) {
  const validation = validateMap(grid);
  const expansions = findExpansions(grid);
  return {
    size: `${grid.w}x${grid.h}`,
    validation,
    rush: rushDistance(grid),
    chokepoints: findChokepoints(grid),
    expansions,
    neutralExpansions: expansions.filter(e => !e.isMain).length,
    contestedExpansions: expansions.filter(e => e.contested && !e.isMain).length,
    tiles: {
      forest: grid.countTile(TILE.FOREST), water: grid.countTile(TILE.WATER),
      mountain: grid.countTile(TILE.MOUNTAIN), road: grid.countTile(TILE.ROAD),
    },
  };
}
export function symmetryScore(grid) {
  // rotational symmetry fraction
  let same = 0, total = 0;
  for (let y = 0; y < grid.h; y++) for (let x = 0; x < grid.w; x++) {
    total++;
    if (grid.get(x, y) === grid.get(grid.w - 1 - x, grid.h - 1 - y)) same++;
  }
  return +(same / total).toFixed(3);
}
