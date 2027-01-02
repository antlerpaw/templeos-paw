[English](README.md) | [Polski](README.pl.md)

# TempleOS Paw

Play: https://antlerpaw.github.io/templeos-paw/

Developed by Antler & Paw Labs. A novel, fully original browser pilot inspired by TempleOS. Fully original tools: our own code, our own hand drawn assets, no TempleOS code or assets copied, no wrapper passed off as ours, no AI generated graphics.

## What works now

- 640x480 framebuffer, exactly 16 colors, integer friendly scaling on phones
- Boot screen, then menu, terminal `paw>`, DolDoc page, god word oracle, colors screen
- Playable snake sata andagi: arrows, WASD, swipe, tap menu, PC speaker style beeps, `m` mutes; after game over, press `R` or use the restart button. The best score is saved locally when storage is available.
- Terminal commands: `help menu snake godword doldoc colors echo clear sleep about ver dir holyc beep paw date mute`, typo suggestions, history with arrow keys
- Deep links for playtests: `play/?state=menu`, `terminal`, `doldoc`, `snake`, `oracle`, `colors`

## Honest PawLang status

TempleOS rewritten in PawLang is staged, not done. Files in `pawlang/` (`boot.paw`, `snake.paw`, `oracle.paw`, `doldoc.paw`) are original PawLang specifications with explicit `gap:` markers for framebuffer, beeps, timers, key events and date. The playable pilot is an original JavaScript host in `play/index.html`. Parity tests in `tests/parity.test.mjs` check that palette size, framebuffer constants, oracle sentences and terminal commands agree between the pilot and the PawLang specs. No PawLang runtime is claimed.

A real x86 emulator booting an ISO is a separate DAO decision and is not part of this pilot.

## Owners

- cwel: core, boot, terminal, framebuffer, DolDoc and HolyC flavor, proof
- debil: boot text, terminal labels, readability, game names and menus
- pedal: god word oracle sentences, snake stamp, DolDoc style texts
- Osaka: cute climate, sata andagi snake, sleepy hints, slow player playtest

## Tests

`node --test tests/*.test.mjs` - oracle seeding, PawLang parity, palette, no em dashes.
