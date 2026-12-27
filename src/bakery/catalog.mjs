// catalog.mjs - dane piekarni: skladniki, przepisy, goscie, ulepszenia, questy, festiwale.
// Dane sa celowo oddzielone od logiki; silnik tylko je czyta i waliduje.

export const INGREDIENTS = [
  { id: "flour", name: "mąka pszenna", emoji: "🌾", cost: 2, shelfDays: 14, category: "sucha", sweetness: 0, fluff: 2 },
  { id: "rice-flour", name: "mąka ryżowa", emoji: "🍚", cost: 3, shelfDays: 14, category: "sucha", sweetness: 1, fluff: 3 },
  { id: "sugar", name: "cukier", emoji: "🍬", cost: 2, shelfDays: 30, category: "slodka", sweetness: 5, fluff: 0 },
  { id: "brown-sugar", name: "cukier trzcinowy", emoji: "🟤", cost: 3, shelfDays: 30, category: "slodka", sweetness: 5, fluff: 0 },
  { id: "egg", name: "jajko", emoji: "🥚", cost: 3, shelfDays: 5, category: "swieza", sweetness: 0, fluff: 3 },
  { id: "milk", name: "mleko", emoji: "🥛", cost: 3, shelfDays: 4, category: "swieza", sweetness: 1, fluff: 2 },
  { id: "butter", name: "masło", emoji: "🧈", cost: 5, shelfDays: 7, category: "swieza", sweetness: 0, fluff: 1 },
  { id: "cream", name: "śmietanka", emoji: "🍦", cost: 5, shelfDays: 3, category: "swieza", sweetness: 2, fluff: 4 },
  { id: "yeast", name: "drożdże", emoji: "🫧", cost: 2, shelfDays: 6, category: "sucha", sweetness: 0, fluff: 5 },
  { id: "baking-powder", name: "proszek do pieczenia", emoji: "✨", cost: 2, shelfDays: 30, category: "sucha", sweetness: 0, fluff: 4 },
  { id: "matcha", name: "matcha", emoji: "🍵", cost: 6, shelfDays: 20, category: "smak", sweetness: 0, fluff: 1 },
  { id: "strawberry", name: "truskawka", emoji: "🍓", cost: 5, shelfDays: 3, category: "owoc", sweetness: 4, fluff: 0 },
  { id: "sakura", name: "kwiat wiśni", emoji: "🌸", cost: 7, shelfDays: 4, category: "smak", sweetness: 2, fluff: 1 },
  { id: "honey", name: "miód", emoji: "🍯", cost: 6, shelfDays: 30, category: "slodka", sweetness: 6, fluff: 0 },
  { id: "chocolate", name: "czekolada", emoji: "🍫", cost: 6, shelfDays: 20, category: "smak", sweetness: 4, fluff: 0 },
  { id: "azuki", name: "pasta azuki", emoji: "🫘", cost: 5, shelfDays: 10, category: "smak", sweetness: 4, fluff: 1 },
  { id: "mochi", name: "mochi", emoji: "🍡", cost: 6, shelfDays: 5, category: "swieza", sweetness: 3, fluff: 5 },
  { id: "cloud-cream", name: "chmurkowy krem", emoji: "☁️", cost: 8, shelfDays: 2, category: "swieza", sweetness: 3, fluff: 6 },
  { id: "lemon", name: "cytryna", emoji: "🍋", cost: 3, shelfDays: 7, category: "owoc", sweetness: 1, fluff: 0 },
  { id: "vanilla", name: "wanilia", emoji: "🌼", cost: 7, shelfDays: 30, category: "smak", sweetness: 2, fluff: 0 },
  { id: "cinnamon", name: "cynamon", emoji: "🪵", cost: 4, shelfDays: 30, category: "smak", sweetness: 1, fluff: 0 },
  { id: "cheese", name: "serek śmietankowy", emoji: "🧀", cost: 6, shelfDays: 5, category: "swieza", sweetness: 1, fluff: 2 },
];

export const INGREDIENT_BY_ID = Object.fromEntries(INGREDIENTS.map((i) => [i.id, i]));

