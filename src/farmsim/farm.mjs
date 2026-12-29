import { CROPS, CROP_BY_ID } from "./data-crops.mjs";
import { SEASONS, SEASON_BY_ID, SEASON_ORDER, WEATHER_BY_ID } from "./data-weather.mjs";
import { ANIMAL_SPECIES, SPECIES_BY_ID, ANIMAL_NAMES } from "./data-animals.mjs";
import { BUILDINGS, BUILDING_BY_ID, TOOLS, TOOL_BY_ID } from "./data-buildings.mjs";
import { FISH, ORES } from "./data-nature.mjs";
import { FESTIVALS } from "./data-festivals.mjs";
import { NPCS, NPC_BY_ID } from "./data-npcs.mjs";
import { QUESTS, QUEST_BY_ID } from "./data-quests.mjs";
import { RECIPES, RECIPE_BY_ID } from "./data-recipes.mjs";
import { ITEMS, itemInfo, dynamicPrice, buyPriceFor, qualityForScore } from "./items.mjs";
import { Rng, clamp, round2 } from "./rng.mjs";

export const SAVE_VERSION = 1;
export const DAYS_PER_SEASON = 28;
const STOCK_ORDER = ["srebrna", "zlota", "chmurkowa"];

function makeTile(x, y, width, height) {
  let type = "grass";
  if (x === width - 1 && y >= height - 3) type = "water";
  else if (x === width - 2 && y === height - 2) type = "water";
  else if ((x === 0 && y === 0) || (x === width - 1 && y === 0)) type = "tree";
  else if (x === 0 && y === height - 1) type = "rock";
  else if (y === Math.floor(height / 2) && x % 4 === 3) type = "path";
  return {
    x,
    y,
    type,
    tilled: false,
    moisture: 0,
    fertilizer: 0,
    crop: null,
    buildingId: null,
  };
}
export function phaseForHour(hour) {
  if (hour < 5) return "noc";
  if (hour < 8) return "świt";
  if (hour < 12) return "rano";
  if (hour < 17) return "popołudnie";
  if (hour < 20) return "wieczór";
  return "noc";
}
export function cropStage(cropState, cropDef) {
  if (!cropState || !cropDef) return 0;
  const ratio = clamp(cropState.age / cropDef.growDays, 0, 1);
  return Math.min(cropDef.stages - 1, Math.floor(ratio * cropDef.stages));
}
export function isCropReady(cropState, cropDef) {
  return Boolean(cropState && cropDef && cropState.age >= cropDef.growDays);
}

export class Farm {
  constructor(options = {}) {
    this.seed = options.seed ?? "chmurka-1";
    this.rng = new Rng(this.seed);
    this.width = clamp(options.width ?? 12, 4, 40);
    this.height = clamp(options.height ?? 10, 4, 40);
    this.money = options.money ?? 600;
    this.maxEnergy = options.maxEnergy ?? 120;
    this.energy = clamp(options.energy ?? this.maxEnergy, 0, this.maxEnergy);
    this.year = options.year ?? 1;
    this.seasonIndex = Math.max(0, SEASON_ORDER.indexOf(options.season ?? "spring"));
    this.day = clamp(options.day ?? 1, 1, DAYS_PER_SEASON);
    this.hour = clamp(options.hour ?? 7, 0, 23);
    this.weather = options.weather ?? "sunny";
    this.forecast = [];
    this.temperature = 14;
    this.tiles = [];
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) this.tiles.push(makeTile(x, y, this.width, this.height));
    }
    this.inventory = {};
    this.qualityStock = {};
    this.animals = [];
    this.nextAnimalId = 1;
    this.buildings = {};
    this.tools = Object.fromEntries(TOOLS.map((tool) => [tool.id, 1]));
    this.friendship = Object.fromEntries(NPCS.map((npc) => [npc.id, 0]));
    this.talkedToday = {};
    this.giftedToday = {};
    this.quests = {};
    this.stamps = [];
    this.market = {};
    for (const itemId of Object.keys(ITEMS)) {
      this.market[itemId] = { drift: 1, soldRecently: 0, boughtRecently: 0, history: [] };
    }
    this.stats = {
      planted: 0,
      harvested: 0,
      watered: 0,
      soldItems: 0,
      earned: 0,
      spent: 0,
      fishCaught: 0,
      oresMined: 0,
      dishesCooked: 0,
      giftsGiven: 0,
      questsDone: 0,
      animalsFed: 0,
      productsCollected: 0,
      festivalsSeen: 0,
      deerVisits: 0,
      daysPlayed: 0,
    };
    this.log = [];
    this.clouds = [];
    for (let i = 0; i < 7; i += 1) {
      this.clouds.push({ x: this.rng.range(0, this.width), y: this.rng.range(0, 3), speed: this.rng.range(0.05, 0.3), size: this.rng.range(1, 3) });
    }
    this.rollWeather(true);
    this.addItem("seed:marchew", 12);
    this.addItem("seed:rzodkiewka", 8);
    this.addItem("fertilizer", 4);
    this.addItem("feed", 20);
    this.addItem("flour", 2);
    this.addItem("sugar", 2);
    this.addItem("oil", 2);
    this.note("farma budzi się pod miękkimi chmurami");
  }
  get season() {
    return SEASON_ORDER[this.seasonIndex];
  }
  get seasonDef() {
    return SEASON_BY_ID[this.season];
  }
  get weatherDef() {
    return WEATHER_BY_ID[this.weather];
  }
  get phase() {
    return phaseForHour(this.hour);
  }
  get festivalToday() {
    return FESTIVALS.find((f) => f.season === this.season && f.day === this.day) ?? null;
  }
  note(message) {
    this.log.push({ year: this.year, season: this.season, day: this.day, hour: this.hour, message });
    if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
    return message;
  }
  tileAt(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null;
    return this.tiles[y * this.width + x];
  }
  neighbors(x, y, diagonal = false) {
    const dirs = diagonal
      ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
      : [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const result = [];
    for (const [dx, dy] of dirs) {
      const tile = this.tileAt(x + dx, y + dy);
      if (tile) result.push(tile);
    }
    return result;
  }
  tilesInRadius(x, y, radius) {
    const result = [];
    for (let dy = -radius + 1; dy < radius; dy += 1) {
      for (let dx = -radius + 1; dx < radius; dx += 1) {
        const tile = this.tileAt(x + dx, y + dy);
        if (tile) result.push(tile);
      }
    }
    return result.length ? result : [this.tileAt(x, y)].filter(Boolean);
  }
  toolLevel(toolId) {
    return this.tools[toolId] ?? 1;
  }
  toolDef(toolId) {
    return TOOL_BY_ID[toolId] ?? null;
  }
  toolStats(toolId) {
    const def = this.toolDef(toolId);
    if (!def) return null;
    return def.levels[this.toolLevel(toolId) - 1];
  }
  spendEnergy(amount, action = "praca") {
    const cost = Math.max(0, Math.round(amount));
    if (this.energy < cost) return { ok: false, reason: `za mało energii na: ${action}`, energy: this.energy, cost };
    this.energy -= cost;
    return { ok: true, energy: this.energy, cost };
  }
  restoreEnergy(amount) {
    this.energy = clamp(this.energy + amount, 0, this.maxEnergy);
    return this.energy;
  }
  addItem(itemId, quantity = 1, quality = null) {
    if (!itemInfo(itemId)) return { ok: false, reason: `nieznany przedmiot ${itemId}` };
    if (quantity <= 0) return { ok: false, reason: "ilość musi być dodatnia" };
    this.inventory[itemId] = (this.inventory[itemId] ?? 0) + quantity;
    if (quality && quality !== "zwykla") {
      this.qualityStock[itemId] ??= {};
      this.qualityStock[itemId][quality] = (this.qualityStock[itemId][quality] ?? 0) + quantity;
    }
    return { ok: true, itemId, quantity: this.inventory[itemId] };
  }
  countItem(itemId) {
    return this.inventory[itemId] ?? 0;
  }
  removeItem(itemId, quantity = 1) {
    if (this.countItem(itemId) < quantity) return { ok: false, reason: `brak ${itemId}` };
    this.inventory[itemId] -= quantity;
    if (this.inventory[itemId] <= 0) delete this.inventory[itemId];
    const stock = this.qualityStock[itemId];
    if (stock) {
      let left = quantity;
      for (const quality of STOCK_ORDER) {
        if (!left) break;
        const take = Math.min(left, stock[quality] ?? 0);
        if (take) {
          stock[quality] -= take;
          left -= take;
          if (stock[quality] <= 0) delete stock[quality];
        }
      }
    }
    return { ok: true, itemId, quantity: this.countItem(itemId) };
  }
  inventoryList() {
    return Object.entries(this.inventory)
      .filter(([, qty]) => qty > 0)
      .map(([itemId, quantity]) => ({ itemId, quantity, info: itemInfo(itemId), qualities: { ...(this.qualityStock[itemId] ?? {}) } }))
      .sort((a, b) => a.info.name.localeCompare(b.info.name, "pl"));
  }
  marketContext() {
    return {
      season: this.season,
      weather: this.weather,
      festivalBonus: this.festivalToday?.sellBonus ?? 0,
      stallBonus: this.buildings.stall ? 0.1 * this.buildings.stall : 0,
    };
  }
  sellPrice(itemId, quality = "zwykla") {
    return dynamicPrice(itemId, this.market, { ...this.marketContext(), quality });
  }
  buyPrice(itemId) {
    return buyPriceFor(itemId, this.market, this.marketContext());
  }
  buyItem(itemId, quantity = 1) {
    const price = this.buyPrice(itemId);
    if (price === null) return { ok: false, reason: `${itemId} nie jest na sprzedaż` };
    const total = price * quantity;
    if (this.money < total) return { ok: false, reason: "za mało monet", total, money: this.money };
    this.money -= total;
    this.stats.spent += total;
    this.market[itemId].boughtRecently += quantity;
    this.addItem(itemId, quantity);
    return { ok: true, itemId, quantity, total, money: this.money };
  }
  buySeed(cropId, quantity = 1) {
    if (!CROP_BY_ID[cropId]) return { ok: false, reason: `nieznana uprawa ${cropId}` };
    return this.buyItem(`seed:${cropId}`, quantity);
  }
  saleQuote(itemId, quantity = 1) {
    if (!Number.isInteger(quantity) || quantity < 1 || this.countItem(itemId) < quantity) {
      return { ok: false, reason: "brak takiej liczby sztuk do sprzedaży" };
    }
    const basePrice = this.sellPrice(itemId);
    const baseTotal = basePrice * quantity;
    const lines = [];
    let total = 0;
    let left = quantity;
    // removeItem consumes graded stock first. Ordinary items are implicit.
    for (const quality of [...STOCK_ORDER, "zwykla"]) {
      const count = quality === "zwykla" ? left : Math.min(left, this.qualityStock[itemId]?.[quality] ?? 0);
      if (!count) continue;
      const unitPrice = this.sellPrice(itemId, quality);
      lines.push({ quality, count, unitPrice, bonus: unitPrice - basePrice });
      total += count * unitPrice;
      left -= count;
      if (!left) break;
    }
    return { ok: true, itemId, quantity, basePrice, baseTotal, lines, qualityBonus: total - baseTotal, total };
  }
  sellItem(itemId, quantity = 1) {
    const quote = this.saleQuote(itemId, quantity);
    if (!quote.ok) return quote;
    const { total } = quote;
    this.removeItem(itemId, quantity);
    this.money += total;
    this.stats.earned += total;
    this.stats.soldItems += quantity;
    if (this.market[itemId]) this.market[itemId].soldRecently += quantity;
    return { ...quote, money: this.money };
  }
  sellAll(except = []) {
    const keep = new Set(except);
    let total = 0;
    const sold = [];
    for (const { itemId, quantity } of this.inventoryList()) {
      if (keep.has(itemId) || itemId.startsWith("seed:")) continue;
      if (["fertilizer", "feed", "flour", "sugar", "oil", "herbSpray", "stampInk"].includes(itemId)) continue;
      const result = this.sellItem(itemId, quantity);
      if (result.ok) {
        total += result.total;
        sold.push(result);
      }
    }
    const baseTotal = sold.reduce((sum, sale) => sum + sale.baseTotal, 0);
    return { ok: true, total, sold, baseTotal, qualityBonus: total - baseTotal, money: this.money };
  }
  canTill(tile) {
    return Boolean(tile && (tile.type === "grass" || tile.type === "soil") && !tile.crop && !tile.buildingId);
  }
  till(x, y) {
    const tile = this.tileAt(x, y);
    if (!this.canTill(tile)) return { ok: false, reason: "nie da się tu przekopać" };
    if (tile.tilled) return { ok: true, tile, already: true };
    const stats = this.toolStats("hoe");
    const paid = this.spendEnergy(TOOL_BY_ID.hoe.baseEnergy * stats.energyFactor, "kopanie");
    if (!paid.ok) return paid;
    tile.tilled = true;
    tile.type = "soil";
    return { ok: true, tile };
  }
  tillArea(x, y) {
    const radius = this.toolStats("hoe").radius;
    let count = 0;
    for (const tile of this.tilesInRadius(x, y, radius)) {
      if (this.canTill(tile) && !tile.tilled) {
        const result = this.till(tile.x, tile.y);
        if (result.ok) count += 1;
      }
    }
    return { ok: count > 0, count };
  }
  plant(x, y, cropId) {
    const tile = this.tileAt(x, y);
    const crop = CROP_BY_ID[cropId];
    if (!tile) return { ok: false, reason: "poza farmą" };
    if (!crop) return { ok: false, reason: `nieznana uprawa ${cropId}` };
    if (!tile.tilled) return { ok: false, reason: "najpierw przekop ziemię" };
    if (tile.crop) return { ok: false, reason: "tu już coś rośnie" };
    const greenhouse = Boolean(this.buildings.greenhouse);
    if (!crop.seasons.includes(this.season) && !greenhouse) {
      return { ok: false, reason: `${crop.name} nie rośnie w sezonie ${this.seasonDef.name}` };
    }
    if (this.energy < 1) return this.spendEnergy(1, "sianie");
    let seedCost = 0;
    if (this.countItem(`seed:${cropId}`) < 1) {
      const bought = this.buySeed(cropId, 1);
      if (!bought.ok) return { ok: false, reason: `brak nasion i monet: ${crop.name}` };
      seedCost = bought.total;
    }
    const paid = this.spendEnergy(1, "sianie");
    if (!paid.ok) return paid;
    this.removeItem(`seed:${cropId}`, 1);
    tile.crop = {
      cropId,
      age: 0,
      health: 100,
      pests: 0,
      wateredDays: 0,
      dryDays: 0,
      fertilized: tile.fertilizer > 0,
      plantedDay: this.day,
      plantedSeason: this.season,
      regrowCount: 0,
    };
    this.stats.planted += 1;
    return { ok: true, tile, crop, seedCost };
  }
  water(x, y) {
    const tile = this.tileAt(x, y);
    if (!tile) return { ok: false, reason: "poza farmą" };
    const stats = this.toolStats("wateringCan");
    const paid = this.spendEnergy(TOOL_BY_ID.wateringCan.baseEnergy * stats.energyFactor, "podlewanie");
    if (!paid.ok) return paid;
    const wellBonus = this.buildings.well ? 1 : 0;
    tile.moisture = clamp(tile.moisture + 2 + wellBonus, 0, 4);
    this.stats.watered += 1;
    return { ok: true, tile, moisture: tile.moisture };
  }
  waterArea(x, y) {
    const radius = this.toolStats("wateringCan").radius;
    let count = 0;
    for (const tile of this.tilesInRadius(x, y, radius)) {
      if (tile.tilled && tile.moisture < 2) {
        if (this.water(tile.x, tile.y).ok) count += 1;
      }
    }
    return { ok: count > 0, count };
  }
  fertilize(x, y) {
    const tile = this.tileAt(x, y);
    if (!tile || !tile.tilled) return { ok: false, reason: "nawóz tylko na przekopaną ziemię" };
    if (this.countItem("fertilizer") < 1) {
      const bought = this.buyItem("fertilizer", 1);
      if (!bought.ok) return { ok: false, reason: "brak nawozu" };
    }
    const paid = this.spendEnergy(1, "nawożenie");
    if (!paid.ok) return paid;
    this.removeItem("fertilizer", 1);
    tile.fertilizer = clamp(tile.fertilizer + 2, 0, 4);
    if (tile.crop) tile.crop.fertilized = true;
    return { ok: true, tile, fertilizer: tile.fertilizer };
  }
  treatPests(x, y) {
    const tile = this.tileAt(x, y);
    if (!tile?.crop) return { ok: false, reason: "brak uprawy do leczenia" };
    if (tile.crop.pests <= 0) return { ok: true, tile, alreadyHealthy: true };
    if (this.countItem("herbSpray") < 1) {
      const bought = this.buyItem("herbSpray", 1);
      if (!bought.ok) return { ok: false, reason: "brak ziołowego oprysku" };
    }
    const paid = this.spendEnergy(2, "oprysk");
    if (!paid.ok) return paid;
    this.removeItem("herbSpray", 1);
    tile.crop.pests = 0;
    tile.crop.health = clamp(tile.crop.health + 15, 0, 100);
    return { ok: true, tile };
  }
  harvest(x, y) {
    const tile = this.tileAt(x, y);
    if (!tile?.crop) return { ok: false, reason: "nic tu nie rośnie" };
    const crop = CROP_BY_ID[tile.crop.cropId];
    if (!isCropReady(tile.crop, crop)) {
      return { ok: false, reason: `${crop.name} jeszcze rośnie (${tile.crop.age}/${crop.growDays})` };
    }
    const basket = this.toolStats("basket");
    const paid = this.spendEnergy(crop.energyHarvest * basket.energyFactor, "zbieranie");
    if (!paid.ok) return paid;
    const companionBonus = this.neighbors(x, y).some((n) => n.crop?.cropId === crop.companion) ? 0.08 : 0;
    const waterRatio = tile.crop.wateredDays / Math.max(1, tile.crop.wateredDays + tile.crop.dryDays);
    const score = clamp(
      0.25 + waterRatio * 0.35 + (tile.crop.fertilized ? crop.fertilizerBonus + 0.15 : 0) +
        (tile.crop.health / 100) * 0.2 + companionBonus + basket.qualityBonus + this.rng.range(-0.08, 0.18),
      0,
      1.15,
    );
    const quality = qualityForScore(score);
    const quantity = tile.crop.regrowCount > 0 ? this.rng.int(1, Math.max(1, crop.yieldMin)) : this.rng.int(crop.yieldMin, crop.yieldMax);
    this.addItem(crop.id, quantity, quality.id);
    this.stats.harvested += quantity;
    const regrow = crop.regrowDays > 0;
    if (regrow) {
      tile.crop.age = Math.max(0, crop.growDays - crop.regrowDays);
      tile.crop.regrowCount += 1;
      tile.crop.pests = 0;
    } else {
      tile.crop = null;
      tile.fertilizer = Math.max(0, tile.fertilizer - 1);
    }
    return { ok: true, cropId: crop.id, quantity, quality: quality.id, score: round2(score), regrow };
  }
  clearTile(x, y) {
    const tile = this.tileAt(x, y);
    if (!tile) return { ok: false, reason: "poza farmą" };
    const paid = this.spendEnergy(2, "sprzątanie");
    if (!paid.ok) return paid;
    const hadCrop = Boolean(tile.crop);
    tile.crop = null;
    if (tile.type === "rock" || tile.type === "tree") {
      const wood = tile.type === "tree" ? this.rng.int(2, 4) : 0;
      if (wood) this.addItem("wood", wood);
      tile.type = "grass";
      return { ok: true, tile, wood };
    }
    return { ok: true, tile, hadCrop };
  }
  cropsGrowing() {
    return this.tiles.filter((tile) => tile.crop);
  }
  readyCrops() {
    return this.cropsGrowing().filter((tile) => isCropReady(tile.crop, CROP_BY_ID[tile.crop.cropId]));
  }
  emptyTilledTiles() {
    return this.tiles.filter((tile) => tile.tilled && !tile.crop && !tile.buildingId);
  }
  dryCropTiles() {
    return this.cropsGrowing().filter((tile) => tile.moisture < 1);
  }
  animalCapacity() {
    let capacity = 4;
    if (this.buildings.coop) capacity += 6 * this.buildings.coop;
    if (this.buildings.barn) capacity += 10 * this.buildings.barn;
    return capacity;
  }
  addAnimal(speciesId, name = null, options = {}) {
    const species = SPECIES_BY_ID[speciesId];
    if (!species) return { ok: false, reason: `nieznany gatunek ${speciesId}` };
    if (!options.free && species.buyPrice > 0) {
      if (this.animals.filter((a) => !a.guest).length >= this.animalCapacity()) {
        return { ok: false, reason: "brak miejsca dla zwierzątek, zbuduj kurnik/stodołę" };
      }
      if (this.money < species.buyPrice) return { ok: false, reason: "za mało monet na zwierzątko" };
      this.money -= species.buyPrice;
      this.stats.spent += species.buyPrice;
    }
    const animal = {
      id: this.nextAnimalId,
      speciesId,
      name: name ?? this.rng.pick(ANIMAL_NAMES),
      happiness: options.happiness ?? 60,
      hunger: 0,
      ageDays: 0,
      fedToday: false,
      pettedToday: false,
      productReady: false,
      productDays: 0,
      guest: species.guest,
      x: this.rng.int(1, Math.max(1, this.width - 2)),
      y: this.rng.int(1, Math.max(1, this.height - 2)),
    };
    this.nextAnimalId += 1;
    this.animals.push(animal);
    return { ok: true, animal };
  }
  animalById(id) {
    return this.animals.find((animal) => animal.id === id) ?? null;
  }
  feedAnimal(id) {
    const animal = this.animalById(id);
    if (!animal) return { ok: false, reason: "nie ma takiego zwierzątka" };
    const species = SPECIES_BY_ID[animal.speciesId];
    if (species.feedPerDay > 0 && this.countItem("feed") < species.feedPerDay) {
      const bought = this.buyItem("feed", species.feedPerDay);
      if (!bought.ok) return { ok: false, reason: "brak paszy" };
    }
    const paid = this.spendEnergy(1, "karmienie");
    if (!paid.ok) return paid;
    if (species.feedPerDay > 0) this.removeItem("feed", species.feedPerDay);
    animal.fedToday = true;
    animal.hunger = 0;
    animal.happiness = clamp(animal.happiness + 6, 0, 100);
    this.stats.animalsFed += 1;
    return { ok: true, animal };
  }
  petAnimal(id) {
    const animal = this.animalById(id);
    if (!animal) return { ok: false, reason: "nie ma takiego zwierzątka" };
    const paid = this.spendEnergy(1, "głaskanie");
    if (!paid.ok) return paid;
    const species = SPECIES_BY_ID[animal.speciesId];
    animal.pettedToday = true;
    animal.happiness = clamp(animal.happiness + species.happinessGainPet, 0, 100);
    return { ok: true, animal };
  }
  collectProduct(id) {
    const animal = this.animalById(id);
    if (!animal) return { ok: false, reason: "nie ma takiego zwierzątka" };
    if (!animal.productReady) return { ok: false, reason: `${animal.name} nie ma jeszcze produktu` };
    const paid = this.spendEnergy(1, "zbieranie produktu");
    if (!paid.ok) return paid;
    const species = SPECIES_BY_ID[animal.speciesId];
    const quality = animal.happiness >= 85 ? "zlota" : animal.happiness >= 65 ? "srebrna" : "zwykla";
    this.addItem(species.productId, 1, quality);
    animal.productReady = false;
    animal.productDays = 0;
    this.stats.productsCollected += 1;
    return { ok: true, animal, productId: species.productId, quality };
  }
  feedAllAnimals() {
    let fed = 0;
    for (const animal of this.animals) if (!animal.fedToday && this.feedAnimal(animal.id).ok) fed += 1;
    return { ok: fed > 0, fed };
  }
  collectAllProducts() {
    let collected = 0;
    const products = [];
    for (const animal of [...this.animals]) {
      if (animal.productReady) {
        const result = this.collectProduct(animal.id);
        if (result.ok) {
          collected += 1;
          products.push(result);
        }
      }
    }
    return { ok: collected > 0, collected, products };
  }
  build(buildingId) {
    const building = BUILDING_BY_ID[buildingId];
    if (!building) return { ok: false, reason: `nieznany budynek ${buildingId}` };
    const level = this.buildings[buildingId] ?? 0;
    if (level >= building.maxLevel) return { ok: false, reason: "budynek ma już maks. poziom" };
    const cost = Math.round(building.cost * Math.pow(building.upgradeCostFactor, level));
    const woodCost = building.woodCost * (level + 1);
    if (this.money < cost) return { ok: false, reason: "za mało monet na budowę", cost };
    if (this.countItem("wood") < woodCost && level === 0 && buildingId !== "fence") {
      if (this.money >= cost + woodCost * 24) {
        this.money -= woodCost * 24;
        this.stats.spent += woodCost * 24;
      } else return { ok: false, reason: `brak desek (${woodCost})`, woodCost };
    } else if (this.countItem("wood") >= woodCost) {
      this.removeItem("wood", woodCost);
    }
    this.money -= cost;
    this.stats.spent += cost;
    this.buildings[buildingId] = level + 1;
    this.note(`zbudowano: ${building.name} poziom ${level + 1}`);
    return { ok: true, building, level: level + 1, cost };
  }
  upgradeTool(toolId) {
    const tool = TOOL_BY_ID[toolId];
    if (!tool) return { ok: false, reason: `nieznane narzędzie ${toolId}` };
    const level = this.toolLevel(toolId);
    if (level >= tool.levels.length) return { ok: false, reason: "narzędzie ma już maks. poziom" };
    const cost = tool.levels[level].upgradeCost;
    if (this.money < cost) return { ok: false, reason: "za mało monet na ulepszenie", cost };
    this.money -= cost;
    this.stats.spent += cost;
    this.tools[toolId] = level + 1;
    return { ok: true, tool, level: level + 1, cost, label: tool.levels[level].label };
  }
  rollWeather(initial = false) {
    const pool = this.seasonDef.weatherPool;
    this.weather = initial ? (this.weather ?? "sunny") : this.rng.pick(pool);
    if (!WEATHER_BY_ID[this.weather]) this.weather = "sunny";
    this.temperature = this.rng.int(this.seasonDef.tempMin, this.seasonDef.tempMax);
    this.forecast = [];
    for (let i = 0; i < 3; i += 1) this.forecast.push(this.rng.pick(pool));
    return this.weather;
  }
  advanceHour(hours = 1) {
    for (let i = 0; i < hours; i += 1) {
      this.hour += 1;
      for (const cloud of this.clouds) {
        cloud.x += cloud.speed;
        if (cloud.x > this.width + 2) cloud.x = -2;
      }
      if (this.hour >= 24) {
        this.hour = 0;
        this.nextDay();
      }
    }
    return { ok: true, hour: this.hour, phase: this.phase, day: this.day, season: this.season };
  }
  growCropsOvernight(events) {
    const weather = this.weatherDef;
    const fenceFactor = this.buildings.fence ? 1 - 0.3 * this.buildings.fence : 1;
    for (const tile of this.tiles) {
      if (weather.moistureGain > 0 && tile.tilled) {
        tile.moisture = clamp(tile.moisture + weather.moistureGain, 0, 4);
      }
      if (!tile.crop) {
        tile.moisture = clamp(tile.moisture - Math.max(0, weather.evaporation - 1), 0, 4);
        continue;
      }
      const crop = CROP_BY_ID[tile.crop.cropId];
      const inSeason = crop.seasons.includes(this.season) || Boolean(this.buildings.greenhouse);
      if (tile.moisture >= 1 && inSeason) {
        const fertilizerSpeed = tile.fertilizer > 0 && this.rng.chance(crop.fertilizerBonus) ? 1 : 0;
        const weatherSpeed = weather.growthFactor >= 1.25 && this.rng.chance(0.3) ? 1 : 0;
        tile.crop.age += weather.growthFactor < 0.6 && this.rng.chance(0.5) ? 0 : 1 + fertilizerSpeed + weatherSpeed;
        tile.crop.wateredDays += 1;
        tile.crop.health = clamp(tile.crop.health + 2, 0, 100);
      } else {
        tile.crop.dryDays += 1;
        tile.crop.health = clamp(tile.crop.health - (inSeason ? 8 : 18), 0, 100);
        if (tile.crop.health <= 0) {
          events.push(`${crop.name} uschła na polu (${tile.x},${tile.y})`);
          tile.crop = null;
          continue;
        }
      }
      tile.moisture = clamp(tile.moisture - weather.evaporation, 0, 4);
      if (tile.fertilizer > 0 && this.rng.chance(0.25)) tile.fertilizer -= 1;
      const pestRoll = crop.pestChance * weather.pestFactor * fenceFactor;
      if (tile.crop && this.rng.chance(pestRoll)) {
        tile.crop.pests = clamp(tile.crop.pests + 1, 0, 5);
        events.push(`szkodniki na: ${crop.name} (${tile.x},${tile.y})`);
      }
      if (tile.crop?.pests > 0) {
        tile.crop.health = clamp(tile.crop.health - tile.crop.pests * 4, 0, 100);
        for (const neighbor of this.neighbors(tile.x, tile.y)) {
          if (neighbor.crop && this.rng.chance(0.08 * tile.crop.pests)) {
            neighbor.crop.pests = clamp(neighbor.crop.pests + 1, 0, 5);
          }
        }
        if (tile.crop.health <= 0) {
          events.push(`${crop.name} zjedzona przez szkodniki (${tile.x},${tile.y})`);
          tile.crop = null;
        }
      }
    }
  }
  updateAnimalsOvernight(events) {
    const remaining = [];
    for (const animal of this.animals) {
      const species = SPECIES_BY_ID[animal.speciesId];
      animal.ageDays += 1;
      if (animal.guest) {
        if (this.rng.chance(0.55)) {
          events.push(`${animal.name} (jelonek-gość) odszedł cicho o świcie`);
          continue;
        }
        animal.productReady = true;
      }
      if (!animal.fedToday && !animal.guest) {
        animal.hunger += 1;
        animal.happiness = clamp(animal.happiness - species.happinessLossHungry, 0, 100);
      } else {
        animal.happiness = clamp(animal.happiness + (animal.pettedToday ? 3 : 0), 0, 100);
      }
      animal.productDays += 1;
      const happyEnough = animal.happiness >= 35 || animal.guest;
      if (happyEnough && animal.productDays >= species.productEveryDays) animal.productReady = true;
      animal.fedToday = false;
      animal.pettedToday = false;
      animal.x = clamp(animal.x + this.rng.int(-1, 1), 0, this.width - 1);
      animal.y = clamp(animal.y + this.rng.int(-1, 1), 0, this.height - 1);
      remaining.push(animal);
    }
    this.animals = remaining;
    const avgHappiness = this.animals.length
      ? this.animals.reduce((sum, a) => sum + a.happiness, 0) / this.animals.length
      : 50;
    const deerChance = 0.04 + (avgHappiness > 70 ? 0.08 : 0) + (this.weather === "fog" ? 0.05 : 0);
    if (!this.animals.some((a) => a.guest) && this.rng.chance(deerChance)) {
      const deer = this.addAnimal("deer", "Jelonek-gość", { free: true, happiness: 80 });
      if (deer.ok) {
        this.stats.deerVisits += 1;
        events.push("jelonek-gość przyszedł na łąkę i patrzy na chmury");
      }
    }
  }
  updateMarketOvernight() {
    for (const itemId of Object.keys(this.market)) {
      const entry = this.market[itemId];
      const walk = this.rng.range(-0.06, 0.06);
      const meanReversion = (1 - entry.drift) * 0.08;
      entry.drift = clamp(entry.drift + walk + meanReversion, 0.6, 1.7);
      entry.history.push(round2(entry.drift));
      if (entry.history.length > 28) entry.history.shift();
      entry.soldRecently = Math.floor(entry.soldRecently * 0.5);
      entry.boughtRecently = Math.floor(entry.boughtRecently * 0.5);
    }
  }
  expireQuests(events) {
    for (const [questId, state] of Object.entries(this.quests)) {
      if (state.status !== "active") continue;
      state.daysLeft -= 1;
      if (state.daysLeft < 0) {
        state.status = "expired";
        events.push(`wygasło zadanie: ${QUEST_BY_ID[questId].title}`);
      }
    }
  }
  nextDay() {
    const events = [];
    this.stats.daysPlayed += 1;
    this.growCropsOvernight(events);
    this.updateAnimalsOvernight(events);
    this.updateMarketOvernight();
    this.expireQuests(events);
    this.day += 1;
    if (this.day > DAYS_PER_SEASON) {
      this.day = 1;
      this.seasonIndex += 1;
      if (this.seasonIndex >= SEASON_ORDER.length) {
        this.seasonIndex = 0;
        this.year += 1;
      }
      events.push(`nowa pora roku: ${this.seasonDef.name}`);
      for (const tile of this.tiles) {
        if (tile.crop && !CROP_BY_ID[tile.crop.cropId].seasons.includes(this.season) && !this.buildings.greenhouse) {
          events.push(`${CROP_BY_ID[tile.crop.cropId].name} nie przetrwała zmiany sezonu`);
          tile.crop = null;
        }
      }
    }
    this.rollWeather();
    this.hour = 7;
    const festival = this.festivalToday;
    const lampBonus = this.buildings.lampPost ? 10 : 0;
    this.energy = clamp(this.maxEnergy + this.weatherDef.energyDelta + (festival?.energyBonus ?? 0) + lampBonus, Math.min(40, this.maxEnergy), this.maxEnergy);
    this.talkedToday = {};
    this.giftedToday = {};
    if (festival) {
      this.stats.festivalsSeen += 1;
      if (!this.stamps.includes(festival.stamp)) this.stamps.push(festival.stamp);
      events.push(`festiwal: ${festival.name} (pieczątka do albumu)`);
    }
    for (const npc of NPCS) {
      if (npc.birthdaySeason === this.season && npc.birthdayDay === this.day) {
        events.push(`urodziny: ${npc.name} — prezent da podwójną przyjaźń`);
      }
    }
    for (const event of events) this.note(event);
    return { ok: true, day: this.day, season: this.season, year: this.year, weather: this.weather, events, festival };
  }
  sleep() {
    return this.nextDay();
  }
  craft(recipeId, quantity = 1) {
    const recipe = RECIPE_BY_ID[recipeId];
    if (!recipe) return { ok: false, reason: `nieznany przepis ${recipeId}` };
    if (!this.buildings.kitchen && recipeId.includes("sata") && this.stats.dishesCooked >= 3) {
      return { ok: false, reason: "do większego smażenia zbuduj kuchnię werandową" };
    }
    for (const ingredient of recipe.ingredients) {
      const needed = ingredient.quantity * quantity;
      if (this.countItem(ingredient.itemId) < needed) {
        return { ok: false, reason: `brak składnika — ${itemInfo(ingredient.itemId).name} (${needed})` };
      }
    }
    const paid = this.spendEnergy(3 * quantity, "gotowanie");
    if (!paid.ok) return paid;
    for (const ingredient of recipe.ingredients) this.removeItem(ingredient.itemId, ingredient.quantity * quantity);
    this.addItem(recipeId, quantity);
    this.stats.dishesCooked += quantity;
    return { ok: true, recipe, quantity };
  }
  eat(itemId) {
    const item = itemInfo(itemId);
    if (!item) return { ok: false, reason: "nieznany przedmiot" };
    const energy = RECIPE_BY_ID[itemId]?.energyRestore ?? item.edibleEnergy ?? 0;
    if (energy <= 0) return { ok: false, reason: `${item.name} nie nadaje się do jedzenia` };
    if (this.countItem(itemId) < 1) return { ok: false, reason: `brak ${itemId}` };
    this.removeItem(itemId, 1);
    this.restoreEnergy(energy);
    return { ok: true, itemId, energyRestored: energy, energy: this.energy };
  }
  fish(location = "pond") {
    const paid = this.spendEnergy(TOOL_BY_ID.fishingRod.baseEnergy * this.toolStats("fishingRod").energyFactor, "wędkowanie");
    if (!paid.ok) return paid;
    this.advanceHour(1);
    const dockBonus = location === "pond" && this.buildings.dock ? 0.2 : 0;
    const weatherBonus = this.weatherDef.fishingBonus;
    const pool = FISH.filter((fish) => fish.location === location);
    if (!pool.length) return { ok: false, reason: `brak ryb w miejscu ${location}` };
    const entries = pool.map((fish) => ({ value: fish, weight: fish.chance * (1 + dockBonus + weatherBonus + this.toolStats("fishingRod").qualityBonus) }));
    entries.push({ value: null, weight: 0.12 });
    const caught = this.rng.weighted(entries);
    if (!caught) return { ok: true, caught: null, message: "tylko chmury odbite w wodzie" };
    if (caught.sellPrice > 0) this.addItem(caught.id, 1);
    this.stats.fishCaught += 1;
    if (caught.id === "złota_rybka" && !this.stamps.includes("pieczątka: złota rybka")) {
      this.stamps.push("pieczątka: złota rybka");
    }
    return { ok: true, caught, location };
  }
  mine(depth = null) {
    const paid = this.spendEnergy(TOOL_BY_ID.pickaxe.baseEnergy * this.toolStats("pickaxe").energyFactor, "kopanie w kopalni");
    if (!paid.ok) return paid;
    this.advanceHour(1);
    const cartBonus = this.buildings.mineCart ? 2 : 0;
    const effectiveDepth = depth ?? clamp(1 + this.toolLevel("pickaxe") * 2 + cartBonus + this.rng.int(0, 4), 1, 20);
    const pool = ORES.filter((ore) => ore.minDepth <= effectiveDepth);
    const entries = pool.map((ore) => ({ value: ore, weight: ore.chance }));
    entries.push({ value: null, weight: 0.1 });
    const found = this.rng.weighted(entries);
    if (!found) return { ok: true, found: null, depth: effectiveDepth, message: "echo i cisza" };
    this.addItem(found.id, 1);
    this.stats.oresMined += 1;
    return { ok: true, found, depth: effectiveDepth };
  }
  friendshipHearts(npcId) {
    return clamp(Math.floor((this.friendship[npcId] ?? 0) / 50), 0, 10);
  }
  talk(npcId) {
    const npc = NPC_BY_ID[npcId];
    if (!npc) return { ok: false, reason: `nieznany sąsiad ${npcId}` };
    const hearts = this.friendshipHearts(npcId);
    let line;
    if (this.weather === "rain" || this.weather === "storm") line = `${npc.name}: deszcz stuka jak mały werbel o werandę.`;
    else if (this.festivalToday) line = `${npc.name}: dziś ${this.festivalToday.name}, chodź powoli.`;
    else if (this.rng.chance(0.3)) line = npc.seasonalLines[this.season];
    else line = `${npc.name}: ${npc.dialogues[Math.min(npc.dialogues.length - 1, hearts + this.rng.int(0, 1))]}`;
    let gained = 0;
    if (!this.talkedToday[npcId]) {
      gained = 5 + (this.buildings.stampHouse ? 2 : 0);
      this.friendship[npcId] = clamp((this.friendship[npcId] ?? 0) + gained, 0, 500);
      this.talkedToday[npcId] = true;
    }
    return { ok: true, npc, line, friendship: this.friendship[npcId], hearts: this.friendshipHearts(npcId), gained };
  }
  gift(npcId, itemId) {
    const npc = NPC_BY_ID[npcId];
    if (!npc) return { ok: false, reason: `nieznany sąsiad ${npcId}` };
    if (this.countItem(itemId) < 1) return { ok: false, reason: `brak ${itemId} na prezent` };
    if (this.giftedToday[npcId]) return { ok: false, reason: "dziś już był prezent, jutro znowu" };
    this.removeItem(itemId, 1);
    const isBirthday = npc.birthdaySeason === this.season && npc.birthdayDay === this.day;
    let gained = 10;
    let reaction = "dziękuję, miło pachnie farmą";
    if (npc.likes.includes(itemId)) {
      gained = 35;
      reaction = "ojej, to moje ulubione, pieczątka szczęścia";
    } else if (npc.dislikes.includes(itemId)) {
      gained = -10;
      reaction = "hmm, to nie dla mnie, ale dziękuję za myśl";
    }
    if (isBirthday) gained *= 2;
    this.friendship[npcId] = clamp((this.friendship[npcId] ?? 0) + gained, 0, 500);
    this.giftedToday[npcId] = true;
    this.stats.giftsGiven += 1;
    return { ok: true, npc, itemId, gained, reaction, friendship: this.friendship[npcId], hearts: this.friendshipHearts(npcId), isBirthday };
  }
  availableQuests() {
    return QUESTS.filter((quest) => !this.quests[quest.id] || this.quests[quest.id].status === "expired");
  }
  acceptQuest(questId) {
    const quest = QUEST_BY_ID[questId];
    if (!quest) return { ok: false, reason: `nieznany quest ${questId}` };
    if (this.quests[questId]?.status === "active") return { ok: false, reason: "quest już aktywny" };
    if (this.quests[questId]?.status === "done") return { ok: false, reason: "quest już zrobiony" };
    this.quests[questId] = { status: "active", daysLeft: quest.deadlineDays, acceptedDay: this.day, acceptedSeason: this.season };
    return { ok: true, quest, daysLeft: quest.deadlineDays };
  }
  questProgress(questId) {
    const quest = QUEST_BY_ID[questId];
    if (!quest) return null;
    return { quest, have: this.countItem(quest.itemId), need: quest.quantity, state: this.quests[questId] ?? null };
  }
  completeQuest(questId) {
    const quest = QUEST_BY_ID[questId];
    if (!quest) return { ok: false, reason: `nieznany quest ${questId}` };
    if (this.quests[questId]?.status !== "active") return { ok: false, reason: "quest nie jest aktywny" };
    if (this.countItem(quest.itemId) < quest.quantity) {
      return { ok: false, reason: `brak przedmiotów: ${this.countItem(quest.itemId)}/${quest.quantity} ${quest.itemId}` };
    }
    this.removeItem(quest.itemId, quest.quantity);
    this.money += quest.rewardMoney;
    this.stats.earned += quest.rewardMoney;
    this.stats.questsDone += 1;
    this.friendship[quest.npcId] = clamp((this.friendship[quest.npcId] ?? 0) + quest.rewardFriendship, 0, 500);
    this.quests[questId] = { ...this.quests[questId], status: "done" };
    if (!this.stamps.includes(quest.stamp)) this.stamps.push(quest.stamp);
    return { ok: true, quest, rewardMoney: quest.rewardMoney, money: this.money, stamp: quest.stamp };
  }
  bestCropForSeason(season = this.season) {
    const candidates = CROPS.filter((crop) => crop.seasons.includes(season));
    let best = null;
    let bestScore = -Infinity;
    for (const crop of candidates) {
      const avgYield = (crop.yieldMin + crop.yieldMax) / 2;
      const cycles = crop.regrowDays > 0 ? 1 + Math.floor((DAYS_PER_SEASON - crop.growDays) / crop.regrowDays) : 1;
      const profit = (crop.sellPrice * avgYield * cycles - crop.seedPrice) / crop.growDays;
      if (profit > bestScore) {
        bestScore = profit;
        best = crop;
      }
    }
    return best;
  }
  farmValue() {
    let value = this.money;
    for (const { itemId, quantity } of this.inventoryList()) value += this.saleQuote(itemId, quantity).total;
    for (const animal of this.animals) if (!animal.guest) value += SPECIES_BY_ID[animal.speciesId].buyPrice;
    for (const [buildingId, level] of Object.entries(this.buildings)) value += BUILDING_BY_ID[buildingId].cost * level;
    return value;
  }
  summary() {
    return {
      year: this.year,
      season: this.season,
      seasonName: this.seasonDef.name,
      day: this.day,
      hour: this.hour,
      phase: this.phase,
      weather: this.weather,
      weatherName: this.weatherDef.name,
      temperature: this.temperature,
      money: this.money,
      energy: this.energy,
      maxEnergy: this.maxEnergy,
      cropsGrowing: this.cropsGrowing().length,
      readyCrops: this.readyCrops().length,
      animals: this.animals.length,
      stamps: [...this.stamps],
      festival: this.festivalToday?.name ?? null,
      farmValue: this.farmValue(),
      stats: { ...this.stats },
    };
  }
  save() {
    return JSON.stringify({
      version: SAVE_VERSION,
      seed: this.seed,
      rng: this.rng.snapshot(),
      width: this.width,
      height: this.height,
      money: this.money,
      energy: this.energy,
      maxEnergy: this.maxEnergy,
      year: this.year,
      seasonIndex: this.seasonIndex,
      day: this.day,
      hour: this.hour,
      weather: this.weather,
      forecast: this.forecast,
      temperature: this.temperature,
      tiles: this.tiles,
      inventory: this.inventory,
      qualityStock: this.qualityStock,
      animals: this.animals,
      nextAnimalId: this.nextAnimalId,
      buildings: this.buildings,
      tools: this.tools,
      friendship: this.friendship,
      quests: this.quests,
      stamps: this.stamps,
      market: this.market,
      stats: this.stats,
      clouds: this.clouds,
      log: this.log,
      talkedToday: this.talkedToday,
      giftedToday: this.giftedToday,
    });
  }
  static load(json) {
    const data = typeof json === "string" ? JSON.parse(json) : json;
    if (!data || data.version !== SAVE_VERSION) throw new Error(`nieobsługiwana wersja zapisu: ${data?.version}`);
    const farm = new Farm({ seed: data.seed, width: data.width, height: data.height, money: data.money });
    farm.rng = Rng.restore(data.rng);
    farm.maxEnergy = data.maxEnergy ?? farm.maxEnergy;
    farm.energy = clamp(data.energy ?? farm.maxEnergy, 0, farm.maxEnergy);
    farm.year = data.year;
    farm.seasonIndex = data.seasonIndex;
    farm.day = data.day;
    farm.hour = data.hour;
    farm.weather = data.weather;
    farm.forecast = data.forecast ?? [];
    farm.temperature = data.temperature;
    farm.tiles = data.tiles;
    farm.inventory = data.inventory ?? {};
    farm.qualityStock = data.qualityStock ?? {};
    farm.animals = data.animals ?? [];
    farm.nextAnimalId = data.nextAnimalId ?? farm.animals.length + 1;
    farm.buildings = data.buildings ?? {};
    farm.tools = data.tools ?? farm.tools;
    farm.friendship = data.friendship ?? farm.friendship;
    farm.quests = data.quests ?? {};
    farm.stamps = data.stamps ?? [];
    farm.market = data.market ?? farm.market;
    farm.stats = { ...farm.stats, ...(data.stats ?? {}) };
    farm.clouds = data.clouds ?? farm.clouds;
    farm.log = data.log ?? [];
    farm.talkedToday = data.talkedToday ?? {};
    farm.giftedToday = data.giftedToday ?? {};
    return farm;
  }
}
export function createFarm(options = {}) {
  return new Farm(options);
}
