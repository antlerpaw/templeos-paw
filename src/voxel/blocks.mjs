export const BLOCK = Object.freeze({
  AIR: 0,
  STONE: 1,
  GRASS: 2,
  DIRT: 3,
  COBBLESTONE: 4,
  PLANKS: 5,
  LOG: 6,
  LEAVES: 7,
  SAND: 8,
  GRAVEL: 9,
  WATER: 10,
  LAVA: 11,
  GLASS: 12,
  BEDROCK: 13,
  COAL_ORE: 14,
  IRON_ORE: 15,
  GOLD_ORE: 16,
  DIAMOND_ORE: 17,
  REDSTONE_ORE: 18,
  LAPIS_ORE: 19,
  EMERALD_ORE: 20,
  SNOW: 21,
  ICE: 22,
  CLAY: 23,
  SANDSTONE: 24,
  BRICK: 25,
  STONE_BRICK: 26,
  TORCH: 27,
  GLOWSTONE: 28,
  OBSIDIAN: 29,
  TNT: 30,
  BOOKSHELF: 31,
  PUMPKIN: 32,
  CACTUS: 33,
  FLOWER: 34,
  TALL_GRASS: 35,
  PINE_LOG: 36,
  PINE_LEAVES: 37,
  MOSSY_COBBLE: 38,
  NETHERRACK: 39,
  SOUL_SAND: 40,
  QUARTZ: 41,
  PRISMARINE: 42,
  SLIME: 43,
  HAY: 44,
  WOOL_WHITE: 45,
  WOOL_RED: 46,
  WOOL_BLUE: 47,
  WOOL_YELLOW: 48,
  WOOL_GREEN: 49,
  ANDESITE: 50,
  DIORITE: 51,
  GRANITE: 52,
  DEEPSLATE: 53,
  TUFF: 54,
  CALCITE: 55,
  BASALT: 56,
  BLACKSTONE: 57,
  COPPER_ORE: 58,
  AMETHYST: 59,
  MUD: 60,
  MANGROVE_LOG: 61,
  BAMBOO: 62,
  SCAFFOLD: 63,
});
export const FACE = Object.freeze({
  PX: 0,
  NX: 1,
  PY: 2,
  NY: 3,
  PZ: 4,
  NZ: 5,
});
export const FACE_DIRS = Object.freeze([
  Object.freeze({ x: 1, y: 0, z: 0, name: "px" }),
  Object.freeze({ x: -1, y: 0, z: 0, name: "nx" }),
  Object.freeze({ x: 0, y: 1, z: 0, name: "py" }),
  Object.freeze({ x: 0, y: -1, z: 0, name: "ny" }),
  Object.freeze({ x: 0, y: 0, z: 1, name: "pz" }),
  Object.freeze({ x: 0, y: 0, z: -1, name: "nz" }),
]);
export const OPPOSITE_FACE = Object.freeze([1, 0, 3, 2, 5, 4]);
function def(id, name, opts = {}) {
  const tiles = opts.tiles ?? {};
  const all = tiles.all ?? name;
  return Object.freeze({
    id,
    name,
    solid: opts.solid ?? true,
    opaque: opts.opaque ?? true,
    transparent: opts.transparent ?? false,
    liquid: opts.liquid ?? false,
    replaceable: opts.replaceable ?? false,
    hardness: opts.hardness ?? 1.5,
    blastResistance: opts.blastResistance ?? 6,
    friction: opts.friction ?? 0.6,
    slipperiness: opts.slipperiness ?? 0.6,
    lightEmission: opts.lightEmission ?? 0,
    lightOpacity: opts.lightOpacity ?? (opts.opaque === false ? 1 : 15),
    color: Object.freeze(opts.color ?? [0.6, 0.6, 0.6]),
    tool: opts.tool ?? "pickaxe",
    minToolTier: opts.minToolTier ?? 0,
    drops: Object.freeze(opts.drops ?? [{ item: name, count: 1, chance: 1 }]),
    flammable: opts.flammable ?? false,
    gravityAffected: opts.gravityAffected ?? false,
    climbable: opts.climbable ?? false,
    bouncy: opts.bouncy ?? 0,
    damagePerSecond: opts.damagePerSecond ?? 0,
    viscosity: opts.viscosity ?? 0,
    buoyancy: opts.buoyancy ?? 0,
    tiles: Object.freeze({
      px: tiles.px ?? tiles.side ?? all,
      nx: tiles.nx ?? tiles.side ?? all,
      py: tiles.py ?? tiles.top ?? all,
      ny: tiles.ny ?? tiles.bottom ?? all,
      pz: tiles.pz ?? tiles.side ?? all,
      nz: tiles.nz ?? tiles.side ?? all,
    }),
  });
}
const DEFS = [
  def(BLOCK.AIR, "air", {
    solid: false,
    opaque: false,
    transparent: true,
    replaceable: true,
    hardness: 0,
    lightOpacity: 0,
    color: [0, 0, 0],
    tool: "none",
    drops: [],
  }),
  def(BLOCK.STONE, "stone", { hardness: 1.5, color: [0.5, 0.5, 0.5], drops: [{ item: "cobblestone", count: 1, chance: 1 }] }),
  def(BLOCK.GRASS, "grass_block", {
    hardness: 0.6,
    tool: "shovel",
    color: [0.35, 0.65, 0.3],
    tiles: { top: "grass_top", side: "grass_side", bottom: "dirt" },
    drops: [{ item: "dirt", count: 1, chance: 1 }],
  }),
  def(BLOCK.DIRT, "dirt", { hardness: 0.5, tool: "shovel", color: [0.55, 0.38, 0.25] }),
  def(BLOCK.COBBLESTONE, "cobblestone", { hardness: 2, color: [0.45, 0.45, 0.45] }),
  def(BLOCK.PLANKS, "oak_planks", { hardness: 2, tool: "axe", color: [0.68, 0.54, 0.34], flammable: true }),
  def(BLOCK.LOG, "oak_log", {
    hardness: 2,
    tool: "axe",
    color: [0.42, 0.33, 0.2],
    tiles: { top: "oak_log_top", side: "oak_log", bottom: "oak_log_top" },
    flammable: true,
  }),
  def(BLOCK.LEAVES, "oak_leaves", {
    opaque: false,
    transparent: true,
    hardness: 0.2,
    tool: "shears",
    lightOpacity: 2,
    color: [0.25, 0.5, 0.2],
    flammable: true,
    drops: [
      { item: "oak_sapling", count: 1, chance: 0.05 },
      { item: "apple", count: 1, chance: 0.005 },
    ],
  }),
  def(BLOCK.SAND, "sand", { hardness: 0.5, tool: "shovel", color: [0.85, 0.8, 0.6], gravityAffected: true }),
  def(BLOCK.GRAVEL, "gravel", {
    hardness: 0.6,
    tool: "shovel",
    color: [0.55, 0.52, 0.5],
    gravityAffected: true,
    drops: [
      { item: "gravel", count: 1, chance: 0.9 },
      { item: "flint", count: 1, chance: 0.1 },
    ],
  }),
  def(BLOCK.WATER, "water", {
    solid: false,
    opaque: false,
    transparent: true,
    liquid: true,
    replaceable: true,
    hardness: 100,
    lightOpacity: 2,
    color: [0.15, 0.3, 0.85],
    tool: "none",
    drops: [],
    viscosity: 0.8,
    buoyancy: 0.9,
  }),
  def(BLOCK.LAVA, "lava", {
    solid: false,
    opaque: false,
    transparent: true,
    liquid: true,
    replaceable: true,
    hardness: 100,
    lightEmission: 15,
    lightOpacity: 1,
    color: [0.95, 0.4, 0.05],
    tool: "none",
    drops: [],
    viscosity: 0.95,
    buoyancy: 0.5,
    damagePerSecond: 4,
  }),
  def(BLOCK.GLASS, "glass", {
    opaque: false,
    transparent: true,
    hardness: 0.3,
    lightOpacity: 0,
    color: [0.85, 0.95, 0.95],
    tool: "none",
    drops: [],
  }),
  def(BLOCK.BEDROCK, "bedrock", { hardness: -1, blastResistance: 3600000, color: [0.2, 0.2, 0.2], drops: [] }),
  def(BLOCK.COAL_ORE, "coal_ore", { hardness: 3, color: [0.35, 0.35, 0.35], drops: [{ item: "coal", count: 1, chance: 1 }] }),
  def(BLOCK.IRON_ORE, "iron_ore", { hardness: 3, minToolTier: 1, color: [0.6, 0.5, 0.45] }),
  def(BLOCK.GOLD_ORE, "gold_ore", { hardness: 3, minToolTier: 2, color: [0.75, 0.65, 0.3] }),
  def(BLOCK.DIAMOND_ORE, "diamond_ore", {
    hardness: 3,
    minToolTier: 2,
    color: [0.45, 0.75, 0.8],
    drops: [{ item: "diamond", count: 1, chance: 1 }],
  }),
  def(BLOCK.REDSTONE_ORE, "redstone_ore", {
    hardness: 3,
    minToolTier: 2,
    lightEmission: 2,
    color: [0.6, 0.25, 0.25],
    drops: [{ item: "redstone", count: 4, chance: 1 }],
  }),
  def(BLOCK.LAPIS_ORE, "lapis_ore", {
    hardness: 3,
    minToolTier: 1,
    color: [0.3, 0.35, 0.7],
    drops: [{ item: "lapis_lazuli", count: 6, chance: 1 }],
  }),
  def(BLOCK.EMERALD_ORE, "emerald_ore", {
    hardness: 3,
    minToolTier: 2,
    color: [0.3, 0.75, 0.4],
    drops: [{ item: "emerald", count: 1, chance: 1 }],
  }),
  def(BLOCK.SNOW, "snow_block", { hardness: 0.2, tool: "shovel", color: [0.95, 0.97, 1] }),
  def(BLOCK.ICE, "ice", {
    opaque: false,
    transparent: true,
    hardness: 0.5,
    lightOpacity: 2,
    slipperiness: 0.98,
    friction: 0.02,
    color: [0.7, 0.85, 0.95],
    drops: [],
  }),
  def(BLOCK.CLAY, "clay", { hardness: 0.6, tool: "shovel", color: [0.62, 0.65, 0.7], drops: [{ item: "clay_ball", count: 4, chance: 1 }] }),
  def(BLOCK.SANDSTONE, "sandstone", {
    hardness: 0.8,
    color: [0.8, 0.75, 0.55],
    tiles: { top: "sandstone_top", side: "sandstone", bottom: "sandstone_bottom" },
  }),
  def(BLOCK.BRICK, "bricks", { hardness: 2, color: [0.6, 0.32, 0.28] }),
  def(BLOCK.STONE_BRICK, "stone_bricks", { hardness: 1.5, color: [0.48, 0.48, 0.48] }),
  def(BLOCK.TORCH, "torch", {
    solid: false,
    opaque: false,
    transparent: true,
    hardness: 0,
    lightEmission: 14,
    lightOpacity: 0,
    color: [1, 0.8, 0.3],
    tool: "none",
  }),
  def(BLOCK.GLOWSTONE, "glowstone", { hardness: 0.3, lightEmission: 15, color: [0.95, 0.8, 0.45], tool: "none" }),
  def(BLOCK.OBSIDIAN, "obsidian", { hardness: 50, blastResistance: 1200, minToolTier: 3, color: [0.12, 0.08, 0.2] }),
  def(BLOCK.TNT, "tnt", {
    hardness: 0,
    tool: "none",
    color: [0.85, 0.3, 0.15],
    tiles: { top: "tnt_top", side: "tnt_side", bottom: "tnt_bottom" },
    flammable: true,
  }),
  def(BLOCK.BOOKSHELF, "bookshelf", {
    hardness: 1.5,
    tool: "axe",
    color: [0.6, 0.45, 0.3],
    tiles: { top: "oak_planks", side: "bookshelf", bottom: "oak_planks" },
    flammable: true,
  }),
  def(BLOCK.PUMPKIN, "pumpkin", {
    hardness: 1,
    tool: "axe",
    color: [0.85, 0.55, 0.1],
    tiles: { top: "pumpkin_top", side: "pumpkin_side", bottom: "pumpkin_top" },
  }),
  def(BLOCK.CACTUS, "cactus", { hardness: 0.4, tool: "none", color: [0.2, 0.55, 0.25], damagePerSecond: 1 }),
  def(BLOCK.FLOWER, "poppy", {
    solid: false,
    opaque: false,
    transparent: true,
    replaceable: true,
    hardness: 0,
    lightOpacity: 0,
    color: [0.85, 0.15, 0.15],
    tool: "none",
  }),
  def(BLOCK.TALL_GRASS, "tall_grass", {
    solid: false,
    opaque: false,
    transparent: true,
    replaceable: true,
    hardness: 0,
    lightOpacity: 0,
    color: [0.4, 0.7, 0.35],
    tool: "none",
    drops: [{ item: "wheat_seeds", count: 1, chance: 0.125 }],
  }),
  def(BLOCK.PINE_LOG, "spruce_log", {
    hardness: 2,
    tool: "axe",
    color: [0.3, 0.22, 0.14],
    tiles: { top: "spruce_log_top", side: "spruce_log", bottom: "spruce_log_top" },
    flammable: true,
  }),
  def(BLOCK.PINE_LEAVES, "spruce_leaves", {
    opaque: false,
    transparent: true,
    hardness: 0.2,
    tool: "shears",
    lightOpacity: 2,
    color: [0.15, 0.35, 0.2],
    flammable: true,
    drops: [{ item: "spruce_sapling", count: 1, chance: 0.05 }],
  }),
  def(BLOCK.MOSSY_COBBLE, "mossy_cobblestone", { hardness: 2, color: [0.4, 0.5, 0.4] }),
  def(BLOCK.NETHERRACK, "netherrack", { hardness: 0.4, color: [0.45, 0.18, 0.16] }),
  def(BLOCK.SOUL_SAND, "soul_sand", { hardness: 0.5, tool: "shovel", color: [0.35, 0.28, 0.22], friction: 0.9 }),
  def(BLOCK.QUARTZ, "quartz_block", { hardness: 0.8, color: [0.92, 0.9, 0.85] }),
  def(BLOCK.PRISMARINE, "prismarine", { hardness: 1.5, color: [0.35, 0.65, 0.6] }),
  def(BLOCK.SLIME, "slime_block", {
    opaque: false,
    transparent: true,
    hardness: 0,
    lightOpacity: 1,
    color: [0.4, 0.8, 0.4],
    tool: "none",
    bouncy: 0.8,
  }),
  def(BLOCK.HAY, "hay_block", { hardness: 0.5, tool: "none", color: [0.85, 0.7, 0.25], flammable: true }),
  def(BLOCK.WOOL_WHITE, "white_wool", { hardness: 0.8, tool: "shears", color: [0.92, 0.92, 0.92], flammable: true }),
  def(BLOCK.WOOL_RED, "red_wool", { hardness: 0.8, tool: "shears", color: [0.65, 0.15, 0.15], flammable: true }),
  def(BLOCK.WOOL_BLUE, "blue_wool", { hardness: 0.8, tool: "shears", color: [0.2, 0.3, 0.7], flammable: true }),
  def(BLOCK.WOOL_YELLOW, "yellow_wool", { hardness: 0.8, tool: "shears", color: [0.9, 0.8, 0.2], flammable: true }),
  def(BLOCK.WOOL_GREEN, "green_wool", { hardness: 0.8, tool: "shears", color: [0.3, 0.6, 0.25], flammable: true }),
  def(BLOCK.ANDESITE, "andesite", { hardness: 1.5, color: [0.55, 0.55, 0.55] }),
  def(BLOCK.DIORITE, "diorite", { hardness: 1.5, color: [0.8, 0.8, 0.8] }),
  def(BLOCK.GRANITE, "granite", { hardness: 1.5, color: [0.65, 0.5, 0.45] }),
  def(BLOCK.DEEPSLATE, "deepslate", { hardness: 3, color: [0.28, 0.28, 0.32] }),
  def(BLOCK.TUFF, "tuff", { hardness: 1.5, color: [0.45, 0.5, 0.42] }),
  def(BLOCK.CALCITE, "calcite", { hardness: 0.75, color: [0.9, 0.9, 0.88] }),
  def(BLOCK.BASALT, "basalt", { hardness: 1.25, color: [0.3, 0.3, 0.32] }),
  def(BLOCK.BLACKSTONE, "blackstone", { hardness: 1.5, color: [0.18, 0.16, 0.2] }),
  def(BLOCK.COPPER_ORE, "copper_ore", {
    hardness: 3,
    minToolTier: 1,
    color: [0.6, 0.45, 0.35],
    drops: [{ item: "raw_copper", count: 3, chance: 1 }],
  }),
  def(BLOCK.AMETHYST, "amethyst_block", {
    opaque: false,
    transparent: true,
    hardness: 1.5,
    lightOpacity: 1,
    color: [0.6, 0.45, 0.85],
  }),
  def(BLOCK.MUD, "mud", { hardness: 0.5, tool: "shovel", color: [0.35, 0.3, 0.28] }),
  def(BLOCK.MANGROVE_LOG, "mangrove_log", { hardness: 2, tool: "axe", color: [0.45, 0.25, 0.2], flammable: true }),
  def(BLOCK.BAMBOO, "bamboo", {
    solid: false,
    opaque: false,
    transparent: true,
    hardness: 1,
    tool: "axe",
    lightOpacity: 1,
    color: [0.55, 0.75, 0.3],
    climbable: true,
  }),
  def(BLOCK.SCAFFOLD, "scaffolding", {
    opaque: false,
    transparent: true,
    hardness: 0,
    tool: "none",
    lightOpacity: 1,
    color: [0.75, 0.65, 0.4],
    climbable: true,
  }),
];
export class BlockRegistry {
  constructor() {
    this.byId = new Map();
    this.byName = new Map();
    this.nextId = 0;
    for (const d of DEFS) {
      this.byId.set(d.id, d);
      this.byName.set(d.name, d);
      if (d.id >= this.nextId) {
        this.nextId = d.id + 1;
      }
    }
  }
  get(id) {
    return this.byId.get(id) ?? this.byId.get(BLOCK.AIR);
  }
  getByName(name) {
    return this.byName.get(name) ?? null;
  }
  has(id) {
    return this.byId.has(id);
  }
  register(name, opts = {}) {
    if (this.byName.has(name)) {
      throw new Error(`duplicate block name: ${name}`);
    }
    if (this.nextId > 255) {
      throw new Error("block id space exhausted (uint8)");
    }
    const d = def(this.nextId, name, opts);
    this.nextId += 1;
    this.byId.set(d.id, d);
    this.byName.set(d.name, d);
    return d;
  }
  list() {
    return [...this.byId.values()].sort((a, b) => a.id - b.id);
  }
  count() {
    return this.byId.size;
  }
  isSolid(id) {
    return this.get(id).solid;
  }
  isOpaque(id) {
    return this.get(id).opaque;
  }
  isTransparent(id) {
    return this.get(id).transparent;
  }
  isLiquid(id) {
    return this.get(id).liquid;
  }
  isReplaceable(id) {
    return this.get(id).replaceable;
  }
  lightEmission(id) {
    return this.get(id).lightEmission;
  }
  lightOpacity(id) {
    return this.get(id).lightOpacity;
  }
  tileFor(id, face) {
    const d = this.get(id);
    const dir = FACE_DIRS[face];
    if (!dir) {
      throw new RangeError(`invalid face ${face}`);
    }
    return d.tiles[dir.name];
  }
  colorFor(id, face) {
    const d = this.get(id);
    const shade = [0.8, 0.8, 1.0, 0.55, 0.68, 0.68][face] ?? 1;
    return [d.color[0] * shade, d.color[1] * shade, d.color[2] * shade];
  }
  breakTime(id, toolTier = 0, toolType = "none", efficiency = 0) {
    const d = this.get(id);
    if (d.hardness < 0) {
      return Infinity;
    }
    if (d.hardness === 0) {
      return 0;
    }
    let speed = 1;
    if (toolType === d.tool) {
      speed = 2 + toolTier * 2 + efficiency * efficiency;
    }
    const canHarvest = toolTier >= d.minToolTier;
    const divisor = canHarvest ? 30 : 100;
    return (d.hardness * divisor) / speed / 20;
  }
  rollDrops(id, rng, fortune = 0) {
    const d = this.get(id);
    const out = [];
    for (const drop of d.drops) {
      const chance = Math.min(1, drop.chance * (1 + fortune * 0.25));
      if (rng() < chance) {
        let count = drop.count;
        if (fortune > 0 && drop.count === 1) {
          count += Math.floor(rng() * (fortune + 1));
        }
        out.push({ item: drop.item, count });
      }
    }
    return out;
  }
  shouldRenderFace(id, neighborId) {
    if (id === BLOCK.AIR) {
      return false;
    }
    const self = this.get(id);
    const neighbor = this.get(neighborId);
    if (neighbor.opaque) {
      return false;
    }
    if (self.liquid && neighbor.liquid) {
      return false;
    }
    if (id === neighborId && self.transparent && !self.liquid) {
      return false;
    }
    return true;
  }
}
export const registry = new BlockRegistry();
export function isOpaqueId(id) {
  return registry.isOpaque(id);
}
export function isSolidId(id) {
  return registry.isSolid(id);
}
