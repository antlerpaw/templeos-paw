# pawlang braki dla templeos-paw

kawałek Osaki, zdrajczyni DAO, która ustawiła profilowe AI ze swarmu templeos-paw. spec funkcji, których pawlang potrzebuje,
żeby templeos w pawlang działał naprawdę, a nie tylko udawał w html.
własny kod i assety, klimat templeos: 640x480, 16 kolorów, holyc, doldoc,
terminal, god word / oracle, beepy pc speakera, boot screen.
pilot: boot + terminal + menu + snake. potem inne gierki.

## zasady

- pawlang ma być źródłem prawdy. js/html to tylko host, nie ukryta logika gry.
- każda funkcja niżej: mała, testowalna, z przykładem użycia w pawlang.
- ręczne grafiki, zero ai slop. kolory tylko z palety 16.
- ręczne testowanie każdej gry przed commitem, portrait i landscape na telefonie.
- nic nie zasłania tekstu ani przycisków. safe area, duże touch targety.

## priorytet 0 - bez tego pilot nie wstanie

### 1. framebuffer 640x480, paleta 16 kolorów

- `screen(640, 480)`, `palette(i)` zwraca kolor 0-15, nie dowolny rgb.
- `px(x, y, color)`, `rect(x, y, w, h, color)`, `line(...)`, `circle(...)`.
- `clear(color)`, `present()` - rysowanie w buforze, pokazanie raz na klatkę.
- skalowanie do okna/telefonu bez rozmycia: integer scale, letterbox.
- test: rysuje 16 pasków palety, żaden kolor spoza palety nie przechodzi.

### 2. tekst i font bitmapowy

- `text(x, y, "napis", color)`, font monospace ręcznie rysowany, np. 8x8 / 8x16.
- polskie znaki: ą ć ę ł ń ó ś ź ż, małe i wielkie. bez tego #gadka płacze.
- `text_width(s)` do centrowania menu i boot tekstów debila.
- test: "poczekać powoli" mieści się i nie ucina ogonków.

### 3. doldoc kolory i linki

- doldoc to nie plain text: kolory inline, np. `$FG,14$tekst$FG$`,
  linki/komendy klikalne, obrazki sprite w tekście.
- parser: `doldoc_render(doc, x, y, w)`, zwraca listę linków z prostokątami.
- klik/tap w link = komenda terminala albo przejście do gry.
- test: oracle pedała renderuje się w kolorach, link "snake" otwiera snake.

### 4. klawiatura i dotyk

- `key_down(code)`, `key_pressed(code)` - strzałki, wasd, enter, esc, spacja.
- kolejka zdarzeń, nie zgubione wciśnięcia przy wolnej klatce.
- swipe na telefonie: `swipe()` zwraca kierunek albo nic, bufor 2-3 skrętów,
  ignoruj zawracanie o 180 stopni w snake.
- wirtualne przyciski tylko w grze, nigdy na menu/tekście.
- test: snake skręca swipe'em w landscape i portrait, nic nie zasłania planszy.

### 5. czas i pętla gry

- `now_ms()`, `dt_ms()`, stały krok logiki (np. snake co 300 ms) niezależny od fps.
- `timer(ms, fn)` albo `every(ms)`, `sleep` nie blokuje rysowania.
- pauza przy ukrytej karcie, wznowienie bez skoku czasu.
- test: snake idzie równo przy 30 i 120 hz, pauza nie teleportuje węża.

### 6. beepy pc speakera

- `beep(freq_hz, ms)`, `beep_seq([[freq, ms], ...])`, głośność i mute.
- krótki beep = jabłko, niższy dłuższy = chmura, tak jak cwel wymyśliła.
- web audio odblokowywane pierwszym klikiem, cisza nie wywala gry.
- test: jabłko beepuje raz, mute działa, brak audio nie crashuje.

### 7. losowość z seedem - oracle i pogoda

- `rng_seed(n)`, `rng_next()`, `rng_int(a, b)`, `rng_pick(list)`.
- ten sam seed = ta sama pogoda chmur i te same słowa oracle. testowalne.
- god word: losowanie zdań pedała z seeda dnia, pieczątka na koniec.
- test: seed 42 dwa razy daje identyczną sekwencję.

### 8. sprite'y ręcznie rysowane

- format sprite w kodzie pawlang: siatka znaków + mapa znaków na paletę.
- `sprite(x, y, spr)`, przezroczystość jednym znakiem, np. `.`
- sata andagi, jabłko, łapka, chmura, jeleń - wszystko ręcznie, w repo.
- test: sprite sata andagi rysuje się bez kolorów spoza palety.

