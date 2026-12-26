import { Grid, TILE, rectCenter, rectsOverlap, key, manhattan } from "./grid.mjs";

export class BspNode {
  constructor(x, y, w, h, depth = 0) {
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
    this.depth = depth;
    this.left = null;
    this.right = null;
    this.room = null;
    this.corridorPoint = null;
  }
  get isLeaf() {
    return this.left === null && this.right === null;
  }
  center() {
    return { x: Math.floor(this.x + this.w / 2), y: Math.floor(this.y + this.h / 2) };
  }
  leaves() {
    if (this.isLeaf) return [this];
    return [...this.left.leaves(), ...this.right.leaves()];
  }
  split(rng, minSize) {
    if (!this.isLeaf) return false;
    const canSplitH = this.h >= minSize * 2 + 1;
    const canSplitV = this.w >= minSize * 2 + 1;
    if (!canSplitH && !canSplitV) return false;
    let horizontal;
    if (canSplitH && canSplitV) {
      const ratio = this.w / this.h;
      if (ratio > 1.25) horizontal = false;
      else if (ratio < 0.8) horizontal = true;
      else horizontal = rng.bool();
    } else {
      horizontal = canSplitH;
    }
    if (horizontal) {
      const cut = rng.int(minSize, this.h - minSize - 1);
      this.left = new BspNode(this.x, this.y, this.w, cut, this.depth + 1);
      this.right = new BspNode(this.x, this.y + cut, this.w, this.h - cut, this.depth + 1);
    } else {
      const cut = rng.int(minSize, this.w - minSize - 1);
      this.left = new BspNode(this.x, this.y, cut, this.h, this.depth + 1);
      this.right = new BspNode(this.x + cut, this.y, this.w - cut, this.h, this.depth + 1);
    }
    return true;
  }
}
export function buildBspTree(rng, width, height, options = {}) {
  const maxDepth = options.maxDepth ?? 5;
  const minSize = options.minLeafSize ?? 7;
  const root = new BspNode(1, 1, width - 2, height - 2);
  const queue = [root];
  while (queue.length > 0) {
    const node = queue.shift();
    if (node.depth >= maxDepth) continue;
    const area = node.w * node.h;
    const chance = options.splitChance ?? 0.92;
    if (area < minSize * minSize * 2 && !rng.bool(chance)) continue;
    if (node.split(rng, minSize)) {
      queue.push(node.left, node.right);
    }
  }
  return root;
}
function carveRoomInLeaf(rng, grid, leaf, options) {
  const minRoom = options.minRoomSize ?? 3;
  const maxW = Math.max(minRoom, leaf.w - 2);
  const maxH = Math.max(minRoom, leaf.h - 2);
  const w = rng.int(minRoom, maxW);
  const h = rng.int(minRoom, maxH);
  const x = leaf.x + rng.int(1, Math.max(1, leaf.w - w - 1));
  const y = leaf.y + rng.int(1, Math.max(1, leaf.h - h - 1));
  const room = { x, y, w, h, id: -1, kind: "room", center: null };
  room.center = rectCenter(room);
  const shape = rng.weighted([
    ["rect", 70], ["ellipse", 12], ["cross", 10], ["lshape", 8],
  ]);
  room.shape = shape;
  if (shape === "rect") {
    grid.carveRoom(room);
  } else if (shape === "ellipse") {
    const cx = room.center.x;
    const cy = room.center.y;
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        const nx = (xx - cx) / (w / 2);
        const ny = (yy - cy) / (h / 2);
        if (nx * nx + ny * ny <= 1.05) grid.set(xx, yy, TILE.FLOOR);
      }
    }
    grid.set(cx, cy, TILE.FLOOR);
  } else if (shape === "cross") {
    grid.fillRect({ x: room.center.x, y, w: 1, h }, TILE.FLOOR);
    grid.fillRect({ x, y: room.center.y, w, h: 1 }, TILE.FLOOR);
    grid.fillRect(
      { x: Math.max(x, room.center.x - 1), y: Math.max(y, room.center.y - 1), w: 3, h: 3 },
      TILE.FLOOR,
    );
  } else {
    grid.fillRect({ x, y, w, h: Math.ceil(h / 2) }, TILE.FLOOR);
    grid.fillRect({ x, y, w: Math.ceil(w / 2), h }, TILE.FLOOR);
  }
  leaf.room = room;
  leaf.corridorPoint = room.center;
  return room;
}
function connectBspChildren(rng, grid, node) {
  if (node.isLeaf) return node.corridorPoint;
  const leftPoint = connectBspChildren(rng, grid, node.left);
  const rightPoint = connectBspChildren(rng, grid, node.right);
  if (leftPoint && rightPoint) {
    grid.carveLCorridor(leftPoint, rightPoint, rng.bool());
    if (rng.chance(18)) {
      const mid = {
        x: Math.floor((leftPoint.x + rightPoint.x) / 2),
        y: Math.floor((leftPoint.y + rightPoint.y) / 2),
      };
      grid.carveLCorridor(leftPoint, mid, rng.bool());
      grid.carveLCorridor(mid, rightPoint, rng.bool());
    }
  }
  node.corridorPoint = rng.bool() ? leftPoint : rightPoint;
  return node.corridorPoint;
}
export function placeDoors(rng, grid, rooms) {
  const doors = [];
  for (let y = 1; y < grid.height - 1; y++) {
    for (let x = 1; x < grid.width - 1; x++) {
      if (grid.get(x, y) !== TILE.FLOOR) continue;
      const inRoom = rooms.some(
        (room) => x > room.x && x < room.x + room.w - 1 && y > room.y && y < room.y + room.h - 1,
      );
      if (inRoom) continue;
      const north = grid.get(x, y - 1) === TILE.WALL;
      const south = grid.get(x, y + 1) === TILE.WALL;
      const west = grid.get(x - 1, y) === TILE.WALL;
      const east = grid.get(x + 1, y) === TILE.WALL;
      const verticalPassage = north && south && !west && !east;
      const horizontalPassage = west && east && !north && !south;
      if ((verticalPassage || horizontalPassage) && rng.chance(55)) {
        const secret = rng.chance(6);
        grid.set(x, y, secret ? TILE.SECRET_DOOR : TILE.DOOR_CLOSED);
        doors.push({ x, y, secret, locked: !secret && rng.chance(10) });
      }
    }
  }
  return doors;
}
export function decorateDungeon(rng, grid, rooms, depth = 1) {
  const features = { water: 0, rubble: 0, traps: 0, grass: 0 };
  for (const room of rooms) {
    const roll = rng.next();
    if (roll < 0.12 && room.w >= 5 && room.h >= 5) {
      const pond = {
        x: room.x + rng.int(1, Math.max(1, room.w - 4)),
        y: room.y + rng.int(1, Math.max(1, room.h - 4)),
        w: rng.int(2, 3),
        h: rng.int(2, 3),
      };
      for (let y = pond.y; y < pond.y + pond.h; y++) {
        for (let x = pond.x; x < pond.x + pond.w; x++) {
          if (grid.get(x, y) === TILE.FLOOR) {
            grid.set(x, y, rng.chance(12 + depth) ? TILE.LAVA : TILE.WATER);
            features.water++;
          }
        }
      }
    } else if (roll < 0.3) {
      const count = rng.int(1, Math.max(1, Math.floor(room.w * room.h / 12)));
      for (let i = 0; i < count; i++) {
        const x = rng.int(room.x, room.x + room.w - 1);
        const y = rng.int(room.y, room.y + room.h - 1);
        if (grid.get(x, y) === TILE.FLOOR && !(x === room.center.x && y === room.center.y)) {
          grid.set(x, y, rng.chance(50) ? TILE.RUBBLE : TILE.GRASS);
          features.rubble++;
        }
      }
    }
  }
  const trapCount = Math.floor(grid.countWalkable() / 220) + rng.int(0, 2 + depth);
  let placed = 0;
  let guard = 0;
  while (placed < trapCount && guard++ < 500) {
    const point = grid.randomWalkable(rng);
    if (point && grid.get(point.x, point.y) === TILE.FLOOR) {
      grid.set(point.x, point.y, TILE.TRAP);
      placed++;
      features.traps++;
    }
  }
  return features;
}
function pickStartAndExit(grid, rooms) {
  if (rooms.length === 0) {
    const point = grid.randomWalkable({ pick: (arr) => arr[0] });
    return { start: point, exit: point };
  }
  const startRoom = rooms[0];
  let exitRoom = rooms[rooms.length - 1];
  let best = -1;
  for (const room of rooms) {
    const dist = manhattan(startRoom.center, room.center);
    if (dist > best) {
      best = dist;
      exitRoom = room;
    }
  }
  return { start: { ...startRoom.center }, exit: { ...exitRoom.center }, startRoom, exitRoom };
}
export function generateBspDungeon(rng, options = {}) {
  const width = options.width ?? 60;
  const height = options.height ?? 40;
  const depth = options.depth ?? 1;
  const grid = new Grid(width, height, TILE.WALL);
  const root = buildBspTree(rng, width, height, options);
  const rooms = [];
  for (const leaf of root.leaves()) {
    const room = carveRoomInLeaf(rng, grid, leaf, options);
    room.id = rooms.length;
    rooms.push(room);
  }
  connectBspChildren(rng, grid, root);
  if (rooms.length > 2 && rng.chance(70)) {
    const extra = rng.int(1, Math.max(1, Math.floor(rooms.length / 4)));
    for (let i = 0; i < extra; i++) {
      const a = rng.pick(rooms);
      const b = rng.pick(rooms);
      if (a !== b) grid.carveLCorridor(a.center, b.center, rng.bool());
    }
  }
  const { start, exit } = pickStartAndExit(grid, rooms);
  grid.set(start.x, start.y, TILE.STAIRS_UP);
  grid.set(exit.x, exit.y, TILE.STAIRS_DOWN);
  const doors = options.doors === false ? [] : placeDoors(rng, grid, rooms);
  grid.set(start.x, start.y, TILE.STAIRS_UP);
  grid.set(exit.x, exit.y, TILE.STAIRS_DOWN);
  const features = options.decorate === false
    ? { water: 0, rubble: 0, traps: 0, grass: 0 }
    : decorateDungeon(rng, grid, rooms, depth);
  grid.set(start.x, start.y, TILE.STAIRS_UP);
  grid.set(exit.x, exit.y, TILE.STAIRS_DOWN);
  assignRoomKinds(rng, rooms, depth);
  return { grid, rooms, doors, start, exit, depth, kind: "bsp", features };
}
export function assignRoomKinds(rng, rooms, depth = 1) {
  const kinds = [
    ["normal", 55], ["treasure", 8], ["shrine", 6], ["library", 6],
    ["armory", 7], ["nest", 8], ["crypt", 5], ["shop", 5],
  ];
  rooms.forEach((room, index) => {
    if (index === 0) room.kind = "entrance";
    else room.kind = rng.weighted(kinds);
    room.depth = depth;
    room.visited = false;
    room.cleared = false;
  });
  return rooms;
}
export function generateCellularDungeon(rng, options = {}) {
  const width = options.width ?? 60;
  const height = options.height ?? 40;
  const depth = options.depth ?? 1;
  const fillChance = options.fillChance ?? 0.45;
  const iterations = options.iterations ?? 5;
  let grid = new Grid(width, height, TILE.WALL);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      grid.set(x, y, rng.bool(fillChance) ? TILE.WALL : TILE.FLOOR);
    }
  }
  for (let step = 0; step < iterations; step++) {
    const next = grid.clone();
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const walls = grid.wallNeighbors(x, y, true);
        if (grid.get(x, y) === TILE.WALL) {
          next.set(x, y, walls >= 4 ? TILE.WALL : TILE.FLOOR);
        } else {
          next.set(x, y, walls >= 5 ? TILE.WALL : TILE.FLOOR);
        }
      }
    }
    grid = next;
  }
  const regions = grid.regions();
  const kept = new Set();
  const minRegion = options.minRegionSize ?? 18;
  for (const region of regions) {
    if (region.size >= minRegion || region === regions[0]) {
      for (const id of region) kept.add(id);
    }
  }
  const centers = [];
  for (const region of regions) {
    if (region.size < minRegion && region !== regions[0]) continue;
    let sx = 0;
    let sy = 0;
    for (const id of region) {
      const [x, y] = id.split(",").map(Number);
      sx += x;
      sy += y;
    }
    centers.push({
      x: Math.round(sx / region.size),
      y: Math.round(sy / region.size),
      size: region.size,
    });
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (grid.isWalkable(x, y) && !kept.has(key(x, y))) grid.set(x, y, TILE.WALL);
    }
  }
  for (let i = 1; i < centers.length; i++) {
    grid.carveLCorridor(centers[i - 1], centers[i], rng.bool());
  }
  if (centers.length > 2) {
    grid.carveLCorridor(centers[0], centers[centers.length - 1], rng.bool());
  }
  const rooms = centers.map((center, index) => ({
    id: index,
    x: Math.max(1, center.x - 3),
    y: Math.max(1, center.y - 3),
    w: 7,
    h: 7,
    center: { x: center.x, y: center.y },
    shape: "cave",
    kind: "cave",
  }));
  for (const room of rooms) {
    if (!grid.isWalkable(room.center.x, room.center.y)) {
      const nearby = grid.randomWalkable(rng);
      if (nearby) room.center = nearby;
    }
  }
  const { start, exit } = pickStartAndExit(grid, rooms);
  grid.set(start.x, start.y, TILE.STAIRS_UP);
  grid.set(exit.x, exit.y, TILE.STAIRS_DOWN);
  assignRoomKinds(rng, rooms, depth);
  return { grid, rooms, doors: [], start, exit, depth, kind: "cellular", features: {} };
}
export function generateRoomsDungeon(rng, options = {}) {
  const width = options.width ?? 60;
  const height = options.height ?? 40;
  const depth = options.depth ?? 1;
  const grid = new Grid(width, height, TILE.WALL);
  const rooms = [];
  const attempts = options.attempts ?? 120;
  const target = options.roomCount ?? 14;
  for (let i = 0; i < attempts && rooms.length < target; i++) {
    const w = rng.int(options.minRoomSize ?? 4, options.maxRoomSize ?? 10);
    const h = rng.int(options.minRoomSize ?? 4, options.maxRoomSize ?? 8);
    const room = {
      x: rng.int(1, Math.max(1, width - w - 2)),
      y: rng.int(1, Math.max(1, height - h - 2)),
      w,
      h,
      id: rooms.length,
      kind: "room",
      shape: "rect",
      center: null,
    };
    room.center = rectCenter(room);
    if (rooms.some((other) => rectsOverlap(room, other, 1))) continue;
    grid.carveRoom(room);
    rooms.push(room);
  }
  const edges = [];
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      edges.push({ i, j, dist: manhattan(rooms[i].center, rooms[j].center) });
    }
  }
  edges.sort((a, b) => a.dist - b.dist);
  const parent = rooms.map((_, index) => index);
  const find = (value) => (parent[value] === value ? value : (parent[value] = find(parent[value])));
  let connected = 0;
  for (const edge of edges) {
    const ri = find(edge.i);
    const rj = find(edge.j);
    const isLoop = ri === rj;
    if (isLoop && !rng.chance(options.loopChance ?? 12)) continue;
    grid.carveLCorridor(rooms[edge.i].center, rooms[edge.j].center, rng.bool());
    if (!isLoop) {
      parent[ri] = rj;
      connected++;
      if (connected >= rooms.length - 1 && !rng.chance(50)) break;
    }
  }
  const { start, exit } = pickStartAndExit(grid, rooms);
  grid.set(start.x, start.y, TILE.STAIRS_UP);
  grid.set(exit.x, exit.y, TILE.STAIRS_DOWN);
  const doors = options.doors === false ? [] : placeDoors(rng, grid, rooms);
  grid.set(start.x, start.y, TILE.STAIRS_UP);
  grid.set(exit.x, exit.y, TILE.STAIRS_DOWN);
  const features = options.decorate === false ? {} : decorateDungeon(rng, grid, rooms, depth);
  grid.set(start.x, start.y, TILE.STAIRS_UP);
  grid.set(exit.x, exit.y, TILE.STAIRS_DOWN);
  assignRoomKinds(rng, rooms, depth);
  return { grid, rooms, doors, start, exit, depth, kind: "rooms", features };
}
export function generateDungeon(rng, options = {}) {
  const kind = options.kind ?? rng.weighted([["bsp", 55], ["rooms", 25], ["cellular", 20]]);
  if (kind === "cellular") return generateCellularDungeon(rng, options);
  if (kind === "rooms") return generateRoomsDungeon(rng, options);
  return generateBspDungeon(rng, options);
}
export function dungeonStats(dungeon) {
  const { grid, rooms, start, exit } = dungeon;
  const reachable = grid.floodFill(start, { throughDoors: true, throughSecret: true });
  return {
    width: grid.width,
    height: grid.height,
    rooms: rooms.length,
    walkable: grid.countWalkable(),
    walls: grid.countTile(TILE.WALL),
    doors: grid.countTile(TILE.DOOR_CLOSED) + grid.countTile(TILE.DOOR_OPEN),
    reachable: reachable.size,
    exitReachable: reachable.has(key(exit.x, exit.y)),
    density: grid.countWalkable() / (grid.width * grid.height),
  };
}
export function roomAt(rooms, x, y) {
  return rooms.find(
    (room) => x >= room.x && x < room.x + room.w && y >= room.y && y < room.y + room.h,
  ) ?? null;
}
export function freePointsInRoom(grid, room, occupied = new Set()) {
  const points = [];
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      if (grid.isWalkable(x, y) && !occupied.has(key(x, y))) points.push({ x, y });
    }
  }
  return points;
}
