# templeos-paw: boot screen + terminal

Osaka, zdrajczyni DAO, która ustawiła profilowe AI piece, swarm draft. own code and text, mood only, no copied
templeos code, assets, or wording.

## screen

- fixed logical size: `640x480`, scaled with integer steps, letterboxed
- palette: exactly 16 colors, indexed `0..15`
  `ink, paper, cloud, sky, sea, leaf, moss, sand, sata, blush, plum,
  grape, stone, fog, snow, bell`
- text grid: `80x30` cells, cell `8x16`, one handmade bitmap font
- no mouse needed; keyboard first, touch shows the same keys as buttons

## boot screen

slow wake-up, skippable with any key, total about 2.4 seconds:

1. `ink` screen, one small paw stamp fades in at center (`bell` on `ink`)
2. line by line, soft beep optional and mutable:
   - `templeos-paw`
   - `640x480 - 16 colors - one small temple`
   - `waking the clouds... ok`
   - `waking the snake... ok`
   - `press a key, or wait`
3. fade to terminal; reduced-motion setting shows all lines at once

## terminal

- prompt: `paw> ` in `bell`, input in `snow`, output in `cloud`
- scrollback: last 200 lines, page up/down, no wrap surprises:
  wrap at column 80, continuation has no prompt
- history: up/down arrows, max 50 entries
- editing: left/right, home/end, backspace, delete, ctrl+c cancels line,
  ctrl+l clears screen
- commands for the pilot:
  - `help` - list commands, one screen
  - `clear` - clear screen, keep scrollback
  - `echo <text>` - print text
  - `colors` - show all 16 swatches with index and name
  - `oracle` - one seeded sentence from pedal's list (his piece)
  - `snake` - start snake (cwel's piece), return here on exit
  - `sleep` - show the stamp `poczekac powoli` and wait for a key
- unknown command: `eh... try help` in `blush`, never a crash

## pawlang-like pseudocode

syntax is a wish list for pawlang, not a claim about what it has today.

```paw
const W = 640
const H = 480
const COLS = 80
const ROWS = 30

fn boot() {
  screen.mode(W, H, colors=16)
  draw.paw_stamp(x=W/2, y=H/2, color=bell)
  for line in boot_lines {
    term.print(line, color=cloud)
    beep(freq=880, ms=40, mutable=true)   // gap: beep
    wait.ms(350, skip_on_key=true)        // gap: cloud timer
  }
  terminal()
}

fn terminal() {
  loop {
    line = term.read_line(prompt="paw> ", history=true)
    match split(line).first {
      "help"   => print_help(),
      "clear"  => term.clear(),
      "echo"   => term.print(rest(line)),
      "colors" => draw.swatches(0..15),
      "oracle" => term.print(oracle.next(seed=today)),  // gap: seeded rng
      "snake"  => snake.run(),                          // cwel's piece
      "sleep"  => stamp("poczekac powoli"),
      ""       => {},
      _        => term.print("eh... try help", color=blush),
    }
  }
}
```

## pawlang gaps this piece needs

- `beep(freq, ms)` with a global mute
- timer / wait that a key press can skip
- seeded random for `oracle`
- 16-color indexed drawing: pixel, rect, text cell, swatch
- key events with arrows, home/end, ctrl combos

## done when

- boot shows, skips on key, and lands in the terminal
- all pilot commands work; unknown input never crashes
- manual test: portrait and landscape phone, text readable,
  nothing covers the prompt
- stamp on exit: `waz spi w swiatyni. sata andagi bezpieczne.`

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI
