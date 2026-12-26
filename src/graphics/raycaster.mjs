import { checkColorIndex } from "./framebuffer.mjs";
export function seededRandom(seed = 1) {
  let state = seed >>> 0 || 1;
  return function random() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}
export function hash2(x, y, seed = 0) {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function makeTexture(kind = "brick", size = 64) {
  if (!Number.isInteger(size) || size <= 0) throw new RangeError("texture size must be positive");
  const pixels = new Uint8Array(size * size);
  const set = (x, y, color) => {
    pixels[y * size + x] = checkColorIndex(color);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const noise = hash2(x, y, kind.length * 31);
      let color = 8;
      if (kind === "brick") {
        const rowHeight = Math.max(4, Math.floor(size / 8));
        const brickWidth = Math.max(8, Math.floor(size / 4));
        const row = Math.floor(y / rowHeight);
        const offset = row % 2 === 0 ? 0 : brickWidth / 2;
        const mortar = y % rowHeight === 0 || (x + offset) % brickWidth === 0;
        color = mortar ? 7 : noise > 0.82 ? 12 : noise > 0.35 ? 4 : 6;
      } else if (kind === "stone") {
        const block = Math.floor(x / (size / 3)) + Math.floor(y / (size / 3)) * 3;
        const edge = x % Math.floor(size / 3) === 0 || y % Math.floor(size / 3) === 0;
        color = edge ? 0 : noise > 0.75 ? 7 : block % 2 === 0 ? 8 : 7;
        if (noise > 0.94) color = 15;
      } else if (kind === "wood") {
        const plank = Math.floor(x / Math.max(4, size / 6));
        const grain = Math.sin((x + Math.sin(y * 0.35) * 3) * 0.9) > 0.55;
        color = x % Math.max(4, size / 6) === 0 ? 0 : grain ? 6 : plank % 2 ? 6 : 14;
        if (noise > 0.96) color = 0;
      } else if (kind === "checker") {
        const cell = Math.max(2, size / 8);
        color = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0 ? 15 : 0;
      } else if (kind === "door") {
        const frame = x < size * 0.08 || x > size * 0.92 || y < size * 0.06;
        const panel = (u > 0.18 && u < 0.42 && v > 0.14 && v < 0.44)
          || (u > 0.58 && u < 0.82 && v > 0.14 && v < 0.44)
          || (u > 0.18 && u < 0.42 && v > 0.56 && v < 0.88)
          || (u > 0.58 && u < 0.82 && v > 0.56 && v < 0.88);
        const knob = Math.hypot(u - 0.84, v - 0.52) < 0.045;
        color = knob ? 14 : frame ? 0 : panel ? 6 : 4;
      } else if (kind === "moss") {
        const stoneBase = noise > 0.5 ? 8 : 7;
        const mossy = hash2(Math.floor(x / 4), Math.floor(y / 4), 77) > 0.48 && v > 0.3;
        color = mossy ? (noise > 0.6 ? 10 : 2) : stoneBase;
      } else if (kind === "metal") {
        const rivet = (x % (size / 4) < 3 && y % (size / 4) < 3);
        const seam = x % (size / 2) === 0 || y % (size / 2) === 0;
        color = rivet ? 15 : seam ? 0 : noise > 0.7 ? 7 : 8;
      } else if (kind === "marble") {
        const vein = Math.abs(Math.sin((x + y * 1.7) * 0.22 + Math.sin(y * 0.3) * 2)) < 0.12;
        color = vein ? 8 : noise > 0.55 ? 15 : 7;
      } else if (kind === "lava") {
        const flow = Math.sin(x * 0.24 + Math.sin(y * 0.31) * 3) + Math.cos(y * 0.19);
        color = flow > 1.15 ? 14 : flow > 0.35 ? 12 : flow > -0.6 ? 4 : 0;
      } else if (kind === "grass") {
        color = noise > 0.86 ? 10 : noise > 0.4 ? 2 : 10;
        if ((x + y * 3) % 17 === 0) color = 14;
      } else if (kind === "books") {
        const shelf = y % Math.floor(size / 4) > size / 4 - 4;
        const book = Math.floor(x / Math.max(3, size / 12));
        const bookColors = [4, 1, 2, 5, 6, 3, 12, 9, 10, 13];
        color = shelf ? 6 : bookColors[book % bookColors.length];
        if (x % Math.max(3, size / 12) === 0) color = 0;
      } else if (kind === "paw") {
        const pad = ((u - 0.5) ** 2) / 0.055 + ((v - 0.62) ** 2) / 0.035 < 1;
        const toes = [[0.24, 0.3], [0.42, 0.2], [0.6, 0.2], [0.78, 0.3]]
          .some(([tx, ty]) => Math.hypot(u - tx, v - ty) < 0.1);
        color = pad || toes ? 13 : noise > 0.5 ? 5 : 1;
      } else if (kind === "stars") {
        color = noise > 0.985 ? 15 : noise > 0.96 ? 14 : 0;
      } else if (kind === "cloud") {
        const puff = Math.sin(u * 12 + v * 4) + Math.cos(v * 10 - u * 3);
        color = puff > 0.9 ? 15 : puff > 0 ? 11 : 9;
      } else {
        throw new RangeError(`unknown procedural texture: ${kind}`);
      }
      set(x, y, color);
    }
  }
  return { kind, size, pixels, sample(tx, ty) {
    const x = ((Math.floor(tx) % size) + size) % size;
    const y = ((Math.floor(ty) % size) + size) % size;
    return pixels[y * size + x];
  } };
}
export const TEXTURE_KINDS = Object.freeze([
  "brick", "stone", "wood", "checker", "door", "moss", "metal",
  "marble", "lava", "grass", "books", "paw", "stars", "cloud",
]);
export function makeTextureSet(size = 64) {
  const textures = new Map();
  for (const kind of TEXTURE_KINDS) textures.set(kind, makeTexture(kind, size));
  return textures;
}
export function shadeColor(color, factor, palette) {
  checkColorIndex(color);
  if (factor >= 0.92) return color;
  if (!palette) {
    const darkPairs = { 15: 7, 14: 6, 13: 5, 12: 4, 11: 3, 10: 2, 9: 1, 7: 8, 6: 4, 5: 8, 4: 8, 3: 8, 2: 8, 1: 8, 8: 0, 0: 0 };
    if (factor < 0.35) return 0;
    return darkPairs[color] ?? color;
  }
  const rgb = palette.colors[color].map((v) => v * Math.max(0, Math.min(1, factor)));
  return palette.nearest(rgb);
}
export class Raycaster {
  constructor(grid, options = {}) {
    if (!grid || grid.length === 0 || !grid[0] || grid[0].length === 0) {
      throw new RangeError("raycaster grid must not be empty");
    }
    this.grid = grid.map((row) => [...row]);
    this.mapWidth = Math.max(...this.grid.map((row) => row.length));
    this.mapHeight = this.grid.length;
    for (const row of this.grid) while (row.length < this.mapWidth) row.push(0);
    this.textureSize = options.textureSize ?? 64;
    this.textures = options.textures || new Map();
    this.textureForTile = options.textureForTile || ((tile) => {
      const kinds = [null, "brick", "stone", "wood", "door", "moss", "metal", "books", "paw", "marble", "lava"];
      return kinds[tile] || "checker";
    });
    this.ceilingColor = options.ceilingColor ?? 1;
    this.floorColor = options.floorColor ?? 6;
    this.maxDistance = options.maxDistance ?? 64;
  }
  static fromRows(rows, charMap, options = {}) {
    const grid = rows.map((row) => [...row].map((ch) => {
      if (!(ch in charMap)) throw new RangeError(`unknown raycaster character: ${ch}`);
      return charMap[ch];
    }));
    return new Raycaster(grid, options);
  }
  tileAt(mapX, mapY) {
    if (mapX < 0 || mapY < 0 || mapX >= this.mapWidth || mapY >= this.mapHeight) return 1;
    return this.grid[mapY][mapX];
  }
  isWall(x, y) {
    return this.tileAt(Math.floor(x), Math.floor(y)) > 0;
  }
  setTile(mapX, mapY, tile) {
    if (mapX < 0 || mapY < 0 || mapX >= this.mapWidth || mapY >= this.mapHeight) return false;
    this.grid[mapY][mapX] = tile;
    return true;
  }
  textureFor(tile) {
    const key = this.textureForTile(tile);
    if (!key) return null;
    if (typeof key === "object" && key.pixels) return key;
    if (!this.textures.has(key)) this.textures.set(key, makeTexture(key, this.textureSize));
    return this.textures.get(key);
  }
  castRay(originX, originY, angle) {
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    return this.castRayDirection(originX, originY, dirX, dirY);
  }
  castRayDirection(originX, originY, dirX, dirY) {
    let mapX = Math.floor(originX);
    let mapY = Math.floor(originY);
    const deltaDistX = dirX === 0 ? Infinity : Math.abs(1 / dirX);
    const deltaDistY = dirY === 0 ? Infinity : Math.abs(1 / dirY);
    let stepX;
    let stepY;
    let sideDistX;
    let sideDistY;
    if (dirX < 0) {
      stepX = -1;
      sideDistX = (originX - mapX) * deltaDistX;
    } else {
      stepX = 1;
      sideDistX = (mapX + 1 - originX) * deltaDistX;
    }
    if (dirY < 0) {
      stepY = -1;
      sideDistY = (originY - mapY) * deltaDistY;
    } else {
      stepY = 1;
      sideDistY = (mapY + 1 - originY) * deltaDistY;
    }
    let side = 0;
    let tile = 0;
    let steps = 0;
    const maxSteps = this.mapWidth * this.mapHeight * 4 + 64;
    while (steps < maxSteps) {
      if (sideDistX < sideDistY) {
        sideDistX += deltaDistX;
        mapX += stepX;
        side = 0;
      } else {
        sideDistY += deltaDistY;
        mapY += stepY;
        side = 1;
      }
      steps++;
      tile = this.tileAt(mapX, mapY);
      if (tile > 0) break;
      if (Math.min(sideDistX, sideDistY) > this.maxDistance) break;
    }
    let distance;
    if (side === 0) distance = sideDistX - deltaDistX;
    else distance = sideDistY - deltaDistY;
    if (!Number.isFinite(distance) || distance < 0) distance = this.maxDistance;
    const hitX = originX + dirX * distance;
    const hitY = originY + dirY * distance;
    let wallX = side === 0 ? hitY : hitX;
    wallX -= Math.floor(wallX);
    if (side === 0 && dirX > 0) wallX = 1 - wallX;
    if (side === 1 && dirY < 0) wallX = 1 - wallX;
    return {
      hit: tile > 0,
      tile,
      mapX,
      mapY,
      side,
      distance,
      perpendicularDistance: distance,
      hitX,
      hitY,
      wallX,
      dirX,
      dirY,
      steps,
      normalX: side === 0 ? -stepX : 0,
      normalY: side === 1 ? -stepY : 0,
    };
  }
  castFan(originX, originY, angle, fov, rayCount) {
    const rays = [];
    for (let i = 0; i < rayCount; i++) {
      const t = rayCount === 1 ? 0.5 : i / (rayCount - 1);
      rays.push(this.castRay(originX, originY, angle - fov / 2 + fov * t));
    }
    return rays;
  }
  render(fb, camera, options = {}) {
    const fov = options.fov ?? Math.PI / 3;
    const horizon = options.horizon ?? Math.floor(fb.height / 2);
    const ceiling = options.ceilingColor ?? this.ceilingColor;
    const floor = options.floorColor ?? this.floorColor;
    const floorTexture = options.floorTexture ? this.textureForTileTexture(options.floorTexture) : null;
    const ceilingTexture = options.ceilingTexture ? this.textureForTileTexture(options.ceilingTexture) : null;
    const fogDistance = options.fogDistance ?? 18;
    const depthBuffer = new Float64Array(fb.width).fill(Infinity);
    const dirX = Math.cos(camera.angle);
    const dirY = Math.sin(camera.angle);
    const planeScale = Math.tan(fov / 2);
    const planeX = -dirY * planeScale;
    const planeY = dirX * planeScale;
    if (!floorTexture && !ceilingTexture) {
      fb.fillRect(0, 0, fb.width, horizon, ceiling);
      fb.fillRect(0, horizon, fb.width, fb.height - horizon, floor);
    } else {
      this.renderFloorCeiling(fb, camera, dirX, dirY, planeX, planeY, horizon, floorTexture, ceilingTexture, ceiling, floor);
    }
    for (let x = 0; x < fb.width; x++) {
      const cameraX = (2 * x) / fb.width - 1;
      const rayDirX = dirX + planeX * cameraX;
      const rayDirY = dirY + planeY * cameraX;
      const hit = this.castRayDirection(camera.x, camera.y, rayDirX, rayDirY);
      if (!hit.hit) continue;
      const perpendicular = Math.max(0.0001, hit.distance);
      depthBuffer[x] = perpendicular;
      const lineHeight = Math.floor(fb.height / perpendicular);
      const drawStart = Math.max(0, Math.floor(horizon - lineHeight / 2));
      const drawEnd = Math.min(fb.height - 1, Math.floor(horizon + lineHeight / 2));
      const texture = this.textureFor(hit.tile);
      const fogFactor = Math.max(0.12, 1 - perpendicular / fogDistance);
      const sideFactor = hit.side === 1 ? 0.72 : 1;
      const shade = fogFactor * sideFactor;
      if (!texture) {
        const color = shadeColor((hit.tile % 14) + 1, shade, fb.palette);
        fb.vLine(x, drawStart, drawEnd - drawStart + 1, color);
        continue;
      }
      let texX = Math.floor(hit.wallX * texture.size);
      texX = Math.max(0, Math.min(texture.size - 1, texX));
      const step = texture.size / lineHeight;
      let texPos = (drawStart - horizon + lineHeight / 2) * step;
      for (let y = drawStart; y <= drawEnd; y++) {
        const texY = ((Math.floor(texPos) % texture.size) + texture.size) % texture.size;
        texPos += step;
        const raw = texture.pixels[texY * texture.size + texX];
        fb.setPixel(x, y, shadeColor(raw, shade, fb.palette));
      }
    }
    if (options.sprites) this.renderSprites(fb, camera, options.sprites, depthBuffer, horizon, dirX, dirY, planeX, planeY);
    return depthBuffer;
  }
  textureForTileTexture(key) {
    if (typeof key === "object" && key.pixels) return key;
    if (!this.textures.has(key)) this.textures.set(key, makeTexture(key, this.textureSize));
    return this.textures.get(key);
  }
  renderFloorCeiling(fb, camera, dirX, dirY, planeX, planeY, horizon, floorTexture, ceilingTexture, ceilingColor, floorColor) {
    const rayDirX0 = dirX - planeX;
    const rayDirY0 = dirY - planeY;
    const rayDirX1 = dirX + planeX;
    const rayDirY1 = dirY + planeY;
    for (let y = 0; y < fb.height; y++) {
      const isFloor = y >= horizon;
      const p = isFloor ? y - horizon : horizon - y;
      if (p === 0) {
        fb.hLine(0, y, fb.width, isFloor ? floorColor : ceilingColor);
        continue;
      }
      const rowDistance = (0.5 * fb.height) / p;
      const stepX = (rowDistance * (rayDirX1 - rayDirX0)) / fb.width;
      const stepY = (rowDistance * (rayDirY1 - rayDirY0)) / fb.width;
      let floorX = camera.x + rowDistance * rayDirX0;
      let floorY = camera.y + rowDistance * rayDirY0;
      const texture = isFloor ? floorTexture : ceilingTexture;
      const shade = Math.max(0.15, 1 - rowDistance / 16);
      for (let x = 0; x < fb.width; x++) {
        if (!texture) {
          fb.setPixel(x, y, shadeColor(isFloor ? floorColor : ceilingColor, shade, fb.palette));
        } else {
          const texX = Math.floor(floorX * texture.size) & (texture.size - 1);
          const texY = Math.floor(floorY * texture.size) & (texture.size - 1);
          const raw = texture.pixels[Math.abs(texY) * texture.size + Math.abs(texX)];
          fb.setPixel(x, y, shadeColor(raw, shade, fb.palette));
        }
        floorX += stepX;
        floorY += stepY;
      }
    }
  }
  renderSprites(fb, camera, sprites, depthBuffer, horizon, dirX, dirY, planeX, planeY) {
    const sorted = [...sprites].sort((a, b) => {
      const da = (a.x - camera.x) ** 2 + (a.y - camera.y) ** 2;
      const db = (b.x - camera.x) ** 2 + (b.y - camera.y) ** 2;
      return db - da;
    });
    const inverseDet = 1 / (planeX * dirY - dirX * planeY);
    let drawn = 0;
    for (const entry of sorted) {
      const relX = entry.x - camera.x;
      const relY = entry.y - camera.y;
      const transformX = inverseDet * (dirY * relX - dirX * relY);
      const transformY = inverseDet * (-planeY * relX + planeX * relY);
      if (transformY <= 0.05) continue;
      const screenX = Math.floor((fb.width / 2) * (1 + transformX / transformY));
      const scale = entry.scale ?? 1;
      const spriteHeight = Math.abs(Math.floor((fb.height / transformY) * scale));
      const spriteWidth = spriteHeight;
      const drawStartY = Math.max(0, Math.floor(horizon - spriteHeight / 2 + (entry.yOffset ?? 0)));
      const drawEndY = Math.min(fb.height - 1, Math.floor(horizon + spriteHeight / 2 + (entry.yOffset ?? 0)));
      const drawStartX = Math.floor(screenX - spriteWidth / 2);
      const drawEndX = Math.floor(screenX + spriteWidth / 2);
      const sprite = entry.sprite;
      for (let stripe = drawStartX; stripe < drawEndX; stripe++) {
        if (stripe < 0 || stripe >= fb.width) continue;
        if (transformY >= depthBuffer[stripe]) continue;
        const texX = Math.floor(((stripe - drawStartX) / Math.max(1, spriteWidth)) * sprite.width);
        for (let y = drawStartY; y <= drawEndY; y++) {
          const texY = Math.floor(((y - drawStartY) / Math.max(1, spriteHeight)) * sprite.height);
          const color = sprite.getPixel(texX, texY);
          if (color === sprite.transparent) continue;
          if (fb.setPixel(stripe, y, color)) drawn++;
        }
      }
    }
    return drawn;
  }
  moveWithCollision(position, dx, dy, radius = 0.2) {
    const result = { x: position.x, y: position.y, hitX: false, hitY: false };
    const nextX = position.x + dx;
    if (!this.isWall(nextX + Math.sign(dx) * radius, position.y)
      && !this.isWall(nextX + Math.sign(dx) * radius, position.y - radius)
      && !this.isWall(nextX + Math.sign(dx) * radius, position.y + radius)) {
      result.x = nextX;
    } else if (dx !== 0) result.hitX = true;
    const nextY = position.y + dy;
    if (!this.isWall(result.x, nextY + Math.sign(dy) * radius)
      && !this.isWall(result.x - radius, nextY + Math.sign(dy) * radius)
      && !this.isWall(result.x + radius, nextY + Math.sign(dy) * radius)) {
      result.y = nextY;
    } else if (dy !== 0) result.hitY = true;
    return result;
  }
  renderMinimap(fb, x, y, cellSize, camera = null, options = {}) {
    let drawn = 0;
    const wallColor = options.wallColor ?? 7;
    const floorColor = options.floorColor ?? 0;
    for (let mapY = 0; mapY < this.mapHeight; mapY++) {
      for (let mapX = 0; mapX < this.mapWidth; mapX++) {
        const tile = this.tileAt(mapX, mapY);
        const color = tile > 0 ? ((tile + wallColor) % 15) + 1 : floorColor;
        drawn += fb.fillRect(x + mapX * cellSize, y + mapY * cellSize, cellSize, cellSize, tile > 0 ? color : floorColor);
      }
    }
    if (camera) {
      const px = x + camera.x * cellSize;
      const py = y + camera.y * cellSize;
      drawn += fb.fillRect(Math.round(px) - 1, Math.round(py) - 1, 3, 3, 14);
      const fov = options.fov ?? Math.PI / 3;
      for (const offset of [-fov / 2, 0, fov / 2]) {
        const hit = this.castRay(camera.x, camera.y, camera.angle + offset);
        const ex = x + hit.hitX * cellSize;
        const ey = y + hit.hitY * cellSize;
        const steps = Math.max(1, Math.ceil(Math.hypot(ex - px, ey - py)));
        for (let i = 0; i <= steps; i++) {
          if (fb.setPixel(Math.round(px + ((ex - px) * i) / steps), Math.round(py + ((ey - py) * i) / steps), 12)) drawn++;
        }
      }
    }
    return drawn;
  }
}
export function createDemoMap() {
  return Raycaster.fromRows([
    "1111111111111111",
    "1000000000000001",
    "1000222003330001",
    "1000200003004001",
    "1000222003330001",
    "1000000000000001",
    "1000555006660001",
    "1000500006007001",
    "1000555006660001",
    "1000000000000001",
    "1000888009990001",
    "1000800009000001",
    "1000000000000001",
    "1111111111111111",
  ], { "0": 0, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9 });
}
