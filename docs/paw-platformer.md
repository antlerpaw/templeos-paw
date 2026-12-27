# platformer w PawLang

`src/platformer/*.mjs` (lokalny run `~/workspace/templeos-run10`) przepisany
do PawLang. Zero nowych funkcji gry, zero headless: gra jest widoczna
i grywalna w przeglądarce.

## Pliki (ścieżki jak w repo)

- `pawlang/games/platformer.paw` — cała gra (~1400 linii z danymi poziomów)
- `play/paw-platformer.html` — strona: canvas 640×480, klawiatura + przyciski
  dotykowe, wybór poziomu 1–6, pauza/restart; ładuje `.paw` przez fetch
  i uruchamia interpreterem (wymaga http, nie `file://`)
- `src/pawlang/` — interpreter skopiowany bez zmian z
  `~/workspace/templeos-pawlang-rewrite/src/pawlang` (diff pusty);
  PawLang nie wymagał rozwoju — niczego nie brakowało
- `tests/paw-platformer-parity.test.mjs` — testy parytetu logiki

## Przepisane 1:1 (liczby i reguły z oryginału)

- wszystkie 6 poziomów z `levels.mjs` (wiersze wstrzyknięte programowo
  z `LEVEL_DEFS`, nie przepisywane ręcznie) + `gradeForRun`
- kafle: solid/cloud/one-way/slope/conveyor/spikes/water/door/crate/ice/
  bouncy/ladder/hidden, parse ASCII, encje
- fizyka `physics.mjs`: moveBody (poziom/pion, one-way drop, slope surface,
  bounce 430, conveyor ±72, ice friction 0.12, ground-snap 7px),
  ruchome platformy z encji m/n + carryRiders, LOS, ground-below
- gracz `player.mjs`: cały config (run 172, jump 368, double 332, wall
  216/348, slide 56, coyote 0.105, buffer 0.125, jump-cut -148, dash
  392/0.16/0.32, ladder 96, stomp 272/392, knockback, invuln 1.05)
- wrogowie `enemies.mjs`: patrol/chaser/flyer/boss (fazy, enrage, jumpSlam,
  dashTelegraph/dash, summon, stunned/recover, vulnerable/armored)
- zbieranki `collectibles.mjs`: wszystkie rodzaje, magnet, checkpoint,
  klucz/heal/extra-life/orby, ScoreKeeper combo ×1–×4, timer, formatClock
- gra `game.mjs`: krok 1/60, sprężyny 472/560, drzwi +150, hazardy
  z cooldownem 0.5, stomp/dash-kill/hurt, cel z blokadą bossa, bonusy
  (czas/życia/monety), ocena, życia/deaths/respawn/gameOver, pauza, eventy
- kamera `camera.mjs`: widok 480×270, lookahead, deadzone, damp
  (bez shake'a i parallaxu — tylko rysowanie)

## NIE przepisane (uczciwie)

- `generator.mjs` (generowanie poziomów), `replay.mjs` (replay/save/
  speedrun splits), `particles.mjs`, parallax/tematy kolorów z
  `camera.mjs`, osiągnięcia z `collectibles.mjs`, `rng.mjs`/`math.mjs`
  poza używanymi helperami. Nic z tego nie wpływa na logikę rozgrywki;
  rysowanie używa palety 16 kolorów hosta zamiast hexów oryginału.
- API `.paw` jest snake_case (`jump_pressed`, `hud().nkeys`) zamiast
  camelCase oryginału; snapshot/hud mają ten sam kształt pól, inne nazwy.

## Testy

`node --test tests/paw-platformer-parity.test.mjs` — 13 testów:
parytet JS vs PawLang (pozycja/prędkość gracza <1e-6, score, monety,
życia, hp, wrogowie) na wszystkich 6 poziomach ×600 klatek skryptowanych
wejść + custom: cel/drzwi/sprężyna/checkpoint, hazard/stomp, conveyor/
one-way/slope/bouncy/drabina, arena bossa+flyer+chaser ×1800 klatek,
poziomy i ocena vs `levels.mjs`, draw przez gfx hosta.
Oryginał brany z `$PLATFORMER_JS` albo `../../templeos-run10/...`;
bez niego testy parytetu skipują się, paw-only działają dalej.
