import { CROPS } from "./data-crops.mjs";
import { QUESTS } from "./data-quests.mjs";

export function cropProfitPerDay(crop) {
  const avgYield = (crop.yieldMin + crop.yieldMax) / 2;
  const regrowBonus = crop.regrowDays > 0 ? 1.6 : 1;
  return (crop.sellPrice * avgYield * regrowBonus - crop.seedPrice) / crop.growDays;
}
export function chooseBotCrop(farm, daysLeftInSeason = 28 - farm.day + 1) {
  const candidates = CROPS.filter(
    (crop) => crop.seasons.includes(farm.season) && crop.growDays <= Math.max(3, daysLeftInSeason),
  ).sort((a, b) => cropProfitPerDay(b) - cropProfitPerDay(a));
  return candidates[0] ?? CROPS.find((crop) => crop.seasons.includes(farm.season)) ?? CROPS[0];
}
export function botPlayDay(farm, options = {}) {
  const targetTiles = options.targetTiles ?? 36;
  const report = { harvested: 0, planted: 0, watered: 0, sold: 0, earned: 0, fed: 0, collected: 0, actions: [] };
  const moneyBefore = farm.money;
  for (const tile of farm.readyCrops()) {
    const result = farm.harvest(tile.x, tile.y);
    if (result.ok) {
      report.harvested += result.quantity;
      report.actions.push(`zebrał ${result.cropId} ×${result.quantity} (${result.quality})`);
    }
  }
  const collected = farm.collectAllProducts();
  report.collected = collected.collected;
  for (const animal of farm.animals) {
    if (!animal.fedToday && farm.feedAnimal(animal.id).ok) report.fed += 1;
    if (farm.energy > 30) farm.petAnimal(animal.id);
  }
  for (const tile of farm.cropsGrowing()) {
    if (tile.crop.pests > 0) farm.treatPests(tile.x, tile.y);
  }
  const sold = farm.sellAll(["egg", "milk"]);
  report.sold = sold.sold.reduce((sum, entry) => sum + entry.quantity, 0);
  if (farm.countItem("egg") >= 2 && farm.countItem("flour") >= 1) {
    const crafted = farm.craft("sata_andagi", 1);
    if (crafted.ok) {
      report.actions.push("usmażył sata andagi");
      farm.sellItem("sata_andagi", 1);
    }
  }
  const crop = chooseBotCrop(farm);
  let guard = 0;
  while (farm.cropsGrowing().length < targetTiles && farm.energy > 18 && guard < 80) {
    guard += 1;
    let tile = farm.emptyTilledTiles()[0];
    if (!tile) {
      const grass = farm.tiles.find((candidate) => farm.canTill(candidate) && !candidate.tilled);
      if (!grass) break;
      if (!farm.till(grass.x, grass.y).ok) break;
      tile = grass;
    }
    if (farm.countItem(`seed:${crop.id}`) < 1) {
      const affordable = Math.floor((farm.money - 40) / crop.seedPrice);
      if (affordable < 1) break;
      farm.buySeed(crop.id, Math.min(12, affordable));
    }
    if (tile.fertilizer === 0 && farm.money > 300 && farm.countItem("fertilizer") > 0) farm.fertilize(tile.x, tile.y);
    const planted = farm.plant(tile.x, tile.y, crop.id);
    if (!planted.ok) break;
    report.planted += 1;
    if (farm.water(tile.x, tile.y).ok) report.watered += 1;
  }
  for (const tile of farm.dryCropTiles()) {
    if (farm.energy <= 6) break;
    if (farm.water(tile.x, tile.y).ok) report.watered += 1;
  }
  if (!farm.animals.some((animal) => animal.speciesId === "chicken") && farm.money > 1400) {
    const bought = farm.addAnimal("chicken", "Chmurka");
    if (bought.ok) report.actions.push("kupił kurkę Chmurkę");
  }
  if (farm.energy > 35 && options.fish !== false) {
    const fished = farm.fish("pond");
    if (fished.ok && fished.caught) report.actions.push(`złowił ${fished.caught.id}`);
  }
  if (farm.energy > 45 && options.mine !== false) {
    const mined = farm.mine();
    if (mined.ok && mined.found) report.actions.push(`wykopał ${mined.found.id}`);
  }
  for (const quest of QUESTS) {
    if (!farm.quests[quest.id] && farm.countItem(quest.itemId) >= quest.quantity) {
      farm.acceptQuest(quest.id);
      const done = farm.completeQuest(quest.id);
      if (done.ok) report.actions.push(`quest: ${quest.title}`);
      break;
    }
  }
  const finalSale = farm.sellAll();
  report.sold += finalSale.sold.reduce((sum, entry) => sum + entry.quantity, 0);
  report.earned = farm.money - moneyBefore;
  const night = farm.sleep();
  report.nightEvents = night.events;
  report.moneyAfter = farm.money;
  report.dayAfter = farm.day;
  report.seasonAfter = farm.season;
  return report;
}
export function botPlaySeason(farm, options = {}) {
  const days = options.days ?? 28;
  const moneyBefore = farm.money;
  const valueBefore = farm.farmValue();
  const reports = [];
  for (let day = 0; day < days; day += 1) {
    reports.push(botPlayDay(farm, options));
  }
  for (const tile of farm.readyCrops()) farm.harvest(tile.x, tile.y);
  farm.collectAllProducts();
  farm.sellAll();
  return {
    days,
    moneyBefore,
    moneyAfter: farm.money,
    profit: farm.money - moneyBefore,
    valueBefore,
    valueAfter: farm.farmValue(),
    harvested: reports.reduce((sum, r) => sum + r.harvested, 0),
    planted: reports.reduce((sum, r) => sum + r.planted, 0),
    watered: reports.reduce((sum, r) => sum + r.watered, 0),
    reports,
    summary: farm.summary(),
  };
}
export function botPlayYear(farm, options = {}) {
  const seasons = [];
  for (let i = 0; i < 4; i += 1) seasons.push(botPlaySeason(farm, options));
  return {
    seasons,
    profit: seasons.reduce((sum, season) => sum + season.profit, 0),
    summary: farm.summary(),
  };
}
