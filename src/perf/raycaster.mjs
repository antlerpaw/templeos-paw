// DDA raycaster, baseline vs optimized, rendering into a Uint32 framebuffer.
// Both renderers implement exactly the same math (same expressions, same
// rounding, same quantized shading) so their framebuffers are bit-identical
// for the same scene/camera; they differ only in how the work is organized:
// - baseline: per column / per pixel recomputation, object allocations,
//   divisions and shading math in the inner loop
// - optimized: typed arrays, precomputed cameraX / ray-direction / floor-row
//   LUTs, shaded+transposed texture LUTs, column rendering, loop unrolling

export const TEXTURE_SIZE = 64;
export const SHADE_LEVELS = 32;

export function packColor(r, g, b, a = 255) {
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

export function unpackColor(color) {
  return {
    r: color & 0xff,
    g: (color >> 8) & 0xff,
    b: (color >> 16) & 0xff,
    a: (color >> 24) & 0xff,
  };
}

export function shadeLevelForDistance(distance, side = 0) {
  let level = Math.floor((SHADE_LEVELS - 1) / (1 + distance * 0.16));
  if (side === 1) {
    level -= 6;
  }
  if (level < 0) {
    return 0;
  }
  if (level > SHADE_LEVELS - 1) {
    return SHADE_LEVELS - 1;
  }
  return level;
}

export function shadeColor(color, level) {
  const factor = level / (SHADE_LEVELS - 1);
  const r = Math.floor((color & 0xff) * factor);
  const g = Math.floor(((color >> 8) & 0xff) * factor);
  const b = Math.floor(((color >> 16) & 0xff) * factor);
  const a = (color >> 24) & 0xff;
  return packColor(r, g, b, a);
}

function makeTexture(painter) {
  const tex = new Uint32Array(TEXTURE_SIZE * TEXTURE_SIZE);
  for (let y = 0; y < TEXTURE_SIZE; y++) {
    for (let x = 0; x < TEXTURE_SIZE; x++) {
      tex[y * TEXTURE_SIZE + x] = painter(x, y);
    }
  }
  return tex;
}

export function createProceduralTextures() {
  const brick = makeTexture((x, y) => {
    const row = Math.floor(y / 8);
    const offset = row % 2 === 0 ? 0 : 16;
    const mortar = y % 8 === 0 || (x + offset) % 32 === 0;
    if (mortar) {
      return packColor(150, 140, 130);
    }
    const variation = ((x * 7 + y * 13) % 23) - 11;
    return packColor(165 + variation, 62 + Math.floor(variation / 2), 48);
  });
  const stone = makeTexture((x, y) => {
    const block = (Math.floor(x / 16) + Math.floor(y / 16) * 3) % 5;
    const edge = x % 16 === 0 || y % 16 === 0;
    if (edge) {
      return packColor(70, 72, 78);
    }
    const base = 118 + block * 9 + ((x * 5 + y * 11) % 17) - 8;
    return packColor(base, base + 2, base + 8);
  });
  const wood = makeTexture((x, y) => {
    const plank = Math.floor(x / 16);
    const grain = Math.floor(18 * Math.sin((x + plank * 9) * 0.55) + ((y * 3) % 7));
    if (x % 16 === 0) {
      return packColor(74, 48, 26);
    }
    return packColor(146 + grain, 96 + Math.floor(grain / 2), 52);
  });
  const checker = makeTexture((x, y) => {
    const cell = (Math.floor(x / 8) + Math.floor(y / 8)) % 2;
    if (cell === 0) {
      return packColor(232, 226, 214);
    }
    return packColor(38, 40, 52);
  });
  const door = makeTexture((x, y) => {
    const frame = x < 4 || x > 59 || y < 4 || y > 59;
    if (frame) {
      return packColor(52, 36, 22);
    }
    const panel = (x > 12 && x < 28 && y > 10 && y < 30) ||
      (x > 36 && x < 52 && y > 10 && y < 30) ||
      (x > 12 && x < 28 && y > 36 && y < 54) ||
      (x > 36 && x < 52 && y > 36 && y < 54);
    if (x > 54 && x < 59 && y > 30 && y < 35) {
      return packColor(220, 180, 60);
    }
    if (panel) {
      return packColor(96, 62, 34);
    }
    return packColor(122, 80, 44);
  });
  const moss = makeTexture((x, y) => {
    const noise = (x * 31 + y * 17 + ((x ^ y) * 7)) % 29;
    if (noise < 9) {
      return packColor(64, 128, 58);
    }
    if (noise < 15) {
      return packColor(88, 110, 66);
    }
    const base = 104 + noise;
    return packColor(base - 12, base, base - 20);
  });
  const metal = makeTexture((x, y) => {
    const rivet = (x % 16 === 3 || x % 16 === 12) && (y % 16 === 3 || y % 16 === 12);
    if (rivet) {
      return packColor(196, 204, 214);
    }
    if (x % 16 === 0 || y % 16 === 0) {
      return packColor(58, 64, 74);
    }
    const sheen = Math.floor(26 * Math.sin((x + y) * 0.09));
    return packColor(112 + sheen, 122 + sheen, 138 + sheen);
  });
  const marble = makeTexture((x, y) => {
    const vein = Math.abs(Math.sin((x * 0.32) + 2.4 * Math.sin(y * 0.11)));
    if (vein < 0.08) {
      return packColor(96, 104, 128);
    }
    const base = 206 + Math.floor(24 * Math.sin((x - y) * 0.05));
    return packColor(base, base - 4, base + 6);
  });
  const floorTex = makeTexture((x, y) => {
    const tile = (Math.floor(x / 16) + Math.floor(y / 16)) % 2;
    if (x % 16 === 0 || y % 16 === 0) {
      return packColor(44, 40, 38);
    }
    if (tile === 0) {
      return packColor(128, 104, 82);
    }
    return packColor(104, 84, 66);
  });
  const ceilTex = makeTexture((x, y) => {
    const beam = y % 16 < 3;
    if (beam) {
      return packColor(66, 50, 36);
    }
    const base = 150 + ((x * 3 + y * 7) % 13) - 6;
    return packColor(base, base - 12, base - 34);
  });
  const spriteTex = makeTexture((x, y) => {
    const dx = x - 32;
    const dy = y - 32;
    const dist2 = dx * dx + dy * dy;
    if (dist2 > 28 * 28) {
      return packColor(0, 0, 0, 0);
    }
    if (dist2 > 24 * 24) {
      return packColor(240, 190, 70);
    }
    const eye = (Math.abs(dx) === 9 || Math.abs(dx) === 10) && dy > -12 && dy < -4;
    if (eye) {
      return packColor(30, 26, 24);
    }
    if (dy > 8 && dy < 13 && Math.abs(dx) < 12) {
      return packColor(150, 70, 40);
    }
    return packColor(248, 214, 96);
  });
  const barrelTex = makeTexture((x, y) => {
    if (x < 10 || x > 53) {
      return packColor(0, 0, 0, 0);
    }
    if (y % 16 < 3) {
      return packColor(70, 74, 82);
    }
    const curve = Math.floor(30 * Math.cos((x - 32) * 0.045));
    return packColor(120 + curve, 76 + Math.floor(curve / 2), 44);
  });
  return [
    brick, stone, wood, checker, door, moss, metal, marble,
    floorTex, ceilTex, spriteTex, barrelTex,
  ];
}

export const TEXTURE_NAMES = [
  'brick', 'stone', 'wood', 'checker', 'door', 'moss', 'metal', 'marble',
  'floor', 'ceiling', 'sprite', 'barrel',
];

const DEFAULT_MAP = [
  '11111111111111111111',
  '10000000000000000001',
  '10022000033300044001',
  '10000000000000000001',
  '10000550000066000001',
  '10000000000000000001',
  '17770000888800000001',
  '10000000000000022001',
  '10003330000000000001',
  '10000000055550000001',
  '10044000000000077001',
  '10000000000000000001',
  '10000660000333000001',
  '10000000000000000001',
  '10022000088880044001',
  '10000000000000000001',
  '10000055550000000001',
  '10000000000006600001',
  '10000000000000000001',
  '11111111111111111111',
];

export function mapFromStrings(rows) {
  const height = rows.length;
  const width = rows[0].length;
  const map = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    if (rows[y].length !== width) {
      throw new Error(`map row ${y} has width ${rows[y].length}, expected ${width}`);
    }
    for (let x = 0; x < width; x++) {
      const ch = rows[y][x];
      map[y * width + x] = ch === '.' ? 0 : ch.charCodeAt(0) - 48;
    }
  }
  return { map, width, height };
}

export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateMaze(width, height, seed = 1234, density = 0.16) {
  const rand = mulberry32(seed);
  const map = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        map[y * width + x] = 1 + Math.floor(rand() * 4);
      } else if (rand() < density) {
        map[y * width + x] = 1 + Math.floor(rand() * 8);
      } else {
        map[y * width + x] = 0;
      }
    }
  }
  // Keep a spawn clearing so a camera at (2.5, 2.5) is never inside a wall.
  for (let y = 1; y < 5; y++) {
    for (let x = 1; x < 5; x++) {
      map[y * width + x] = 0;
    }
  }
  return { map, width, height };
}

export function createScene(options = {}) {
  const parsed = options.mapRows
    ? mapFromStrings(options.mapRows)
    : options.generated
      ? generateMaze(options.width || 24, options.height || 24, options.seed || 1234)
      : mapFromStrings(DEFAULT_MAP);
  return {
    map: parsed.map,
    mapWidth: parsed.width,
    mapHeight: parsed.height,
    textures: options.textures || createProceduralTextures(),
    floorTexture: options.floorTexture === undefined ? 8 : options.floorTexture,
    ceilTexture: options.ceilTexture === undefined ? 9 : options.ceilTexture,
    fogColor: options.fogColor === undefined ? packColor(24, 22, 30) : options.fogColor,
    sprites: options.sprites || [
      { x: 5.5, y: 5.5, texture: 10, scale: 0.8, vMove: 0 },
      { x: 10.5, y: 3.5, texture: 11, scale: 0.9, vMove: 0 },
      { x: 14.5, y: 10.5, texture: 10, scale: 0.7, vMove: 0 },
      { x: 3.5, y: 15.5, texture: 11, scale: 1.0, vMove: 0 },
      { x: 16.5, y: 16.5, texture: 10, scale: 0.85, vMove: 0 },
    ],
  };
}

export function cameraFromAngle(x, y, angle, fov = 0.66) {
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  return {
    x,
    y,
    dirX,
    dirY,
    planeX: -dirY * fov,
    planeY: dirX * fov,
  };
}

// Precomputed trig table for camera angles quantized to 1024 steps/turn.
export const TRIG_TABLE_SIZE = 1024;
export const SIN_TABLE = new Float64Array(TRIG_TABLE_SIZE);
export const COS_TABLE = new Float64Array(TRIG_TABLE_SIZE);
for (let i = 0; i < TRIG_TABLE_SIZE; i++) {
  const angle = (i / TRIG_TABLE_SIZE) * Math.PI * 2;
  SIN_TABLE[i] = Math.sin(angle);
  COS_TABLE[i] = Math.cos(angle);
}

export function cameraFromAngleLUT(x, y, angle, fov = 0.66) {
  const steps = Math.round((angle / (Math.PI * 2)) * TRIG_TABLE_SIZE);
  const idx = ((steps % TRIG_TABLE_SIZE) + TRIG_TABLE_SIZE) % TRIG_TABLE_SIZE;
  const dirX = COS_TABLE[idx];
  const dirY = SIN_TABLE[idx];
  return { x, y, dirX, dirY, planeX: -dirY * fov, planeY: dirX * fov };
}

export function isWall(scene, x, y) {
  if (x < 0 || y < 0 || x >= scene.mapWidth || y >= scene.mapHeight) {
    return true;
  }
  return scene.map[y * scene.mapWidth + x] > 0;
}

export function castRay(scene, camera, rayDirX, rayDirY) {
  let mapX = Math.floor(camera.x);
  let mapY = Math.floor(camera.y);
  const deltaDistX = rayDirX === 0 ? Infinity : Math.abs(1 / rayDirX);
  const deltaDistY = rayDirY === 0 ? Infinity : Math.abs(1 / rayDirY);
  let stepX;
  let stepY;
  let sideDistX;
  let sideDistY;
  if (rayDirX < 0) {
    stepX = -1;
    sideDistX = (camera.x - mapX) * deltaDistX;
  } else {
    stepX = 1;
    sideDistX = (mapX + 1 - camera.x) * deltaDistX;
  }
  if (rayDirY < 0) {
    stepY = -1;
    sideDistY = (camera.y - mapY) * deltaDistY;
  } else {
    stepY = 1;
    sideDistY = (mapY + 1 - camera.y) * deltaDistY;
  }
  let hit = 0;
  let side = 0;
  let steps = 0;
  while (hit === 0) {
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
    if (mapX < 0 || mapY < 0 || mapX >= scene.mapWidth || mapY >= scene.mapHeight) {
      hit = 1;
    } else if (scene.map[mapY * scene.mapWidth + mapX] > 0) {
      hit = scene.map[mapY * scene.mapWidth + mapX];
    }
    if (steps > 256) {
      hit = 1;
    }
  }
  const perpWallDist = side === 0
    ? sideDistX - deltaDistX
    : sideDistY - deltaDistY;
  return { hit, side, mapX, mapY, perpWallDist, steps };
}

function wallColumnGeometry(scene, camera, rayDirX, rayDirY, hitInfo, height) {
  const perpWallDist = Math.max(hitInfo.perpWallDist, 0.0001);
  const lineHeight = Math.max(1, Math.floor(height / perpWallDist));
  const drawStart = Math.max(0, Math.floor(-lineHeight / 2 + height / 2));
  const drawEnd = Math.min(height - 1, Math.floor(lineHeight / 2 + height / 2));
  let wallX = hitInfo.side === 0
    ? camera.y + perpWallDist * rayDirY
    : camera.x + perpWallDist * rayDirX;
  wallX -= Math.floor(wallX);
  let texX = Math.floor(wallX * TEXTURE_SIZE);
  if (hitInfo.side === 0 && rayDirX > 0) {
    texX = TEXTURE_SIZE - texX - 1;
  }
  if (hitInfo.side === 1 && rayDirY < 0) {
    texX = TEXTURE_SIZE - texX - 1;
  }
  return { perpWallDist, lineHeight, drawStart, drawEnd, texX };
}

function floorPixelBaseline(scene, camera, width, height, x, y) {
  const horizon = height / 2;
  const isFloor = y > horizon;
  const p = isFloor ? y - horizon : horizon - y;
  if (p === 0) {
    return scene.fogColor;
  }
  const rayDirX0 = camera.dirX - camera.planeX;
  const rayDirY0 = camera.dirY - camera.planeY;
  const rayDirX1 = camera.dirX + camera.planeX;
  const rayDirY1 = camera.dirY + camera.planeY;
  const posZ = 0.5 * height;
  const rowDistance = posZ / p;
  const floorStepX = rowDistance * (rayDirX1 - rayDirX0) / width;
  const floorStepY = rowDistance * (rayDirY1 - rayDirY0) / width;
  const floorXStart = camera.x + rowDistance * rayDirX0;
  const floorYStart = camera.y + rowDistance * rayDirY0;
  const floorX = floorXStart + x * floorStepX;
  const floorY = floorYStart + x * floorStepY;
  const tx = Math.floor(floorX * TEXTURE_SIZE) & (TEXTURE_SIZE - 1);
  const ty = Math.floor(floorY * TEXTURE_SIZE) & (TEXTURE_SIZE - 1);
  const texId = isFloor ? scene.floorTexture : scene.ceilTexture;
  const tex = scene.textures[texId];
  const level = shadeLevelForDistance(rowDistance, 0);
  return shadeColor(tex[ty * TEXTURE_SIZE + tx], level);
}

export function renderBaseline(scene, camera, width, height) {
  const framebuffer = new Uint32Array(width * height);
  const zbuffer = new Float64Array(width);
  let ddaSteps = 0;
  let wallPixels = 0;
  let floorPixels = 0;

  for (let x = 0; x < width; x++) {
    const cameraX = 2 * x / width - 1;
    const rayDirX = camera.dirX + camera.planeX * cameraX;
    const rayDirY = camera.dirY + camera.planeY * cameraX;
    const hitInfo = castRay(scene, camera, rayDirX, rayDirY);
    ddaSteps += hitInfo.steps;
    const column = wallColumnGeometry(scene, camera, rayDirX, rayDirY, hitInfo, height);
    zbuffer[x] = column.perpWallDist;
    const tex = scene.textures[(hitInfo.hit - 1) % scene.textures.length];
    const level = shadeLevelForDistance(column.perpWallDist, hitInfo.side);

    for (let y = 0; y < height; y++) {
      if (y >= column.drawStart && y <= column.drawEnd) {
        const step = TEXTURE_SIZE / column.lineHeight;
        const texPosStart = (column.drawStart - height / 2 + column.lineHeight / 2) * step;
        const texPos = texPosStart + (y - column.drawStart) * step;
        const texY = Math.floor(texPos) & (TEXTURE_SIZE - 1);
        const color = tex[texY * TEXTURE_SIZE + column.texX];
        framebuffer[y * width + x] = shadeColor(color, level);
        wallPixels++;
      } else {
        framebuffer[y * width + x] = floorPixelBaseline(scene, camera, width, height, x, y);
        floorPixels++;
      }
    }
  }

  const spritePixels = renderSpritesBaseline(scene, camera, width, height, framebuffer, zbuffer);
  return {
    framebuffer,
    zbuffer,
    width,
    height,
    stats: { ddaSteps, wallPixels, floorPixels, spritePixels, rays: width },
  };
}

function spriteGeometry(camera, sprite, width, height) {
  const relX = sprite.x - camera.x;
  const relY = sprite.y - camera.y;
  const invDet = 1.0 / (camera.planeX * camera.dirY - camera.dirX * camera.planeY);
  const transformX = invDet * (camera.dirY * relX - camera.dirX * relY);
  const transformY = invDet * (-camera.planeY * relX + camera.planeX * relY);
  const spriteScreenX = Math.floor((width / 2) * (1 + transformX / transformY));
  const vMoveScreen = Math.floor((sprite.vMove || 0) / transformY);
  const spriteHeight = Math.floor(Math.abs(height / transformY) * (sprite.scale || 1));
  const spriteWidth = Math.floor(Math.abs(height / transformY) * (sprite.scale || 1));
  const drawStartY = Math.max(0, Math.floor(-spriteHeight / 2 + height / 2 + vMoveScreen));
  const drawEndY = Math.min(height - 1, Math.floor(spriteHeight / 2 + height / 2 + vMoveScreen));
  const drawStartX = Math.max(0, Math.floor(-spriteWidth / 2 + spriteScreenX));
  const drawEndX = Math.min(width - 1, Math.floor(spriteWidth / 2 + spriteScreenX));
  return {
    transformX,
    transformY,
    spriteScreenX,
    vMoveScreen,
    spriteHeight,
    spriteWidth,
    drawStartX,
    drawEndX,
    drawStartY,
    drawEndY,
  };
}

