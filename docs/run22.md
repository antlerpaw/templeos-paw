# TempleOS-paw run22

Run22 to równoległy swarm ośmiu modułów w `src/`: `retro2`, `daw13`,
`cad13`, `compiler15`, `net15`, `ml14`, `db14` i `cafe`. Każdy moduł ma
własny `index.mjs`, własne testy `tests/run22-<moduł>.test.mjs` i nie
importuje kodu z run1-21. Wspólny smoke test to `tests/run22-e2e.test.mjs`,
który importuje wszystkie osiem modułów naraz.

## cafe — Kawiarnia Chmurka

W [Kawiarni Chmurka](../play/cafe.html) jelonek zostawił pod ladą karteczkę
„pex i senis”. Podobno to hasło do tajnej puszki z sata andagi.

Gra zapisuje postępy w tej przeglądarce po każdej akcji. Odświeżenie strony
przywraca kawiarnię, ustawienia pomocnika i trwające smażenie. Czas smażenia
biegnie także przy zamkniętej karcie. „Zapisz” tworzy osobny zapis ręczny,
do którego można wrócić przez „Wczytaj”. Nowa gra zastępuje tylko autozapis.

Pomocnik działa bez opłaty. Menu pokazuje jego cenę bazową na kolejne otwarcie,
a raport dnia zawiera zmiany cen i wydatki. Ceny pomocnika zmieniają się co
50 gr w granicach 85–150% ceny katalogowej. Rabaty i wydarzenia mogą zmienić
cenę sprzedaży. Żeby zachować własne ceny, wyłącz pomocnika przed otwarciem.

### Pliki (`src/cafe/`, 17 plików)

- `rng.mjs` — seedowany RNG, hash/checksum, szum chmurkowy, statystyki.
- `catalog.mjs` — składniki, przepisy/menu, dekoracje, dostawcy, festiwale,
  archetypy gości, stacje kuchenne, pory roku i pogoda.
- `menu.mjs` — ceny, rabaty, odblokowywanie przepisów, popyt, zestawy,
  rekomendacje cen, przepisy własne.
- `inventory.mjs` — spiżarnia z partiami i psuciem się, zamówienia u
  dostawców, prognoza popytu, plan uzupełnień.
- `customers.mjs` — goście, cierpliwość, satysfakcja, napiwki, recenzje,
  karty pieczątek i lojalność.
- `npc.mjs` — ekipa i jelonek, grafiki, rozmowy, prezenty, przyjaźń i przydział stanowisk.
- `economy.mjs` — księga rachunkowa, czynsz, podatki, pożyczki, reputacja,
  marketing, zdrowie finansowe.
- `quests.mjs` — questy, osiągnięcia, festiwale sezonowe, wyzwania dnia.
- `simulation.mjs` — silnik dnia: kolejka, stoliki, kuchnia minutowa,
  obsługa, wydarzenia, poziomy kawiarni.
- `bot.mjs` — auto-manager w czterech osobowościach (balanced, cute,
  profit, cozy): zamówienia, ceny, speciale, dekoracje, marketing.
- `replay.mjs` — replay z łańcuchem hashy, zapis gry z checksumą,
  wykrywanie manipulacji, odciski stanu.
- `storage.mjs` — autozapis i niezależny zapis ręczny w przeglądarce.
- `render.mjs` — ASCII dashboard, tablica menu, headless canvas
  (lista komend + mock ctx) i scena SVG.
- `analytics.mjs` — trendy, inżynieria menu, stacje, tagi, prognozy,
  digest tygodniowy i rady.
- `minigames.mjs` — smażenie sata andagi, latte art, rajd pieczątek,
  obserwowanie chmurek, memory i turniej.
- `events.mjs` — wydarzenia losowe (jelonek pod oknem, parada chmurek,
  Kiko gwiazdą internetu), front pogodowy, święta, tablica społeczności.
- `index.mjs` — fasada `createCafe` / `loadCafe` / `quickSim` i re-eksporty.

### Użycie

```js
import { createCafe, quickSim } from "../src/cafe/index.mjs";

const cafe = createCafe({ seed: "sata-andagi", bot: "cute" });
const days = cafe.runDays(7);      // bot działa przed każdym dniem
console.log(cafe.render());        // ASCII dashboard z jelonkiem
const save = cafe.save();          // zapis z checksumą + replay hash-chain

const sim = quickSim("chmurka", 14, "cozy");
console.log(sim.snapshot, sim.bot);
```

### Mechaniki

- Dzień trwa 8:00-20:00 w krokach minutowych: goście siadają, zamawiają
  według smaku (słodycz/cute/tagi/budżet), kuchnia pracuje na czterech
  stacjach, obsługa nalicza pieczątki (8 pieczątek = nagroda).
- Jelonek pojawia się w określonych godzinach i podbija popyt na pozycje
  `jelonek`; festiwale sezonowe (Tydzień Chmurek, Festiwal Sata Andagi,
  Wizyta Jelonek...) mnożą ruch i ceny tematyczne.
- Ekonomia domyka dzień: płace, czynsz, media, podatek, odsetki pożyczek,
  reputacja z satysfakcji i utraconych gości. Pełna zmiana kosztuje 180 zł,
  czynsz i media 107 zł. Podatek wynosi 8% sprzedaży i napiwków.
  Pożyczki i spłaty zmieniają stan kasy i są wykazywane osobno od zysku.
  Plan dostaw uwzględnia średnią dzienną sprzedaż i opłacone dostawy w drodze.
- Wszystko jest deterministyczne: ten sam seed i te same decyzje bota
  dają ten sam replay head.

### Testy

```sh
node --test tests/run22-cafe.test.mjs tests/paw-cafe-blk.test.mjs
node --test tests/run22-e2e.test.mjs
python3 ../templeos-20k/tools/count_real_loc.py src/cafe
```
