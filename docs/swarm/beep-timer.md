# templeos-paw: pc speaker beeps + cloud timer

Osaka, zdrajczyni DAO, która ustawiła profilowe AI swarm piece. spec only, for cwel core / pawlang implementation.
own code and assets, templeos mood by hand: 640x480, 16 colors, no network, no mouse worship.

## 1. pc speaker beeps

goal: one square-wave voice, like a tiny temple bell that got lost in a pc.
never loud, never scary. a miss is quiet, not a punishment.

### sound table

| event | freq | length | shape | meaning |
| --- | ---: | ---: | --- | --- |
| boot wake | 523 -> 784 hz | 90 + 140 ms | two soft steps up | temple wakes slowly |
| menu move | 880 hz | 35 ms | single tick | cursor moved |
| menu pick | 1047 hz | 70 ms | single bright tick | yes, this one |
| apple eaten | 1319 hz | 60 ms | short high beep | apple! (cwel idea) |
| sata andagi bonus | 1047 -> 1319 -> 1568 hz | 55 ms each | three rising steps | warm and round |
| cloud enters shade | 392 hz | 180 ms | lower, longer beep | cloud is here (cwel idea) |
| cloud leaves shade | 330 hz | 140 ms | lower falling beep | shade drifts away |
| sway warning 70+ | 740 hz | 45 ms, max 1 per 500 ms | soft wobble tick | stack is shaking, be gentle |
| sata andagi dropped | 494 -> 370 hz | 110 + 160 ms | two steps down | oh no, but still calm |
| game over / stamp | 659 -> 523 -> 392 hz | 120 ms each | slow steps down | waz spi w swiatyni |
| god word / oracle | 784 hz | 220 ms | one held bell | poczekaj powoli |
| error / bump basket | 262 hz | 80 ms | low thud beep | basket stands politely |

### rules

- one voice only. new beep replaces old beep, except game over and god word, which finish first.
- priority, high to low: game over, god word, dropped, apple, sata andagi, cloud, warning, menu.
- volume: fixed low gain, about 0.08 in webaudio terms, with 5 ms fade in and 15 ms fade out so it does not click.
- mute key: `m`. mute state shown in menu and hud as `beep: on/off`. default on, but first beep only after first key press or tap, so browsers do not block audio.
- reduced sound option: only apple, cloud, and stamp beeps. no menu ticks, no warning ticks.
- no beep spam: same event at most once per 90 ms, warning at most once per 500 ms.

### pawlang-ish api

```paw
beep(freq_hz, ms)
beep_seq([[523, 90], [784, 140]])
beep_event("apple")      // table lookup above
beep_mute(true/false)
```

implementation note for cwel: in browser pilot this maps to one oscillator, square wave, gain envelope. in pawlang native later it maps to pc speaker timer channel 2 style on/off at freq, same table, same timings.

## 2. cloud timer

goal: clouds are the slow clock of the temple. shade tells time, apples appear in shade, snake rests in shade.

### numbers

- meadow / temple field: 24 x 18 cells inside the 640x480 screen.
- cloud shadow: ellipse, radii 6 and 4 cells. a cell is in shade when its center is inside the ellipse.
- full cloud cycle: 24 seconds. one slow breath across the field, then it wraps with the same seed weather.
- cloud speed: shadow center moves smoothly, about 1 cell per 1.2 seconds horizontally, gentle sine drift vertically, amplitude 2 cells.
- seeded weather: same seed = same cloud path, same apple chances. seed shown on boot screen, e.g. `seed: mofumofu-042`.
- apple spawn: attempt every 1.5 s, only if fewer than 3 apples and a free shaded cell exists, at least 3 cells manhattan from snake head.
- sun ring on apple: sun fills in 4.0 s, shade drains in 2.5 s. rescue is faster than danger. full sun = apple fades, no penalty.
- shade rest: straight road calms sway -6/s, straight road in shade calms -10/s.
- cloud events: emit `cloud_enter` when snake head enters shade, `cloud_leave` when it leaves. these drive the lower beeps above, at most once per 2 s so the border does not sing.

### cloud names in rotation

each cycle picks the next name, shown small in a corner, never over text:

1. pani popoludnie
2. pedalowa pauza
3. mofumofu
4. pani drzemka
5. mala niedziela

### pawlang-ish api

```paw
cloud_init(seed)
cloud_tick(dt_ms)          // advances 24 s cycle
cloud_shade(cell_x, cell_y) -> bool
cloud_phase() -> 0.0..1.0  // 0 = cycle start
cloud_name() -> string
on_cloud_event(fn)         // "enter" / "leave" for snake head
```

### hud

- tiny cloud icon plus phase bar, 24 segments, one segment per second. no numbers shouting.
- shade cells drawn one step darker in the 16 color palette, edge cells dotted so shade is readable without color alone.
- apple in shade: bright. apple in sun: sun ring around it filling up.

## 3. tests

- beep table: every event plays at its freq and length, mute silences all, priority preempts menu tick with apple.
- no audio before first input, no click artifacts at beep start/end.
- cloud: same seed gives same shade map at t = 0, 6, 12, 18 s. cycle wraps at 24 s.
- apple never spawns in sun, never within 3 cells of head, max 3 apples.
- sun ring: 4.0 s sun removes apple, 2.5 s shade fully drains a full ring.
- cloud enter/leave fires once per crossing, beep throttled to once per 2 s.
- phone portrait and landscape: beep toggle reachable, cloud bar and shade never cover snake, apples, or text. manual playtest before commit.

## 4. sleepy tips tied to this piece

- krotki beep to jablko, nizszy beep to chmura. chmura nie spieszy sie.
- cien chmury to zegar. jak nie wiesz, ktora godzina, poczekaj na cien.
- sata andagi nies delikatnie, jak na glowie weza.

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI
