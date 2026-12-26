import { checkColorIndex, intersectRects } from "./framebuffer.mjs";
export class Camera {
  constructor(x = 0, y = 0, viewWidth = 640, viewHeight = 480) {
    this.x = x;
    this.y = y;
    this.viewWidth = viewWidth;
    this.viewHeight = viewHeight;
    this.zoom = 1;
    this.shakeTime = 0;
    this.shakeMagnitude = 0;
    this.bounds = null;
    this.deadZone = null;
  }
  get centerX() {
    return this.x + this.viewWidth / (2 * this.zoom);
  }
  get centerY() {
    return this.y + this.viewHeight / (2 * this.zoom);
  }
  setPosition(x, y) {
    this.x = x;
    this.y = y;
    this.clampToBounds();
    return this;
  }
  centerOn(x, y) {
    this.x = x - this.viewWidth / (2 * this.zoom);
    this.y = y - this.viewHeight / (2 * this.zoom);
    this.clampToBounds();
    return this;
  }
  move(dx, dy) {
    this.x += dx;
    this.y += dy;
    this.clampToBounds();
    return this;
  }
  setBounds(width, height) {
    this.bounds = { width, height };
    this.clampToBounds();
    return this;
  }
  clearBounds() {
    this.bounds = null;
    return this;
  }
  clampToBounds() {
    if (!this.bounds) return this;
    const visibleWidth = this.viewWidth / this.zoom;
    const visibleHeight = this.viewHeight / this.zoom;
    const maxX = Math.max(0, this.bounds.width - visibleWidth);
    const maxY = Math.max(0, this.bounds.height - visibleHeight);
    this.x = Math.max(0, Math.min(maxX, this.x));
    this.y = Math.max(0, Math.min(maxY, this.y));
    return this;
  }
  follow(targetX, targetY, lerp = 1, dt = 1) {
    const factor = Math.max(0, Math.min(1, lerp * dt));
    const desiredX = targetX - this.viewWidth / (2 * this.zoom);
    const desiredY = targetY - this.viewHeight / (2 * this.zoom);
    if (this.deadZone) {
      const centerX = this.centerX;
      const centerY = this.centerY;
      if (Math.abs(targetX - centerX) <= this.deadZone.width / 2
        && Math.abs(targetY - centerY) <= this.deadZone.height / 2) {
        return this;
      }
    }
    this.x += (desiredX - this.x) * factor;
    this.y += (desiredY - this.y) * factor;
    this.clampToBounds();
    return this;
  }
  setDeadZone(width, height) {
    this.deadZone = { width, height };
    return this;
  }
  setZoom(zoom, anchorX = this.centerX, anchorY = this.centerY) {
    if (!(zoom > 0)) throw new RangeError("camera zoom must be positive");
    this.zoom = Math.max(0.125, Math.min(8, zoom));
    this.centerOn(anchorX, anchorY);
    return this;
  }
  shake(magnitude = 6, duration = 0.35) {
    this.shakeMagnitude = magnitude;
    this.shakeTime = duration;
    this.shakeDuration = duration;
    return this;
  }
  update(dt) {
    if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);
    return this;
  }
  shakeOffset(random = Math.random) {
    if (this.shakeTime <= 0 || this.shakeMagnitude <= 0) return { x: 0, y: 0 };
    const falloff = this.shakeDuration ? this.shakeTime / this.shakeDuration : 1;
    const magnitude = this.shakeMagnitude * falloff;
    return {
      x: (random() * 2 - 1) * magnitude,
      y: (random() * 2 - 1) * magnitude,
    };
  }
  worldToScreen(x, y, parallax = 1, random = null) {
    const shake = random ? this.shakeOffset(random) : { x: 0, y: 0 };
    return {
      x: (x - this.x * parallax) * this.zoom + shake.x,
      y: (y - this.y * parallax) * this.zoom + shake.y,
    };
  }
  screenToWorld(x, y, parallax = 1) {
    return {
      x: x / this.zoom + this.x * parallax,
      y: y / this.zoom + this.y * parallax,
    };
  }
  visibleRect(parallax = 1) {
    return {
      x: this.x * parallax,
      y: this.y * parallax,
      width: this.viewWidth / this.zoom,
      height: this.viewHeight / this.zoom,
    };
  }
  isVisible(x, y, width = 0, height = 0, parallax = 1) {
    const view = this.visibleRect(parallax);
    return x + width >= view.x && y + height >= view.y
      && x <= view.x + view.width && y <= view.y + view.height;
  }
}
export class TileMap {
  constructor(width, height, tileSize = 16, layerCount = 1) {
    if (!Number.isInteger(width) || width <= 0) throw new RangeError("tilemap width must be positive");
    if (!Number.isInteger(height) || height <= 0) throw new RangeError("tilemap height must be positive");
    if (!Number.isInteger(tileSize) || tileSize <= 0) throw new RangeError("tile size must be positive");
    this.width = width;
    this.height = height;
    this.tileSize = tileSize;
    this.layers = [];
    for (let i = 0; i < layerCount; i++) this.layers.push(new Uint16Array(width * height));
    this.solidTiles = new Set();
    this.tileProperties = new Map();
    this.parallax = this.layers.map((_, i) => (i === 0 ? 1 : 1));
    this.layerVisible = this.layers.map(() => true);
    this.layerOpacitySkip = this.layers.map(() => 0);
    this.name = "";
  }
  static fromRows(rows, charMap, tileSize = 16) {
    if (!rows || rows.length === 0) throw new RangeError("tilemap rows must not be empty");
    const width = Math.max(...rows.map((row) => row.length));
    const map = new TileMap(width, rows.length, tileSize, 1);
    rows.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        if (!(ch in charMap)) throw new RangeError(`unknown tile character: ${ch}`);
        map.setTile(x, y, charMap[ch], 0);
      });
    });
    return map;
  }
  get pixelWidth() {
    return this.width * this.tileSize;
  }
  get pixelHeight() {
    return this.height * this.tileSize;
  }
  get layerCount() {
    return this.layers.length;
  }
  addLayer(parallax = 1) {
    this.layers.push(new Uint16Array(this.width * this.height));
    this.parallax.push(parallax);
    this.layerVisible.push(true);
    this.layerOpacitySkip.push(0);
    return this.layers.length - 1;
  }
  setParallax(layer, factor) {
    this.checkLayer(layer);
    if (!(factor >= 0)) throw new RangeError("parallax factor must not be negative");
    this.parallax[layer] = factor;
    return this;
  }
  setLayerVisible(layer, visible) {
    this.checkLayer(layer);
    this.layerVisible[layer] = Boolean(visible);
    return this;
  }
  checkLayer(layer) {
    if (!Number.isInteger(layer) || layer < 0 || layer >= this.layers.length) {
      throw new RangeError(`tilemap layer out of range: ${layer}`);
    }
    return layer;
  }
  inBounds(tx, ty) {
    return tx >= 0 && ty >= 0 && tx < this.width && ty < this.height;
  }
  index(tx, ty) {
    return ty * this.width + tx;
  }
  getTile(tx, ty, layer = 0) {
    this.checkLayer(layer);
    if (!this.inBounds(tx, ty)) return 0;
    return this.layers[layer][this.index(tx, ty)];
  }
  setTile(tx, ty, tile, layer = 0) {
    this.checkLayer(layer);
    if (!this.inBounds(tx, ty)) return false;
    if (!Number.isInteger(tile) || tile < 0 || tile > 65535) throw new RangeError(`tile id out of range: ${tile}`);
    this.layers[layer][this.index(tx, ty)] = tile;
    return true;
  }
  fill(tile, layer = 0) {
    this.checkLayer(layer);
    this.layers[layer].fill(tile);
    return this;
  }
  fillRect(tx, ty, width, height, tile, layer = 0) {
    let written = 0;
    for (let y = ty; y < ty + height; y++) {
      for (let x = tx; x < tx + width; x++) {
        if (this.setTile(x, y, tile, layer)) written++;
      }
    }
    return written;
  }
  rectOutline(tx, ty, width, height, tile, layer = 0) {
    let written = 0;
    for (let x = tx; x < tx + width; x++) {
      if (this.setTile(x, ty, tile, layer)) written++;
      if (this.setTile(x, ty + height - 1, tile, layer)) written++;
    }
    for (let y = ty; y < ty + height; y++) {
      if (this.setTile(tx, y, tile, layer)) written++;
      if (this.setTile(tx + width - 1, y, tile, layer)) written++;
    }
    return written;
  }
  drawTileLine(x0, y0, x1, y1, tile, layer = 0) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    let written = 0;
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + ((x1 - x0) * i) / steps);
      const y = Math.round(y0 + ((y1 - y0) * i) / steps);
      if (this.setTile(x, y, tile, layer)) written++;
    }
    return written;
  }
  floodFillTiles(tx, ty, tile, layer = 0) {
    if (!this.inBounds(tx, ty)) return 0;
    const target = this.getTile(tx, ty, layer);
    if (target === tile) return 0;
    const stack = [[tx, ty]];
    let written = 0;
    while (stack.length > 0) {
      const [x, y] = stack.pop();
      if (!this.inBounds(x, y) || this.getTile(x, y, layer) !== target) continue;
      this.setTile(x, y, tile, layer);
      written++;
      stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    return written;
  }
  markSolid(tileIds) {
    for (const id of tileIds) this.solidTiles.add(id);
    return this;
  }
  unmarkSolid(tileIds) {
    for (const id of tileIds) this.solidTiles.delete(id);
    return this;
  }
  isSolidTile(tile) {
    return this.solidTiles.has(tile);
  }
  setTileProperty(tile, key, value) {
    if (!this.tileProperties.has(tile)) this.tileProperties.set(tile, {});
    this.tileProperties.get(tile)[key] = value;
    return this;
  }
  getTileProperty(tile, key, fallback = undefined) {
    const props = this.tileProperties.get(tile);
    return props && key in props ? props[key] : fallback;
  }
  worldToTile(x, y) {
    return { tx: Math.floor(x / this.tileSize), ty: Math.floor(y / this.tileSize) };
  }
  tileToWorld(tx, ty) {
    return { x: tx * this.tileSize, y: ty * this.tileSize };
  }
  tileCenter(tx, ty) {
    return { x: tx * this.tileSize + this.tileSize / 2, y: ty * this.tileSize + this.tileSize / 2 };
  }
  isSolidAtPixel(x, y, layer = 0) {
    const { tx, ty } = this.worldToTile(x, y);
    if (!this.inBounds(tx, ty)) return true;
    return this.isSolidTile(this.getTile(tx, ty, layer));
  }
  rectCollides(x, y, width, height, layer = 0) {
    const start = this.worldToTile(x, y);
    const end = this.worldToTile(x + width - 0.001, y + height - 0.001);
    for (let ty = start.ty; ty <= end.ty; ty++) {
      for (let tx = start.tx; tx <= end.tx; tx++) {
        if (!this.inBounds(tx, ty)) return true;
        if (this.isSolidTile(this.getTile(tx, ty, layer))) return true;
      }
    }
    return false;
  }
  moveEntity(entity, dx, dy, layer = 0) {
    const result = { x: entity.x, y: entity.y, hitX: false, hitY: false, onGround: false };
    if (dx !== 0) {
      const nextX = entity.x + dx;
      if (!this.rectCollides(nextX, entity.y, entity.width, entity.height, layer)) {
        result.x = nextX;
      } else {
        result.hitX = true;
        if (dx > 0) {
          const tileX = Math.floor((nextX + entity.width) / this.tileSize);
          result.x = tileX * this.tileSize - entity.width - 0.001;
        } else {
          const tileX = Math.floor(nextX / this.tileSize);
          result.x = (tileX + 1) * this.tileSize + 0.001;
        }
        if (this.rectCollides(result.x, entity.y, entity.width, entity.height, layer)) result.x = entity.x;
      }
    }
    if (dy !== 0) {
      const nextY = entity.y + dy;
      if (!this.rectCollides(result.x, nextY, entity.width, entity.height, layer)) {
        result.y = nextY;
      } else {
        result.hitY = true;
        if (dy > 0) {
          const tileY = Math.floor((nextY + entity.height) / this.tileSize);
          result.y = tileY * this.tileSize - entity.height - 0.001;
          result.onGround = true;
        } else {
          const tileY = Math.floor(nextY / this.tileSize);
          result.y = (tileY + 1) * this.tileSize + 0.001;
        }
        if (this.rectCollides(result.x, result.y, entity.width, entity.height, layer)) result.y = entity.y;
      }
    }
    if (!result.onGround) {
      result.onGround = this.rectCollides(result.x, result.y + 1, entity.width, entity.height, layer);
    }
    return result;
  }
  raycastTiles(x0, y0, x1, y1, layer = 0) {
    const distance = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(distance / (this.tileSize / 4)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t;
      if (this.isSolidAtPixel(x, y, layer)) {
        const { tx, ty } = this.worldToTile(x, y);
        return { hit: true, x, y, tx, ty, tile: this.getTile(tx, ty, layer), distance: distance * t, t };
      }
    }
    return { hit: false, x: x1, y: y1, tx: -1, ty: -1, tile: 0, distance, t: 1 };
  }
  hasLineOfSight(x0, y0, x1, y1, layer = 0) {
    return !this.raycastTiles(x0, y0, x1, y1, layer).hit;
  }
  neighborMask(tx, ty, layer = 0) {
    const tile = this.getTile(tx, ty, layer);
    let mask = 0;
    if (this.getTile(tx, ty - 1, layer) === tile) mask |= 1;
    if (this.getTile(tx + 1, ty, layer) === tile) mask |= 2;
    if (this.getTile(tx, ty + 1, layer) === tile) mask |= 4;
    if (this.getTile(tx - 1, ty, layer) === tile) mask |= 8;
    if (this.getTile(tx + 1, ty - 1, layer) === tile) mask |= 16;
    if (this.getTile(tx + 1, ty + 1, layer) === tile) mask |= 32;
    if (this.getTile(tx - 1, ty + 1, layer) === tile) mask |= 64;
    if (this.getTile(tx - 1, ty - 1, layer) === tile) mask |= 128;
    return mask;
  }
  autotileIndex(tx, ty, layer = 0) {
    return this.neighborMask(tx, ty, layer) & 15;
  }
  findTiles(tile, layer = 0) {
    const found = [];
    for (let ty = 0; ty < this.height; ty++) {
      for (let tx = 0; tx < this.width; tx++) {
        if (this.getTile(tx, ty, layer) === tile) found.push({ tx, ty, ...this.tileCenter(tx, ty) });
      }
    }
    return found;
  }
  countTile(tile, layer = 0) {
    this.checkLayer(layer);
    let count = 0;
    for (const value of this.layers[layer]) if (value === tile) count++;
    return count;
  }
  findPath(startTx, startTy, goalTx, goalTy, layer = 0) {
    if (!this.inBounds(startTx, startTy) || !this.inBounds(goalTx, goalTy)) return null;
    if (this.isSolidTile(this.getTile(goalTx, goalTy, layer))) return null;
    const key = (x, y) => y * this.width + x;
    const queue = [[startTx, startTy]];
    const cameFrom = new Map([[key(startTx, startTy), null]]);
    const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (queue.length > 0) {
      const [x, y] = queue.shift();
      if (x === goalTx && y === goalTy) break;
      for (const [dx, dy] of directions) {
        const nx = x + dx;
        const ny = y + dy;
        if (!this.inBounds(nx, ny)) continue;
        if (cameFrom.has(key(nx, ny))) continue;
        if (this.isSolidTile(this.getTile(nx, ny, layer))) continue;
        cameFrom.set(key(nx, ny), [x, y]);
        queue.push([nx, ny]);
      }
    }
    if (!cameFrom.has(key(goalTx, goalTy))) return null;
    const path = [];
    let current = [goalTx, goalTy];
    while (current) {
      path.push({ tx: current[0], ty: current[1] });
      current = cameFrom.get(key(current[0], current[1]));
    }
    path.reverse();
    return path;
  }
  generateRooms(random, wallTile = 1, floorTile = 2, roomCount = 8) {
    this.fill(wallTile, 0);
    const centers = [];
    for (let i = 0; i < roomCount; i++) {
      const roomWidth = 3 + Math.floor(random() * 6);
      const roomHeight = 3 + Math.floor(random() * 5);
      const x = 1 + Math.floor(random() * Math.max(1, this.width - roomWidth - 2));
      const y = 1 + Math.floor(random() * Math.max(1, this.height - roomHeight - 2));
      this.fillRect(x, y, roomWidth, roomHeight, floorTile, 0);
      centers.push({ tx: x + Math.floor(roomWidth / 2), ty: y + Math.floor(roomHeight / 2) });
    }
    for (let i = 1; i < centers.length; i++) {
      const a = centers[i - 1];
      const b = centers[i];
      this.drawTileLine(a.tx, a.ty, b.tx, a.ty, floorTile, 0);
      this.drawTileLine(b.tx, a.ty, b.tx, b.ty, floorTile, 0);
    }
    return centers;
  }
  generateMaze(random, wallTile = 1, floorTile = 2) {
    this.fill(wallTile, 0);
    const stack = [[1, 1]];
    this.setTile(1, 1, floorTile, 0);
    const directions = [[2, 0], [-2, 0], [0, 2], [0, -2]];
    while (stack.length > 0) {
      const [x, y] = stack[stack.length - 1];
      const options = directions.filter(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        return nx > 0 && ny > 0 && nx < this.width - 1 && ny < this.height - 1
          && this.getTile(nx, ny, 0) === wallTile;
      });
      if (options.length === 0) {
        stack.pop();
        continue;
      }
      const [dx, dy] = options[Math.floor(random() * options.length)];
      this.setTile(x + dx / 2, y + dy / 2, floorTile, 0);
      this.setTile(x + dx, y + dy, floorTile, 0);
      stack.push([x + dx, y + dy]);
    }
    return this;
  }
  render(fb, camera, drawTile, options = {}) {
    let drawnTiles = 0;
    const layers = options.layers || this.layers.map((_, i) => i);
    for (const layer of layers) {
      this.checkLayer(layer);
      if (!this.layerVisible[layer]) continue;
      const parallax = options.parallax?.[layer] ?? this.parallax[layer] ?? 1;
      const view = camera.visibleRect(parallax);
      const startTx = Math.max(0, Math.floor(view.x / this.tileSize));
      const startTy = Math.max(0, Math.floor(view.y / this.tileSize));
      const endTx = Math.min(this.width - 1, Math.floor((view.x + view.width) / this.tileSize));
      const endTy = Math.min(this.height - 1, Math.floor((view.y + view.height) / this.tileSize));
      for (let ty = startTy; ty <= endTy; ty++) {
        for (let tx = startTx; tx <= endTx; tx++) {
          const tile = this.getTile(tx, ty, layer);
          if (tile === 0 && !options.drawEmpty) continue;
          const world = this.tileToWorld(tx, ty);
          const screen = camera.worldToScreen(world.x, world.y, parallax);
          drawTile(fb, tile, Math.round(screen.x), Math.round(screen.y), this.tileSize * camera.zoom, tx, ty, layer);
          drawnTiles++;
        }
      }
    }
    return drawnTiles;
  }
  renderWithSprites(fb, camera, spriteSheet, options = {}) {
    return this.render(fb, camera, (target, tile, x, y, size) => {
      if (tile <= 0) return;
      const scale = size / spriteSheet.frameWidth;
      spriteSheet.blitFrame(target, tile - 1, x, y, { scaleX: scale, scaleY: scale });
    }, options);
  }
  renderColored(fb, camera, colorForTile, options = {}) {
    return this.render(fb, camera, (target, tile, x, y, size, tx, ty, layer) => {
      const color = colorForTile(tile, tx, ty, layer);
      if (color === null || color === undefined) return;
      target.fillRect(x, y, Math.ceil(size), Math.ceil(size), checkColorIndex(color));
    }, options);
  }
  renderMinimap(fb, x, y, scale, colorForTile, layer = 0, viewportCamera = null) {
    let drawn = 0;
    for (let ty = 0; ty < this.height; ty++) {
      for (let tx = 0; tx < this.width; tx++) {
        const color = colorForTile(this.getTile(tx, ty, layer), tx, ty);
        if (color === null || color === undefined) continue;
        drawn += fb.fillRect(x + tx * scale, y + ty * scale, scale, scale, checkColorIndex(color));
      }
    }
    if (viewportCamera) {
      const view = viewportCamera.visibleRect(1);
      const vx = x + (view.x / this.tileSize) * scale;
      const vy = y + (view.y / this.tileSize) * scale;
      const vw = (view.width / this.tileSize) * scale;
      const vh = (view.height / this.tileSize) * scale;
      const clip = intersectRects(
        { x: Math.round(vx), y: Math.round(vy), width: Math.round(vw), height: Math.round(vh) },
        { x: 0, y: 0, width: fb.width, height: fb.height },
      );
      if (clip) {
        fb.hLine(clip.x, clip.y, clip.width, 14);
        fb.hLine(clip.x, clip.y + clip.height - 1, clip.width, 14);
        fb.vLine(clip.x, clip.y, clip.height, 14);
        fb.vLine(clip.x + clip.width - 1, clip.y, clip.height, 14);
      }
    }
    return drawn;
  }
  clone() {
    const copy = new TileMap(this.width, this.height, this.tileSize, this.layers.length);
    this.layers.forEach((layer, i) => copy.layers[i].set(layer));
    copy.solidTiles = new Set(this.solidTiles);
    copy.parallax = [...this.parallax];
    copy.layerVisible = [...this.layerVisible];
    copy.name = this.name;
    return copy;
  }
  toJSON() {
    return {
      name: this.name,
      width: this.width,
      height: this.height,
      tileSize: this.tileSize,
      solidTiles: [...this.solidTiles],
      parallax: [...this.parallax],
      layers: this.layers.map((layer) => [...layer]),
    };
  }
  static fromJSON(data) {
    const map = new TileMap(data.width, data.height, data.tileSize, data.layers.length);
    data.layers.forEach((layer, i) => map.layers[i].set(layer));
    map.markSolid(data.solidTiles || []);
    map.parallax = data.parallax ? [...data.parallax] : map.parallax;
    map.name = data.name || "";
    return map;
  }
}
