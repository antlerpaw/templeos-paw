# TempleOS-paw — shell

Pełna wersja TempleOS-paw w przeglądarce: framebuffer 640×480, dokładnie
16 kolorów (paleta TempleOS/CGA), boot sekwencja, terminal `paw>`,
PawLang, wasm Snake z fallbackiem JS i obowiązkowa sata andagi.
Zero zewnętrznych assetów — wszystko rysowane kodem.

## Pliki

| Plik | Rola |
|---|---|
| `play/index.html` | strona: canvas 640×480, przyciski mobilne, responsywny układ (landscape-friendly, `safe-area-inset`), ładuje `templeos.mjs` jako module |
| `play/templeos.mjs` | cały silnik: framebuffer, terminal, komendy, rysowanie, wejście (klawiatura / swipe / przyciski) |
| `../src/pawlang/index.mjs` | interpreter PawLang (inny klon) — ładowany leniwie |
| `../wasm/loader.mjs` + `../wasm/snake.wasm` | Snake w WebAssembly (inny klon) — ładowany leniwie |

Importy są względne (`../src/...`, `../wasm/...`), więc działają po wgraniu
`play/` do repo obok `src/` i `wasm/`. Brak któregokolwiek z nich nie wywala
shella: PawLang pokazuje komunikat o braku, Snake spada na wersję JS.

## Komendy terminala `paw>`

| Komenda | Działanie |
|---|---|
| `help` | lista komend |
| `clear` | czyści terminal i framebuffer (też `Ctrl+L`) |
| `colors` | plansza 16 kolorów palety z nazwami i hexami; dowolny klawisz wraca |
| `echo <tekst>` | wypisuje tekst |
| `oracle` | seedowana wyrocznia: deterministyczne zdania (mulberry32), ten sam seed = ta sama sekwencja |
| `snake` | gra Snake (patrz niżej); `Esc`/`q` wychodzi, `Enter` po game over gra jeszcze raz |
| `doldoc` | dokumentacja w stylu DolDoc, strony: spacja/`Enter` dalej, `←` wstecz, `q`/`Esc` wyjście |
| `run <kod>` | wykonuje kod PawLang przez `runPawLang(source, host)` |
| `paw` | tryb REPL PawLang (prompt `paw~> `, trwały interpreter z `createInterpreter(host)`); `exit` wraca do shella |
| `sleep` | drzemka: księżyc, gwiazdki, `zzz`; dowolny klawisz/tap budzi |
| `sata` | sata andagi. Najważniejsza komenda. |

Dodatkowo: historia komend strzałkami góra/dół, `Ctrl+C` anuluje linię,
nieznana komenda odpowiada sennie i proponuje `help` albo `sata`.

## Architektura

`play/templeos.mjs` ma dwie warstwy:

1. **Logika bez DOM** (importowalna w node, testowalna):
   - `PALETTE` / `PALETTE_NAMES` / `resolveColor` — 16 kolorów, indeks = kolor.
   - `Framebuffer` — prawdziwy framebuffer: `Uint8Array` 640×480, jeden bajt
     (indeks palety) na piksel; `setPixel`, `fillRect`, `line`, `clear`, `toRGBA`.
   - `createSeededOracle(seed)` — seedowane zdania oracle.
   - `FallbackSnake` — czysta logika JS snake'a (siatka 32×20).
   - `normalizeSnakeState(raw)` — normalizuje stan z wasm do
     `{snake: [[x,y]…], food: [x,y], score, alive, width, height}`.
   - `createShellCore(hooks)` — dispatch komend i tryb REPL; efekty uboczne
     idą przez hooki (`print`, `clear`, `beep`, `oracle`, `runPaw`, `evalPaw`,
     `enterPaw`, `startSnake`, `showColors`, `showDoldoc`, `sleep`, `sata`).
   - `loadPawLang(host)`, `loadWasmSnake()` — leniwe adaptery do modułów
     innych klonów.
2. **Silnik przeglądarkowy** `bootTempleOS(canvas)` — rysowanie na canvasie
   (tylko kolory z palety, bez gradientów i alfy), pętla `requestAnimationFrame`,
   boot sekwencja, overlaye (snake / colors / doldoc / sleep / sata / canvas),
   klawiatura, swipe i przyciski mobilne (`[data-dir]`, `[data-key]`, `[data-cmd]`
   w `index.html`). Auto-boot następuje tylko, gdy istnieje `document`
   i canvas `#screen` (guard na końcu pliku) — import w node jest bezpieczny.
   API debug: `window.templeosPaw = {core, submit, pressKey, setDir, framebuffer, print, beep}`.

