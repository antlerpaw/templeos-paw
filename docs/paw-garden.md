# ogród sata andagi w PawLang — zakres przepisania

Źródło: `templeos-run24/src/garden/*.mjs` (4292 linie, 14 modułów).
Wynik: `pawlang/games/garden.paw` (rdzeń logiki) +
`play/paw-garden.html` (widoczna strona: canvas rysowany przez
`garden.draw()` na hoście `gfx.*`, przyciski, panele; interpreter
z `templeos-pawlang-rewrite/src/pawlang/`, skopiowany bez zmian do
`src/pawlang/`). Zero nowych funkcji gry, zero commita.

## Przepisane (rdzeń)

- Katalogi wygenerowane wprost z oryginału: 24 rośliny (dni wzrostu,
  ceny nasion/plonów, pory roku, potrzeby wody/słońca, pH, NPK, cechy),
  przedmioty sklepu, 16 przepisów, 6 NPC z liniami i upodobaniami.
- Stan startowy jak `createGame`: 6×5 grządek, 250 monet, 100 energii,
  ten sam koszyk startowy, poziom/xp.
- Akcje z tymi samymi kosztami energii i odmowami (`untilled`,
  `no-seeds`, `tired` bez pobrania energii itd.): oranie, sadzenie
  (z dokupowaniem nasion), podlewanie, nawożenie, plewienie, mulcz,
  zbiór (jakość S–D, bonusowe nasiona, odrastanie wieloletnich,
  uschłe → kompost), wykopanie, zwiad i leczenie szkodników,
  harvest-all / water-all, kup/sprzedaj/sprzedaj wszystko (opłata 5%),
  gotowanie i jedzenie (buffy energii/szybkości/szczęścia/ciepła),
  rozmowy i prezenty NPC, karmienie jelonka (zaufanie, imię Mofu od 60).
- Dzień (`sleep`): pogoda Markowa per pora roku (te same wagi, typy,
  temperatury), księżyc/pełnia, gleba (deszcz, parowanie, chwasty,
  mineralizacja, dyfuzja wilgoci), wzrost ze stresem (te same wagi
  czynników), zdrowie, pragnienie, przymrozek/burza, zużycie NPK,
  wiązanie azotu, zapylanie, szkodniki (ryzyko, obrażenia, leczenie),
  wizyty jelonka z prezentami, dryf cen rynku, nowy stock sklepu,
  pieczątki (tęcza/księżyc/jelonek/pora roku), reset energii.
- Parser komend PL/EN (podzbiór z `index.mjs`): zaoraj/posadz/podlej/
  zbierz/plew/sprzedaj/gotuj/rozmawiaj/jelonek/spij/stan/pomoc.
- `ascii()` i `draw()` (gfx) do strony.

## Nieprzepisane (poza rdzeniem, świadomie)

Bot ogrodnik i planowanie, questy, kontrakty, festiwale i konkursy,
osiągnięcia, save/load z checksumą i migracją, replay hash-chain,
krzyżowanie genetyczne, oceny/porady (evaluate, diagnose), render
canvas-commands i panele ASCII oryginału, pożyczki/handel hurtowy.

## Różnice uczciwie

- RNG deterministyczny z seeda (xorshift32), ale sekwencja inna niż
  JS `Rng` — digesty/replay nie zgadzają się z oryginałem.
- Początkowa gleba: te same wzory i zakresy, inny szum (nie fbm2d).
- Gaussian przybliżony sumą jednostajnych (oryginał: Box-Muller).
- Część polskich tekstów bez znaków diakrytycznych; linie NPC i nazwy
  z katalogu zachowane 1:1.
- Sprzedaż bez mnożnika klasy jakości (klasa liczona przy zbiorze,
  ale nie trzymana w koszyku).

## Testy

`node --test tests/paw-garden.test.mjs` — 11 testów: katalog vs
oryginał (jeśli `../../templeos-run24` jest w drzewie), pory roku
i stadia, stan startowy, pełna pętla oranie→zbiór→sprzedaż, energia,
gotowanie/rozmowa/jelonek, dokupowanie nasion i komendy, determinizm,
112 dni, rysowanie przez gfx, okablowanie strony.
Strona wymaga http (fetch `.paw` + ES modules), nie `file://`.
