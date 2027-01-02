// TempleOS-paw - shell / silnik w przegladarce.
//
// Jeden plik, zero zewnetrznych assetow. Wszystko rysowane kodem na
// framebufferze 640x480 w dokladnie 16 kolorach (paleta TempleOS/CGA).
//
// Importy wzgledne (po wgraniu do repo: play/ obok src/ i wasm/):
//   ../src/pawlang/index.mjs  -> runPawLang(source, host), createInterpreter(host)
//   ../wasm/loader.mjs        -> init(seed) / step() / set_dir(dir) / state
// Oba ladowane leniwie (dynamic import), wiec brak ktoregos nie wywala shella:
// PawLang pokazuje komunikat, a Snake spada na implementacje JS (fallback).
import { createSnakeRecord } from './snake-record.mjs';
//
// Logika terminala (createShellCore) jest oddzielona od DOM i da sie ja
// importowac w node bez document - patrz guard na koncu pliku.

// ---------------------------------------------------------------- paleta

export const WIDTH = 640;
export const HEIGHT = 480;

// Dokladnie 16 kolorow. Indeks = kolor w framebufferze i w host.draw().
export const PALETTE = [
  '#000000', // 0  black
  '#0000AA', // 1  blue
  '#00AA00', // 2  green
  '#00AAAA', // 3  cyan
  '#AA0000', // 4  red
  '#AA00AA', // 5  magenta
  '#AA5500', // 6  brown
  '#AAAAAA', // 7  light gray
  '#555555', // 8  dark gray
  '#5555FF', // 9  bright blue
  '#55FF55', // 10 bright green
  '#55FFFF', // 11 bright cyan
  '#FF5555', // 12 bright red
  '#FF55FF', // 13 bright magenta
  '#FFFF55', // 14 yellow
  '#FFFFFF', // 15 white
];

export const PALETTE_NAMES = [
  'black', 'blue', 'green', 'cyan', 'red', 'magenta', 'brown', 'lightgray',
  'darkgray', 'brightblue', 'brightgreen', 'brightcyan', 'brightred',
  'brightmagenta', 'yellow', 'white',
];

// Zamienia kolor (indeks 0-15, nazwa albo hex z palety) na indeks palety.
export function resolveColor(color, fallback = 15) {
  if (typeof color === 'number' && Number.isFinite(color)) {
    return ((Math.round(color) % 16) + 16) % 16;
  }
  if (typeof color === 'string') {
    const key = color.toLowerCase().replace(/[\s_-]/g, '');
    const byName = PALETTE_NAMES.indexOf(key);
    if (byName >= 0) return byName;
    const byHex = PALETTE.indexOf(color.toUpperCase());
    if (byHex >= 0) return byHex;
  }
  return fallback;
}

// ------------------------------------------------------------ framebuffer

// Prawdziwy framebuffer: jeden bajt (indeks palety) na piksel.
export class Framebuffer {
  constructor(width = WIDTH, height = HEIGHT) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height);
    this.dirty = true;
    this.drawn = false; // czy program cos narysowal od ostatniego clear()
  }

  clear(color = 0) {
    this.data.fill(resolveColor(color, 0));
    this.dirty = true;
    this.drawn = false;
  }

  setPixel(x, y, color = 15) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.data[y * this.width + x] = resolveColor(color);
    this.dirty = true;
    this.drawn = true;
  }

  fillRect(x, y, w, h, color = 15) {
    const c = resolveColor(color);
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) {
      this.data.fill(c, yy * this.width + x0, yy * this.width + x1);
    }
    if (x1 > x0 && y1 > y0) { this.dirty = true; this.drawn = true; }
  }

  fillEllipse(cx, cy, rx, ry, color = 15) {
    const c = resolveColor(color);
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1 && x >= 0 && y >= 0 && x < this.width && y < this.height) {
          this.data[y * this.width + x] = c;
          this.dirty = true;
          this.drawn = true;
        }
      }
    }
  }

  line(x1, y1, x2, y2, color = 15) {
    let x = Math.round(x1); let y = Math.round(y1);
    const tx = Math.round(x2); const ty = Math.round(y2);
    const dx = Math.abs(tx - x); const dy = -Math.abs(ty - y);
    const sx = x < tx ? 1 : -1; const sy = y < ty ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.setPixel(x, y, color);
      if (x === tx && y === ty) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
  }

  // RGBA pod putImageData (tylko przegladarka; w node zwraca Uint8ClampedArray).
  toRGBA() {
    const out = new Uint8ClampedArray(this.width * this.height * 4);
    const rgb = PALETTE.map((hex) => [
      parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16),
      parseInt(hex.slice(5, 7), 16),
    ]);
    for (let i = 0; i < this.data.length; i++) {
      const [r, g, b] = rgb[this.data[i] & 15];
      out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = 255;
    }
    return out;
  }
}

// ----------------------------------------------------------------- oracle

// Deterministyczny generator (mulberry32) - oracle jest seedowane,
// wiec ten sam seed daje ta sama sekwencje zdan.
export function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 18 zdan pedala, identycznych z pawlang/oracle.paw (SENTENCES).
// Parytet pilnuje tests/parity.test.mjs - nie zmieniac bez zmiany tam.
export const ORACLE = [
  "poczekaj powoli, świątynia też się budzi",
  "podejść czasem znaczy po prostu zostać",
  "ogonek na miejscu, dusza na miejscu",
  "jeleń stoi, bo ktoś musi pilnować snu",
  "pieczątka «poczekać» jest też modlitwą",
  "nie zgub sata andagi, reszta się znajdzie",
  "szesnaście kolorów, najpiękniejszy ten, co czeka",
  "terminal mruga, więc świątynia oddycha",
  "kto liczy linie, ten nie słyszy beepa",
  "poroże w górę, wątpliwości w dół",
  "menu jest krótkie, bo droga jest prosta",
  "wąż nie śpieszy się do raju, wąż go okrąża",
  "pieczątka na dziś: zrobiłeś dość, idź spać",
  "god word nie krzyczy, god word mruga kursorem",
  "sata andagi w kieszeni, strach zostaje za drzwiami",
  "boot to tylko świątynia otwierająca oczy",
  "jeśli zgubisz drogę, wpisz help i poczekaj",
  "cisza po beepie też jest odpowiedzią",
];

// xorshift32 dokladnie jak w oracle.paw: seed = data + licznik,
// state = seed ^ 0x9e3779b9, zero nigdy nie blokuje generatora.
export function godWordPick(seedDate, counter) {
  let x = ((seedDate + counter) ^ 0x9e3779b9) >>> 0;
  if (x === 0) x = 0x9e3779b9;
  x ^= (x << 13) >>> 0; x ^= x >>> 17; x ^= (x << 5) >>> 0; x = x >>> 0;
  return ORACLE[x % ORACLE.length];
}

export function seedToday(timeZone = 'Europe/Warsaw') {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const get = (t) => parts.find((part) => part.type === t).value;
  return Number(`${get('year')}${get('month')}${get('day')}`);
}

// Kolejne pytania w jednym boot: licznik rosnie o 1 (jak oracle.paw).
export function createGodWord(seedDate = seedToday()) {
  let counter = 0;
  return {
    seedDate,
    get counter() { return counter; },
    next() { return godWordPick(seedDate, counter++); },
  };
}

const ORACLE_OPEN = [
  'chmura mowi', 'sata andagi szepcze', 'maly pawlaczek twierdzi',
  'ksiezyc notuje', 'senny terminal oglasza', 'lapa na klawiaturze pisze',
  'wiatr nad okinawa niesie', 'doldoc otwiera sie na stronie',
];
const ORACLE_MIDDLE = [
  'ze dzis warto isc powoli', 'ze kod lubi drzemki', 'ze snake zje jeszcze jedna andagi',
  'ze 16 kolorow wystarczy na wszystko', 'ze blad to tylko chmura w ksztalcie przecinka',
  'ze PawLang mruczy, gdy sie go nie pogania', 'ze kazdy boot jest malym porankiem',
  'ze kursor mruga, bo jest senny, nie zepsuty',
];
const ORACLE_END = [
  'i to jest dobra wiadomosc.', 'a potem herbata.', 'zapisz to w doldoc.',
  'nie budz go przed czasem.', 'miau.', 'tak mowi oracle.', 'i chmury sie zgadzaja.',
];

export function createSeededOracle(seed = 0x5A7A) {
  const rand = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  return {
    seed,
    next() {
      return `${pick(ORACLE_OPEN)} ${pick(ORACLE_MIDDLE)}, ${pick(ORACLE_END)}`;
    },
  };
}

// ---------------------------------------------------------- snake fallback

export const DIRS = { up: [0, -1], right: [1, 0], down: [0, 1], left: [-1, 0] };
export const DIR_INDEX = { up: 0, right: 1, down: 2, left: 3 };

// Czysta logika JS snake'a - fallback, gdy wasm/loader.mjs jest niedostepny.
// Bez DOM, testowalna w node.
export class FallbackSnake {
  constructor(width = 32, height = 20, seed = 1) {
    this.width = width;
    this.height = height;
    this.rand = mulberry32(seed);
    this.reset(seed);
  }

  reset(seed) {
    if (seed !== undefined) this.rand = mulberry32(seed);
    const cx = Math.floor(this.width / 2);
    const cy = Math.floor(this.height / 2);
    this.snake = [[cx, cy], [cx - 1, cy], [cx - 2, cy]];
    this.dir = 'right';
    this.pendingDir = 'right';
    this.score = 0;
    this.alive = true;
    this.food = this.placeFood();
    return this.state();
  }

  placeFood() {
    for (;;) {
      const x = Math.floor(this.rand() * this.width);
      const y = Math.floor(this.rand() * this.height);
      if (!this.snake.some(([sx, sy]) => sx === x && sy === y)) return [x, y];
    }
  }

  setDir(dir) {
    const name = typeof dir === 'number'
      ? Object.keys(DIR_INDEX).find((k) => DIR_INDEX[k] === dir)
      : dir;
    if (!DIRS[name]) return;
    const [dx, dy] = DIRS[name];
    const [cx, cy] = DIRS[this.dir];
    if (dx === -cx && dy === -cy && this.snake.length > 1) return; // bez zawracania
    this.pendingDir = name;
  }

  step() {
    if (!this.alive) return this.state();
    this.dir = this.pendingDir;
    const [dx, dy] = DIRS[this.dir];
    const head = [this.snake[0][0] + dx, this.snake[0][1] + dy];
    const hitWall = head[0] < 0 || head[1] < 0 || head[0] >= this.width || head[1] >= this.height;
    const hitSelf = this.snake.some(([x, y]) => x === head[0] && y === head[1]);
    if (hitWall || hitSelf) {
      this.alive = false;
      return this.state();
    }
    this.snake.unshift(head);
    if (head[0] === this.food[0] && head[1] === this.food[1]) {
      this.score += 1;
      this.food = this.placeFood();
    } else {
      this.snake.pop();
    }
    return this.state();
  }

  state() {
    return {
      snake: this.snake.map(([x, y]) => [x, y]),
      food: [...this.food],
      sata: null,
      score: this.score,
      alive: this.alive,
      width: this.width,
      height: this.height,
    };
  }
}

