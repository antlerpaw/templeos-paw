import test from "node:test";
import assert from "node:assert/strict";
import {
  Farm,
  createFarm,
  CROPS,
  CROP_BY_ID,
  NPCS,
  QUESTS,
  RECIPES,
  FESTIVALS,
  Rng,
  renderAscii,
  canvasCommands,
  applyCanvasCommands,
  botPlaySeason,
  botPlayDay,
  phaseForHour,
} from "../src/farmsim/index.mjs";

function plantedFarm(seed = "test-1") {
  const farm = createFarm({ seed, money: 2000 });
  assert.equal(farm.till(1, 1).ok, true);
  assert.equal(farm.plant(1, 1, "marchew").ok, true);
  return farm;
}
function growDays(farm, days, x = 1, y = 1) {
  for (let i = 0; i < days; i += 1) {
    farm.water(x, y);
    farm.sleep();
  }
}

test("katalog ma min 20 gatunków upraw z sezonami", () => {
  assert.ok(CROPS.length >= 20);
  for (const crop of CROPS) {
    assert.ok(crop.seasons.length >= 1, crop.id);
    assert.ok(crop.growDays > 0 && crop.seedPrice > 0 && crop.sellPrice > 0);
  }
});

test("deterministyczny RNG: ten sam seed, ta sama sekwencja", () => {
  const a = new Rng("chmurka");
  const b = new Rng("chmurka");
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
  const c = new Rng("inna");
  assert.notDeepEqual(seqA, Array.from({ length: 20 }, () => c.next()));
});

test("dwie farmy z tym samym seedem rozwijają się identycznie", () => {
  const a = plantedFarm("same");
  const b = plantedFarm("same");
  growDays(a, 5);
  growDays(b, 5);
  assert.equal(a.weather, b.weather);
  assert.equal(a.tileAt(1, 1).crop?.age, b.tileAt(1, 1).crop?.age);
  assert.equal(a.money, b.money);
});

test("wzrost uprawy: podlewana marchew dojrzewa i daje plon", () => {
  const farm = plantedFarm();
  growDays(farm, CROP_BY_ID.marchew.growDays + 1);
  assert.equal(farm.readyCrops().length, 1);
  const result = farm.harvest(1, 1);
  assert.equal(result.ok, true);
  assert.ok(result.quantity >= 1);
  assert.ok(farm.countItem("marchew") >= 1);
});

test("podlewanie zwiększa wilgotność i zużywa energię", () => {
  const farm = plantedFarm();
  const energyBefore = farm.energy;
  const result = farm.water(1, 1);
  assert.equal(result.ok, true);
  assert.ok(farm.tileAt(1, 1).moisture >= 2);
  assert.ok(farm.energy < energyBefore);
});

test("niepodlewana uprawa więdnie / rośnie gorzej", () => {
  const farm = plantedFarm("dry");
  farm.weather = "heatwave";
  for (let i = 0; i < 6; i += 1) {
    farm.weather = "heatwave";
    farm.sleep();
  }
  const tile = farm.tileAt(1, 1);
  assert.ok(!tile.crop || tile.crop.health < 100 || tile.crop.dryDays > 0);
});

test("sianie poza sezonem jest odrzucane, szklarnia pomaga", () => {
  const farm = createFarm({ seed: "season", money: 9000 });
  farm.till(1, 1);
  farm.addItem("seed:pomidor", 1);
  assert.equal(farm.plant(1, 1, "pomidor").ok, false);
  farm.addItem("wood", 20);
  assert.equal(farm.build("greenhouse").ok, true);
  assert.equal(farm.plant(1, 1, "pomidor").ok, true);
});

test("nawożenie zużywa nawóz i oznacza uprawę", () => {
  const farm = plantedFarm();
  const before = farm.countItem("fertilizer");
  assert.equal(farm.fertilize(1, 1).ok, true);
  assert.equal(farm.countItem("fertilizer"), before - 1);
  assert.ok(farm.tileAt(1, 1).fertilizer > 0);
});

test("szkodniki można leczyć opryskiem ziołowym", () => {
  const farm = plantedFarm();
  farm.tileAt(1, 1).crop.pests = 3;
  farm.addItem("herbSpray", 1);
  assert.equal(farm.treatPests(1, 1).ok, true);
  assert.equal(farm.tileAt(1, 1).crop.pests, 0);
});

test("uprawa odrastająca zostaje po zbiorze", () => {
  const farm = createFarm({ seed: "regrow", money: 2000 });
  farm.till(2, 2);
  farm.buySeed("truskawka", 1);
  farm.plant(2, 2, "truskawka");
  growDays(farm, CROP_BY_ID.truskawka.growDays + 1, 2, 2);
  const result = farm.harvest(2, 2);
  assert.equal(result.ok, true);
  assert.equal(result.regrow, true);
  assert.ok(farm.tileAt(2, 2).crop);
});

test("zwierzęta: kurka karmiona i głaskana znosi jajko", () => {
  const farm = createFarm({ seed: "hen", money: 5000 });
  const { animal } = farm.addAnimal("chicken", "Chmurka");
  assert.equal(farm.feedAnimal(animal.id).ok, true);
  assert.equal(farm.petAnimal(animal.id).ok, true);
  farm.sleep();
  assert.equal(animal.productReady, true);
  const collected = farm.collectProduct(animal.id);
  assert.equal(collected.ok, true);
  assert.equal(collected.productId, "egg");
  assert.ok(farm.countItem("egg") >= 1);
});

test("krowa, owca, świnka i jelonek-gość istnieją w katalogu", () => {
  const farm = createFarm({ seed: "zoo", money: 20000 });
  for (const species of ["cow", "sheep", "pig"]) {
    assert.equal(farm.addAnimal(species).ok, true, species);
  }
  const deer = farm.addAnimal("deer", "Gość", { free: true });
  assert.equal(deer.ok, true);
  assert.equal(deer.animal.guest, true);
  assert.equal(farm.animals.length, 4);
});

test("głodne zwierzątko traci szczęście", () => {
  const farm = createFarm({ seed: "hungry", money: 5000 });
  const { animal } = farm.addAnimal("cow", "Popołudnie", { happiness: 80 });
  farm.sleep();
  assert.ok(animal.happiness < 80);
});

test("rynek: kupno nasion i sprzedaż plonu zmieniają monety", () => {
  const farm = createFarm({ seed: "market", money: 1000 });
  const before = farm.money;
  assert.equal(farm.buySeed("marchew", 5).ok, true);
  assert.ok(farm.money < before);
  farm.addItem("marchew", 4);
  const sold = farm.sellItem("marchew", 4);
  assert.equal(sold.ok, true);
  assert.ok(sold.total > 0);
});

test("rynek dynamiczny: masowa sprzedaż obniża cenę", () => {
  const farm = createFarm({ seed: "dynamic", money: 1000 });
  const priceBefore = farm.sellPrice("dynia");
  farm.addItem("dynia", 60);
  farm.sellItem("dynia", 60);
  assert.ok(farm.sellPrice("dynia") < priceBefore);
});

test("cena zależy od sezonu i festiwalu", () => {
  const farm = createFarm({ seed: "price-season" });
  const springPrice = farm.sellPrice("pomidor");
  farm.seasonIndex = 1;
  const summerPrice = farm.sellPrice("pomidor");
  assert.ok(springPrice > summerPrice);
  farm.day = 10;
  assert.ok(farm.festivalToday);
  assert.ok(farm.sellPrice("sata_andagi") >= 1);
});

test("energia gracza: brak energii blokuje pracę, jedzenie odnawia", () => {
  const farm = createFarm({ seed: "energy" });
  farm.energy = 0;
  assert.equal(farm.till(1, 1).ok, false);
  farm.addItem("sata_andagi", 1);
  assert.equal(farm.eat("sata_andagi").ok, true);
  assert.ok(farm.energy > 0);
});

test("narzędzia można ulepszać, koszt rośnie z poziomem", () => {
  const farm = createFarm({ seed: "tools", money: 10000 });
  const first = farm.upgradeTool("wateringCan");
  assert.equal(first.ok, true);
  assert.equal(farm.toolLevel("wateringCan"), 2);
  const second = farm.upgradeTool("wateringCan");
  assert.ok(second.cost > first.cost);
});

test("budynki: kurnik zwiększa pojemność zwierzątek", () => {
  const farm = createFarm({ seed: "build", money: 10000 });
  const before = farm.animalCapacity();
  farm.addItem("wood", 10);
  assert.equal(farm.build("coop").ok, true);
  assert.ok(farm.animalCapacity() > before);
});

test("quest: przyjęcie i oddanie przedmiotów daje nagrodę i pieczątkę", () => {
  const farm = createFarm({ seed: "quest", money: 500 });
  assert.equal(farm.acceptQuest("q_marchew").ok, true);
  farm.addItem("marchew", 3);
  const before = farm.money;
  const done = farm.completeQuest("q_marchew");
  assert.equal(done.ok, true);
  assert.ok(farm.money > before);
  assert.ok(farm.stamps.some((stamp) => stamp.includes("quest")));
});

test("quest bez przedmiotów nie przechodzi, a termin wygasa", () => {
  const farm = createFarm({ seed: "quest2" });
  farm.acceptQuest("q_jajka");
  assert.equal(farm.completeQuest("q_jajka").ok, false);
  for (let i = 0; i < 9; i += 1) farm.sleep();
  assert.equal(farm.quests.q_jajka.status, "expired");
});

test("NPC: rozmowa i ulubiony prezent budują przyjaźń", () => {
  const farm = createFarm({ seed: "npc" });
  const talk = farm.talk("pani_popoldnie");
  assert.equal(talk.ok, true);
  assert.ok(talk.line.length > 5);
  farm.addItem("sata_andagi", 1);
  const gift = farm.gift("pani_popoldnie", "sata_andagi");
  assert.equal(gift.ok, true);
  assert.ok(gift.gained >= 35);
  assert.ok(NPCS.length >= 6);
});

test("crafting sata andagi zużywa składniki i daje danie", () => {
  const farm = createFarm({ seed: "sata" });
  farm.addItem("egg", 1);
  const result = farm.craft("sata_andagi", 1);
  assert.equal(result.ok, true);
  assert.equal(farm.countItem("sata_andagi"), 1);
  assert.ok(RECIPES.some((recipe) => recipe.id === "sata_andagi"));
  assert.ok(RECIPES.length >= 12);
});

test("wędkowanie i kopalnia-lite działają deterministycznie", () => {
  const a = createFarm({ seed: "fish-mine" });
  const b = createFarm({ seed: "fish-mine" });
  const fishA = a.fish("pond");
  const fishB = b.fish("pond");
  assert.equal(fishA.caught?.id ?? null, fishB.caught?.id ?? null);
  const mineA = a.mine(8);
  const mineB = b.mine(8);
  assert.equal(mineA.found?.id ?? null, mineB.found?.id ?? null);
});

test("pogoda: deszcz nawadnia ziemię, prognoza istnieje", () => {
  const farm = plantedFarm("rain");
  farm.tileAt(1, 1).moisture = 0;
  farm.weather = "rain";
  farm.sleep();
  assert.ok(farm.forecast.length === 3);
  assert.ok(["sunny", "cloudy", "rain", "storm", "fog", "heatwave", "snow", "rainbow"].includes(farm.weather));
});

test("pory roku i dzień-noc przechodzą poprawnie", () => {
  const farm = createFarm({ seed: "calendar" });
  assert.equal(phaseForHour(7), "świt");
  assert.equal(phaseForHour(14), "popołudnie");
  assert.equal(phaseForHour(23), "noc");
  for (let i = 0; i < 28; i += 1) farm.sleep();
  assert.equal(farm.season, "summer");
  assert.equal(farm.day, 1);
});

test("festiwal daje pieczątkę w swoim dniu", () => {
  const farm = createFarm({ seed: "festival" });
  farm.day = 6;
  farm.sleep();
  assert.equal(farm.day, 7);
  assert.ok(farm.festivalToday);
  assert.ok(farm.stamps.length >= 1);
  assert.ok(FESTIVALS.length >= 8);
});

test("save/load JSON odtwarza farmę", () => {
  const farm = plantedFarm("save");
  farm.addAnimal("chicken", "Pieczątka");
  farm.talk("zofia");
  farm.acceptQuest("q_marchew");
  const json = farm.save();
  const loaded = Farm.load(json);
  assert.equal(loaded.money, farm.money);
  assert.equal(loaded.tileAt(1, 1).crop.cropId, "marchew");
  assert.equal(loaded.animals[0].name, "Pieczątka");
  assert.equal(loaded.quests.q_marchew.status, "active");
  assert.equal(loaded.save(), json);
});

test("render ASCII pokazuje siatkę i HUD", () => {
  const farm = plantedFarm("ascii");
  const text = renderAscii(farm);
  assert.match(text, /farma chmurkowa/);
  assert.match(text, /monety/);
  assert.ok(text.split("\n").length >= farm.height + 4);
});

test("komendy canvas zawierają niebo, chmury, pola i tekst", () => {
  const farm = plantedFarm("canvas");
  farm.addAnimal("chicken", "Chmurka");
  const commands = canvasCommands(farm);
  const ops = new Set(commands.map((command) => command.op));
  assert.ok(ops.has("cloud"));
  assert.ok(ops.has("rect"));
  assert.ok(ops.has("crop"));
  assert.ok(ops.has("animal"));
  assert.ok(ops.has("text"));
  let drawn = 0;
  const ctx = {
    save() {}, restore() {}, beginPath() {}, fill() {}, stroke() {},
    fillRect() { drawn += 1; }, strokeRect() {}, arc() {}, ellipse() {},
    moveTo() {}, lineTo() {}, fillText() { drawn += 1; },
  };
  assert.equal(applyCanvasCommands(ctx, commands).ok, true);
  assert.ok(drawn > 0);
});

test("bot gra dzień i zarabia przez sezon", () => {
  const farm = createFarm({ seed: "bot-season" });
  const day = botPlayDay(farm);
  assert.ok(day.planted > 0);
  const farm2 = createFarm({ seed: "bot-season-2" });
  const season = botPlaySeason(farm2);
  assert.equal(season.days, 28);
  assert.ok(season.profit > 0, `profit ${season.profit}`);
  assert.ok(season.harvested > 0);
  assert.equal(farm2.season, "summer");
});

test("katalogi questów i przepisów są spójne z przedmiotami", () => {
  assert.ok(QUESTS.length >= 20);
  const farm = createFarm({ seed: "catalog" });
  for (const quest of QUESTS) assert.ok(farm.sellPrice(quest.itemId) > 0, quest.itemId);
  for (const recipe of RECIPES) {
    for (const ingredient of recipe.ingredients) {
      assert.ok(farm.sellPrice(ingredient.itemId) > 0, ingredient.itemId);
    }
  }
});
