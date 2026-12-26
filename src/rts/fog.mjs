// Fog of war: per-player visibility, explored memory, last-seen ghosts.
export const VIS = { UNEXPLORED: 0, EXPLORED: 1, VISIBLE: 2 };
export class FogOfWar {
  constructor(w, h, playerIds) {
    this.w = w; this.h = h;
    this.players = new Map();
    for (const id of playerIds) this.addPlayer(id);
    this.lastSeen = new Map(); // `${player}:${entityId}` -> {x,y,type,hp,time,owner}
  }
  addPlayer(id) {
    if (!this.players.has(id))
      this.players.set(id, { visible: new Uint8Array(this.w * this.h), explored: new Uint8Array(this.w * this.h) });
  }
  idx(x, y) { return y * this.w + x; }
  // sources: [{owner,x,y,sight}] units use x/y, buildings cx/cy handled by caller
  update(sources, grid = null) {
    for (const p of this.players.values()) p.visible.fill(0);
    for (const s of sources) {
      const p = this.players.get(s.owner);
      if (!p) continue;
      const r = s.sight ?? 8;
      const cx = s.cx ?? s.x, cy = s.cy ?? s.y;
      const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(this.w - 1, Math.ceil(cx + r));
      const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(this.h - 1, Math.ceil(cy + r));
      const highGround = grid ? grid.height(Math.floor(cx), Math.floor(cy)) : 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        const bonus = grid && grid.height(x, y) < highGround ? 1.5 : 0;
        if (d > r + bonus) continue;
        if (grid && d > 2 && !grid.lineOfSight(cx, cy, x + 0.5, y + 0.5)) continue;
        const i = this.idx(x, y);
        p.visible[i] = 1; p.explored[i] = 1;
      }
    }
  }
  isVisible(player, wx, wy) {
    const p = this.players.get(player);
    if (!p) return false;
    const x = Math.floor(wx), y = Math.floor(wy);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return false;
    return p.visible[this.idx(x, y)] === 1;
  }
  isExplored(player, wx, wy) {
    const p = this.players.get(player);
    if (!p) return false;
    const x = Math.floor(wx), y = Math.floor(wy);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return false;
    return p.explored[this.idx(x, y)] === 1;
  }
  stateAt(player, wx, wy) {
    if (this.isVisible(player, wx, wy)) return VIS.VISIBLE;
    if (this.isExplored(player, wx, wy)) return VIS.EXPLORED;
    return VIS.UNEXPLORED;
  }
  visibleFraction(player) {
    const p = this.players.get(player);
    if (!p) return 0;
    let n = 0; for (const v of p.visible) n += v;
    return n / p.visible.length;
  }
  exploredFraction(player) {
    const p = this.players.get(player);
    if (!p) return 0;
    let n = 0; for (const v of p.explored) n += v;
    return n / p.explored.length;
  }
  // What a player may legitimately know: own + currently visible enemies.
  filterVisible(player, entities) {
    return entities.filter(e => {
      const x = e.cx ?? e.x, y = e.cy ?? e.y;
      return e.owner === player || this.isVisible(player, x, y);
    });
  }
  recordSeen(player, entities, time) {
    for (const e of entities) {
      if (e.owner === player) continue;
      const x = e.cx ?? e.x, y = e.cy ?? e.y;
      if (this.isVisible(player, x, y))
        this.lastSeen.set(`${player}:${e.id}`, { id: e.id, type: e.type, owner: e.owner, x, y, hp: e.hp, time, isBuilding: !!e.isBuilding });
    }
  }
  ghosts(player, time, maxAge = 120) {
    const out = [];
    for (const [k, g] of this.lastSeen) {
      if (!k.startsWith(`${player}:`)) continue;
      if (time - g.time > maxAge) continue;
      if (this.isVisible(player, g.x, g.y)) continue; // live info supersedes ghost
      out.push({ ...g, age: time - g.time });
    }
    return out;
  }
  forgetEntity(id) {
    for (const k of [...this.lastSeen.keys()]) if (k.endsWith(`:${id}`)) this.lastSeen.delete(k);
  }
  // Least-explored region centre, for scouting.
  scoutTarget(player, rng, regions = 4) {
    const p = this.players.get(player);
    if (!p) return { x: this.w / 2, y: this.h / 2 };
    let best = null, bestScore = Infinity;
    const rw = this.w / regions, rh = this.h / regions;
    const order = [];
    for (let ry = 0; ry < regions; ry++) for (let rx = 0; rx < regions; rx++) order.push([rx, ry]);
    const shuffled = rng ? rng.shuffle(order) : order;
    for (const [rx, ry] of shuffled) {
      let explored = 0, total = 0;
      for (let y = Math.floor(ry * rh); y < (ry + 1) * rh; y++)
        for (let x = Math.floor(rx * rw); x < (rx + 1) * rw; x++) { total++; explored += p.explored[this.idx(x, y)]; }
      const score = explored / total;
      if (score < bestScore) { bestScore = score; best = { x: (rx + 0.5) * rw, y: (ry + 0.5) * rh }; }
    }
    return best;
  }
  revealAll(player) {
    const p = this.players.get(player);
    if (p) { p.visible.fill(1); p.explored.fill(1); }
  }
  minimap(player, entities = []) {
    const chars = [];
    for (let y = 0; y < this.h; y += 2) {
      let row = '';
      for (let x = 0; x < this.w; x++) {
        const s = this.stateAt(player, x, y);
        row += s === VIS.VISIBLE ? '.' : s === VIS.EXPLORED ? ':' : ' ';
      }
      chars.push(row.split(''));
    }
    for (const e of this.filterVisible(player, entities)) {
      const x = Math.floor(e.cx ?? e.x), y = Math.floor((e.cy ?? e.y) / 2);
      if (chars[y] && chars[y][x] !== undefined) chars[y][x] = e.owner === player ? 'o' : 'X';
    }
    return chars.map(r => r.join('')).join('\n');
  }
}