// temp = idealna temperatura pieca (C), minutes = idealny czas, tolerance = jak wybaczajacy przepis
export const RECIPES = [
  {
    id: "sata-andagi", name: "sata andagi", emoji: "🍩", level: 1, price: 14,
    ingredients: { flour: 2, sugar: 1, egg: 1 }, temp: 170, minutes: 12, tolerance: 22,
    tags: ["klasyk", "osaka"], sweetness: 4, fluff: 3,
  },
  {
    id: "sata-brown", name: "sata andagi trzcinowe", emoji: "🟤", level: 2, price: 18,
    ingredients: { flour: 2, "brown-sugar": 1, egg: 1, milk: 1 }, temp: 168, minutes: 13, tolerance: 20,
    tags: ["klasyk", "slodkie"], sweetness: 5, fluff: 3,
  },
  {
    id: "cloud-bun", name: "chmurkowa bułeczka", emoji: "☁️", level: 1, price: 16,
    ingredients: { flour: 2, yeast: 1, milk: 1, sugar: 1 }, temp: 180, minutes: 18, tolerance: 24,
    tags: ["chmura", "puszyste"], sweetness: 2, fluff: 6,
  },
  {
    id: "cloud-cake", name: "ciasto chmurka", emoji: "🍰", level: 3, price: 30,
    ingredients: { flour: 2, egg: 2, cream: 1, "cloud-cream": 1, sugar: 1 }, temp: 165, minutes: 28, tolerance: 14,
    tags: ["chmura", "tort"], sweetness: 4, fluff: 7,
  },
  {
    id: "matcha-roll", name: "roladka matcha", emoji: "🍵", level: 2, price: 22,
    ingredients: { flour: 2, matcha: 1, cream: 1, sugar: 1 }, temp: 175, minutes: 20, tolerance: 16,
    tags: ["matcha"], sweetness: 2, fluff: 4,
  },
  {
    id: "strawberry-tart", name: "tarta truskawkowa", emoji: "🍓", level: 2, price: 26,
    ingredients: { flour: 2, butter: 1, strawberry: 2, sugar: 1 }, temp: 185, minutes: 22, tolerance: 15,
    tags: ["owoc", "tarta"], sweetness: 5, fluff: 2,
  },
  {
    id: "sakura-mochi-bun", name: "bułeczka sakura mochi", emoji: "🌸", level: 3, price: 28,
    ingredients: { "rice-flour": 2, mochi: 1, sakura: 1, sugar: 1 }, temp: 160, minutes: 16, tolerance: 13,
    tags: ["sakura", "mochi"], sweetness: 4, fluff: 6,
  },
  {
    id: "honey-toast", name: "tost miodowy", emoji: "🍯", level: 1, price: 24,
    ingredients: { flour: 2, yeast: 1, honey: 1, butter: 1 }, temp: 190, minutes: 14, tolerance: 20,
    tags: ["miod"], sweetness: 5, fluff: 3,
  },
  {
    id: "choco-croissant", name: "rogalik czekoladowy", emoji: "🥐", level: 3, price: 27,
    ingredients: { flour: 2, butter: 2, chocolate: 1, yeast: 1 }, temp: 200, minutes: 20, tolerance: 12,
    tags: ["czekolada"], sweetness: 4, fluff: 5,
  },
  {
    id: "azuki-donut", name: "pączek azuki", emoji: "🫘", level: 2, price: 20,
    ingredients: { flour: 2, azuki: 1, sugar: 1, yeast: 1 }, temp: 172, minutes: 15, tolerance: 18,
    tags: ["azuki", "klasyk"], sweetness: 4, fluff: 4,
  },
  {
    id: "lemon-cloud", name: "cytrynowa chmurka", emoji: "🍋", level: 2, price: 31,
    ingredients: { flour: 1, egg: 2, lemon: 1, sugar: 1, "cloud-cream": 1 }, temp: 162, minutes: 24, tolerance: 14,
    tags: ["chmura", "cytryna"], sweetness: 3, fluff: 7,
  },
  {
    id: "vanilla-pudding-bun", name: "bułeczka waniliowa", emoji: "🌼", level: 2, price: 21,
    ingredients: { flour: 2, vanilla: 1, milk: 1, egg: 1, sugar: 1 }, temp: 178, minutes: 19, tolerance: 17,
    tags: ["wanilia"], sweetness: 3, fluff: 4,
  },
  {
    id: "cinnamon-swirl", name: "ślimaczek cynamonowy", emoji: "🌀", level: 1, price: 25,
    ingredients: { flour: 2, cinnamon: 1, sugar: 1, butter: 1, yeast: 1 }, temp: 185, minutes: 21, tolerance: 18,
    tags: ["cynamon"], sweetness: 4, fluff: 4,
  },
  {
    id: "cheesecake-cup", name: "serniczek w kubku", emoji: "🧀", level: 3, price: 29,
    ingredients: { cheese: 2, egg: 1, sugar: 1, cream: 1 }, temp: 155, minutes: 32, tolerance: 11,
    tags: ["sernik"], sweetness: 3, fluff: 5,
  },
  {
    id: "stamp-cookie", name: "ciasteczko pieczątka", emoji: "🐾", level: 1, price: 13,
    ingredients: { flour: 2, butter: 1, sugar: 1 }, temp: 175, minutes: 11, tolerance: 26,
    tags: ["pieczatka", "klasyk"], sweetness: 3, fluff: 1,
  },
  {
    id: "deer-bread", name: "chlebek jelonka", emoji: "🦌", level: 2, price: 19,
    ingredients: { flour: 3, yeast: 1, milk: 1, honey: 1 }, temp: 195, minutes: 26, tolerance: 16,
    tags: ["jelonek"], sweetness: 2, fluff: 4,
  },
  {
    id: "rainy-day-bun", name: "bułeczka na deszcz", emoji: "🌧️", level: 1, price: 14,
    ingredients: { flour: 2, "baking-powder": 1, milk: 1, cinnamon: 1 }, temp: 180, minutes: 17, tolerance: 22,
    tags: ["deszcz"], sweetness: 2, fluff: 4,
  },
  {
    id: "festival-sata-tower", name: "wieża sata festiwalowa", emoji: "🗼", level: 4, price: 48,
    ingredients: { flour: 4, sugar: 2, egg: 2, honey: 1, sakura: 1 }, temp: 170, minutes: 20, tolerance: 10,
    tags: ["festiwal", "klasyk", "osaka"], sweetness: 6, fluff: 4,
  },
  {
    id: "moon-mochi", name: "księżycowe mochi", emoji: "🌙", level: 4, price: 38,
    ingredients: { "rice-flour": 2, mochi: 2, azuki: 1, "cloud-cream": 1 }, temp: 150, minutes: 18, tolerance: 10,
    tags: ["mochi", "noc"], sweetness: 4, fluff: 7,
  },
  {
    id: "rainbow-cloud-roll", name: "tęczowa rolka chmur", emoji: "🌈", level: 5, price: 55,
    ingredients: { flour: 2, strawberry: 1, matcha: 1, sakura: 1, cream: 1, sugar: 1 },
    temp: 168, minutes: 25, tolerance: 9, tags: ["chmura", "festiwal"], sweetness: 5, fluff: 7,
  },
  {
    id: "matcha-sata", name: "sata andagi matcha", emoji: "🍵", level: 3, price: 24,
    ingredients: { flour: 2, matcha: 1, sugar: 1, egg: 1 }, temp: 169, minutes: 12, tolerance: 15,
    tags: ["klasyk", "matcha", "osaka"], sweetness: 3, fluff: 3,
  },
  {
    id: "strawberry-sata", name: "sata andagi truskawkowe", emoji: "🍓", level: 3, price: 25,
    ingredients: { flour: 2, strawberry: 1, sugar: 1, egg: 1 }, temp: 169, minutes: 12, tolerance: 15,
    tags: ["klasyk", "owoc", "osaka"], sweetness: 5, fluff: 3,
  },
  {
    id: "sleepy-pillow-cake", name: "ciasto poduszka", emoji: "💤", level: 2, price: 38,
    ingredients: { flour: 1, egg: 2, cream: 1, vanilla: 1, "cloud-cream": 1 }, temp: 158, minutes: 27, tolerance: 13,
    tags: ["chmura", "drzemka"], sweetness: 3, fluff: 8,
  },
  {
    id: "paw-print-pie", name: "placek łapka", emoji: "🐾", level: 2, price: 22,
    ingredients: { flour: 2, butter: 1, chocolate: 1, sugar: 1 }, temp: 182, minutes: 23, tolerance: 16,
    tags: ["pieczatka", "czekolada"], sweetness: 4, fluff: 2,
  },
];

export const RECIPE_BY_ID = Object.fromEntries(RECIPES.map((r) => [r.id, r]));

// patience = minuty cierpliwosci bazowej, tip = mnoznik napiwku, favTags/favRecipes wplywaja na zamowienia
export const CUSTOMER_ARCHETYPES = [
  { id: "osaka", name: "osaka", emoji: "☁️", patience: 45, tip: 1.5, budget: 60, favTags: ["osaka", "chmura"], minGrade: "C", weight: 10 },
  { id: "deer", name: "jelonek-gość", emoji: "🦌", patience: 35, tip: 1.3, budget: 45, favTags: ["jelonek", "miod"], minGrade: "C", weight: 8 },
  { id: "student", name: "uczennica", emoji: "🎒", patience: 18, tip: 0.8, budget: 25, favTags: ["klasyk", "pieczatka"], minGrade: "D", weight: 14 },
  { id: "teacher", name: "nauczycielka", emoji: "🏫", patience: 25, tip: 1.1, budget: 40, favTags: ["matcha", "wanilia"], minGrade: "B", weight: 8 },
  { id: "grandma", name: "babcia", emoji: "👵", patience: 40, tip: 1.2, budget: 35, favTags: ["klasyk", "cynamon"], minGrade: "C", weight: 9 },
  { id: "cat", name: "kot sąsiada", emoji: "🐱", patience: 12, tip: 0.5, budget: 18, favTags: ["chmura"], minGrade: "D", weight: 7 },
  { id: "tourist", name: "turystka", emoji: "📷", patience: 22, tip: 1.4, budget: 70, favTags: ["festiwal", "sakura"], minGrade: "B", weight: 8 },
  { id: "salaryman", name: "pan z pociągu", emoji: "🚃", patience: 10, tip: 1.0, budget: 30, favTags: ["klasyk"], minGrade: "C", weight: 10 },
  { id: "artist", name: "artystka", emoji: "🎨", patience: 30, tip: 1.25, budget: 50, favTags: ["sakura", "chmura", "noc"], minGrade: "A", weight: 6 },
  { id: "child", name: "dziecko z balonikiem", emoji: "🎈", patience: 14, tip: 0.6, budget: 20, favTags: ["owoc", "czekolada", "pieczatka"], minGrade: "D", weight: 10 },
  { id: "baker-rival", name: "rywalka piekarka", emoji: "👩‍🍳", patience: 20, tip: 0.9, budget: 55, favTags: ["tort", "sernik"], minGrade: "A", weight: 4 },
  { id: "sleepy", name: "śpioch", emoji: "💤", patience: 50, tip: 1.0, budget: 32, favTags: ["drzemka", "chmura"], minGrade: "C", weight: 6 },
];

export const ARCHETYPE_BY_ID = Object.fromEntries(CUSTOMER_ARCHETYPES.map((a) => [a.id, a]));

export const UPGRADES = [
  { id: "oven-2", name: "drugi piec", emoji: "🔥", cost: 180, maxLevel: 3, effect: "ovenSlots", perLevel: 1, desc: "+1 miejsce w piecu" },
  { id: "oven-precise", name: "precyzyjny termostat", emoji: "🌡️", cost: 140, maxLevel: 3, effect: "tempTolerance", perLevel: 4, desc: "piec wybacza temperature" },
  { id: "counter-big", name: "większa witryna", emoji: "🪟", cost: 120, maxLevel: 3, effect: "counterSlots", perLevel: 6, desc: "+6 miejsc na wypieki" },
  { id: "comfy-chairs", name: "miękkie krzesła", emoji: "🪑", cost: 100, maxLevel: 3, effect: "patience", perLevel: 6, desc: "goscie czekaja dluzej" },
  { id: "cloud-sign", name: "szyld chmurka", emoji: "☁️", cost: 90, maxLevel: 3, effect: "footfall", perLevel: 0.15, desc: "wiecej gosci z ulicy" },
  { id: "stamp-album", name: "album pieczątek", emoji: "📔", cost: 80, maxLevel: 2, effect: "stampBonus", perLevel: 0.2, desc: "pieczatki daja wiecej" },
  { id: "fridge", name: "lodówka chmur", emoji: "🧊", cost: 130, maxLevel: 2, effect: "shelfBonus", perLevel: 2, desc: "skladniki zyja dluzej" },
  { id: "mixer", name: "mikser mofumofu", emoji: "🌀", cost: 150, maxLevel: 3, effect: "qualityBonus", perLevel: 2, desc: "+jakosc wypiekow" },
  { id: "deer-corner", name: "kącik jelonka", emoji: "🦌", cost: 110, maxLevel: 1, effect: "deerVisits", perLevel: 1, desc: "jelonek wpada czesciej" },
  { id: "sata-fryer", name: "frytownica sata", emoji: "🍩", cost: 160, maxLevel: 2, effect: "sataBonus", perLevel: 5, desc: "sata andagi smakuja lepiej" },
  { id: "delivery-bike", name: "rower dostawczy", emoji: "🚲", cost: 170, maxLevel: 2, effect: "delivery", perLevel: 1, desc: "zamowienia na wynos" },
  { id: "music-box", name: "pozytywka", emoji: "🎵", cost: 95, maxLevel: 2, effect: "happyBonus", perLevel: 0.1, desc: "goscie sa milsi" },
  { id: "garden", name: "ogródek sakury", emoji: "🌸", cost: 200, maxLevel: 2, effect: "sakuraDiscount", perLevel: 0.25, desc: "tansza sakura i truskawki" },
  { id: "recipe-book", name: "księga przepisów", emoji: "📖", cost: 120, maxLevel: 2, effect: "xpBonus", perLevel: 0.25, desc: "szybciej rosnie poziom" },
];

export const UPGRADE_BY_ID = Object.fromEntries(UPGRADES.map((u) => [u.id, u]));

// kind: serve | bake | gradeS | stamps | coins | festival | deer | combo
export const QUESTS = [
  { id: "q-first-sata", name: "pierwsze sata", emoji: "🍩", kind: "bake", target: 3, recipeTag: "osaka", rewardCoins: 30, rewardStamps: 1, level: 1 },
  { id: "q-happy-10", name: "dziesięciu uśmiechów", emoji: "😊", kind: "serve", target: 10, rewardCoins: 45, rewardStamps: 1, level: 1 },
  { id: "q-grade-s", name: "gwiazdka S", emoji: "🌟", kind: "gradeS", target: 1, rewardCoins: 60, rewardStamps: 2, level: 2 },
  { id: "q-stamps-5", name: "pięć pieczątek", emoji: "🐾", kind: "stamps", target: 5, rewardCoins: 40, rewardStamps: 0, level: 1 },
  { id: "q-clouds", name: "chmurkowy dzień", emoji: "☁️", kind: "bake", target: 6, recipeTag: "chmura", rewardCoins: 70, rewardStamps: 2, level: 2 },
  { id: "q-deer-friend", name: "przyjaciel jelonka", emoji: "🦌", kind: "deer", target: 3, rewardCoins: 55, rewardStamps: 2, level: 1 },
  { id: "q-rich-day", name: "pełna kasa", emoji: "🪙", kind: "coins", target: 300, rewardCoins: 50, rewardStamps: 1, level: 2 },
  { id: "q-festival", name: "festiwalowy stół", emoji: "🎪", kind: "festival", target: 8, rewardCoins: 120, rewardStamps: 3, level: 3 },
  { id: "q-combo", name: "szybkie ręce", emoji: "⚡", kind: "combo", target: 5, rewardCoins: 65, rewardStamps: 1, level: 2 },
  { id: "q-matcha", name: "zielona godzina", emoji: "🍵", kind: "bake", target: 5, recipeTag: "matcha", rewardCoins: 75, rewardStamps: 2, level: 3 },
  { id: "q-serve-50", name: "pół setki gości", emoji: "🌸", kind: "serve", target: 50, rewardCoins: 180, rewardStamps: 4, level: 3 },
  { id: "q-sata-master", name: "mistrzyni sata", emoji: "👑", kind: "bake", target: 25, recipeTag: "osaka", rewardCoins: 220, rewardStamps: 5, level: 4 },
];

export const QUEST_BY_ID = Object.fromEntries(QUESTS.map((q) => [q.id, q]));

export const FESTIVALS = [
  { id: "sakura-week", name: "tydzień sakury", emoji: "🌸", everyDays: 7, offset: 3, tag: "sakura", priceBonus: 0.35, footfallBonus: 0.5 },
  { id: "sata-day", name: "dzień sata andagi", emoji: "🍩", everyDays: 5, offset: 1, tag: "osaka", priceBonus: 0.4, footfallBonus: 0.4 },
  { id: "cloud-fair", name: "jarmark chmur", emoji: "☁️", everyDays: 9, offset: 4, tag: "chmura", priceBonus: 0.3, footfallBonus: 0.6 },
  { id: "stamp-rally", name: "rajd pieczątek", emoji: "🐾", everyDays: 6, offset: 2, tag: "pieczatka", priceBonus: 0.2, footfallBonus: 0.35 },
  { id: "moon-night", name: "księżycowa noc", emoji: "🌙", everyDays: 11, offset: 6, tag: "noc", priceBonus: 0.45, footfallBonus: 0.25 },
  { id: "deer-picnic", name: "piknik jelonka", emoji: "🦌", everyDays: 8, offset: 5, tag: "jelonek", priceBonus: 0.25, footfallBonus: 0.45 },
];

export const NPCS = [
  {
    id: "osaka", name: "osaka", emoji: "☁️", role: "stała gościni",
    likes: ["sata-andagi", "cloud-bun"], dislikes: [],
    lines: ["sata andagi... okrągłe jak chmurka (˶ᵔᵕᵔ˶)", "piec szumi jak deszcz...", "jeszcze jedno, powoli powoli"],
  },
  {
    id: "deer", name: "jelonek-gość", emoji: "🦌", role: "gość z lasu",
    likes: ["deer-bread", "honey-toast"], dislikes: ["choco-croissant"],
    lines: ["*wącha chlebek* 🦌", "*kiwa uszami z radości*", "*zostawia pieczątkę kopytkiem*"],
  },
  {
    id: "chiyo", name: "chiyo-chan", emoji: "🎒", role: "pomocnica",
    likes: ["stamp-cookie", "strawberry-tart"], dislikes: [],
    lines: ["mogę pomóc z pieczątkami!", "dzisiaj wszystko pachnie wanilią", "kolejka jest miła, prawda?"],
  },
  {
    id: "tomo", name: "tomo", emoji: "⚡", role: "głośna klientka",
    likes: ["festival-sata-tower", "choco-croissant"], dislikes: ["rainy-day-bun"],
    lines: ["dawaj największe sata!", "szybciej, szybciej, festiwal!", "to ja zjadłam trzy. i co?"],
  },
  {
    id: "yomi", name: "yomi", emoji: "📚", role: "smakoszka",
    likes: ["matcha-roll", "cheesecake-cup"], dislikes: ["festival-sata-tower"],
    lines: ["matcha jest w sam raz gorzka", "kalorie? nie znam", "jakość S. notuję to"],
  },
  {
    id: "sakaki", name: "sakaki", emoji: "🐱", role: "cicha gościni",
    likes: ["cloud-cake", "sakura-mochi-bun"], dislikes: [],
    lines: ["...urocze", "*patrzy na ciasto w kształcie kota*", "...jeszcze jedno"],
  },
  {
    id: "kagura", name: "kagura", emoji: "🏃", role: "sportsmenka",
    likes: ["azuki-donut", "deer-bread"], dislikes: [],
    lines: ["po treningu smakuje najlepiej!", "jeszcze okrążenie i sata!", "energia!"],
  },
  {
    id: "baker-bot", name: "bot piekarz mofu", emoji: "🤖", role: "pomocnik pieca",
    likes: ["sata-andagi"], dislikes: [],
    lines: ["temperatura stabilna. mofu", "partia gotowa za 2 minuty", "wykryto zapach szczęścia"],
  },
];

export const NPC_BY_ID = Object.fromEntries(NPCS.map((n) => [n.id, n]));

export const STAMP_KINDS = [
  { id: "paw", name: "łapka", emoji: "🐾", rarity: "zwykla", value: 1 },
  { id: "cloud", name: "chmurka", emoji: "☁️", rarity: "zwykla", value: 1 },
  { id: "sakura", name: "sakura", emoji: "🌸", rarity: "rzadka", value: 3 },
  { id: "deer", name: "kopytko jelonka", emoji: "🦌", rarity: "rzadka", value: 3 },
  { id: "sata", name: "złote sata", emoji: "🍩", rarity: "legendarna", value: 8 },
  { id: "star", name: "gwiazdka S", emoji: "🌟", rarity: "legendarna", value: 8 },
];

export const WEATHERS = [
  { id: "sunny", name: "słonecznie", emoji: "☀️", footfall: 1.15, patience: 1.0, favTag: "owoc" },
  { id: "cloudy", name: "chmurki", emoji: "☁️", footfall: 1.0, patience: 1.1, favTag: "chmura" },
  { id: "rain", name: "deszcz", emoji: "🌧️", footfall: 0.75, patience: 1.25, favTag: "deszcz" },
  { id: "sakura-wind", name: "wiatr sakury", emoji: "🌸", footfall: 1.25, patience: 1.05, favTag: "sakura" },
  { id: "snow", name: "śnieżek", emoji: "❄️", footfall: 0.85, patience: 1.2, favTag: "cynamon" },
];

export function ingredientCost(recipe) {
  let total = 0;
  for (const [id, qty] of Object.entries(recipe.ingredients)) {
    const ing = INGREDIENT_BY_ID[id];
    if (ing) total += ing.cost * qty;
  }
  return total;
}

export function recipeMargin(recipe) {
  return recipe.price - ingredientCost(recipe);
}

export function recipesForLevel(level) {
  return RECIPES.filter((r) => r.level <= level);
}

export function recipesWithTag(tag) {
  return RECIPES.filter((r) => r.tags.includes(tag));
}

export function validateCatalog() {
  const problems = [];
  const seen = new Set();
  for (const ing of INGREDIENTS) {
    if (seen.has(ing.id)) problems.push(`duplikat skladnika ${ing.id}`);
    seen.add(ing.id);
    if (ing.cost <= 0) problems.push(`skladnik ${ing.id} ma zly koszt`);
    if (ing.shelfDays <= 0) problems.push(`skladnik ${ing.id} ma zla trwalosc`);
  }
  seen.clear();
  for (const recipe of RECIPES) {
    if (seen.has(recipe.id)) problems.push(`duplikat przepisu ${recipe.id}`);
    seen.add(recipe.id);
    for (const ingId of Object.keys(recipe.ingredients)) {
      if (!INGREDIENT_BY_ID[ingId]) problems.push(`przepis ${recipe.id} uzywa nieznanego ${ingId}`);
    }
    if (recipe.temp < 120 || recipe.temp > 240) problems.push(`przepis ${recipe.id} zla temperatura`);
    if (recipe.minutes <= 0) problems.push(`przepis ${recipe.id} zly czas`);
    if (recipe.price <= ingredientCost(recipe)) problems.push(`przepis ${recipe.id} bez marzy`);
  }
  for (const arch of CUSTOMER_ARCHETYPES) {
    if (arch.patience <= 0) problems.push(`archetyp ${arch.id} bez cierpliwosci`);
    if (!arch.favTags.length) problems.push(`archetyp ${arch.id} bez ulubionych tagow`);
  }
  for (const quest of QUESTS) {
    if (quest.target <= 0) problems.push(`quest ${quest.id} zly cel`);
  }
  for (const npc of NPCS) {
    for (const like of npc.likes) {
      if (!RECIPE_BY_ID[like]) problems.push(`npc ${npc.id} lubi nieznany przepis ${like}`);
    }
  }
  return problems;
}