// Normalizuje stan snake'a z wasm do {snake:[[x,y]..], food:[x,y], score,
// alive, width, height}. Przyjmuje rozne ksztalty, bo loader robi inny klon:
// obiekty {x,y}, pary [x,y], pola body/cells, gameOver zamiast alive itd.
// Zwraca null, gdy stanu nie da sie zrozumiec (wtedy wchodzi JS fallback).
export function normalizeSnakeState(raw, fallback = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const width = raw.width ?? raw.w ?? raw.cols ?? fallback.width ?? 32;
  const height = raw.height ?? raw.h ?? raw.rows ?? fallback.height ?? 20;
  const toXY = (p) => {
    if (Array.isArray(p) && p.length >= 2) return [Number(p[0]), Number(p[1])];
    if (p && typeof p === 'object' && 'x' in p && 'y' in p) return [Number(p.x), Number(p.y)];
    return null;
  };
  const rawSnake = raw.snake ?? raw.body ?? raw.cells ?? raw.segments;
  if (!Array.isArray(rawSnake) || rawSnake.length === 0) return null;
  const snake = rawSnake.map(toXY);
  if (snake.some((p) => !p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;
  const food = toXY(raw.food ?? raw.apple ?? raw.andagi ?? [-1, -1]) ?? [-1, -1];
  const alive = raw.alive !== undefined ? Boolean(raw.alive)
    : raw.gameOver !== undefined ? !raw.gameOver
    : raw.dead !== undefined ? !raw.dead
    : true;
  return {
    snake, food, alive, width, height,
    // bonusowa sata andagi z wasm (null, gdy jej nie ma na planszy)
    sata: raw.sata ? toXY(raw.sata) : null,
    score: Number(raw.score ?? raw.points ?? Math.max(0, snake.length - 3)) || 0,
  };
}

// Laduje wasm snake'a przez ../wasm/loader.mjs i opakowuje go w jednolity
// interfejs {kind:'wasm', init, step, setDir, getState}. Rzuca bledem,
// gdy loadera nie ma albo jego stanu nie da sie znormalizowac - wolajacy
// lapie blad i wlacza FallbackSnake, oznaczajac to w terminalu.
//
// Zakladany kontrakt loadera (z zadania): eksporty init(seed), step(),
// set_dir(dir), state. Adapter dodatkowo toleruje: default/loadSnake/
// createSnake zwracajace instancje, setDir/setDirection, getState()/snapshot(),
// state jako funkcja albo wartosc. Kierunek wysylany jest jako indeks
// 0=up, 1=right, 2=down, 3=left; jesli set_dir rzuci, probujemy nazwy.
// Pobiera bajty snake.wasm: fetch w przegladarce, fs w node (file://).
async function loadWasmBytes(wasmUrl) {
  if (wasmUrl.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return new Uint8Array(await readFile(wasmUrl));
  }
  const res = await fetch(wasmUrl);
  if (!res.ok) throw new Error(`snake.wasm: fetch -> ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function loadWasmSnake() {
  const mod = await import('../wasm/loader.mjs');
  let inst = mod;
  const factory = mod.loadSnake ?? mod.createSnake ?? mod.load ?? mod.default;
  if (typeof factory === 'function' && !(mod.init && mod.step)) {
    const wasmUrl = new URL('../wasm/snake.wasm', import.meta.url);
    try {
      // Najpewniej: sami pobieramy bajty i dajemy je loaderowi
      // (loadSnake przyjmuje Uint8Array) - dziala w przegladarce i w node.
      inst = (await factory(await loadWasmBytes(wasmUrl))) ?? mod;
    } catch (firstError) {
      try {
        inst = (await factory(wasmUrl)) ?? mod;
      } catch {
        throw firstError; // prawdziwy powod, nie blad drugiej proby
      }
    }
  }
  // Instancja loadera ma wlasne init/step/state ORAZ surowe .exports -
  // wybieramy instancje; .exports tylko, gdy instancja nie ma API.
  const api = inst && typeof inst.init === 'function' && typeof inst.step === 'function'
    ? inst
    : (inst?.exports ?? inst);
  if (!api || typeof api.init !== 'function' || typeof api.step !== 'function') {
    throw new Error('loader.mjs nie eksportuje init/step');
  }
  const setDirFn = api.set_dir ?? api.setDir ?? api.setDirection;
  const readRawState = () => {
    if (typeof api.getState === 'function') return api.getState();
    if (typeof api.snapshot === 'function') return api.snapshot();
    if (typeof api.state === 'function') return api.state();
    return api.state;
  };
  return {
    kind: 'wasm',
    init(seed) { api.init(seed); return this.getState(); },
    step() { api.step(); return this.getState(); },
    setDir(dir) {
      if (typeof setDirFn !== 'function') return;
      try { setDirFn.call(api, DIR_INDEX[dir] ?? dir); }
      catch { setDirFn.call(api, dir); }
    },
    getState() {
      const state = normalizeSnakeState(readRawState());
      if (!state) throw new Error('nieznany ksztalt state z wasm');
      return state;
    },
  };
}

// --------------------------------------------------------------- PawLang

// Laduje interpreter PawLang z ../src/pawlang/index.mjs i opakowuje go:
//   run(source)  -> swiezy przebieg przez runPawLang(source, host)
//   eval(source) -> trwaly interpreter (createInterpreter) do REPL-a;
//                   bez niego spada na runPawLang kazdej linii.
// host: {print, beep(freq, ms), oracle, draw} - dostarcza shell.
export async function loadPawLang(host) {
  const mod = await import('../src/pawlang/index.mjs');
  const runPawLang = mod.runPawLang ?? mod.default?.runPawLang;
  const createInterpreter = mod.createInterpreter ?? mod.default?.createInterpreter;
  if (typeof runPawLang !== 'function' && typeof createInterpreter !== 'function') {
    throw new Error('src/pawlang/index.mjs nie eksportuje runPawLang/createInterpreter');
  }
  let interpreter = null;
  return {
    run(source) {
      if (typeof runPawLang === 'function') return runPawLang(source, host);
      return createInterpreter(host).eval(source);
    },
    eval(source) {
      if (typeof createInterpreter === 'function') {
        if (!interpreter) interpreter = createInterpreter(host);
        return interpreter.eval(source);
      }
      return runPawLang(source, host);
    },
  };
}

// Wynik PawLanga {value, output[]} -> linie do terminala. print() z hosta
// juz wypisal output na zywo, wiec tu pokazujemy tylko wartosc, jesli jest.
export function formatPawResult(result) {
  if (result === undefined || result === null) return [];
  if (typeof result === 'object' && ('value' in result || 'output' in result)) {
    const lines = [];
    if (result.value !== undefined && result.value !== null && result.value !== '') {
      lines.push(`=> ${typeof result.value === 'string' ? result.value : JSON.stringify(result.value)}`);
    }
    return lines;
  }
  return [`=> ${typeof result === 'string' ? result : JSON.stringify(result)}`];
}

// ------------------------------------------------------------ shell core

export const HELP_LINES = [
  'komendy TempleOS-paw:',
  '  help          ta lista (senna, ale kompletna)',
  '  clear         czysci terminal i framebuffer',
  '  colors        16 kolorow palety TempleOS/CGA',
  '  echo <tekst>  wypisuje tekst',
  '  oracle        god word: 18 zdan pedala, seedowane data',
  '  godword       to samo co oracle (jak w boot.paw)',
  '  holyc         uklon w strone HolyC, kod pisze sie w PawLang',
  '  ver           wersja i parametry swiatyni',
  '  dir [prefix]  pliki swiatyni',
  '  snake         gra: wasm snake, fallback JS',
  '  doldoc        dokumentacja w stylu DolDoc',
  '  run <kod>     wykonuje kod PawLang',
  '  paw           tryb REPL PawLang (exit wraca)',
  '  sleep         drzemka... dowolny klawisz budzi',
  '  sata          sata andagi (najwazniejsza komenda)',
  'strzalki gora/dol: historia. ctrl+l: clear. esc: wyjscie z trybow.',
];

export const DOLDOC_PAGES = [
  [
    'doldoc: o świątyni',
    'TempleOS-paw :: DolDoc',
    '',
    'Witaj w malym systemie operacyjnym,',
    'ktory mieszka w przegladarce i lubi drzemki.',
    '',
    'Framebuffer ma 640x480 pikseli i dokladnie',
    '16 kolorow. Ani jednego wiecej. Chmury',
    'musza sie zmiescic w palecie, i mieszcza sie.',
    '',
    '[spacja] dalej   [q] wyjscie',
  ],
  [
    'PawLang',
    '',
    'run <kod>   wykonuje jedna porcje kodu',
    'paw         wchodzi do REPL-a, exit wraca',
    '',
    'Program moze: print, beep(freq, ms),',
    'oracle() i draw(...) prosto na framebuffer.',
    'Jesli cos narysuje, shell pokaze obraz.',
    '',
    '[spacja] dalej   [q] wyjscie',
  ],
  [
    'Snake i sata andagi',
    '',
    'snake laduje ../wasm/loader.mjs + snake.wasm.',
    'Gdy wasm jest niedostepny, wlacz sie JS snake',
    'i terminal uczciwie o tym napisze.',
    '',
    'Jedzenie to oczywiscie sata andagi.',
    'Komenda sata tez istnieje. Powinna.',
    '',
    '[spacja] dalej   [q] wyjscie',
  ],
  [
    'Oracle i sen',
    '',
    'oracle mowi seedowanymi zdaniami:',
    'ten sam seed, ta sama przepowiednia.',
    '',
    'sleep gasi ekran do drzemki.',
    'Dowolny klawisz budzi. Powoli, prosze.',
    '',
    'koniec dokumentu. dobranoc.',
    '[q] wyjscie',
  ],
];

// Dzieli linie na komende i reszte (argumenty jako jeden string).
export function parseCommand(line) {
  const trimmed = String(line ?? '').trim();
  if (!trimmed) return { cmd: '', args: '' };
  const splitAt = trimmed.search(/\s/);
  if (splitAt < 0) return { cmd: trimmed.toLowerCase(), args: '' };
  return {
    cmd: trimmed.slice(0, splitAt).toLowerCase(),
    args: trimmed.slice(splitAt + 1).trim(),
  };
}

// Logika terminala bez DOM. Hooki (wszystkie opcjonalne):
//   print(text, colorIndex), clear(), beep(freq, ms),
//   oracle() -> string,
//   runPaw(code) / evalPaw(code) -> wynik PawLanga (moze byc Promise),
//   enterPaw() -> Promise, rzuca gdy PawLang niedostepny,
//   startSnake(), showColors(), showDoldoc(), sleep(), sata()
// Tryby: 'shell' | 'paw'. Overlays (snake/colors/...) obsluguje warstwa DOM.
export function createShellCore(hooks = {}) {
  const print = hooks.print ?? (() => {});
  const godword = createGodWord();
  const oracle = hooks.oracle ?? (() => godword.next());
  const core = {
    mode: 'shell',
    history: [],
    get prompt() { return core.mode === 'paw' ? 'paw~> ' : 'paw> '; },

    async handleLine(rawLine) {
      const line = String(rawLine ?? '');
      if (line.trim()) core.history.push(line);
      if (core.mode === 'paw') return core.handlePawLine(line);
      const { cmd, args } = parseCommand(line);
      switch (cmd) {
        case '':
          return;
        case 'help':
          HELP_LINES.forEach((l) => print(l, 11));
          return;
        case 'clear':
          hooks.clear?.();
          return;
        case 'colors':
          if (hooks.showColors) hooks.showColors();
          else PALETTE_NAMES.forEach((name, i) => print(`${String(i).padStart(2)} ${name} ${PALETTE[i]}`, i === 0 ? 8 : i));
          return;
        case 'echo':
          print(args, 15);
          return;
        case 'oracle':
          hooks.beep?.(880, 90);
          print(`oracle: ${oracle()}`, 14);
          return;
        case 'godword':
          hooks.beep?.(330, 180);
          print(`godword: ${oracle()}`, 14);
          return;
        case 'holyc':
          print('holyc: w TempleOS kod pisalo sie w HolyC, tu pisze sie w PawLang.', 11);
          print('sprobuj: run print("miau")   albo   paw', 7);
          if (args) print(`(nie wykonuje HolyC: ${args})`, 8);
          return;
        case 'ver':
          print('TempleOS-paw, pelna wersja w przegladarce', 14);
          print(`framebuffer ${WIDTH}x${HEIGHT}, paleta ${PALETTE.length} kolorow`, 7);
          print(`oracle/godword: ${ORACLE.length} zdan pedala, seed = data Europe/Warsaw + licznik`, 7);
          print('pawlang: run/paw, snake: WebAssembly (fallback JS)', 7);
          return;
        case 'dir': {
          const files = [
            'play/index.html', 'play/templeos.mjs',
            'pawlang/boot.paw', 'pawlang/oracle.paw', 'pawlang/snake.paw', 'pawlang/doldoc.paw',
            'src/pawlang/index.mjs', 'wasm/snake.c', 'wasm/snake.wasm', 'wasm/loader.mjs',
            'big/', 'docs/', 'tests/',
          ];
          const shown = args ? files.filter((f) => f.startsWith(args)) : files;
          if (!shown.length) print(`dir: nic pod "${args}"`, 12);
          shown.forEach((f) => print(`  ${f}`, 7));
          return;
        }
        case 'snake':
          print('snake: budze weza... (strzalki/wasd, swipe; spacja/P = pauza; esc = wyjscie)', 10);
          await hooks.startSnake?.();
          return;
        case 'doldoc':
          if (hooks.showDoldoc) hooks.showDoldoc();
          else DOLDOC_PAGES.flat().forEach((l) => print(l, 7));
          return;
        case 'run': {
          if (!args) { print('uzycie: run <kod pawlang>   np. run print("miau")', 12); return; }
          await core.runPawCode(args, 'run');
          return;
        }
        case 'paw': {
          try {
            await hooks.enterPaw?.();
            core.mode = 'paw';
            print('PawLang REPL. exit wraca do shella. pisz powoli...', 13);
          } catch (err) {
            print(`pawlang niedostepny: ${err?.message ?? err}`, 12);
            print('(oczekiwano ../src/pawlang/index.mjs)', 8);
          }
          return;
        }
        case 'sleep':
          print('dobranoc... zzz (dowolny klawisz budzi)', 9);
          hooks.sleep?.();
          return;
        case 'sata':
          print('sata andagi! chrupiaca z zewnatrz, miekka w srodku. najlepsza.', 14);
          hooks.sata?.();
          return;
        case 'exit':
        case 'quit':
          print('nie ma dokad wyjsc. tu sa chmury. (help = komendy)', 11);
          return;
        default:
          print(`nie znam komendy "${cmd}". moze help? albo sata?`, 12);
          hooks.beep?.(220, 80);
      }
    },

    async handlePawLine(line) {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (trimmed === 'exit' || trimmed === 'quit') {
        core.mode = 'shell';
        print('wracam do shella. paw>', 13);
        return;
      }
      if (trimmed === 'help') {
        print('PawLang REPL: pisz kod, exit wraca. print/beep/oracle/draw dzialaja.', 11);
        return;
      }
      await core.runPawCode(line, 'eval');
    },

    async runPawCode(code, kind) {
      const fn = kind === 'eval' ? (hooks.evalPaw ?? hooks.runPaw) : hooks.runPaw;
      if (!fn) {
        print('pawlang niedostepny: brak ../src/pawlang/index.mjs', 12);
        return;
      }
      try {
        const result = await fn(code);
        formatPawResult(result).forEach((l) => print(l, 10));
      } catch (err) {
        print(`blad pawlang: ${err?.message ?? err}`, 12);
        hooks.beep?.(180, 120);
      }
    },
  };
  return core;
}

// Zawija dluga linie terminala do szerokosci kolumn.
export function wrapLine(text, cols = 72) {
  const out = [];
  for (const part of String(text).split('\n')) {
    if (part.length <= cols) { out.push(part); continue; }
    let rest = part;
    while (rest.length > cols) {
      let cut = rest.lastIndexOf(' ', cols);
      if (cut < cols * 0.5) cut = cols;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
    }
    out.push(rest);
  }
  return out;
}

// ------------------------------------------------- klawiatura mobilna
//
// Sam keydown na canvasie NIE otwiera klawiatury ekranowej na
// telefonie - potrzebny jest prawdziwy, fokusowalny <input>.
// Linia terminala dalej zyje w `input` silnika; ukryty input trzyma
// tylko wartownika (jedna spacja), dzieki czemu Backspace na
// Androidzie (keydown 'Unidentified', kod 229) widac jako
// deleteContentBackward w beforeinput, a wklejanie i skladanie
// znakow (composition) tez dzialaja. Funkcje ponizej sa czyste i
// testowalne headless w node.

// Wartosc-wartownik ukrytego inputa.
export const KBD_SENTINEL = ' ';

// Zamienia tekst z klawiatury mobilnej / wklejania na klawisze
// pressKey(): znaki pojedynczo, newline -> Enter.
export function mobileTextToKeys(text) {
  const keys = [];
  for (const ch of String(text ?? '')) {
    if (ch === '\n' || ch === '\r') keys.push('Enter');
    else if (ch === '\t') keys.push('Tab');
    else keys.push(ch);
  }
  return keys;
}

// Klawisze dla zdarzenia beforeinput (albo null, gdy zdarzenie nie
// niesie tekstu do terminala, np. formatowanie / cofanie).
// insertCompositionText celowo pomijamy: tekst skladany oddaje
// dopiero compositionend, inaczej znaki dublowalyby sie.
export function mobileBeforeInputKeys(eventLike = {}) {
  const type = eventLike.inputType || '';
  if (type === 'insertText' || type === 'insertFromPaste'
    || type === 'insertFromDrop' || type === 'insertReplacementText') {
    let text = eventLike.data;
    if ((text === null || text === undefined) && eventLike.dataTransfer) {
      try { text = eventLike.dataTransfer.getData('text/plain'); } catch { text = ''; }
    }
    return mobileTextToKeys(text ?? '');
  }
  if (type === 'insertParagraph' || type === 'insertLineBreak') return ['Enter'];
  if (type === 'deleteContentBackward' || type === 'deleteWordBackward'
    || type === 'deleteSoftLineBackward' || type === 'deleteHardLineBackward') {
    return ['Backspace'];
  }
  return null;
}

// Fallback dla przegladarek bez beforeinput: porownaj wartosc inputa
// z wartownikiem po zdarzeniu input. Rosnie -> dopisany tekst,
// maleje -> Backspace, bez zmian -> nic.
export function mobileInputFallbackKeys(value) {
  const v = String(value ?? '');
  if (v === KBD_SENTINEL) return [];
  if (v.startsWith(KBD_SENTINEL)) return mobileTextToKeys(v.slice(KBD_SENTINEL.length));
  if (v.length < KBD_SENTINEL.length) return ['Backspace'];
  // Autokorekta podmieniajaca calosc: wez wszystko poza wartownikiem.
  return mobileTextToKeys(v.replace(KBD_SENTINEL, ''));
}

// ------------------------------------------------------- silnik (DOM)

const BOOT_LINES = [
  ['TempleOS-paw  (640x480, 16 kolorow, 1 drzemka)', 14],
  ['framebuffer ............ ok', 10],
  ['paleta CGA ............. 16/16', 10],
  ['chmury ................. plyna', 11],
  ['sata andagi ............ ciepla', 14],
  ['pawlang ................ leniwie (run / paw)', 7],
  ['wasm snake ............. leniwie (snake)', 7],
  ['oracle ................. seedowane, senne', 13],
  ['', 7],
  ['wpisz help. albo sata. obie decyzje sa dobre.', 11],
];

// Uruchamia TempleOS-paw na canvasie 640x480. Zwraca API:
// {core, submit(line), pressKey(key), setDir(dir), framebuffer}
export function bootTempleOS(canvas, options = {}) {
  const ctx = canvas.getContext('2d');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  ctx.imageSmoothingEnabled = false;

  const fb = new Framebuffer();
  const fbCanvas = document.createElement('canvas');
  fbCanvas.width = WIDTH;
  fbCanvas.height = HEIGHT;
  const fbCtx = fbCanvas.getContext('2d');

  const oracle = createGodWord(options.oracleSeed ?? seedToday());
  const lines = []; // {text, color}
  let input = '';
  let historyIndex = -1;
  let overlay = 'boot'; // boot | null | snake | colors | doldoc | sleep | sata | canvas
  let bootStep = 0;
  let bootTimer = null;
  let doldocPage = 0;
  let sleepSince = 0;
  let audioCtx = null;
  let pawLang = null; // zaladowany modul PawLang (cache)
  let snakeEngine = null; // {kind, init, step, setDir, getState}
  let snakeState = null;
  let snakeTimer = null;
  let snakeOver = false;
  let snakePaused = false;
  const snakeRecord = createSnakeRecord();
  const pauseButton = document.querySelector('[data-snake-pause]');
  const restartButton = document.querySelector('[data-snake-restart]');

  function syncSnakePause() {
    if (restartButton) restartButton.disabled = overlay !== 'snake' || !snakeOver;
    if (pauseButton) {
      pauseButton.disabled = overlay !== 'snake' || snakeOver;
      pauseButton.textContent = snakePaused ? 'wznow' : 'pauza';
      pauseButton.setAttribute('aria-pressed', String(snakePaused));
    }
  }

  function toggleSnakePause() {
    if (overlay !== 'snake' || snakeOver || !snakeEngine) return;
    snakePaused = !snakePaused;
    syncSnakePause();
  }
  const startedAt = performance.now();

  const print = (text, color = 7) => {
    for (const wrapped of wrapLine(text)) lines.push({ text: wrapped, color });
    if (lines.length > 400) lines.splice(0, lines.length - 400);
  };

  function beep(freq = 440, ms = 120) {
    try {
      audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'square';
      osc.frequency.value = freq;
      gain.gain.value = 0.04;
      osc.connect(gain).connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + ms / 1000);
    } catch { /* cisza tez jest ok */ }
  }

  // host.draw: draw(x, y, color) maluje blok 4x4 (widoczny piksel),
  // draw(x, y, w, h, color) prostokat, draw({x,y,w,h,color}) obiekt,
  // formy nazwane ze stdlib PawLanga: 'clear', 'present', 'paw_stamp',
  // 'swatches', 'screen.mode' oraz 'rect'/'line'/'pixel'.
  // Argumenty nazwane PawLanga przychodza jako ostatni obiekt.
  function hostDraw(...args) {
    let named = {};
    if (args.length > 1 && args[args.length - 1] && typeof args[args.length - 1] === 'object'
        && !Array.isArray(args[args.length - 1])) {
      named = args.pop();
    }
    const [a, b, c, d, e, f] = args;
    if (a && typeof a === 'object') {
      const o = { ...a, ...named };
      fb.fillRect(o.x ?? 0, o.y ?? 0, o.w ?? o.width ?? 4, o.h ?? o.height ?? 4, o.color ?? o.c ?? 15);
    } else if (a === 'clear') {
      fb.clear(named.color ?? b ?? 0);
      return; // samo czyszczenie nie pokazuje overlay'a
    } else if (a === 'present') {
      overlay = 'canvas';
      return;
    } else if (a === 'screen.mode') {
      return; // framebuffer jest zawsze 640x480x16, tryb juz sie zgadza
    } else if (a === 'paw_stamp') {
      const o = { ...(b && typeof b === 'object' ? b : {}), ...named };
      const [px, py, pcolor] = o.args ?? [];
      const x = o.x ?? px ?? 320;
      const y = o.y ?? py ?? 240;
      const color = o.color ?? pcolor ?? 13;
      fb.fillEllipse(x, y + 14, 26, 20, color); // poduszka lapy
      fb.fillEllipse(x - 30, y - 12, 10, 14, color); // palce
      fb.fillEllipse(x - 10, y - 22, 10, 15, color);
      fb.fillEllipse(x + 12, y - 22, 10, 15, color);
      fb.fillEllipse(x + 32, y - 12, 10, 14, color);
    } else if (a === 'swatches') {
      PALETTE.forEach((_, i) => {
        fb.fillRect(40 + (i % 8) * 70, 150 + Math.floor(i / 8) * 90, 60, 70, i);
      });
    } else if (a === 'rect') {
      fb.fillRect(named.x ?? b, named.y ?? c, named.w ?? d, named.h ?? e, named.color ?? f ?? 15);
    } else if (a === 'line') {
      fb.line(b, c, d, e, named.color ?? f ?? 15);
    } else if (a === 'pixel') {
      fb.setPixel(named.x ?? b, named.y ?? c, named.color ?? d ?? 15);
    } else if (args.length >= 5) {
      fb.fillRect(a, b, c, d, named.color ?? e ?? 15);
    } else if (args.length === 0 && Object.keys(named).length) {
      fb.fillRect(named.x ?? 0, named.y ?? 0, named.w ?? 4, named.h ?? 4, named.color ?? 15);
    } else {
      fb.fillRect(a ?? 0, b ?? 0, named.w ?? 4, named.h ?? 4, named.color ?? c ?? 15);
    }
    if (fb.drawn) overlay = 'canvas';
  }

  const host = {
    print: (text) => print(String(text), 15),
    beep,
    // oracle(seed): ten sam seed = to samo zdanie; bez seeda kolejne z shella
    oracle: (seed) => (seed === undefined || seed === null
      ? oracle.next()
      : godWordPick(Math.floor(Number(seed) || 0), 0)),
    draw: hostDraw,
  };

  async function ensurePawLang() {
    pawLang ??= await loadPawLang(host);
    return pawLang;
  }

  async function startSnake() {
    stopSnakeTimer();
    snakeOver = false;
    snakePaused = false;
    syncSnakePause();
    const seed = (Date.now() % 100000) + 1;
    try {
      snakeEngine = await loadWasmSnake();
      snakeState = snakeEngine.init(seed);
      print('[snake: wasm z ../wasm/snake.wasm]', 10);
    } catch (err) {
      const js = new FallbackSnake(32, 20, seed);
      snakeEngine = {
        kind: 'js',
        init: (s) => js.reset(s),
        step: () => js.step(),
        setDir: (dir) => js.setDir(dir),
        getState: () => js.state(),
      };
      snakeState = snakeEngine.getState();
      print(`[wasm niedostepny (${err?.message ?? err}) - js snake fallback]`, 14);
    }
    overlay = 'snake';
    syncSnakePause();
    blurKeyboard(); // swipe/dpad rzadza, klawiatura by zaslaniala ekran
    beep(660, 70);
    snakeTimer = setInterval(tickSnake, 150);
  }

  function stopSnakeTimer() {
    if (snakeTimer) clearInterval(snakeTimer);
    snakeTimer = null;
  }

  function tickSnake() {
    if (overlay !== 'snake' || snakeOver || snakePaused || !snakeEngine) return;
    try {
      snakeState = snakeEngine.step();
      snakeRecord.update(snakeState.score);
    } catch (err) {
      print(`[snake przerwany: ${err?.message ?? err}]`, 12);
      exitOverlay();
      return;
    }
    if (!snakeState.alive) {
      snakeOver = true;
      syncSnakePause();
      beep(196, 220);
      setTimeout(() => beep(147, 320), 180);
    }
  }

  function exitOverlay() {
    if (overlay === 'snake') {
      stopSnakeTimer();
      if (snakeState) print(`snake: wynik ${snakeState.score} andagi. ${snakeOver ? 'pieczatka game over przybita.' : 'przerwano.'}`, 11);
    }
    overlay = null;
    snakePaused = false;
    syncSnakePause();
  }

  const core = createShellCore({
    print,
    clear() { lines.length = 0; fb.clear(0); },
    beep,
    oracle: () => oracle.next(),
    enterPaw: async () => { await ensurePawLang(); },
    runPaw: async (code) => (await ensurePawLang()).run(code),
    evalPaw: async (code) => (await ensurePawLang()).eval(code),
    startSnake,
    showColors() { overlay = 'colors'; },
    showDoldoc() { doldocPage = 0; overlay = 'doldoc'; },
    sleep() { overlay = 'sleep'; sleepSince = performance.now(); },
    sata() {
      overlay = 'sata';
      [523, 659, 784].forEach((f, i) => setTimeout(() => beep(f, 110), i * 120));
    },
  });

  async function submit(line) {
    print(`${core.prompt}${line}`, core.mode === 'paw' ? 13 : 10);
    historyIndex = -1;
    await core.handleLine(line);
  }

  // ---------------------------------------------------------- rysowanie

  function text(str, x, y, color = 7, size = 15, align = 'left') {
    ctx.fillStyle = PALETTE[resolveColor(color)];
    ctx.font = `${size}px "Courier New", monospace`;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillText(str, x, y);
    ctx.textAlign = 'left';
  }

  function cloud(x, y, scale = 1, color = 15) {
    ctx.fillStyle = PALETTE[resolveColor(color)];
    const blob = (cx, cy, r) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    };
    blob(x, y, 16 * scale);
    blob(x + 20 * scale, y - 8 * scale, 20 * scale);
    blob(x + 42 * scale, y, 15 * scale);
    ctx.fillRect(x - 14 * scale, y, 72 * scale, 12 * scale);
  }

  // Sata andagi: zlota kulka z peknieciem na gorze. Rysowana kodem.
  function andagi(cx, cy, r) {
    ctx.fillStyle = PALETTE[6]; // brown
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = PALETTE[14]; // yellow - rumiana skorupka
    ctx.beginPath(); ctx.arc(cx - r * 0.25, cy - r * 0.3, r * 0.72, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = PALETTE[6];
    ctx.beginPath(); ctx.arc(cx, cy - r * 0.72, r * 0.34, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = PALETTE[0];
    ctx.lineWidth = Math.max(2, r * 0.08);
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.3, cy - r * 0.85);
    ctx.lineTo(cx - r * 0.05, cy - r * 0.55);
    ctx.lineTo(cx + r * 0.28, cy - r * 0.82);
    ctx.stroke();
    // senna minka
    ctx.fillStyle = PALETTE[0];
    const eye = Math.max(2, r * 0.09);
    ctx.fillRect(cx - r * 0.38, cy - r * 0.05, eye * 2.4, eye);
    ctx.fillRect(cx + r * 0.18, cy - r * 0.05, eye * 2.4, eye);
    ctx.beginPath(); ctx.arc(cx, cy + r * 0.28, r * 0.14, 0, Math.PI); ctx.stroke();
  }

  function header(now) {
    ctx.fillStyle = PALETTE[1]; // blue
    ctx.fillRect(0, 0, WIDTH, 44);
    const drift = (now / 90) % (WIDTH + 160) - 80;
    cloud(drift, 20, 0.55, 11);
    cloud(WIDTH - drift * 0.7, 14, 0.4, 15);
    text('TempleOS-paw', 14, 8, 14, 22);
    text('640x480 · 16 kolorow · paw>', WIDTH - 14, 14, 11, 14, 'right');
    ctx.fillStyle = PALETTE[14];
    ctx.fillRect(0, 44, WIDTH, 3);
  }

  function drawTerminal(now) {
    ctx.fillStyle = PALETTE[0];
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    header(now);
    const lineH = 19;
    const top = 58;
    const maxRows = Math.floor((HEIGHT - top - 34) / lineH);
    const visible = lines.slice(-maxRows);
    visible.forEach((l, i) => text(l.text, 14, top + i * lineH, l.color, 15));
    // linia wejscia + mrugajacy kursor (senny, wiec wolny)
    const y = HEIGHT - 30;
    ctx.fillStyle = PALETTE[8];
    ctx.fillRect(0, y - 6, WIDTH, 2);
    const prompt = core.prompt;
    text(prompt, 14, y, core.mode === 'paw' ? 13 : 10, 16);
    const promptW = ctx.measureText(prompt).width;
    text(input, 14 + promptW, y, 15, 16);
    if (Math.floor(now / 550) % 2 === 0) {
      const inputW = ctx.measureText(input).width;
      ctx.fillStyle = PALETTE[14];
      ctx.fillRect(16 + promptW + inputW, y + 2, 9, 16);
    }
    if (!input && core.mode === 'shell') {
      text('...help? snake? sata?', 14 + promptW + 16, y, 8, 15);
    }
  }

  function drawBoot(now) {
    ctx.fillStyle = PALETTE[1];
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    cloud(90 + Math.sin(now / 900) * 10, 70, 1.1, 15);
    cloud(470, 52, 0.8, 11);
    cloud(300, 410, 0.9, 11);
    andagi(540, 390, 42);
    text('TempleOS-paw', WIDTH / 2, 120, 14, 40, 'center');
    text('maly system, duza drzemka', WIDTH / 2, 168, 11, 16, 'center');
    BOOT_LINES.slice(0, bootStep).forEach(([l, c], i) => {
      text(l, 90, 212 + i * 21, c, 15);
    });
    text('(dowolny klawisz pomija boot)', WIDTH / 2, HEIGHT - 34, 7, 13, 'center');
  }

  function drawColors() {
    ctx.fillStyle = PALETTE[0];
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    text('16 kolorow. wiecej nie trzeba.', 24, 18, 14, 20);
    PALETTE.forEach((hex, i) => {
      const x = 24 + (i % 4) * 152;
      const y = 64 + Math.floor(i / 4) * 92;
      ctx.fillStyle = hex;
      ctx.fillRect(x, y, 132, 52);
      ctx.strokeStyle = PALETTE[7];
      ctx.strokeRect(x + 0.5, y + 0.5, 132, 52);
      text(`${i} ${PALETTE_NAMES[i]}`, x, y + 58, i === 0 ? 8 : i, 14);
      text(hex, x + 132, y + 58, 7, 12, 'right');
    });
    text('dowolny klawisz: powrot do paw>', 24, HEIGHT - 30, 8, 14);
  }

  function drawDoldoc() {
    ctx.fillStyle = PALETTE[15];
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = PALETTE[1];
    ctx.fillRect(0, 0, WIDTH, 40);
    text(`DolDoc - strona ${doldocPage + 1}/${DOLDOC_PAGES.length}`, 18, 10, 15, 18);
    cloud(560, 18, 0.45, 11);
    DOLDOC_PAGES[doldocPage].forEach((l, i) => {
      text(l, 36, 70 + i * 26, i === 0 ? 1 : 0, i === 0 ? 22 : 17);
    });
    andagi(580, 420, 30);
  }

  function drawSleep(now) {
    ctx.fillStyle = PALETTE[0];
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    // gwiazdki (deterministyczne pozycje, bez migotania na sile)
    ctx.fillStyle = PALETTE[14];
    for (let i = 0; i < 70; i++) {
      const x = (i * 173) % WIDTH;
      const y = (i * 97) % 340;
      if (Math.floor(now / 700 + i) % 3 !== 0) ctx.fillRect(x, y, 3, 3);
    }
    // ksiezyc
    ctx.fillStyle = PALETTE[14];
    ctx.beginPath(); ctx.arc(520, 90, 38, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = PALETTE[0];
    ctx.beginPath(); ctx.arc(540, 78, 34, 0, Math.PI * 2); ctx.fill();
    cloud(150, 330, 1.2, 8);
    andagi(150, 300, 34);
    const bob = Math.sin(now / 600) * 6;
    text('z', 210, 250 + bob, 11, 24);
    text('z', 236, 224 + bob, 11, 32);
    text('Z', 270, 192 + bob, 11, 44);
    text('drzemka... dowolny klawisz budzi', WIDTH / 2, HEIGHT - 40, 8, 15, 'center');
  }

  function drawSata(now) {
    ctx.fillStyle = PALETTE[3]; // cyan niebo
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    cloud(100 + Math.sin(now / 800) * 12, 70, 1, 15);
    cloud(500, 110, 0.8, 15);
    cloud(320, 420, 1.1, 11);
    const bob = Math.sin(now / 500) * 8;
    andagi(WIDTH / 2, 235 + bob, 105);
    andagi(120, 330 - bob, 38);
    andagi(530, 320 + bob, 44);
    text('sata andagi', WIDTH / 2, 36, 14, 36, 'center');
    text('ulubione jedzenie Osaki. i snake\'a.', WIDTH / 2, 392, 15, 17, 'center');
    text('dowolny klawisz: powrot', WIDTH / 2, HEIGHT - 30, 1, 14, 'center');
  }

  function drawCanvasOverlay() {
    if (fb.dirty) {
      fbCtx.putImageData(new ImageData(fb.toRGBA(), WIDTH, HEIGHT), 0, 0);
      fb.dirty = false;
    }
    ctx.drawImage(fbCanvas, 0, 0);
    ctx.fillStyle = PALETTE[0];
    ctx.fillRect(0, HEIGHT - 26, WIDTH, 26);
    text('framebuffer PawLanga - dowolny klawisz: powrot', 12, HEIGHT - 21, 14, 14);
  }

  function drawSnake(now) {
    ctx.fillStyle = PALETTE[0];
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    header(now);
    if (!snakeState) { text('budze weza...', 24, 80, 10, 18); return; }
    const { snake, food, score, width, height } = snakeState;
    const cell = Math.floor(Math.min((WIDTH - 32) / width, (HEIGHT - 130) / height));
    const ox = Math.floor((WIDTH - cell * width) / 2);
    const oy = 64;
    // plansza: trawa w dwoch odcieniach zieleni z palety
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        ctx.fillStyle = PALETTE[(x + y) % 2 ? 2 : 0];
        if ((x + y) % 2) ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
      }
    }
    ctx.strokeStyle = PALETTE[10];
    ctx.strokeRect(ox - 1.5, oy - 1.5, cell * width + 3, cell * height + 3);
    if (food[0] >= 0) {
      andagi(ox + food[0] * cell + cell / 2, oy + food[1] * cell + cell / 2, cell * 0.52);
    }
    if (snakeState.sata) {
      // bonusowa sata andagi z wasm: wieksza i z zoltym pierscieniem
      const [sx, sy] = snakeState.sata;
      ctx.strokeStyle = PALETTE[14];
      ctx.lineWidth = 2;
      ctx.strokeRect(ox + sx * cell - 2, oy + sy * cell - 2, cell + 4, cell + 4);
      andagi(ox + sx * cell + cell / 2, oy + sy * cell + cell / 2, cell * 0.62);
    }
    snake.forEach(([x, y], i) => {
      ctx.fillStyle = PALETTE[i === 0 ? 10 : 2];
      const pad = i === 0 ? 0 : 1;
      ctx.fillRect(ox + x * cell + pad, oy + y * cell + pad, cell - pad * 2, cell - pad * 2);
      if (i === 0) {
        ctx.fillStyle = PALETTE[0];
        ctx.fillRect(ox + x * cell + cell * 0.22, oy + y * cell + cell * 0.28, 3, 3);
        ctx.fillRect(ox + x * cell + cell * 0.62, oy + y * cell + cell * 0.28, 3, 3);
      }
    });
    const kind = snakeEngine?.kind === 'wasm' ? 'wasm' : 'js fallback';
    text(`andagi: ${score}   rekord: ${snakeRecord.value}   [${kind}]`, 16, HEIGHT - 32, 14, 16);
    if (snakePaused) {
      ctx.fillStyle = PALETTE[0];
      ctx.fillRect(WIDTH / 2 - 110, HEIGHT / 2 - 30, 220, 60);
      text('PAUZA', WIDTH / 2, HEIGHT / 2 - 18, 14, 28, 'center');
      text('spacja / P: wznow', WIDTH / 2, HEIGHT / 2 + 10, 15, 14, 'center');
    }
    if (snakeOver) {
      // pieczatka game over
      ctx.save();
      ctx.translate(WIDTH / 2, HEIGHT / 2);
      ctx.rotate(-0.16);
      ctx.strokeStyle = PALETTE[12];
      ctx.lineWidth = 5;
      ctx.strokeRect(-190, -58, 380, 116);
      ctx.lineWidth = 2;
      ctx.strokeRect(-178, -46, 356, 92);
      text('GAME OVER', 0, -38, 12, 44, 'center');
      text(`wynik: ${score} andagi`, 0, 12, 12, 20, 'center');
      ctx.restore();
      text('R / enter: jeszcze raz   esc: paw>', WIDTH / 2, HEIGHT - 62, 15, 15, 'center');
    }
  }

  function frame(now) {
    const t = now - startedAt;
    if (overlay === 'boot') drawBoot(t);
    else if (overlay === 'snake') drawSnake(t);
    else if (overlay === 'colors') drawColors();
    else if (overlay === 'doldoc') drawDoldoc();
    else if (overlay === 'sleep') drawSleep(t);
    else if (overlay === 'sata') drawSata(t);
    else if (overlay === 'canvas') drawCanvasOverlay();
    else drawTerminal(t);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // boot sekwencja
  print('TempleOS-paw gotowy. wpisz help.', 14);
  bootTimer = setInterval(() => {
    bootStep += 1;
    if (bootStep > BOOT_LINES.length) {
      clearInterval(bootTimer);
      bootTimer = null;
      if (overlay === 'boot') overlay = null;
    }
  }, 260);

  function finishBoot() {
    if (bootTimer) clearInterval(bootTimer);
    bootTimer = null;
    if (overlay === 'boot') overlay = null;
  }

  // ------------------------------------------------------------ wejscie

  function setDir(dir) {
    if (overlay === 'snake' && snakeEngine && !snakeOver && !snakePaused) snakeEngine.setDir(dir);
  }

  function pressKey(key) {
    if (overlay === 'boot') { finishBoot(); return; }
    if (overlay === 'sleep') {
      if (performance.now() - sleepSince > 500) {
        overlay = null;
        print('...mmm. juz nie spie. paw>', 11);
      }
      return;
    }
    if (overlay === 'colors' || overlay === 'sata' || overlay === 'canvas') {
      overlay = null;
      return;
    }
    if (overlay === 'doldoc') {
      if (key === 'Escape' || key === 'q') overlay = null;
      else if (key === ' ' || key === 'Enter' || key === 'ArrowRight') {
        doldocPage += 1;
        if (doldocPage >= DOLDOC_PAGES.length) overlay = null;
      } else if (key === 'ArrowLeft' && doldocPage > 0) doldocPage -= 1;
      return;
    }
    if (overlay === 'snake') {
      const dirByKey = {
        ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
        w: 'up', s: 'down', a: 'left', d: 'right',
        W: 'up', S: 'down', A: 'left', D: 'right',
      };
      if (key === ' ' || key === 'p' || key === 'P') toggleSnakePause();
      else if (dirByKey[key] && !snakePaused) setDir(dirByKey[key]);
      else if (key === 'Escape' || key === 'q') exitOverlay();
      else if ((key === 'Enter' || key === 'r' || key === 'R') && snakeOver) startSnake();
      return;
    }
    // terminal
    if (key === 'Enter') {
      const line = input;
      input = '';
      submit(line);
    } else if (key === 'Backspace') {
      input = input.slice(0, -1);
    } else if (key === 'ArrowUp') {
      if (core.history.length) {
        historyIndex = historyIndex < 0
          ? core.history.length - 1
          : Math.max(0, historyIndex - 1);
        input = core.history[historyIndex];
      }
    } else if (key === 'ArrowDown') {
      if (historyIndex >= 0) {
        historyIndex += 1;
        input = historyIndex >= core.history.length ? '' : core.history[historyIndex];
        if (historyIndex >= core.history.length) historyIndex = -1;
      }
    } else if (key.length === 1) {
      input += key;
    }
  }

  // ---- klawiatura ekranowa (telefon): ukryty <input> ----
  // index.html ma #kbd-input; gdy go brak (inna strona z canvasem),
  // tworzymy go sami, zeby tapniecie ekranu zawsze mialo co fokusowac.
  let kbdInput = document.getElementById('kbd-input');
  if (!kbdInput) {
    kbdInput = document.createElement('input');
    kbdInput.id = 'kbd-input';
    kbdInput.type = 'text';
    kbdInput.setAttribute('aria-label', 'wpisz komende TempleOS-paw');
    kbdInput.style.cssText = 'position:fixed;left:8px;bottom:8px;width:120px;'
      + 'height:32px;font-size:16px;opacity:0.01;pointer-events:none;';
    document.body.appendChild(kbdInput);
  }
  kbdInput.setAttribute('autocomplete', 'off');
  kbdInput.setAttribute('autocorrect', 'off');
  kbdInput.setAttribute('autocapitalize', 'none');
  kbdInput.setAttribute('spellcheck', 'false');
  kbdInput.setAttribute('enterkeyhint', 'go');
  if (!kbdInput.value) kbdInput.value = KBD_SENTINEL;

  const kbdButton = document.querySelector('[data-kbd]');
  let keyboardWanted = false;
  let composing = false;
  // Enter/Backspace potrafia przyjsc dwa razy (keydown + beforeinput)
  // w odstepie paru ms. Prawdziwe powtorzenie klawisza jest wolniejsze,
  // wiec ten sam klawisz specjalny w oknie 25 ms liczymy raz.
  let lastSpecial = { key: '', at: 0 };
  function pressSpecial(key) {
    const now = performance.now();
    if (lastSpecial.key === key && now - lastSpecial.at < 25) return;
    lastSpecial = { key, at: now };
    pressKey(key);
  }
  function feedMobileKeys(keys) {
    for (const key of keys || []) {
      if (key === 'Enter' || key === 'Backspace') pressSpecial(key);
      else pressKey(key);
    }
  }
  function resetKbdInput() {
    kbdInput.value = KBD_SENTINEL;
    try { kbdInput.setSelectionRange(KBD_SENTINEL.length, KBD_SENTINEL.length); } catch { /* ok */ }
  }
  function focusKeyboard() {
    keyboardWanted = true;
    try { kbdInput.focus({ preventScroll: true }); } catch { kbdInput.focus(); }
    resetKbdInput();
    // Ekran ma zostac widoczny nad klawiatura (iOS przesuwa widok).
    setTimeout(() => {
      try { canvas.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { /* ok */ }
    }, 60);
  }
  function blurKeyboard() {
    keyboardWanted = false;
    kbdInput.blur();
  }
  kbdInput.addEventListener('focus', () => {
    keyboardWanted = true;
    if (kbdButton) kbdButton.setAttribute('aria-pressed', 'true');
    resetKbdInput();
  });
  kbdInput.addEventListener('blur', () => {
    if (kbdButton) kbdButton.setAttribute('aria-pressed', 'false');
  });
  kbdInput.addEventListener('beforeinput', (event) => {
    if (composing || event.isComposing) return;
    const keys = mobileBeforeInputKeys(event);
    if (keys === null) return;
    event.preventDefault();
    feedMobileKeys(keys);
    resetKbdInput();
  });
  kbdInput.addEventListener('input', (event) => {
    // Fallback bez beforeinput; gdy beforeinput zadzialalo i bylo
    // preventDefault, wartosc wraca do wartownika i tu nic nie ma.
    if (composing || event.isComposing) return;
    const keys = mobileInputFallbackKeys(kbdInput.value);
    if (keys.length) feedMobileKeys(keys);
    resetKbdInput();
  });
  kbdInput.addEventListener('compositionstart', () => { composing = true; });
  kbdInput.addEventListener('compositionend', (event) => {
    composing = false;
    feedMobileKeys(mobileTextToKeys(event.data ?? ''));
    resetKbdInput();
  });
  if (kbdButton) {
    // pointerdown + preventDefault: fokus ma isc na input w tym samym
    // gescie uzytkownika, inaczej iOS nie otworzy klawiatury.
    kbdButton.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (document.activeElement === kbdInput) blurKeyboard();
      else focusKeyboard();
    });
  }

  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey && (event.key === 'l' || event.key === 'L')) {
      event.preventDefault();
      if (!overlay) { lines.length = 0; fb.clear(0); }
      return;
    }
    if (event.ctrlKey && event.key === 'c') {
      event.preventDefault();
      if (!overlay) { print(`${core.prompt}${input}^C`, 12); input = ''; }
      return;
    }
    if (event.metaKey || event.altKey || event.ctrlKey) return;
    if (event.target === kbdInput) {
      // Znaki drukowalne oddaje beforeinput/input (Android wysyla tu
      // 'Unidentified'); z keydown bierzemy tylko klawisze specjalne.
      if (['Enter', 'Backspace', 'Escape', 'ArrowUp', 'ArrowDown',
        'ArrowLeft', 'ArrowRight', 'Tab'].includes(event.key)) {
        event.preventDefault();
        if (event.key === 'Enter' || event.key === 'Backspace') pressSpecial(event.key);
        else pressKey(event.key);
      }
      return;
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'Backspace'].includes(event.key)) {
      event.preventDefault();
    }
    if (event.repeat && overlay === 'snake' && [' ', 'p', 'P'].includes(event.key)) return;
    pressKey(event.key);
  });

  // swipe na canvasie: kierunek snake'a / budzenie / powrot z overlayow
  let touchStart = null;
  canvas.addEventListener('touchstart', (event) => {
    const t = event.changedTouches[0];
    touchStart = { x: t.clientX, y: t.clientY };
  }, { passive: true });
  canvas.addEventListener('touchend', (event) => {
    if (!touchStart) return;
    const t = event.changedTouches[0];
    const dx = t.clientX - touchStart.x;
    const dy = t.clientY - touchStart.y;
    touchStart = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) {
      // Tap: w terminalu otwiera klawiature (nie wysyla pustej linii!),
      // w overlayach dalej budzi / przewija jak dotad. W snake'u tap
      // nic nie robi - swipe i dpad rzadza, klawiatura by zaslaniala.
      if (!overlay) focusKeyboard();
      else if (overlay !== 'snake') {
        pressKey(overlay === 'doldoc' ? ' ' : 'Enter');
        if (!overlay) focusKeyboard();
      }
      return;
    }
    const dir = Math.abs(dx) > Math.abs(dy)
      ? (dx > 0 ? 'right' : 'left')
      : (dy > 0 ? 'down' : 'up');
    if (overlay === 'snake') setDir(dir);
    else pressKey(dir === 'right' ? 'ArrowRight' : dir === 'left' ? 'ArrowLeft' : 'Enter');
  }, { passive: true });
  canvas.addEventListener('pointerdown', (event) => {
    // tylko mysz - dotyk obsluguje touchend (inaczej tap liczylby sie 2x)
    if (event.pointerType !== 'mouse') return;
    if (overlay && overlay !== 'snake') pressKey('Enter');
    if (!overlay) focusKeyboard();
  });

  // przyciski mobilne z index.html: [data-dir], [data-key], [data-cmd]
  // pointerdown preventDefault na wszystkich: klikniecie przycisku nie
  // ma zabierac fokusu inputowi, bo klawiatura ekranowa by sie zamknela.
  pauseButton?.addEventListener('click', toggleSnakePause);
  restartButton?.addEventListener('click', () => {
    if (overlay === 'snake' && snakeOver) startSnake();
  });
  syncSnakePause();
  document.querySelectorAll('[data-dir]').forEach((btn) => {
    btn.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      setDir(btn.dataset.dir);
    });
  });
  document.querySelectorAll('[data-key]').forEach((btn) => {
    btn.addEventListener('pointerdown', (event) => event.preventDefault());
    btn.addEventListener('click', () => {
      pressKey(btn.dataset.key);
      if (keyboardWanted && overlay !== 'snake') focusKeyboard();
    });
  });
  document.querySelectorAll('[data-cmd]').forEach((btn) => {
    btn.addEventListener('pointerdown', (event) => event.preventDefault());
    btn.addEventListener('click', () => {
      if (!overlay) submit(btn.dataset.cmd);
      else pressKey('Escape');
      // Snake: schowaj klawiature, swipe/dpad maja caly ekran.
      // Reszta: jesli klawiatura byla otwarta, zostaje otwarta.
      if (btn.dataset.cmd === 'snake' || overlay === 'snake') blurKeyboard();
      else if (keyboardWanted) focusKeyboard();
    });
  });

  const api = {
    core, submit, pressKey, setDir, framebuffer: fb, print, beep,
    focusKeyboard, blurKeyboard, keyboardInput: kbdInput,
    getInput: () => input,
    getSnakeState: () => snakeState ? structuredClone(snakeState) : null,
  };
  window.templeosPaw = api;
  return api;
}

// Auto-boot tylko w przegladarce i tylko gdy strona ma canvas #screen.
// W node (smoke testy logiki) ten blok sie nie wykonuje.
if (typeof document !== 'undefined') {
  const screen = document.getElementById('screen');
  if (screen) bootTempleOS(screen);
}
