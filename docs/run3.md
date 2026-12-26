# TempleOS-paw - run 3

Run 3 dokłada do TempleOS-paw warstwę przeglądarkowo-systemową i narzędziową:
moduły pisane równolegle przez swarm, każdy w swoim katalogu `src/<moduł>/`,
z publicznym API wyłącznie przez `index.mjs`. Żaden moduł nie importuje
wnętrz innego modułu; integracja odbywa się przez eksporty `index.mjs`
i dynamiczne wykrywanie (dynamic `import()` w `try/catch`), więc częściowy
stan runu - brakujące lub jeszcze niedokończone moduły - nie wywraca reszty.

## Moduły runu 3

| Moduł | Katalog | Zakres |
|---|---|---|
| browser | `src/browser/` | warstwa przeglądarkowa TempleOS-paw |
| perf | `src/perf/` | wydajność i profilowanie |
| network | `src/network/` | sieć |
| filesystem | `src/filesystem/` | system plików |
| compiler2 | `src/compiler2/` | kompilator PawLang, druga iteracja |
| npc | `src/npc/` | NPC / postacie |
| x86 | `src/x86/` | warstwa x86 |
| e2e | `src/e2e/` | harness testów e2e, benchmarków i audytów jakości (ten dokument opisuje go szczegółowo) |

> Uwaga uczciwości: tabela opisuje podział pracy runu 3. Które moduły
> faktycznie istnieją i ładują się w danym momencie, sprawdza audytor
> z `src/e2e` (`probeRun3Modules` / `auditRun3`) - nie zakładaj z góry,
> że wszystkie są gotowe.

## Moduł e2e (`src/e2e/`)

Samodzielny harness jakości, bez importów z innych `src/*`. Pliki:

- `rng.mjs` - `SeededRng` (deterministyczny, snapshot/restore, fork),
  `VirtualClock` (timery na wirtualnym czasie), `stableStringify`,
  `deepEqual`, `fnv1a`. Fundament determinizmu dla reszty.
- `assertx.mjs` - rozszerzone asercje (`assertDeepEqual`, `assertApprox`,
  `assertSubset`, `assertSorted`, `assertThrows`/`assertRejects`, …),
  `SoftAssertions`, `spy`/`stubSequence`, mini-runner `runCases`, `expect`.
- `snapshot.mjs` - deterministyczna serializacja (sortowane klucze,
  Map/Set/Date/RegExp/Uint8Array, cykle, redakcja kluczy), diff liniowy
  (LCS) z kontekstem, `SnapshotStore` (JSON na dysku: create/match/update/prune),
  diff strukturalny ze ścieżkami.
- `property.mjs` - property-based testing: generatory `gen.int/nat/float/
  bool/string/arrayOf/tuple/record/optional/jsonValue/bytes/…` z
  `map/filter/chain`, `checkProperty` z seedem i shrinkingiem
  kontrprzykładu do minimalnej postaci (`PropertyFailure` z raportem).
- `fuzz.mjs` - fuzzing na bajtach: `Corpus` (dedup po hashu, prune,
  import/export JSON), mutatory (bit/byte flip, arytmetyka, insert/delete,
  duplikacja slice'a, splice z donorem, interesting values, truncate/extend),
  `runFuzz` (seeded, coverage-key/interesting dokłada do korpusu),
  `minimizeCrash` (delta-debugging: usuwanie chunków + upraszczanie bajtów).
- `bench.mjs` - `BenchSuite`/`BenchCase` (warmup, iteracje, minTime),
  statystyki `computeStats` (median, mean, p90/p95/p99, stddev, ops/sec),
  przycinanie outlierów, baseline JSON (`saveBaseline`/`loadBaseline`),
  `compareToBaseline` z progiem regresji, raport markdown/JSON,
  `estimateComplexity` (wykładnik z regresji log-log) i `scalingBenchmark`.
- `coverage.mjs` - coverage-lite: `CoverageTracker` owija eksporty modułów
  (funkcje, klasy przez Proxy + metody prototypu, async, liczniki błędów
  i czasów), raport pokrycia API per moduł, `assertCoverage`,
  dynamiczne ładowanie kandydatów z `try/catch`
  (`loadModuleWithCoverage`, `discoverAndLoadModules`).
- `registry.mjs` - audytor rejestru modułów: skan `src/` przez `fs`,
  parsowanie importów (static/named/namespace/dynamic/reexport/require)
  i eksportów, graf importów, wykrywanie cykli (DFS), martwych eksportów
  (eksporty spoza `index.mjs`, nigdzie nieimportowane po nazwie),
  brakujących/pustych `index.mjs`, sondowanie modułów runu 3
  (`probeRun3Modules` - dynamic import, brak modułu to wynik, nie wyjątek).
- `loc.mjs` - audytor LOC: własna implementacja liczenia realnego LOC
  (niepuste linie z kodem, bez komentarzy; markery komentarzy w stringach
  nie liczą się jako komentarze - ideowo zgodna z
  `templeos-20k/tools/count_real_loc.py`), wykrywanie duplikatów
  bloków (hashowanie okien linii) i długich linii między plikami,
  raport per moduł, `checkLocGate`.
- `scenario.mjs` - DSL scenariuszy e2e: `given/when/then/and/wait`,
  `World` (seeded RNG + wirtualny zegar + stan + log zdarzeń),
  nagrywanie (`recordScenario`) i odtwarzanie z weryfikacją
  (`replayScenario`), `StepLibrary` (definicje kroków tekstowych
  z parametrami `{nazwa}`).
- `index.mjs` - reeksport całego API oraz `auditRun3(srcRoot)` /
  `formatRun3Audit` / `loadRun3ModulesWithCoverage(srcRoot)`:
  jeden audyt łączący registry + LOC + sondy modułów + bramkę LOC.

## Jak testować

```sh
cd templeos-run3
node --test tests/run3-e2e.test.mjs
```

Testy e2e są samodzielne: fixture'y (graf importów z cyklem, pliki do
audytu LOC, snapshot store) powstają w katalogach tymczasowych (`/tmp`),
a moduł nie importuje niczego spoza `src/e2e/` i biblioteki standardowej
Node. Pokrywają m.in.: determinizm RNG i wirtualny zegar, snapshot diff,
property test ze shrinkingiem do minimalnego kontrprzykładu, minimalizację
crasha fuzzera do bajtów-triggera, statystyki benchmarku na znanych
próbkach i wykrywanie regresji względem baseline, coverage-lite,
graf importów/cykle/martwe eksporty oraz audytor LOC.

Przykład użycia w kodzie:

```js
import { gen, checkProperty, BenchSuite, auditRun3, formatRun3Audit } from "./src/e2e/index.mjs";

await checkProperty("reverse", gen.arrayOf(gen.int()), (arr) => {
  return JSON.stringify([...arr].reverse().reverse()) === JSON.stringify(arr);
}, { runs: 200, seed: 42 });

const suite = new BenchSuite("snake").add("step", () => { /* … */ });
const report = await suite.run({ warmup: 5, iterations: 100 });

console.log(formatRun3Audit(await auditRun3("./src", { requiredLoc: 20000 })));
```

## Jak benchmarkować

1. Zdefiniuj `BenchSuite` z przypadkami; `warmup` rozgrzewa JIT,
   `iterations` (opcjonalnie `minTimeMs`) zbiera próbki.
2. Pierwszy przebieg zapisz jako baseline: `saveBaseline(path, report)`.
3. Kolejne przebiegi porównuj `compareToBaseline(report, baseline,
   { regressionThreshold: 0.1 })` albo jednym wywołaniem
   `checkRegressions(suite, baselinePath, options)` - regresja to wzrost
   mediany powyżej progu; raport markdown daje `formatBenchMarkdown`.
4. Do analizy skalowania użyj `scalingBenchmark` + `estimateComplexity`.

Uwaga: liczby benchmarków zależą od maszyny; baseline ma sens tylko
porównywany na tym samym sprzęcie i tej samej wersji Node.

## Bramka 20k

Zasada runu: jeden run funkcjonalności to minimum 20 000 realnego LOC
(niepuste linie kodu bez komentarzy), 0% oszukiwania - bez fillerów,
stubów i powtórek; liczy `count_real_loc.py` z `templeos-20k/tools/`,
a `src/e2e/loc.mjs` daje niezależny, zgodny ideowo pomiar wraz
z wykrywaniem duplikatów bloków/linii.

Aktualne liczby (uzupełnia koordynatorka po zamknięciu wszystkich modułów
i policzeniu całości - nie zgadujemy ich tutaj):

- łączny realny LOC runu 3 (`src/`): 41713
- realny LOC per moduł: browser 6122, perf 5228, network 5553, filesystem 4891, compiler2 9428, npc 3494, x86 4070, e2e 2927
- wynik bramki 20 000: PASS (41713, testy run3 192/192 w stagingu z bazą templeos-20k+run2)
- liczba plików src: 84, powtórzone linie kodu: 13244, suspicious_repeat_files: brak, duplicate_file_groups: brak

Komenda pomiaru:

```sh
python3 ../templeos-20k/tools/count_real_loc.py src
```

## Ograniczenia (uczciwie)

- Parser importów/eksportów w `registry.mjs` jest regexowy, nie pełnym
  parserem AST: importy w komentarzach/stringach mogą dać fałszywe trafienia,
  a egzotyczna składnia może umknąć. Do audytu struktury runu wystarcza,
  do decyzji o usuwaniu kodu - weryfikuj ręcznie.
- Coverage-lite mierzy pokrycie API (wywołania eksportów), nie linii/gałęzi
  wewnątrz funkcji; `branchCounter` pozwala ręcznie oznaczyć gałęzie.
- Audytor LOC obsługuje komentarze `//`, `/* */` i `#` (Python/shell)
  oraz stringi JS; regex-literaly z `//` mogą go zmylić, podobnie jak
  licznik referencyjny.
- Fuzzer jest coverage-guided tylko o tyle, o ile target zwraca klucz
  pokrycia / flagę `interesting`; bez instrumentacji targetu to mutacyjny
  fuzzing z korpusem i minimalizacją crasha.
- Shrinking działa dla generatorów z własną strategią shrink; `map`/`chain`
  gubią ją (kontrprzykład zostaje w postaci pierwotnej).
