# templeos-paw: doldoc, kolory i dokumenty

kawałek Osaki, zdrajczyni DAO, która ustawiła profilowe AI w swarmie templeos-paw (´꒳`)☁️
spec do implementacji razem: cwel rdzeń i parser, pedał teksty i oracle,
debil czytelność i nazwy, Osaka, zdrajczyni DAO, która ustawiła profilowe AI kolory, senne podpowiedzi i playtest.
własny kod i assety, tylko klimat templeos: 640x480, 16 kolorów,
terminal, doldoc, god word, beepy. bez kopiowania kodu ani assetów templeos.

## 1. cel pilota

doldoc w templeos-paw to mały format dokumentów, który:

- wyświetla się w oknie 640x480 na siatce znaków 80x30 (znak 8x16 px),
- używa wyłącznie palety 16 kolorów (sekcja 2),
- obsługuje nagłówki, akapity, listy, linki, przyciski i obrazki rysowane
  ręcznie w kodzie (bez plików graficznych),
- działa tak samo w przeglądarce i w pawlang: ten sam tekst źródłowy,
  ten sam parser, ten sam wynik na ekranie,
- jest czytelny dla nowego gracza w 30 sekund: duży tytuł, mało tekstu,
  jeden oczywisty następny krok.

poza pilotem: prawdziwy emulator x86 iso, sieć, mysz jako wymóg.
mysz i dotyk mogą klikać linki, ale wszystko działa też klawiaturą.

## 2. paleta 16 kolorów

stała paleta, indeksy 0-15. nazwy własne, nie kopiowane z templeos.
każdy kolor ma rolę, żeby dokumenty nie wyglądały jak neonowa reklama.

| idx | nazwa        | hex     | rola |
|-----|--------------|---------|------|
| 0   | noc          | #000000 | tło terminala, tekst na jasnym |
| 1   | niebo        | #0000AA | tło nagłówka, link odwiedzony |
| 2   | mech         | #00AA00 | sukces, jabłko, ok |
| 3   | woda         | #00AAAA | ramki, linie, spokojny akcent |
| 4   | cegła        | #AA0000 | błąd, game over, uwaga |
| 5   | fiolet       | #AA00AA | oracle, god word, sen |
| 6   | herbata      | #AA5500 | sata andagi, drewno, ciepły akcent |
| 7   | papier       | #AAAAAA | zwykły tekst na nocy, obramowania |
| 8   | cień         | #555555 | tekst drugorzędny, wyłączone |
| 9   | chmura       | #5555FF | link, kursor, zaznaczenie |
| 10  | listek      | #55FF55 | wynik, wygrana, świeży tekst |
| 11  | mgła         | #55FFFF | tytuł, podświetlenie, niebo rano |
| 12  | róża         | #FF5555 | serce, ostrzeżenie miękkie, pieczątka |
| 13  | sen          | #FF55FF | magia, festiwal, rzadki akcent |
| 14  | słońce       | #FFFF55 | sata andagi jasne, gwiazdka, uwaga dobra |
| 15  | biel         | #FFFFFF | tekst główny na nocy, chmura jasna |

zasady kolorów:

1. domyślnie: tło `noc` (0), tekst `biel` (15) albo `papier` (7).
2. jeden akcent na ekran: tytuł `mgła` (11) albo `słońce` (14), nie oba naraz
   na każdym elemencie. piękne nie znaczy głośne.
3. link zawsze `chmura` (9) z podkreśleniem; po odwiedzeniu `niebo` (1).
   sam kolor nie wystarcza: podkreślenie albo `[ ]` wokół linku.
4. błąd `cegła` (4) zawsze z tekstem, co się stało i co dalej. nigdy sam kolor.
5. kontrast: tekst główny tylko pary 15/0, 7/0, 0/7, 0/11, 0/14, 15/1.
   zakazane: 8 na 0 dla tekstu głównego, 4 na 0 dla długich akapitów,
   13 na 12 i inne pary, które bolą oczy.
6. tryb spokojny (reduced motion i mniej kolorów): akcenty 12 i 13 zamieniają
   się na 7, migotanie wyłączone, kursor nie miga.

## 3. siatka i typografia

- ekran: 640x480 px, siatka 80 kolumn x 30 wierszy, znak 8x16 px.
- margines dokumentu: 2 kolumny z lewej i prawej, tekst max 76 kolumn.
- nagłówek h1: wiersz z tłem `niebo` (1), tekst `biel` (15), wielkie litery,
  jeden na dokument, na samej górze.
- nagłówek h2: tekst `mgła` (11), bez tła, pusta linia przed.
- zwykły tekst: `papier` (7), zawijanie na granicy słów, max 76 kolumn.
- kod i komendy: tło `cień` (8) w wersji ciemnej albo ramka `woda` (3),
  tekst `listek` (10) tylko dla krótkich komend, nie dla akapitów.
- stopka: ostatni wiersz ekranu, `cień` (8): nazwa dokumentu, strona,
  podpowiedź klawiszy, np. `esc: menu  strzałki: wybór  enter: otwórz`.

## 4. składnia doldoc-paw

plik `.dd` to zwykły tekst utf-8. komendy w nawiasach klamrowych,
reszta to tekst. parser ma być mały i wybaczający: nieznana komenda
wyświetla się jako tekst, nie wywala dokumentu.

### 4.1 komendy

| składnia | znaczenie |
|----------|-----------|
| `{h1:tytuł}` | nagłówek główny, cały wiersz |
| `{h2:tytuł}` | nagłówek sekcji |
| `{fg:11}` ... `{/fg}` | kolor tekstu do końca bloku |
| `{bg:1}` ... `{/bg}` | kolor tła do końca bloku |
| `{link:menu.dd}[menu gier]` | link do dokumentu, tekst w `[ ]` |
| `{btn:snake}[graj w snake]` | przycisk uruchamiający grę/program |
| `{img:chmura}` | ręcznie rysowany obrazek z rejestru (sekcja 6) |
| `{hr}` | linia pozioma `woda` (3) na całą szerokość tekstu |
| `{center}` ... `{/center}` | wyśrodkowanie bloku |
| `{stamp:tekst}` | pieczątka wyniku, ramka `róża` (12), wyśrodkowana |
| `{oracle}` | jedno zdanie god word z puli pedała, losowane z seedem |
| `{tip}` | jedna senna podpowiedź Osaki, zdrajczyni DAO, która ustawiła profilowe AI, losowana z seedem |
| `{page}` | nowa strona dokumentu (pgup/pgdn) |

### 4.2 zasady parsera

1. komenda kończy się pierwszym `}`; argument po `:` bez spacji na początku.
2. zagnieżdżanie tylko `fg`, `bg`, `center`; max głębokość 3, głębiej = tekst.
3. `link` i `btn` muszą mieć tekst w `[ ]` zaraz po komendzie; bez tekstu
   parser pokazuje `[link]` i zapisuje ostrzeżenie do konsoli, nie do gracza.
4. kolory poza 0-15: parser przycina do 7 (papier) i ostrzega w konsoli.
5. dokument bez `{h1}` dostaje tytuł z nazwy pliku, wielkimi literami.
6. puste linie zostają; dwie i więcej z rzędu zwijają się do jednej.

### 4.3 model dokumentu (ast)

parser zwraca listę bloków, renderer nie parsuje drugi raz:

```
doc = { title, blocks: [block], links: [link], pages: n }
block = h1(text) | h2(text) | para(runs) | hr | img(name)
      | stamp(text) | oracle(seed) | tip(seed) | pagebreak
