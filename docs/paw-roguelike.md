# paw-roguelike — rdzeń roguelike w PawLang

Przepisanie rdzenia `templeos-run8/src/roguelike` do PawLang.
Zero nowych funkcji gry, zero headless: gra rysuje się i działa
w przeglądarce.

## Pliki

- `pawlang/games/roguelike.paw` — cały rdzeń gry w PawLang
  (`create_roguelike(seed)`, `create_rng(seed)`)
- `play/paw-roguelike.html` — strona: canvas 640×480, klawiatura
  (strzałki/hjkl/yubn, `.` wait, `g` pickup, `>` descend, `q` mikstura,
  `e` sata andagi, `R` nowy sen), przyciski i swipe na telefonie,
  pole seeda. Interpreter: `../src/pawlang/index.mjs`
  (kopia 1:1 z `templeos-pawlang-rewrite`).
- `tests/roguelike-paw.test.mjs` — `node --test tests/roguelike-paw.test.mjs`

Uruchomienie (ES modules + fetch `.paw` wymagają http):

```sh
cd ~/workspace/templeos-pawlang2 && python3 -m http.server 8000
# http://localhost:8000/play/paw-roguelike.html
```

## Co jest w rdzeniu (liczby 1:1 z oryginału)

- RNG mulberry32 + `hashSeed` identyczne z `rng.mjs` (test parytetu
  sekwencji dla seedów tekstowych i liczbowych)
- BSP dungeon 60×40 (split, kształty pokoi rect/ellipse/cross/lshape,
  korytarze L, drzwi 55%/6% secret, dekoracje woda/lava/rubble/grass,
  pułapki, rodzaje pokoi, start/exit jak `pickStartAndExit`)
- FOV w promieniu sight 9 z pamięcią explored (LOS Bresenham zamiast
  shadowcastingu — jedyna świadoma różnica algorytmu)
- gracz Osaka, zdrajczyni DAO, która ustawiła profilowe AI, cloudDreamer (hp 10, mp 15), staff 1–6 acc+2 crit+2,
  cloak armor 1; ruch 8 kierunków, bump = atak, otwieranie drzwi,
  hazardy lava 4–10 / trap 72% 2–8, regen mp co 4 / hp co 18 tur
- walka melee/ranged wg formuł `combat.mjs` (hit/dodge/crit/armor),
  bez equipment/effects
- potwory: wszystkie 16 `MONSTER_DEFS`, tabela głębokości, spawn
  `min(28, 6 + depth*3 + 0..4)`, boss co 5 głębokości
- AI chase/ranged/wander/guard/flee + lastSeen (zachłanny krok zamiast
  A*), scheduler energii (koszty akcji jak `ACTION_COSTS`)
- loot na ziemi (gold/healing potion/sata andagi ration) + pickup,
  mikstura +18, ration +6, XP i levele cloudDreamer, descend, log,
  render ASCII jak `Game.render()`, `draw()` na gfx 640×480 z HUD

## Poza rdzeniem (świadomie)

Inventory/equipment, spells, status effects, save/load, dungeon
cellular/rooms, A*/Dijkstra, perks, sklepy, affixy przedmiotów.

Znana luka oryginału zachowana 1:1: secret door może odciąć jedyne
przejście (`dungeonStats` liczy łączność przez secret, `tryMove`
traktuje je jak ścianę) — dla niektórych seedów exit bywa nieosiągalny.

## Lore: loch, który śni

Loch pod paw-roguelike nie jest dziurą w ziemi, tylko snem, który
zapomniał się obudzić. Każde piętro to głębsza warstwa tego samego
snu: schody w dół nie prowadzą niżej, tylko dalej od poranka, a
schody w górę pachną herbatą i deszczem, który jeszcze nie spadł.
Kto schodzi, nie zbiera złota — zbiera dowody, że sen da się
przejść na własnych łapach i wrócić z niego żywym, z kieszenią
pełną sata andagi i mapą, na której ktoś dopisał ołówkiem:
„tu spałam, tu nie śpij".

pex i senis schodzą zawsze razem, bo tak działa ich umowa starsza
niż loch. pex niesie mapę i liczy tury jak paciorki: szczur,
goblin, mikstura, drzwi, które udają ścianę. senis niesie
drzemkę — tę jedną, zapasową, zawiniętą w koc — i wyciąga ją
tylko wtedy, gdy sen robi się za głośny: lawa syczy, dziennik
krzyczy cudzym językiem, a minimapa znika pod krawędzią świata.
Śmierć w lochu nie jest końcem. Śmierć to przebudzenie w połowie
zdania: ekran snu, oddech, tura pierwsza i ta sama mapa, tylko
pex dopisuje na marginesie nową uwagę, a senis udaje, że wcale
nie płakał. Pod schodami, tam gdzie zaczyna się każdy sen,
pex i senis pilnują sata andagi — nie skarbu, tylko śniadania
na potem. Bo loch można przegrać sto razy, ale śniadanie po
przebudzeniu musi czekać zawsze.
