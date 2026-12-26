# TempleOS-paw — run7

Swarm run7: 8 klonów równolegle, nowe katalogi `src/` (zero konfliktów run1-6).
**src TOTAL 38,912 real LOC**, 103 pliki, 0 komentarzy i 76 pustych linii nie
liczonych (licznik `tools/count_real_loc.py src --fail-under 20000`).
Testy razem: **189/189 pass** (`node --test tests/run7-*.test.mjs`).

| moduł | real LOC | testy |
|---|---|---|
| font | 5,872 | 14 |
| engine2d | 5,069 | 13 |
| sync | 5,043 | 15 |
| httpfw | 4,877 | 18 |
| wasmi | 4,820 | 21 |
| mdeditor | 4,810 | 30 |
| term | 4,402 | 65 |
| synth2 | 4,019 | 13 |

- `src/synth2/` soft synth wavetable: morphing, ADSR, biquad/ladder, LFO,
  efekty (delay/chorus/reverb Freeverb...), poly voice allocator, MIDI,
  presety, arpeggiator, WAV render offline, FFT analysis.
- `src/engine2d/` 2D game engine ECS: archetypy/queries, transform hierarchy,
  sprite/animation, tilemap A*, AABB physics, particles, camera, input,
  scene/state machine, assets, fixed timestep deterministyczny, save/load.
- `src/mdeditor/` markdown editor: parser AST, HTML render sanitized,
  highlight, rope/editor undo-redo/find-replace, outline/TOC, readability.
- `src/httpfw/` HTTP framework: router, middleware, multipart, cookies/sessions,
  static etag/range, CORS, rate limit, compression, websocket frames, templates.
- `src/wasmi/` WASM interpreter: parser/validator/interpreter, memory/tables,
  call_indirect, traps, builder; wyniki porównywane z natywnym WebAssembly.
- `src/font/` TTF rasterizer: tabele cmap/glyf/hmtx..., bezier flatten,
  scanline fill nonzero/even-odd, kerning GPOS/kern, layout/bidi-lite,
  glyph cache atlas, SDF, bitmap fallback.
- `src/sync/` backup sync CRDT: SHA-256, chunks dedup, merkle, LWW/OR-set/RGA,
  vector clocks, delta protocol, snapshot/retention, ChaCha20+HMAC at rest.
- `src/term/` terminal VT100: opis poniżej.

## Terminal emulator VT100 (`src/term/`)

Czysty JavaScript (ESM, `.mjs`), zero zależności, importy tylko wewnątrz
katalogu `src/term/`.

### Moduły

- `attrs.mjs` — atrybuty komórek, kolory ANSI 16/256/truecolor, parsowanie
  SGR (formy `;` i `:`), paleta xterm 256, szerokości znaków (wide/combining),
  charset DEC Special Graphics, serializacja komórek.
- `buffer.mjs` — screen buffer: komórki z atrybutami, scrollback, regiony
  przewijania (DECSTBM), marginesy lewo/prawo (DECSLRM), wstawianie/usuwanie
  linii i znaków, kasowanie, tabulatory, resize z reflowem linii logicznych,
  wyszukiwanie w scrollbacku (plain/regex/whole-word), serializacja.
- `parser.mjs` — maszyna stanów VT100/ANSI: CSI, OSC, DCS, APC/PM/SOS, ESC,
  desygnacja charsetów, C1, CAN/SUB, strumieniowe dekodowanie UTF-8,
  sekwencje dzielone między wywołaniami `feed()`.
- `terminal.mjs` — klasa `Terminal`: tryby DEC/ANSI (autowrap, origin,
  insert, alt screen 47/1047/1049, kursor DECTCEM/DECSCUSR, application
  cursor/keypad, bracketed paste 2004, mouse 1000/1002/1003 + kodowania
  1005/1006/1015/1016, focus 1004, in-band resize 2048, synchronized output
  2026, kitty keyboard flags, modifyOtherKeys), OSC (tytuł, paleta, kolory
  dynamiczne, hyperlinki OSC 8, clipboard OSC 52, cwd OSC 7, powiadomienia,
  shell integration OSC 133), DCS (DECRQSS, XTGETTCAP), odpowiedzi DSR/DA/
  DECRQM/window manipulation, selekcja i kopiowanie, wyszukiwanie
  find-next/previous, wklejanie, serializacja stanu.
- `keys.mjs` — kodowanie klawiszy (strzałki, Home/End, PgUp/PgDn, F1–F20,
  keypad, Ctrl/Alt/Shift, kitty CSI-u, modifyOtherKeys), kodowanie myszy
  (X10, UTF-8, SGR, URXVT, SGR-pixel), focus, bracketed paste, notacja
  klawiszy w stylu `C-x`.
- `render.mjs` — render do ANSI (pełna klatka i diff), HTML, plain text,
  snapshot bufora, podświetlenie selekcji, opis trybów.
- `index.mjs` — re-eksport całości; domyślny eksport to `Terminal`.

### Użycie

```js
import { Terminal } from "./src/term/index.mjs";

const term = new Terminal({ cols: 80, rows: 24, scrollback: 10000 });
term.onData = (data) => { /* odpowiedzi terminala / zakodowane klawisze */ };
term.write("\x1b[38;2;255;128;0mhello\x1b[0m\r\n");
console.log(term.getText());
term.resize(100, 30);
const hits = term.search("hello");
term.selectAll();
console.log(term.copySelection());
```

### Testy

`tests/run7-term.test.mjs` (`node:test`): parser, SGR 256/truecolor,
scroll regiony, alt screen, mysz, bracketed paste, selekcja, wyszukiwanie,
resize/reflow, kodowanie klawiszy oraz scenariusze e2e (sesja w stylu vima,
truecolor prompt + search + copy).

Uruchomienie z katalogu głównego run7:

```sh
node --test tests/run7-term.test.mjs
```

### Znane ograniczenia

- Sixel/kitty graphics: payload APC/DCS jest przechowywany, bez rasteryzacji.
- Szerokości znaków: tabele East Asian Wide + combining marks, bez pełnego
  grapheme clustering (tryb 2027 jest śledzony, nie wymuszany).
- Reflow przy resize dotyczy bufora normalnego; alt screen jest przycinany.
