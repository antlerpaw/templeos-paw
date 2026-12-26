import { Vec2, Rect, clamp } from "./math.mjs";
export class Tileset {
  constructor(name, tileWidth, tileHeight, columns, tileCount, options = {}) {
    this.name = name;
    this.tileWidth = tileWidth;
    this.tileHeight = tileHeight;
    this.columns = columns;
    this.tileCount = tileCount;
    this.rows = Math.ceil(tileCount / columns);
    this.margin = options.margin ?? 0;
    this.spacing = options.spacing ?? 0;
    this.firstGid = options.firstGid ?? 1;
    this.properties = new Map();
    this.collision = new Map();
  }
  sourceRect(localId) {
    if (localId < 0 || localId >= this.tileCount) throw new Error(`tile id out of range: ${localId}`);
    const col = localId % this.columns;
    const row = Math.floor(localId / this.columns);
    return new Rect(
      this.margin + col * (this.tileWidth + this.spacing),
      this.margin + row * (this.tileHeight + this.spacing),
      this.tileWidth,
      this.tileHeight,
    );
  }
  setTileProperty(localId, key, value) {
    if (!this.properties.has(localId)) this.properties.set(localId, {});
    this.properties.get(localId)[key] = value;
  }
  getTileProperty(localId, key, fallback = undefined) {
    return this.properties.get(localId)?.[key] ?? fallback;
  }
  setCollision(localId, rects) {
    this.collision.set(localId, rects.map((r) => new Rect(r.x, r.y, r.w, r.h)));
  }
  collisionRects(localId) {
    if (this.collision.has(localId)) return this.collision.get(localId).map((r) => r.clone());
    if (this.getTileProperty(localId, "solid", false)) {
      return [new Rect(0, 0, this.tileWidth, this.tileHeight)];
    }
    return [];
  }
  serialize() {
    return {
      name: this.name, tileWidth: this.tileWidth, tileHeight: this.tileHeight,
      columns: this.columns, tileCount: this.tileCount, margin: this.margin,
      spacing: this.spacing, firstGid: this.firstGid,
      properties: [...this.properties.entries()],
      collision: [...this.collision.entries()].map(([k, v]) => [k, v.map((r) => r.toJSON())]),
    };
  }
  static deserialize(data) {
    const ts = new Tileset(data.name, data.tileWidth, data.tileHeight, data.columns, data.tileCount, data);
    ts.properties = new Map(data.properties ?? []);
    ts.collision = new Map((data.collision ?? []).map(([k, v]) => [k, v.map((r) => Rect.fromJSON(r))]));
    return ts;
  }
}
export const FLIP_H = 0x80000000;
export const FLIP_V = 0x40000000;
export const FLIP_D = 0x20000000;
export function decodeGid(raw) {
  const gid = (raw & 0x1fffffff) >>> 0;
  return {
    gid,
    flipH: (raw & FLIP_H) !== 0,
    flipV: (raw & FLIP_V) !== 0,
    flipD: (raw & FLIP_D) !== 0,
  };
}
export function encodeGid(gid, flipH = false, flipV = false, flipD = false) {
  let raw = gid >>> 0;
  if (flipH) raw = (raw | FLIP_H) >>> 0;
  if (flipV) raw = (raw | FLIP_V) >>> 0;
  if (flipD) raw = (raw | FLIP_D) >>> 0;
  return raw >>> 0;
}
export class TileLayer {
  constructor(name, width, height, options = {}) {
    this.name = name;
    this.width = width;
    this.height = height;
    this.data = new Uint32Array(width * height);
    this.visible = options.visible ?? true;
    this.opacity = options.opacity ?? 1;
    this.parallaxX = options.parallaxX ?? 1;
    this.parallaxY = options.parallaxY ?? 1;
    this.offsetX = options.offsetX ?? 0;
    this.offsetY = options.offsetY ?? 0;
    this.properties = { ...(options.properties ?? {}) };
  }
  index(x, y) { return y * this.width + x; }
  inBounds(x, y) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }
  get(x, y) {
    if (!this.inBounds(x, y)) return 0;
    return this.data[this.index(x, y)];
  }
  set(x, y, rawGid) {
    if (!this.inBounds(x, y)) return false;
    this.data[this.index(x, y)] = rawGid >>> 0;
    return true;
  }
  fill(rawGid, rect = null) {
    const x0 = rect ? Math.max(0, rect.x) : 0;
    const y0 = rect ? Math.max(0, rect.y) : 0;
    const x1 = rect ? Math.min(this.width, rect.x + rect.w) : this.width;
    const y1 = rect ? Math.min(this.height, rect.y + rect.h) : this.height;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) this.data[this.index(x, y)] = rawGid >>> 0;
    }
  }
  floodFill(startX, startY, rawGid) {
    if (!this.inBounds(startX, startY)) return 0;
    const target = this.get(startX, startY);
    if (target === (rawGid >>> 0)) return 0;
    const stack = [[startX, startY]];
    let changed = 0;
    while (stack.length > 0) {
      const [x, y] = stack.pop();
      if (!this.inBounds(x, y)) continue;
      if (this.get(x, y) !== target) continue;
      this.set(x, y, rawGid);
      changed += 1;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    return changed;
  }
  countNonEmpty() {
    let n = 0;
    for (const v of this.data) if ((v & 0x1fffffff) !== 0) n += 1;
    return n;
  }
  forEachTile(callback) {
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const raw = this.data[this.index(x, y)];
        if ((raw & 0x1fffffff) !== 0) callback(x, y, raw, decodeGid(raw));
      }
    }
  }
  serialize() {
    return {
      name: this.name, width: this.width, height: this.height,
      data: [...this.data], visible: this.visible, opacity: this.opacity,
      parallaxX: this.parallaxX, parallaxY: this.parallaxY,
      offsetX: this.offsetX, offsetY: this.offsetY, properties: { ...this.properties },
    };
  }
  static deserialize(data) {
    const layer = new TileLayer(data.name, data.width, data.height, data);
    layer.data.set(data.data);
    return layer;
  }
}
export class Tilemap {
  constructor(width, height, tileWidth, tileHeight, options = {}) {
    this.width = width;
    this.height = height;
    this.tileWidth = tileWidth;
    this.tileHeight = tileHeight;
    this.orientation = options.orientation ?? "orthogonal";
    if (this.orientation !== "orthogonal") throw new Error(`unsupported orientation: ${this.orientation}`);
    this.layers = [];
    this.tilesets = [];
    this.objects = [];
    this.properties = { ...(options.properties ?? {}) };
  }
  get pixelWidth() { return this.width * this.tileWidth; }
  get pixelHeight() { return this.height * this.tileHeight; }
  addTileset(tileset) {
    this.tilesets.push(tileset);
    this.tilesets.sort((a, b) => a.firstGid - b.firstGid);
    return tileset;
  }
  addLayer(name, options = {}) {
    if (this.getLayer(name)) throw new Error(`duplicate tile layer: ${name}`);
    const layer = new TileLayer(name, this.width, this.height, options);
    this.layers.push(layer);
    return layer;
  }
  getLayer(name) { return this.layers.find((l) => l.name === name) ?? null; }
  removeLayer(name) {
    const before = this.layers.length;
    this.layers = this.layers.filter((l) => l.name !== name);
    return this.layers.length !== before;
  }
  moveLayer(name, newIndex) {
    const idx = this.layers.findIndex((l) => l.name === name);
    if (idx < 0) throw new Error(`unknown layer: ${name}`);
    const [layer] = this.layers.splice(idx, 1);
    this.layers.splice(clamp(newIndex, 0, this.layers.length), 0, layer);
    return layer;
  }
  resolveGid(gid) {
    if (gid === 0) return null;
    let chosen = null;
    for (const ts of this.tilesets) {
      if (gid >= ts.firstGid && gid < ts.firstGid + ts.tileCount) chosen = ts;
    }
    if (!chosen) return null;
    return { tileset: chosen, localId: gid - chosen.firstGid };
  }
  worldToTile(x, y) {
    return new Vec2(Math.floor(x / this.tileWidth), Math.floor(y / this.tileHeight));
  }
  tileToWorld(tx, ty) {
    return new Vec2(tx * this.tileWidth, ty * this.tileHeight);
  }
  tileCenter(tx, ty) {
    return new Vec2((tx + 0.5) * this.tileWidth, (ty + 0.5) * this.tileHeight);
  }
  tileRect(tx, ty) {
    return new Rect(tx * this.tileWidth, ty * this.tileHeight, this.tileWidth, this.tileHeight);
  }
  inBounds(tx, ty) { return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height; }
  getTile(layerName, tx, ty) {
    const layer = this.getLayer(layerName);
    if (!layer) throw new Error(`unknown layer: ${layerName}`);
    return decodeGid(layer.get(tx, ty));
  }
  setTile(layerName, tx, ty, gid, flips = {}) {
    const layer = this.getLayer(layerName);
    if (!layer) throw new Error(`unknown layer: ${layerName}`);
    return layer.set(tx, ty, encodeGid(gid, flips.flipH, flips.flipV, flips.flipD));
  }
  isSolidAt(tx, ty, layerNames = null) {
    const layers = layerNames ? layerNames.map((n) => this.getLayer(n)).filter(Boolean) : this.layers;
    for (const layer of layers) {
      const { gid } = decodeGid(layer.get(tx, ty));
      if (gid === 0) continue;
      const resolved = this.resolveGid(gid);
      if (!resolved) continue;
      if (resolved.tileset.collisionRects(resolved.localId).length > 0) return true;
    }
    return false;
  }
  solidRectsInRegion(rect, layerNames = null) {
    const out = [];
    const x0 = Math.floor(rect.x / this.tileWidth);
    const y0 = Math.floor(rect.y / this.tileHeight);
    const x1 = Math.floor((rect.right - 1e-9) / this.tileWidth);
    const y1 = Math.floor((rect.bottom - 1e-9) / this.tileHeight);
    const layers = layerNames ? layerNames.map((n) => this.getLayer(n)).filter(Boolean) : this.layers;
    for (const layer of layers) {
      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const { gid } = decodeGid(layer.get(tx, ty));
          if (gid === 0) continue;
          const resolved = this.resolveGid(gid);
          if (!resolved) continue;
          const localRects = resolved.tileset.collisionRects(resolved.localId);
          for (const lr of localRects) {
            const scaleX = this.tileWidth / resolved.tileset.tileWidth;
            const scaleY = this.tileHeight / resolved.tileset.tileHeight;
            out.push({
              rect: new Rect(
                tx * this.tileWidth + lr.x * scaleX + layer.offsetX,
                ty * this.tileHeight + lr.y * scaleY + layer.offsetY,
                lr.w * scaleX,
                lr.h * scaleY,
              ),
              tileX: tx,
              tileY: ty,
              gid,
              layer: layer.name,
              properties: resolved.tileset.properties.get(resolved.localId) ?? {},
            });
          }
        }
      }
    }
    return out;
  }
  visibleTileRange(viewRect, layer = null) {
    const parallaxX = layer?.parallaxX ?? 1;
    const parallaxY = layer?.parallaxY ?? 1;
    const offsetX = layer?.offsetX ?? 0;
    const offsetY = layer?.offsetY ?? 0;
    const x0 = clamp(Math.floor((viewRect.x * parallaxX - offsetX) / this.tileWidth), 0, this.width);
    const y0 = clamp(Math.floor((viewRect.y * parallaxY - offsetY) / this.tileHeight), 0, this.height);
    const x1 = clamp(Math.ceil((viewRect.right * parallaxX - offsetX) / this.tileWidth), 0, this.width);
    const y1 = clamp(Math.ceil((viewRect.bottom * parallaxY - offsetY) / this.tileHeight), 0, this.height);
    return { x0, y0, x1, y1 };
  }
  renderCommands(viewRect) {
    const commands = [];
    for (const layer of this.layers) {
      if (!layer.visible || layer.opacity <= 0) continue;
      const range = viewRect ? this.visibleTileRange(viewRect, layer) : { x0: 0, y0: 0, x1: this.width, y1: this.height };
      for (let ty = range.y0; ty < range.y1; ty++) {
        for (let tx = range.x0; tx < range.x1; tx++) {
          const raw = layer.get(tx, ty);
          const decoded = decodeGid(raw);
          if (decoded.gid === 0) continue;
          const resolved = this.resolveGid(decoded.gid);
          if (!resolved) continue;
          commands.push({
            layer: layer.name,
            tileX: tx,
            tileY: ty,
            gid: decoded.gid,
            localId: resolved.localId,
            tileset: resolved.tileset.name,
            source: resolved.tileset.sourceRect(resolved.localId),
            dest: new Rect(
              tx * this.tileWidth + layer.offsetX,
              ty * this.tileHeight + layer.offsetY,
              this.tileWidth,
              this.tileHeight,
            ),
            flipH: decoded.flipH,
            flipV: decoded.flipV,
            flipD: decoded.flipD,
            opacity: layer.opacity,
            parallaxX: layer.parallaxX,
            parallaxY: layer.parallaxY,
          });
        }
      }
    }
    return commands;
  }
  addObject(object) {
    const obj = {
      id: object.id ?? this.objects.length + 1,
      name: object.name ?? "",
      type: object.type ?? "",
      x: object.x ?? 0,
      y: object.y ?? 0,
      width: object.width ?? 0,
      height: object.height ?? 0,
      properties: { ...(object.properties ?? {}) },
    };
    this.objects.push(obj);
    return obj;
  }
  objectsByType(type) { return this.objects.filter((o) => o.type === type); }
  objectByName(name) { return this.objects.find((o) => o.name === name) ?? null; }
  raycastTiles(origin, direction, maxDistance, layerNames = null) {
    const dir = direction.normalized();
    if (dir.isZero()) return null;
    let tx = Math.floor(origin.x / this.tileWidth);
    let ty = Math.floor(origin.y / this.tileHeight);
    const stepX = dir.x > 0 ? 1 : -1;
    const stepY = dir.y > 0 ? 1 : -1;
    const tDeltaX = dir.x === 0 ? Infinity : Math.abs(this.tileWidth / dir.x);
    const tDeltaY = dir.y === 0 ? Infinity : Math.abs(this.tileHeight / dir.y);
    let tMaxX = Infinity;
    let tMaxY = Infinity;
    if (dir.x > 0) tMaxX = ((tx + 1) * this.tileWidth - origin.x) / dir.x;
    else if (dir.x < 0) tMaxX = (origin.x - tx * this.tileWidth) / -dir.x;
    if (dir.y > 0) tMaxY = ((ty + 1) * this.tileHeight - origin.y) / dir.y;
    else if (dir.y < 0) tMaxY = (origin.y - ty * this.tileHeight) / -dir.y;
    let t = 0;
    let normal = new Vec2(0, 0);
    for (let i = 0; i < 4096; i++) {
      if (this.isSolidAt(tx, ty, layerNames)) {
        return {
          tileX: tx, tileY: ty, distance: t,
          point: origin.add(dir.scale(t)),
          normal: normal.clone(),
        };
      }
      if (tMaxX < tMaxY) {
        tx += stepX;
        t = tMaxX;
        tMaxX += tDeltaX;
        normal = new Vec2(-stepX, 0);
      } else {
        ty += stepY;
        t = tMaxY;
        tMaxY += tDeltaY;
        normal = new Vec2(0, -stepY);
      }
      if (t > maxDistance) return null;
    }
    return null;
  }
  findPath(start, goal, options = {}) {
    const allowDiagonal = options.allowDiagonal ?? false;
    const maxNodes = options.maxNodes ?? 10000;
    const layerNames = options.layerNames ?? null;
    const key = (x, y) => y * this.width + x;
    if (!this.inBounds(start.x, start.y) || !this.inBounds(goal.x, goal.y)) return null;
    if (this.isSolidAt(goal.x, goal.y, layerNames)) return null;
    const open = [{ x: start.x, y: start.y, g: 0, f: 0, parent: null }];
    const best = new Map([[key(start.x, start.y), 0]]);
    const closed = new Set();
    const heuristic = (x, y) => {
      const dx = Math.abs(x - goal.x);
      const dy = Math.abs(y - goal.y);
      return allowDiagonal ? Math.max(dx, dy) + 0.4142 * Math.min(dx, dy) : dx + dy;
    };
    let visited = 0;
    while (open.length > 0 && visited < maxNodes) {
      let bestIdx = 0;
      for (let i = 1; i < open.length; i++) if (open[i].f < open[bestIdx].f) bestIdx = i;
      const cur = open.splice(bestIdx, 1)[0];
      const curKey = key(cur.x, cur.y);
      if (closed.has(curKey)) continue;
      closed.add(curKey);
      visited += 1;
      if (cur.x === goal.x && cur.y === goal.y) {
        const path = [];
        let node = cur;
        while (node) {
          path.push({ x: node.x, y: node.y });
          node = node.parent;
        }
        return path.reverse();
      }
      const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1]];
      if (allowDiagonal) dirs.push([1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]);
      for (const [dx, dy, cost] of dirs) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (!this.inBounds(nx, ny)) continue;
        if (this.isSolidAt(nx, ny, layerNames)) continue;
        if (dx !== 0 && dy !== 0) {
          if (this.isSolidAt(cur.x + dx, cur.y, layerNames)) continue;
          if (this.isSolidAt(cur.x, cur.y + dy, layerNames)) continue;
        }
        const g = cur.g + cost;
        const nKey = key(nx, ny);
        if (best.has(nKey) && best.get(nKey) <= g) continue;
        best.set(nKey, g);
        open.push({ x: nx, y: ny, g, f: g + heuristic(nx, ny), parent: cur });
      }
    }
    return null;
  }
  serialize() {
    return {
      width: this.width, height: this.height,
      tileWidth: this.tileWidth, tileHeight: this.tileHeight,
      orientation: this.orientation,
      properties: { ...this.properties },
      tilesets: this.tilesets.map((t) => t.serialize()),
      layers: this.layers.map((l) => l.serialize()),
      objects: this.objects.map((o) => ({ ...o, properties: { ...o.properties } })),
    };
  }
  static deserialize(data) {
    const map = new Tilemap(data.width, data.height, data.tileWidth, data.tileHeight, data);
    for (const ts of data.tilesets ?? []) map.addTileset(Tileset.deserialize(ts));
    for (const layerData of data.layers ?? []) map.layers.push(TileLayer.deserialize(layerData));
    for (const obj of data.objects ?? []) map.addObject(obj);
    return map;
  }
  static fromAscii(rows, legend, tileWidth = 16, tileHeight = 16) {
    const height = rows.length;
    const width = Math.max(...rows.map((r) => r.length));
    const map = new Tilemap(width, height, tileWidth, tileHeight);
    const layer = map.addLayer("main");
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < rows[y].length; x++) {
        const ch = rows[y][x];
        const gid = legend[ch] ?? 0;
        if (gid) layer.set(x, y, gid);
      }
    }
    return map;
  }
}
export function autotileMask(map, layerName, tx, ty, gid) {
  const layer = map.getLayer(layerName);
  const same = (x, y) => decodeGid(layer.get(x, y)).gid === gid;
  let mask = 0;
  if (same(tx, ty - 1)) mask |= 1;
  if (same(tx + 1, ty)) mask |= 2;
  if (same(tx, ty + 1)) mask |= 4;
  if (same(tx - 1, ty)) mask |= 8;
  if (same(tx + 1, ty - 1)) mask |= 16;
  if (same(tx + 1, ty + 1)) mask |= 32;
  if (same(tx - 1, ty + 1)) mask |= 64;
  if (same(tx - 1, ty - 1)) mask |= 128;
  return mask;
}