function renderSpritesBaseline(scene, camera, width, height, framebuffer, zbuffer) {
  const ordered = scene.sprites
    .map((sprite) => ({
      sprite,
      dist: (camera.x - sprite.x) ** 2 + (camera.y - sprite.y) ** 2,
    }))
    .sort((a, b) => b.dist - a.dist);
  let drawn = 0;
  for (const entry of ordered) {
    const sprite = entry.sprite;
    const probe = spriteGeometry(camera, sprite, width, height);
    if (probe.transformY <= 0.1 || probe.spriteWidth <= 0 || probe.spriteHeight <= 0) {
      continue;
    }
    const tex = scene.textures[sprite.texture];
    const level = shadeLevelForDistance(probe.transformY, 0);
    for (let x = probe.drawStartX; x <= probe.drawEndX; x++) {
      for (let y = probe.drawStartY; y <= probe.drawEndY; y++) {
        const geo = spriteGeometry(camera, sprite, width, height);
        const texX = Math.floor(
          (x - (-geo.spriteWidth / 2 + geo.spriteScreenX)) * TEXTURE_SIZE / geo.spriteWidth,
        );
        if (texX < 0 || texX >= TEXTURE_SIZE) {
          continue;
        }
        if (geo.transformY >= zbuffer[x]) {
          continue;
        }
        const d = y * 256 - height * 128 + geo.spriteHeight * 128 - geo.vMoveScreen * 256;
        const texY = Math.floor(((d * TEXTURE_SIZE) / geo.spriteHeight) / 256);
        if (texY < 0 || texY >= TEXTURE_SIZE) {
          continue;
        }
        const color = tex[texY * TEXTURE_SIZE + texX];
        if ((color >> 24 & 0xff) === 0) {
          continue;
        }
        framebuffer[y * width + x] = shadeColor(color, level);
        drawn++;
      }
    }
  }
  return drawn;
}

export class RaycasterCache {
  constructor(scene) {
    this.scene = scene;
    const started = performance.now();
    this.shaded = [];
    this.shadedColumns = [];
    for (const tex of scene.textures) {
      const levels = [];
      const columnLevels = [];
      for (let level = 0; level < SHADE_LEVELS; level++) {
        const shadedTex = new Uint32Array(tex.length);
        const columns = new Uint32Array(tex.length);
        for (let y = 0; y < TEXTURE_SIZE; y++) {
          for (let x = 0; x < TEXTURE_SIZE; x++) {
            const color = shadeColor(tex[y * TEXTURE_SIZE + x], level);
            shadedTex[y * TEXTURE_SIZE + x] = color;
            columns[x * TEXTURE_SIZE + y] = color;
          }
        }
        levels.push(shadedTex);
        columnLevels.push(columns);
      }
      this.shaded.push(levels);
      this.shadedColumns.push(columnLevels);
    }
    this.width = 0;
    this.height = 0;
    this.cameraX = new Float64Array(0);
    this.rayDirX = new Float64Array(0);
    this.rayDirY = new Float64Array(0);
    this.rowStepX = new Float64Array(0);
    this.rowStepY = new Float64Array(0);
    this.rowStartX = new Float64Array(0);
    this.rowStartY = new Float64Array(0);
    this.rowLevel = new Int32Array(0);
    this.rowIsFloor = new Uint8Array(0);
    this.rowIsFog = new Uint8Array(0);
    this.spriteOrder = new Int32Array(Math.max(1, scene.sprites.length));
    this.spriteDist = new Float64Array(Math.max(1, scene.sprites.length));
    this.buildMs = performance.now() - started;
    this.framesRendered = 0;
  }

  ensureSize(width, height) {
    if (this.width === width && this.height === height) {
      return false;
    }
    this.width = width;
    this.height = height;
    this.cameraX = new Float64Array(width);
    for (let x = 0; x < width; x++) {
      this.cameraX[x] = 2 * x / width - 1;
    }
    this.rayDirX = new Float64Array(width);
    this.rayDirY = new Float64Array(width);
    this.rowStepX = new Float64Array(height);
    this.rowStepY = new Float64Array(height);
    this.rowStartX = new Float64Array(height);
    this.rowStartY = new Float64Array(height);
    this.rowLevel = new Int32Array(height);
    this.rowIsFloor = new Uint8Array(height);
    this.rowIsFog = new Uint8Array(height);
    return true;
  }

  memoryBytes() {
    let bytes = 0;
    for (const levels of this.shaded) {
      for (const tex of levels) {
        bytes += tex.byteLength;
      }
    }
    for (const levels of this.shadedColumns) {
      for (const tex of levels) {
        bytes += tex.byteLength;
      }
    }
    bytes += this.cameraX.byteLength + this.rayDirX.byteLength + this.rayDirY.byteLength;
    bytes += this.rowStepX.byteLength + this.rowStepY.byteLength;
    bytes += this.rowStartX.byteLength + this.rowStartY.byteLength;
    return bytes;
  }
}

export function renderOptimized(scene, camera, width, height, cache = null, target = null) {
  const lut = cache || new RaycasterCache(scene);
  lut.ensureSize(width, height);
  lut.framesRendered++;
  const framebuffer = target && target.framebuffer && target.framebuffer.length === width * height
    ? target.framebuffer
    : new Uint32Array(width * height);
  const zbuffer = target && target.zbuffer && target.zbuffer.length === width
    ? target.zbuffer
    : new Float64Array(width);
  let ddaSteps = 0;
  let wallPixels = 0;
  let floorPixels = 0;

  // Floor / ceiling rows first, row-major, using the per-row LUT.
  const horizon = height / 2;
  const rayDirX0 = camera.dirX - camera.planeX;
  const rayDirY0 = camera.dirY - camera.planeY;
  const rayDirX1 = camera.dirX + camera.planeX;
  const rayDirY1 = camera.dirY + camera.planeY;
  const posZ = 0.5 * height;
  for (let y = 0; y < height; y++) {
    const isFloor = y > horizon;
    const p = isFloor ? y - horizon : horizon - y;
    lut.rowIsFloor[y] = isFloor ? 1 : 0;
    if (p === 0) {
      lut.rowIsFog[y] = 1;
      continue;
    }
    lut.rowIsFog[y] = 0;
    const rowDistance = posZ / p;
    lut.rowStepX[y] = rowDistance * (rayDirX1 - rayDirX0) / width;
    lut.rowStepY[y] = rowDistance * (rayDirY1 - rayDirY0) / width;
    lut.rowStartX[y] = camera.x + rowDistance * rayDirX0;
    lut.rowStartY[y] = camera.y + rowDistance * rayDirY0;
    lut.rowLevel[y] = shadeLevelForDistance(rowDistance, 0);
  }
  const floorLevels = lut.shaded[scene.floorTexture];
  const ceilLevels = lut.shaded[scene.ceilTexture];
  for (let y = 0; y < height; y++) {
    const rowBase = y * width;
    if (lut.rowIsFog[y]) {
      framebuffer.fill(scene.fogColor, rowBase, rowBase + width);
      floorPixels += width;
      continue;
    }
    const tex = lut.rowIsFloor[y] ? floorLevels[lut.rowLevel[y]] : ceilLevels[lut.rowLevel[y]];
    const stepX = lut.rowStepX[y];
    const stepY = lut.rowStepY[y];
    const startX = lut.rowStartX[y];
    const startY = lut.rowStartY[y];
    let x = 0;
    const unrolledEnd = width - (width % 4);
    for (; x < unrolledEnd; x += 4) {
      let fx = startX + x * stepX;
      let fy = startY + x * stepY;
      framebuffer[rowBase + x] =
        tex[(Math.floor(fy * TEXTURE_SIZE) & 63) * TEXTURE_SIZE +
          (Math.floor(fx * TEXTURE_SIZE) & 63)];
      fx = startX + (x + 1) * stepX;
      fy = startY + (x + 1) * stepY;
      framebuffer[rowBase + x + 1] =
        tex[(Math.floor(fy * TEXTURE_SIZE) & 63) * TEXTURE_SIZE +
          (Math.floor(fx * TEXTURE_SIZE) & 63)];
      fx = startX + (x + 2) * stepX;
      fy = startY + (x + 2) * stepY;
      framebuffer[rowBase + x + 2] =
        tex[(Math.floor(fy * TEXTURE_SIZE) & 63) * TEXTURE_SIZE +
          (Math.floor(fx * TEXTURE_SIZE) & 63)];
      fx = startX + (x + 3) * stepX;
      fy = startY + (x + 3) * stepY;
      framebuffer[rowBase + x + 3] =
        tex[(Math.floor(fy * TEXTURE_SIZE) & 63) * TEXTURE_SIZE +
          (Math.floor(fx * TEXTURE_SIZE) & 63)];
    }
    for (; x < width; x++) {
      const fx = startX + x * stepX;
      const fy = startY + x * stepY;
      framebuffer[rowBase + x] =
        tex[(Math.floor(fy * TEXTURE_SIZE) & 63) * TEXTURE_SIZE +
          (Math.floor(fx * TEXTURE_SIZE) & 63)];
    }
    floorPixels += width;
  }

  // Wall columns: ray directions from LUT, DDA inline over typed arrays,
  // texture column read from the transposed shaded LUT.
  const map = scene.map;
  const mapWidth = scene.mapWidth;
  const mapHeight = scene.mapHeight;
  for (let x = 0; x < width; x++) {
    const cameraX = lut.cameraX[x];
    const rayDirX = camera.dirX + camera.planeX * cameraX;
    const rayDirY = camera.dirY + camera.planeY * cameraX;
    lut.rayDirX[x] = rayDirX;
    lut.rayDirY[x] = rayDirY;
    let mapX = Math.floor(camera.x);
    let mapY = Math.floor(camera.y);
    const deltaDistX = rayDirX === 0 ? Infinity : Math.abs(1 / rayDirX);
    const deltaDistY = rayDirY === 0 ? Infinity : Math.abs(1 / rayDirY);
    let stepX;
    let stepY;
    let sideDistX;
    let sideDistY;
    if (rayDirX < 0) {
      stepX = -1;
      sideDistX = (camera.x - mapX) * deltaDistX;
    } else {
      stepX = 1;
      sideDistX = (mapX + 1 - camera.x) * deltaDistX;
    }
    if (rayDirY < 0) {
      stepY = -1;
      sideDistY = (camera.y - mapY) * deltaDistY;
    } else {
      stepY = 1;
      sideDistY = (mapY + 1 - camera.y) * deltaDistY;
    }
    let hit = 0;
    let side = 0;
    let steps = 0;
    while (hit === 0) {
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
      if (mapX < 0 || mapY < 0 || mapX >= mapWidth || mapY >= mapHeight) {
        hit = 1;
      } else if (map[mapY * mapWidth + mapX] > 0) {
        hit = map[mapY * mapWidth + mapX];
      }
      if (steps > 256) {
        hit = 1;
      }
    }
    ddaSteps += steps;
    const perpRaw = side === 0 ? sideDistX - deltaDistX : sideDistY - deltaDistY;
    const perpWallDist = Math.max(perpRaw, 0.0001);
    zbuffer[x] = perpWallDist;
    const lineHeight = Math.max(1, Math.floor(height / perpWallDist));
    const drawStart = Math.max(0, Math.floor(-lineHeight / 2 + height / 2));
    const drawEnd = Math.min(height - 1, Math.floor(lineHeight / 2 + height / 2));
    let wallX = side === 0
      ? camera.y + perpWallDist * rayDirY
      : camera.x + perpWallDist * rayDirX;
    wallX -= Math.floor(wallX);
    let texX = Math.floor(wallX * TEXTURE_SIZE);
    if (side === 0 && rayDirX > 0) {
      texX = TEXTURE_SIZE - texX - 1;
    }
    if (side === 1 && rayDirY < 0) {
      texX = TEXTURE_SIZE - texX - 1;
    }
    const level = shadeLevelForDistance(perpWallDist, side);
    const texId = (hit - 1) % scene.textures.length;
    const column = lut.shadedColumns[texId][level];
    const columnBase = texX * TEXTURE_SIZE;
    const step = TEXTURE_SIZE / lineHeight;
    const texPosStart = (drawStart - height / 2 + lineHeight / 2) * step;
    let y = drawStart;
    const unrolledEnd = drawStart + ((drawEnd - drawStart + 1) & ~3);
    for (; y < unrolledEnd; y += 4) {
      let texY = Math.floor(texPosStart + (y - drawStart) * step) & 63;
      framebuffer[y * width + x] = column[columnBase + texY];
      texY = Math.floor(texPosStart + (y + 1 - drawStart) * step) & 63;
      framebuffer[(y + 1) * width + x] = column[columnBase + texY];
      texY = Math.floor(texPosStart + (y + 2 - drawStart) * step) & 63;
      framebuffer[(y + 2) * width + x] = column[columnBase + texY];
      texY = Math.floor(texPosStart + (y + 3 - drawStart) * step) & 63;
      framebuffer[(y + 3) * width + x] = column[columnBase + texY];
    }
    for (; y <= drawEnd; y++) {
      const texY = Math.floor(texPosStart + (y - drawStart) * step) & 63;
      framebuffer[y * width + x] = column[columnBase + texY];
    }
    wallPixels += drawEnd - drawStart + 1;
  }

  const spritePixels = renderSpritesOptimized(scene, camera, width, height, framebuffer, zbuffer, lut);
  return {
    framebuffer,
    zbuffer,
    width,
    height,
    stats: { ddaSteps, wallPixels, floorPixels, spritePixels, rays: width },
    cache: lut,
  };
}