### PawLang: host hooki

Shell przekazuje interpreterowi host:

- `print(text)` → linia w terminalu,
- `beep(freq, ms)` → WebAudio, fala square, cicho (gain 0.04),
- `oracle(seed?)` → seedowane zdanie; ten sam seed = to samo zdanie,
  bez seeda kolejne zdanie z sekwencji shella,
- `draw(...)` → framebuffer. Obsługiwane formy: `draw(x, y, color)` (blok 4×4,
  żeby piksel było widać), `draw(x, y, w, h, color)`, `draw({x, y, w, h, color})`,
  argumenty nazwane PawLanga (ostatni obiekt) oraz formy nazwane ze stdlib:
  `draw('clear', color)`, `draw('present')`, `draw('paw_stamp', {args:[x,y,color]})`
  (łapa rysowana elipsami na framebufferze), `draw('swatches')`,
  `draw('screen.mode', …)` (no-op, tryb już jest 640×480×16)
  i `draw('pixel'|'rect'|'line', …)`. Kolor: indeks 0–15,
  nazwa z palety albo hex z palety. Gdy program coś narysuje, shell pokazuje
  framebuffer jako overlay; dowolny klawisz wraca do terminala/REPL-a.

Wynik `{value, output[]}`: `output` wypisuje się na żywo przez `print`,
a `value` (jeśli niepusta) pokazuje się jako `=> wartość`. Błędy interpretera
lądują w terminalu jako `blad pawlang: …`, shell działa dalej.

`run` używa `runPawLang` (świeży przebieg), `paw` trzyma jeden interpreter
z `createInterpreter(host)`, więc zmienne żyją między liniami REPL-a.
Gdy moduł eksportuje tylko jedną z tych funkcji, druga spada na nią.

### Snake: wasm i fallback

`snake` próbuje załadować `../wasm/loader.mjs`. Prawdziwy kontrakt loadera:
`loadSnake(urlOrBytes)` zwraca instancję `{init(seed), step(), setDir(dir),
state()}`; shell sam pobiera bajty `../wasm/snake.wasm` (fetch w przeglądarce,
`fs` w node) i przekazuje je jako `Uint8Array`. Stan instancji
(`{width, height, score, gameOver, cells: [{x,y}…], apple, sata}`) jest
normalizowany do `{snake, food, sata, score, alive, width, height}`;
bonusowa `sata` z wasm rysuje się jako większa andagi w żółtym pierścieniu.
Adapter toleruje też eksporty bezpośrednie `init`/`step`/`set_dir`/`state`,
`getState()`/`snapshot()`, segmenty `[x,y]`, pola `body`, `dead` zamiast `alive`.

Kierunek wysyłany jest jako indeks `0=up, 1=right, 2=down, 3=left`
(zgodnie z `DIR` loadera); jeśli `set_dir` rzuci błędem, adapter próbuje
nazwy (`'up'` itd.).

**Fallback:** gdy loadera/wasma nie ma, import się wysypie albo stanu nie da
się znormalizować, shell włącza `FallbackSnake` (JS, siatka 32×20) i pisze
w terminalu `[wasm niedostepny (<powód>) — js snake fallback]`. Na planszy
zawsze widać, który silnik gra: `[wasm]` albo `[js fallback]`.
Jedzenie to sata andagi rysowana kodem; koniec gry przybija czerwoną
pieczątkę GAME OVER z wynikiem.

Sterowanie: strzałki/WASD, swipe po canvasie, przyciski mobilne (d-pad).

### Klimat

Chmury płyną w nagłówku i na ekranach overlay, sata andagi ma senną minkę,
podpowiedź przy pustej linii (`...help? snake? sata?`), wolny kursor,
boot sekwencja z ciepłą andagi. Wszystko w 16 kolorach, rysowane kodem.

## Testy

```sh
node --check play/templeos.mjs
```

Logikę terminala można importować w node bez DOM:

```js
import { createShellCore, FallbackSnake, createSeededOracle }
  from './play/templeos.mjs';

const out = [];
const core = createShellCore({ print: (t) => out.push(t) });
await core.handleLine('echo miau');
await core.handleLine('oracle');
```
