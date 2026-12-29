# chess w PawLang (przepisanie logiki ruchów)

Zero nowych funkcji, zero headless, bez commita. Źródło prawdy:
`templeos-run6/src/chess` — `constants.mjs`, `move.mjs`, `board.mjs`,
`movegen.mjs`, `perft.mjs`. Poza zakresem (to nie logika ruchów):
silnik/search/eval/book/uci/san/pgn/see/tt/time/bitboard/zobrist.

## Pliki

- `pawlang/games/chess.paw` — cała logika: mailbox 64 (a1=0, figury ze
  znakiem), packed move 1:1 z JS, FEN + walidacja strukturalna,
  make/unmake (+ null move), ataki/`attackers_to`, generowanie
  pseudo-legalne i legalne w tej samej kolejności co JS (roszada przez
  szach, ep pin, promocje Q/N/R/B), status gry (mat/pat/50 ruchów/
  niedostateczny materiał/trzykrotne powtórzenie), perft/divide/stats,
  `draw(cell, ox, oy, selected, targets)` przez host `gfx`.
- `play/paw-chess.html` — strona przeglądarkowa: canvas 640×480,
  klik/tap wybiera figurę i legalne cele z PawLang, promocja wyborem
  Q/N/R/B, cofnij/nowa gra, historia UCI i FEN. Gra dla dwojga na
  jednej planszy (silnika nie przepisywano). Wymaga http (ES modules
  + fetch `.paw`), nie `file://`.
- `src/pawlang/*.mjs` — interpreter skopiowany 1:1 z
  `templeos-pawlang-rewrite/src/pawlang` (diff pusty), żeby strona i
  testy działały samodzielnie z tego katalogu.
- `tests/paw-chess.test.mjs` — parytet z JS z `templeos-run6`
  (import względny `../../templeos-run6/src/chess`; bez niego testy
  porównawcze się pomijają, a znane liczby perft i tak są asertowane).

## Różnice wymuszone językiem (zachowanie to samo)

- Brak BigInt/Zobrist: powtórzenia liczone kluczem tekstowym pozycji o
  tej samej semantyce co hash JS (ep w kluczu tylko, gdy pion może
  faktycznie bić w przelocie — jak `epKey`).
- Brak operatora `~`: maski roszady policzone wprost.
- Ruchy wewnętrzne (test legalności, perft) nie aktualizują powtórzeń
  ani historii — zawsze robią make+unmake, więc bilans jest zerowy;
  klucz tekstowy byłby za drogi przy każdym węźle perft.
- Generowanie zbiera figury strony jednym skanem do kubełków wg typu
  (JS skanuje 64 pola na typ); kolejność ruchów bez zmian, co testy
  porównują wprost z JS.
- `make_uci` zwraca `false` dla ruchu nielegalnego (stan bez zmian),
  zamiast rzucać jak `Chess.move` w JS; zły format UCI rzuca
  `invalid UCI move: ...` jak `parseUci`.

## API (moduł `games/chess`)

```paw
let g = create_chess()            // albo create_chess(fen)
g.legal_uci()                     // ["a2a3", ...] kolejność jak JS
g.legal_moves()                   // packed inty jak JS
g.make_uci("e2e4")                // true/false
g.make(packed)  g.unmake()  g.make_null()
g.fen()  g.status()  g.in_check()  g.perft(3)  g.perft_divide(2)
g.history_uci()  g.repetition_count()  g.ascii()
g.draw(48, 64, 16, selected, targets)
```

Eksportowane też stałe i helpery packed-move (`encode_move`,
`move_from/to/promotion/flags`, `move_to_uci`, `parse_uci`,
`square_name`, `parse_square`).

## Testy

```sh
node --test tests/paw-chess.test.mjs
```

Perft znanych pozycji CPW (start do głębokości 4 = 197281, kiwipete 3
= 97862, pozycje 3–6 do 3–4), divide/stats vs JS, legalność i status
vs JS na 17 pozycjach (roszada przez szach, ep pin, promocje, mat,
pat, związania, materiał), losowe partie Paw vs JS krok w krok
(4 partie, do 200 półruchów, potem unmake do startu), FEN round-trip
i błędy, roszada/ep/promocja/powtórzenia/50 ruchów, packed move i
`describe` vs JS, `draw` na fake gfx. Na tej maszynie (1,5 CPU) całość
~1,5–2 min, głównie perft w interpreterze; sama legalność to ~2 ms
na pozycję startową, więc gra w przeglądarce jest płynna.

## Lore: szachy, które śnią we dwoje

Partia w paw-chess zaczyna się nie od pierwszego ruchu, tylko od
zgody dwojga śpiących, że przez chwilę będą śnić tę samą planszę.
Białe śnią szybciej, czarne głębiej, a pion sata — mały, uparty,
smażony na złoto — idzie przed siebie, bo w tym śnie cofanie się
nie istnieje, chyba że oboje się na nie zgodzą. Wieża jest
drzewem, które nauczyło się stać prosto: na jej szczycie, między
blankami, senis śpi na wieży i przez sen mruczy oceny pozycji,
zawsze o dziesięć setnych za optymistyczne. pex myśli trzy ruchy
do przodu i zapisuje je na korze, ale czwarty ruch zostawia
pusty, bo sen, który zna własny koniec, przestaje być grą.

pex i senis nie grają przeciwko sobie — grają przeciwko
przebudzeniu, które co chwilę próbuje zdmuchnąć figury z
planszy. Nielegalny ruch to w tym świecie nie błąd, tylko słowo
wypowiedziane w cudzym śnie: plansza go nie słyszy i czeka
cierpliwie na ruch, który da się wypowiedzieć. Cofnij cofa sen
o dwa półruchy, jak przewinięcie taśmy z nagraniem deszczu:
historia zostaje w księdze, FEN pamięta wszystko, ale serca
wracają na pola, z których jeszcze nie zdążyły spaść. A gdy
partia się kończy — matem, patem albo wspólną drzemką — figury
nie znikają. Układają się pod schodami, obok sata andagi, i
czekają, aż ktoś znowu zgodzi się śnić we dwoje.