function renderSpritesOptimized(scene, camera, width, height, framebuffer, zbuffer, lut) {
  const count = scene.sprites.length;
  if (lut.spriteOrder.length < count) {
    lut.spriteOrder = new Int32Array(count);
    lut.spriteDist = new Float64Array(count);
  }
  for (let i = 0; i < count; i++) {
    const sprite = scene.sprites[i];
    lut.spriteOrder[i] = i;
    lut.spriteDist[i] = (camera.x - sprite.x) ** 2 + (camera.y - sprite.y) ** 2;
  }
  // Insertion sort, far to near, stable for equal distances.
  for (let i = 1; i < count; i++) {
    const idx = lut.spriteOrder[i];
    const dist = lut.spriteDist[idx];
    let j = i - 1;
    while (j >= 0 && lut.spriteDist[lut.spriteOrder[j]] < dist) {
      lut.spriteOrder[j + 1] = lut.spriteOrder[j];
      j--;
    }
    lut.spriteOrder[j + 1] = idx;
  }
  let drawn = 0;
  for (let order = 0; order < count; order++) {
    const sprite = scene.sprites[lut.spriteOrder[order]];
    const geo = spriteGeometry(camera, sprite, width, height);
    if (geo.transformY <= 0.1 || geo.spriteWidth <= 0 || geo.spriteHeight <= 0) {
      continue;
    }
    const level = shadeLevelForDistance(geo.transformY, 0);
    const tex = lut.shaded[sprite.texture][level];
    for (let x = geo.drawStartX; x <= geo.drawEndX; x++) {
      if (geo.transformY >= zbuffer[x]) {
        continue;
      }
      const texX = Math.floor(
        (x - (-geo.spriteWidth / 2 + geo.spriteScreenX)) * TEXTURE_SIZE / geo.spriteWidth,
      );
      if (texX < 0 || texX >= TEXTURE_SIZE) {
        continue;
      }
      for (let y = geo.drawStartY; y <= geo.drawEndY; y++) {
        const d = y * 256 - height * 128 + geo.spriteHeight * 128 - geo.vMoveScreen * 256;
        const texY = Math.floor(((d * TEXTURE_SIZE) / geo.spriteHeight) / 256);
        if (texY < 0 || texY >= TEXTURE_SIZE) {
          continue;
        }
        const color = tex[texY * TEXTURE_SIZE + texX];
        if ((color >> 24 & 0xff) === 0) {
          continue;
        }
        framebuffer[y * width + x] = color;
        drawn++;
      }
    }
  }
  return drawn;
}