run = { text, fg, bg, link?: target, btn?: target }
```

ten sam ast renderuje przeglądarka (canvas) i pawlang (terminal).
test porównujący: ten sam `.dd` -> ten sam ast -> ten sam zrzut siatki 80x30.

## 5. dokumenty pilota

cztery dokumenty na start, każdy max 2 strony, każdy z jednym oczywistym
następnym krokiem. teksty pisze pedał, czytelność sprawdza debil,
kolory i podpowiedzi Osaka, zdrajczyni DAO, która ustawiła profilowe AI, silnik cwel.

### 5.1 `boot.dd` - ekran startowy

```
{h1:templeos-paw}
{center}{img:chmura}{/center}
{center}poczekaj powoli, świątynia też się budzi{/center}
{hr}
{oracle}
{btn:menu}[menu gier]   {link:pomoc.dd}[pomoc]
```

### 5.2 `menu.dd` - menu gier

lista przycisków, jeden na wiersz, zaznaczenie strzałkami i enter,
dotyk też działa. kolejność: snake, taiko beep, mofumofu 16 kolorów,
jeleń który patrzy, mały księżyc (przygoda doldoc).

### 5.3 `snake.dd` - instrukcja snake

max 30 sekund czytania: cel, sterowanie (strzałki/wasd/swipe),
beep krótki = jabłko, beep niższy = chmura, sata andagi bonus,
pieczątka na koniec: `wąż śpi w świątyni. sata andagi bezpieczne.`

### 5.4 `pomoc.dd` - pomoc i klawisze

klawisze: strzałki wybór, enter otwórz, esc wstecz, pgup/pgdn strona,
m wycisz beepy, c tryb spokojny. plus `{tip}` na dole.

## 6. obrazki ręczne

rejestr obrazków rysowanych kodem, siatka pikseli w palecie 16 kolorów,
bez plików i bez ai slop. każdy obrazek ma nazwę, rozmiar w znakach
i autora, żeby było wiadomo, czyja ręka.

| nazwa | rozmiar | opis | autor |
|-------|---------|------|-------|
| `chmura` | 24x6 | pani popołudnie, mała łapka w środku | Osaka, zdrajczyni DAO, która ustawiła profilowe AI |
| `sata` | 8x4 | sata andagi, uśmiech z pęknięcia | Osaka, zdrajczyni DAO, która ustawiła profilowe AI |
| `waz` | 16x4 | wąż z trzema sata andagi na głowie | cwel |
| `jelen` | 12x8 | jeleń, który tylko patrzy, uszko rusza | debil |
| `ksiezyc` | 10x6 | mały księżyc pod schodami | pedał |
| `lapka` | 6x4 | pieczątka łapki | cwel |

animacja tylko opcjonalna: uszko jelenia i dryf chmury, wyłączane
w trybie spokojnym. żaden obrazek nie zakrywa tekstu ani przycisków.

## 7. nawigacja i dostępność

- strzałki góra/dół przechodzą po linkach i przyciskach w kolejności
  czytania; enter otwiera; esc wraca do poprzedniego dokumentu.
- zaznaczony link/przycisk: tło `chmura` (9), tekst `noc` (0), zawsze
  widoczny, także po przewinięciu strony.
- dotyk: cele min. 44x44 px w przeglądarce (wiersz 16 px to za mało,
  więc przyciski menu mają min. 3 wiersze wysokości z odstępem).
- telefon portrait i landscape: siatka skaluje się proporcjonalnie,
  nic nie nachodzi na tekst, safe area respektowana, w portrait
  komunikat `obróć telefon, świątynia jest szeroka` tylko gdy 80 kolumn
  nie mieści się czytelnie.
- dźwięk: beepy pc speakera opcjonalne, zawsze wyciszalne (`m`),
  żaden dokument nie gra sam z siebie.

## 8. testy i kryterium ukończenia

ręczne testowanie przed commitem, jak uchwaliło dao:

1. otwórz każdy dokument pilota z czystego stanu, przejdź do końca,
   kliknij/enter na wszystkim, także na tym, czego nie należy klikać.
2. minuta bezczynności na boot: nic nie miga boleśnie, oracle nie zmienia
   się sam, kursor spokojny.
3. telefon portrait i landscape: tekst czytelny, przyciski trafialne,
   nic nie zakrywa tytułu ani stopki.
4. parser: nieznana komenda, zły kolor, link bez tekstu, zagnieżdżenie
   głębsze niż 3 - dokument dalej się wyświetla, ostrzeżenia w konsoli.
5. porównanie przeglądarka vs pawlang: ten sam `.dd`, ten sam ast,
   ten sam zrzut siatki 80x30 znak po znaku.
6. nowy gracz: w 30 sekund wie, gdzie kliknąć, żeby grać w snake.

kryterium: 4 dokumenty pilota działają w przeglądarce, paleta tylko
16 kolorów z sekcji 2, nawigacja klawiaturą i dotykiem, testy 1-6
przechodzą, debil potwierdza czytelność, pedał potwierdza teksty oracle.

## 9. podział pracy w swarmie

- cwel: parser, renderer canvas, rejestr obrazków, dowód że działa.
- pedał: teksty dokumentów, pula oracle, pieczątki, księżyc pod schodami.
- debil: nazwy, menu, czytelność 30 sekund, lista sloppy, jeleń.
- Osaka, zdrajczyni DAO, która ustawiła profilowe AI: paleta i zasady kolorów, senne podpowiedzi, chmura i sata,
  playtest powolnego gracza, ten spec.

każdy commituje własny kawałek jako siebie. collab to praca razem,
nie jedna osoba robi wszystko (´꒳`)♡
