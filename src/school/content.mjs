export const SCHOOL_NAME = "Cloudbell School";
export const MASCOT = "Piko the guest deer";
export const SUBJECT_DEFS = [
  { id: "math", name: "Mathematics", short: "MATH", room: "2-A", color: "#7fb2e5", difficulty: 0.65, credits: 4, prereq: [], skills: ["algebra", "geometry", "logic"] },
  { id: "language", name: "Language & Stories", short: "LANG", room: "1-B", color: "#f2a7c3", difficulty: 0.4, credits: 4, prereq: [], skills: ["reading", "writing", "vocabulary"] },
  { id: "science", name: "Science Lab", short: "SCI", room: "Lab 1", color: "#8fd6a8", difficulty: 0.6, credits: 4, prereq: ["math"], skills: ["experiment", "observation", "data"] },
  { id: "history", name: "History & Maps", short: "HIST", room: "1-C", color: "#e8c07d", difficulty: 0.45, credits: 3, prereq: ["language"], skills: ["timeline", "maps", "memory"] },
  { id: "art", name: "Art & Clouds", short: "ART", room: "Atelier", color: "#c3a6e8", difficulty: 0.3, credits: 2, prereq: [], skills: ["drawing", "color", "craft"] },
  { id: "music", name: "Music Room", short: "MUS", room: "Hall B", color: "#f4b183", difficulty: 0.35, credits: 2, prereq: [], skills: ["rhythm", "melody", "ensemble"] },
  { id: "pe", name: "PE & Breeze", short: "PE", room: "Gym", color: "#7fd1c8", difficulty: 0.25, credits: 2, prereq: [], skills: ["stamina", "teamwork", "balance"] },
  { id: "cooking", name: "Home Cooking", short: "COOK", room: "Kitchen", color: "#f7d08a", difficulty: 0.35, credits: 2, prereq: ["science"], skills: ["sata-andagi", "safety", "taste"] },
  { id: "coding", name: "Paw Coding", short: "CODE", room: "PC Room", color: "#93a5e8", difficulty: 0.7, credits: 3, prereq: ["math", "language"], skills: ["loops", "debugging", "design"] },
  { id: "astronomy", name: "Sky & Stars", short: "SKY", room: "Roof", color: "#a8b8e8", difficulty: 0.55, credits: 2, prereq: ["science"], skills: ["constellations", "weather", "clouds"] },
];
export const CLUB_DEFS = [
  { id: "cloud-watch", name: "Cloud Watching Club", room: "Roof", day: 1, capacity: 14, subject: "astronomy", vibe: "dreamy", cost: 0 },
  { id: "sata-andagi", name: "Sata Andagi Society", room: "Kitchen", day: 2, capacity: 12, subject: "cooking", vibe: "warm", cost: 30 },
  { id: "stamp-press", name: "Stamp Press Club", room: "Atelier", day: 3, capacity: 10, subject: "art", vibe: "crafty", cost: 20 },
  { id: "logic-puzzle", name: "Logic Puzzle Circle", room: "2-A", day: 4, capacity: 16, subject: "math", vibe: "quiet", cost: 0 },
  { id: "deer-friends", name: "Deer Friends Patrol", room: "Courtyard", day: 5, capacity: 12, subject: "pe", vibe: "gentle", cost: 0 },
  { id: "tiny-band", name: "Tiny Bell Band", room: "Hall B", day: 2, capacity: 18, subject: "music", vibe: "bright", cost: 15 },
  { id: "story-roof", name: "Rooftop Story Club", room: "Library", day: 3, capacity: 14, subject: "language", vibe: "cozy", cost: 0 },
  { id: "paw-code", name: "Paw Code Club", room: "PC Room", day: 4, capacity: 15, subject: "coding", vibe: "curious", cost: 0 },
];
export const SHOP_DEFS = [
  { id: "sata-andagi", name: "Sata andagi (3 pc)", price: 60, kind: "food", energy: 18, mood: 8, stock: 20 },
  { id: "cloud-milk", name: "Cloud milk", price: 45, kind: "food", energy: 10, mood: 4, stock: 24 },
  { id: "stamp-ink", name: "Stamp ink pad", price: 90, kind: "tool", energy: 0, mood: 2, stock: 8 },
  { id: "cute-notebook", name: "Cloud notebook", price: 120, kind: "study", energy: 0, mood: 3, stock: 10 },
  { id: "pencil-set", name: "Pastel pencil set", price: 80, kind: "study", energy: 0, mood: 2, stock: 15 },
  { id: "deer-cookie", name: "Deer cookie", price: 50, kind: "gift", energy: 6, mood: 6, stock: 18 },
  { id: "umbrella", name: "Sky umbrella", price: 260, kind: "tool", energy: 0, mood: 5, stock: 5 },
  { id: "festival-ribbon", name: "Festival ribbon", price: 150, kind: "gift", energy: 0, mood: 9, stock: 9 },
  { id: "bento", name: "Courtyard bento", price: 180, kind: "food", energy: 32, mood: 6, stock: 12 },
  { id: "focus-tea", name: "Focus tea", price: 70, kind: "food", energy: 8, mood: 3, stock: 16 },
];
export const FIRST_NAMES = ["Momo", "Sora", "Hina", "Yui", "Ren", "Kiko", "Tama", "Nana", "Peco", "Mugi", "Aoi", "Rin", "Suzu", "Hoshi", "Kumo", "Piko", "Mimi", "Toto", "Yuki", "Hana", "Saki", "Niko", "Runa", "Mao"];
export const LAST_NAMES = ["Aozora", "Hoshino", "Kumota", "Sakurai", "Mizuno", "Tanpopo", "Yumeno", "Kazama", "Hidaka", "Sorachi", "Amane", "Kirino", "Nagisa", "Umino", "Hikari", "Morino"];
export const TRAITS = ["dreamy", "cheerful", "quiet", "curious", "gentle", "stubborn", "sleepy", "bright", "clumsy", "kind", "focused", "playful"];
export const HOBBIES = ["cloud shapes", "stamp collecting", "baking", "puzzles", "sketching deer", "tiny songs", "star maps", "code doodles", "paper planes", "flower pressing"];
export const WEATHERS = [
  { id: "sunny", name: "sunny", mood: 4, energy: 2, outdoor: 1.2 },
  { id: "cloudy", name: "soft clouds", mood: 2, energy: 0, outdoor: 1.0 },
  { id: "breeze", name: "breezy", mood: 3, energy: 3, outdoor: 1.1 },
  { id: "rain", name: "gentle rain", mood: -2, energy: -2, outdoor: 0.6 },
  { id: "rainbow", name: "rainbow after rain", mood: 8, energy: 4, outdoor: 1.3 },
  { id: "fog", name: "morning fog", mood: 0, energy: -3, outdoor: 0.8 },
];
export const STAMP_DEFS = [
  { id: "first-day", name: "First Day Stamp", icon: "☁", hint: "Finish your first school day" },
  { id: "sata-friend", name: "Sata Andagi Friend", icon: "●", hint: "Eat sata andagi 5 times" },
  { id: "cloud-watcher", name: "Cloud Watcher", icon: "☁", hint: "Watch clouds 7 times" },
  { id: "deer-guest", name: "Deer Guest Stamp", icon: "♡", hint: "Meet the guest deer 3 times" },
  { id: "quiz-star", name: "Quiz Star", icon: "★", hint: "Win 5 mini-games" },
  { id: "kind-heart", name: "Kind Heart", icon: "♥", hint: "Reach 3 close friends" },
  { id: "festival-hero", name: "Festival Hero", icon: "✿", hint: "Help the festival reach 80" },
  { id: "saver", name: "Pocket Saver", icon: "◎", hint: "Hold 1000 coins at once" },
  { id: "club-regular", name: "Club Regular", icon: "♪", hint: "Attend club 8 times" },
  { id: "perfect-week", name: "Perfect Week", icon: "✦", hint: "No missed homework for a week" },
];
export const QUEST_TEMPLATES = [
  { id: "help-carry", title: "Help carry stamp boxes", kind: "help", rewardCoins: 80, rewardStamp: null, energy: 8 },
  { id: "find-ribbon", title: "Find a lost festival ribbon", kind: "search", rewardCoins: 60, rewardStamp: null, energy: 6 },
  { id: "deer-snack", title: "Bring a snack for the guest deer", kind: "deer", rewardCoins: 40, rewardStamp: "deer-guest", energy: 5 },
  { id: "cloud-photo", title: "Sketch three cloud shapes", kind: "cloud", rewardCoins: 50, rewardStamp: "cloud-watcher", energy: 4 },
  { id: "tutor-friend", title: "Tutor a friend after class", kind: "study", rewardCoins: 90, rewardStamp: null, energy: 10 },
  { id: "bake-batch", title: "Bake a sata andagi batch", kind: "cook", rewardCoins: 70, rewardStamp: "sata-friend", energy: 9 },
];
export const FESTIVAL_STALLS = [
  { id: "sata-stall", name: "Sata Andagi Stall", club: "sata-andagi", basePrice: 70 },
  { id: "stamp-stall", name: "Stamp Rally Booth", club: "stamp-press", basePrice: 40 },
  { id: "cloud-cafe", name: "Cloud Cafe", club: "cloud-watch", basePrice: 90 },
  { id: "deer-photo", name: "Deer Photo Corner", club: "deer-friends", basePrice: 50 },
  { id: "puzzle-booth", name: "Puzzle Booth", club: "logic-puzzle", basePrice: 30 },
  { id: "bell-stage", name: "Tiny Bell Stage", club: "tiny-band", basePrice: 0 },
];
export const LESSON_TOPICS = {
  math: ["fractions as cake slices", "cloud counting", "shapes in the courtyard", "number patterns", "measuring ribbons"],
  language: ["a story about a slow cloud", "polite letters", "rhyming stamps", "reading aloud softly", "diary writing"],
  science: ["why sata andagi puff", "rain gauges", "plant shadows", "magnet games", "bubbles and air"],
  history: ["old school maps", "the first festival", "river town stories", "timelines with ribbons", "local legends"],
  art: ["drawing round clouds", "stamp carving", "pastel skies", "paper deer", "color mixing"],
  music: ["bell rhythms", "soft chorus", "rain sounds", "tiny marches", "melody echoes"],
  pe: ["courtyard laps", "ribbon dance", "balance games", "team relays", "stretching like cats"],
  cooking: ["sata andagi dough", "safe frying", "sweet glaze", "bento arranging", "tea brewing"],
  coding: ["loops as bell rings", "if-then weather", "drawing with code", "debugging ants", "tiny games"],
  astronomy: ["cloud names", "moon phases", "star stories", "wind watching", "rainbow science"],
};
export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const SLOT_DEFS = [
  { id: "p1", label: "08:40", kind: "lesson" },
  { id: "p2", label: "09:35", kind: "lesson" },
  { id: "p3", label: "10:45", kind: "lesson" },
  { id: "lunch", label: "12:00", kind: "lunch" },
  { id: "p4", label: "13:00", kind: "lesson" },
  { id: "p5", label: "13:55", kind: "lesson" },
  { id: "club", label: "15:00", kind: "club" },
];
export function subjectById(id) {
  return SUBJECT_DEFS.find((s) => s.id === id) ?? null;
}
export function clubById(id) {
  return CLUB_DEFS.find((c) => c.id === id) ?? null;
}
export function shopById(id) {
  return SHOP_DEFS.find((s) => s.id === id) ?? null;
}
export function stampById(id) {
  return STAMP_DEFS.find((s) => s.id === id) ?? null;
}
export function weatherById(id) {
  return WEATHERS.find((w) => w.id === id) ?? WEATHERS[1];
}