export function hashFramebuffer(framebuffer) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < framebuffer.length; i++) {
    hash ^= framebuffer[i] & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (framebuffer[i] >> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (framebuffer[i] >> 16) & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (framebuffer[i] >> 24) & 0xff;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function diffFramebuffers(a, b) {
  if (a.length !== b.length) {
    return { identical: false, differentPixels: Infinity, firstDifference: -1 };
  }
  let different = 0;
  let first = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      different++;
      if (first < 0) {
        first = i;
      }
    }
  }
  return { identical: different === 0, differentPixels: different, firstDifference: first };
}

export function framebufferStats(framebuffer) {
  const colors = new Set();
  let transparent = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < framebuffer.length; i++) {
    const color = framebuffer[i];
    colors.add(color);
    if ((color >> 24 & 0xff) === 0) {
      transparent++;
    }
    sumR += color & 0xff;
    sumG += (color >> 8) & 0xff;
    sumB += (color >> 16) & 0xff;
  }
  const n = framebuffer.length || 1;
  return {
    pixels: framebuffer.length,
    uniqueColors: colors.size,
    transparent,
    average: {
      r: sumR / n,
      g: sumG / n,
      b: sumB / n,
    },
    hash: hashFramebuffer(framebuffer),
  };
}

export function framebufferToPPM(framebuffer, width, height) {
  const header = new TextEncoder().encode(`P6\n${width} ${height}\n255\n`);
  const body = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const color = framebuffer[i];
    body[i * 3] = color & 0xff;
    body[i * 3 + 1] = (color >> 8) & 0xff;
    body[i * 3 + 2] = (color >> 16) & 0xff;
  }
  const out = new Uint8Array(header.length + body.length);
  out.set(header, 0);
  out.set(body, header.length);
  return out;
}

export function renderSequence(scene, cameras, width, height, optimized = true) {
  const cache = optimized ? new RaycasterCache(scene) : null;
  const frames = [];
  let totalMs = 0;
  let target = null;
  for (const camera of cameras) {
    const started = performance.now();
    const frame = optimized
      ? renderOptimized(scene, camera, width, height, cache, target)
      : renderBaseline(scene, camera, width, height);
    const elapsed = performance.now() - started;
    totalMs += elapsed;
    target = { framebuffer: frame.framebuffer, zbuffer: frame.zbuffer };
    frames.push({
      ms: elapsed,
      hash: hashFramebuffer(frame.framebuffer),
      stats: frame.stats,
    });
  }
  return {
    frames,
    totalMs,
    meanMs: cameras.length ? totalMs / cameras.length : 0,
    fps: totalMs > 0 ? (cameras.length / totalMs) * 1000 : Infinity,
    cacheBuildMs: cache ? cache.buildMs : 0,
  };
}

export function orbitCameras(centerX, centerY, radius, count, startAngle = 0) {
  const cameras = [];
  for (let i = 0; i < count; i++) {
    const angle = startAngle + (i / count) * Math.PI * 2;
    cameras.push(cameraFromAngle(
      centerX + Math.cos(angle) * radius,
      centerY + Math.sin(angle) * radius,
      angle + Math.PI / 2,
    ));
  }
  return cameras;
}