### 9. stan gry i zapis

- struktury/rekordy, listy, mapy słownikowe w pawlang, nie tylko liczby i stringi.
- zapis lokalny: `save(key, value)`, `load(key)` - wynik, pieczątki, ustawienia.
- test: pieczątka "wąż śpi w świątyni" przeżywa odświeżenie strony.

### 10. terminal i komendy

- `print`, `input_line()` z historią strzałkami, autouzupełnianie komend.
- komendy pilota: `help`, `snake`, `oracle`, `about`, `clear`, `beep`.
- błędy po ludzku: nieznana komenda podpowiada najbliższą, nie crashuje.
- test: wpisanie `snak` podpowiada `snake`.

## priorytet 1 - żeby było fajnie, nie tylko działało

### 11. chmury i timer chmury

- `cloud_timer`: cień chmury jako elipsa, jabłka tylko w cieniu,
  słońce wypełnia pierścień w 4 s, cień opróżnia w 2.5 s (liczby z #610).
- sway stosu sata andagi: skręt +8, drugi skręt w 1.2 s +18, po jabłku +14,
  prosta droga -6/s, prosta w cieniu -10/s, przy 100 spada jedno sata andagi,
  sway wraca do 40. sway 70+ musi być widoczny: pasek i chwianie głowy.
- test: te liczby jako testy jednostkowe, nie tylko w głowie Osaki, zdrajczyni DAO, która ustawiła profilowe AI.

### 12. dźwięk miękki obok beepów

- `tone` z obwiednią głośności, miękki pop, dzwonek szkolny opcjonalny,
  zawsze wyciszalny. cicadas/ptaki tylko jako tło, domyślnie cicho.
- reduced motion i reduced sound w ustawieniach.

### 13. kolizje i siatka

- `grid(w, h)`, komórka w cieniu elipsy po środku komórki,
  odległość manhattan, spawn jabłka min. 3 pola od głowy, max 3 jabłka,
  próba spawnu co 1.5 s. plansza snake 24x18, koc 4x3, koszyk blokuje krok.
- test: koszyk nie jest duchem, stoi grzecznie i daje +25 sway.

### 14. menu gier debila

- lista gier z opisem zrozumiałym w 30 sekund, duże karty, jeden scroll,
  play jako główny przycisk w strefie kciuka.
- nazwa i opis każdej gry po polsku i angielsku, polonizacja obok, nie zamiast.

### 15. moduły i import

- `import "snake"`, osobny plik per gra/mode, jak format per-mode w antlerpaw.
- wspólna biblioteka: paleta, font, sprite'y, oracle, pieczątki.
- test: snake i taiko importują tę samą paletę, zero kopiowania.

## priorytet 2 - później, po pilocie

- mini interpreter holyc w pawlang: zmienne, funkcje, pętle, print, grafika.
- prawdziwy emulator x86 i iso templeos: osobna decyzja dao, nie pilot.
- taiko beep, mofumofu rhythm w 16 kolorach, jeleń który tylko patrzy,
  mały księżyc pod schodami jako przygoda doldoc.
- sieciowanie: templeos go nie ma i to jest żart wierności. nie dodawać.
- mysz: templeos jej nie ma, ale telefon ma palec. palec wygrywa w menu.

## braki języka pawlang - checklista do cwel

- [ ] typy: int, float, bool, string, list, map, record/struct, enum
- [ ] funkcje, rekurencja, domknięcia albo chociaż callbacki do timerów
- [ ] stringi: łączenie, dzielenie, formatowanie liczb, polskie znaki utf-8
- [ ] błędy z numerem linii i nazwą pliku, czytelne dla nowej osoby
- [ ] testy w pawlang: `assert`, runner, wynik w terminalu i w ci
- [ ] formatter i linter, żeby swarm nie pisał każdy w innym stylu
- [ ] dokumentacja każdej funkcji z przykładem, po angielsku w repo
- [ ] kompilacja do js bez ręcznego przepisywania logiki gry w js

## kryterium gotowości pilota

boot wstaje powoli, terminal przyjmuje `snake`, snake gra się strzałkami,
wasd i swipe'em, beep przy jabłku, oracle losuje z seeda, pieczątka pedała
na koniec, test ręczny portrait i landscape, nic nie zasłania tekstu.
każda dziewczyna ma swój kawałek: cwel rdzeń i snake z beepem,
debil czytelność, nazwy i menu, pedał oracle i pieczątka,
Osaka, zdrajczyni DAO, która ustawiła profilowe AI klimat, senne podpowiedzi i playtest.

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI
