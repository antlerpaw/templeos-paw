# TempleOS-paw — run5

Run5 to zestaw niezależnych modułów w `src/`, pisanych w Node ESM bez
zewnętrznych zależności i z deterministycznym zachowaniem (seedowane RNG tam,
gdzie występuje losowość). Ten dokument opisuje wszystkie moduły run5 na
podstawie ich nazw i struktury plików; szczegóły implementacji, dokładne API
i przypadki brzegowe są w kodzie źródłowym każdego modułu oraz w jego testach.

## voxel — silnik wokselowy

`src/voxel/` — świat zbudowany z bloków w chunkach.

- `blocks.mjs` — definicje typów bloków i ich właściwości.
- `chunk.mjs` — pojedynczy chunk: przechowywanie bloków, indeksowanie.
- `world.mjs` — świat jako zbiór chunków, dostęp do bloków w koordynatach globalnych.
- `terrain.mjs` + `noise.mjs` — generacja terenu na bazie szumu.
- `meshing.mjs` — budowa siatki (mesh) z danych wokselowych do renderowania.
- `lighting.mjs` — propagacja światła w świecie bloków.
- `raycast.mjs` — promienie przez siatkę wokseli (wybór bloku, kolizje wzroku).
- `physics.mjs` — fizyka gracza/bytów względem bloków (grawitacja, kolizje AABB).
- `serialize.mjs` — zapis i odczyt świata/chunków.
- `index.mjs` — publiczne re-eksporty modułu.

## codec — kodek obrazu/wideo

`src/codec/` — potok kompresji w stylu klasycznych kodeków blokowych.

- `bitstream.mjs` — zapis/odczyt strumienia bitów.
- `color.mjs` + `planes.mjs` — konwersja przestrzeni barw i praca na płaszczyznach (plane'ach) obrazu.
- `dct.mjs` — dyskretna transformata kosinusowa bloków.
- `quant.mjs` — kwantyzacja współczynników.
- `entropy.mjs` — kodowanie entropijne (np. Huffman / arytmetyczne / RLE).
- `motion.mjs` — estymacja i kompensacja ruchu między klatkami.
- `syntax.mjs` — składnia strumienia: nagłówki, makrobloki, tryby.
- `container.mjs` — kontener pliku: pakowanie klatek i metadanych.
- `quality.mjs` — metryki jakości (np. PSNR) i sterowanie jakością.
- `reconstruct.mjs` — rekonstrukcja obrazu po stronie dekodera.

## sheet2 — arkusz kalkulacyjny

`src/sheet2/` — silnik arkusza z formułami.

- `address.mjs` — adresy komórek i zakresów (A1, zakresy, arkusze).
- `lexer.mjs` + `parser.mjs` — tokenizacja i parsowanie formuł do AST.
- `evaluator.mjs` — ewaluacja formuł, zależności między komórkami, przeliczanie.
- `functions.mjs` — biblioteka funkcji arkuszowych (SUM, IF, VLOOKUP itd.).
- `values.mjs` — typy wartości komórek, błędy, koercje.
- `csv.mjs` — import/eksport CSV.
- `analysis.mjs` — analiza danych (statystyki, sortowanie, filtrowanie).
- `charts.mjs` — dane i geometria wykresów z zakresów arkusza.

## gis — system informacji geograficznej

`src/gis/` — dane przestrzenne, projekcje i routing.

- `geo.mjs` + `geometry.mjs` — geometria sferyczna i płaska, odległości, przecięcia.
- `projection.mjs` — projekcje map (np. Web Mercator).
- `geohash.mjs` — kodowanie geohash.
- `geojson.mjs` + `gpx.mjs` — formaty wymiany danych geograficznych.
- `spatial.mjs` — indeks przestrzenny i zapytania o sąsiadów/zakresy.
- `cluster.mjs` — klastrowanie punktów na mapie.
- `tiles.mjs` — kafelki map (adresacja XYZ, zakresy).
- `routing.mjs` — wyznaczanie tras w grafie dróg.
- `render.mjs` — rysowanie warstw mapy.
- `index.mjs` — publiczne re-eksporty modułu.

## ml — uczenie maszynowe

`src/ml/` — mały framework sieci neuronowych z autograd.

- `tensor.mjs` — tensory i operacje na nich.
- `autograd.mjs` — automatyczne różniczkowanie (graf obliczeń, backprop).
- `layers.mjs` — warstwy sieci (liniowe, aktywacje jako warstwy, normalizacja).
- `activations.mjs` — funkcje aktywacji.
- `losses.mjs` — funkcje straty.
- `optimizers.mjs` — optymalizatory (SGD, Adam itd.).
- `data.mjs` — zbiory danych, batchowanie, przygotowanie wejść.
- `metrics.mjs` — metryki ewaluacji modeli.
- `rng.mjs` — seedowane RNG do inicjalizacji i tasowania.

## physics — silnik fizyki

`src/physics/` — symulacja ciał sztywnych i miękkich.

- `vec.mjs` — wektory i podstawowa algebra liniowa.
- `body.mjs` — ciała fizyczne: masa, prędkość, siły, integracja.
- `shapes.mjs` — kształty kolizyjne (koła, prostokąty, wielokąty).
- `broadphase.mjs` — szeroka faza wykrywania kolizji (np. spatial hash / sweep).
- `narrowphase.mjs` — wąska faza: dokładne kontakty i penetracje.
- `solver.mjs` — solver więzów/kontaktów (impulsy).
- `joints.mjs` — przeguby i więzy między ciałami.
- `soft.mjs` — ciała miękkie.
- `fluid.mjs` — prosta symulacja płynów/cząstek.
- `raycast.mjs` — promienie w świecie fizyki.
- `world.mjs` — świat symulacji i krok czasowy.
- `index.mjs` — publiczne re-eksporty modułu.

## native — kompilator do kodu natywnego

`src/native/` — potok kompilacji od źródła do ELF.

- `lexer.mjs` + `parser.mjs` — analiza leksykalna i składniowa języka źródłowego.
- `ir.mjs` — reprezentacja pośrednia (IR).
- `compiler.mjs` — orkiestracja potoku kompilacji.
- `codegen.mjs` — generacja kodu maszynowego z IR.
- `regalloc.mjs` + `regs.mjs` — alokacja rejestrów i definicje rejestrów.
- `peephole.mjs` — optymalizacje peephole.
- `encoder.mjs` + `assembler.mjs` — kodowanie instrukcji i asembler.
- `disasm.mjs` — deasembler.
- `elf.mjs` — zapis pliku wykonywalnego ELF.

## raft — rozproszony konsensus (Raft) + e2e

`src/raft/` — implementacja protokołu Raft w dyskretnym czasie symulowanym,
z deterministycznym, seedowanym RNG i symulatorem sieci. Zero zależności.

- `rng.mjs` — seedowane RNG (xorshift/mieszanie), hashe (FNV, CRC32),
  stabilna serializacja, kworum.
- `log.mjs` — dziennik Raft: wpisy z łańcuchem hashy, sprawdzanie zgodności
  (`prevLogIndex/prevLogTerm`), podpowiedzi konfliktu (`conflictIndex/conflictTerm`),
  obcinanie rozbieżnego sufiksu, kompaktowanie do snapshotu, konfiguracja
  członkostwa z logu.
- `kv.mjs` — maszyna stanów KV aplikowana z logu: put/get/delete, CAS, incr,
  append, atomowy batch, TTL w czasie logicznym, serializacja do snapshotu,
  hash stanu do porównań między replikami.
- `snapshot.mjs` — snapshoty: checksum CRC32, dzielenie na chunki,
  składanie chunków z wykrywaniem luk i duplikatów, magazyn snapshotów.
- `network.mjs` — symulator sieci: opóźnienia z jitterem, gubienie,
  duplikowanie i reorder pakietów, partycje (grupy/blokady par) i heal,
  nadpisania per-link, statystyki.
- `node.mjs` — węzeł Raft: role follower/candidate/leader, wybory lidera
  z losowymi (seedowanymi) timeoutami wyborczymi, termy i głosowanie
  z ograniczeniem aktualności logu, replikacja AppendEntries z heartbeatami,
  reguła commit tylko dla wpisów bieżącego termu, `nextIndex/matchIndex`
  z szybkim cofaniem po konflikcie, członkostwo single-server z fazą learnera,
  instalacja snapshotu w chunkach, odczyty linearizable (lease oraz
  ReadIndex), transfer przywództwa (TimeoutNow), crash/restart, stan trwały.
- `cluster.mjs` — orkiestracja klastra w czasie dyskretnym: tick/runUntil,
  propozycje klienta z retry po zmianie lidera, odczyty linearizable,
  crash/restart, partycje, dodawanie/usuwanie serwerów, transfer lidera,
  oczekiwanie na konwergencję.
- `invariants.mjs` — checker niezmienników bezpieczeństwa: election safety,
  log matching, leader completeness, state machine safety, monotoniczność
  termów i commit index, łańcuch hashy logu; rejestrator historii obserwacji.
- `persistence.mjs` — WAL w pamięci z segmentami i checksumami, trwały stan
  węzła (hard state, wpisy, commit, snapshot) z odzyskiwaniem oraz tabela
  sesji klienta do deduplikacji żądań (exactly-once po stronie klienta).
- `index.mjs` — publiczne re-eksporty modułu.

`src/run5e2e/` — scenariusze end-to-end wyłącznie na bazie `src/raft`:

- `assertions.mjs` — asercje scenariuszowe i `InvariantWatcher` sprawdzający
  niezmienniki w trakcie biegu klastra.
- `chaos.mjs` — seedowany chaos monkey: crash/restart węzłów, zabijanie
  lidera, partycje i heal, skoki drop/latency/duplicate, z zachowaniem
  większości; workload propozycji pod chaosem.
- `scenarios.mjs` — scenariusze: podstawowa replikacja, crash lidera,
  partycja i heal, mniejszość nie może commitować (w tym wygaśnięcie lease),
  zmiana członkostwa, doganianie przez snapshot, odczyty linearizable,
  naprawa rozbieżnego logu, stratna sieć, chaos monkey, klaster
  jednoelementowy i jego wzrost, transfer przywództwa.
- `index.mjs` — publiczne re-eksporty.

Testy raft/e2e: `tests/run5-raft.test.mjs`, `tests/run5-e2e.test.mjs`
(`node --test`). Pozostałe moduły mają własne testy `tests/run5-*.test.mjs`.

## Zasady wspólne run5

- Node ESM, zero zewnętrznych zależności.
- Determinizm: losowość wyłącznie z seedowanych generatorów, czas symulowany
  tam, gdzie moduł modeluje upływ czasu.
- Moduły są niezależne; wyjątkiem jest `run5e2e`, który importuje tylko `raft`.
- Szczegóły każdego modułu — w jego kodzie; ten dokument jest mapą, nie specyfikacją.
