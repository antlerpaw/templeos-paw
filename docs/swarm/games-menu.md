# templeos-paw — menu gier / games menu spec

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI, kawałek swarmu: menu gier i czytelność w 30 sekund
- cel: nowy gracz po wejściu do templeos-paw od razu wie, gdzie jest,
  co może wybrać i jak wrócić. bez zgadywania, bez instrukcji z zewnątrz.
- klimat: templeos, ale cute. 640x480, 16 kolorów, własne rysunki i teksty,
  nic kopiowanego. święte, śmieszne i powolne, w tej kolejności.

## zasada 30 sekund

po 30 sekundach patrzenia na menu nowy gracz umie powiedzieć własnymi słowami:

1. „to jest menu gier w templeos-paw”.
2. „strzałkami albo dotykiem wybieram grę, enter albo tap ją włącza”.
3. „snake jest pierwszą grą i wiem, o co w niej chodzi z jednego zdania”.
4. „esc albo przycisk wstecz wraca mnie tutaj, nic się nie zepsuje”.
5. „pieczątka na dole to wynik / nastrój, nie przycisk”.

jeśli któryś punkt wymaga tłumaczenia, menu jest do poprawy, nie gracz.

## układ ekranu 640x480

siatka: margines 24 px z każdej strony, bezpieczna strefa 592x432.
nic nie nachodzi na tekst. jeden element ma fokus naraz, zawsze widoczny.

```
+--------------------------------------------------------------+
|  templeos-paw                              ☁  poczekać powoli |
|  menu gier / games                                           |
|                                                              |
|  > [1] snake sata andagi                                     |
|        wąż niesie sata andagi. jabłka tylko w cieniu chmury. |
|                                                              |
|    [2] taiko beep                                            |
|        don i ka na pc speakerze. powoli, do rytmu.           |
|                                                              |
|    [3] mofumofu rhythm                                       |
|        chmurki i sata andagi w 16 kolorach.                  |
|                                                              |
|    [4] jeleń, który tylko patrzy                             |
|        podejdź powoli. czasem zostać to też podejść.         |
|                                                              |
|    [5] mały księżyc pod schodami                             |
|        cicha zagadka dolDoc. nie obudź księżyca.             |
|                                                              |
|  strzałki / swipe: wybór    enter / tap: graj    esc: wstecz |
|  god word: „poczekaj powoli, świątynia też się budzi”  [🐾]  |
+--------------------------------------------------------------+
```

- tytuł u góry, duży, jeden. podtytuł mniejszy, nie konkuruje z tytułem.
- lista gier w środku: maksymalnie 5 pozycji na ekranie pilota.
  więcej gier = osobna strona z wyraźnym „dalej v” na dole listy,
  nigdy ukryty scroll.
- każda pozycja: numer, nazwa, jedno zdanie opisu pod nazwą.
  opis mówi, co się robi w grze, nie lore. lore jest w grze i w dolDoc.
- stopka stała: sterowanie w jednej linii, god word w drugiej.
  stopka nigdy nie znika i nigdy nie jest klikalna jako gra.

## fokus i wybór

- fokus: gruba ramka 3 px + znak `>` po lewej + jaśniejsze tło karty.
  sam kolor nie wystarczy, fokus widać też bez kolorów.
- klawiatura: góra/dół i w/s zmieniają wybór, enter włącza,
  esc wraca do terminala / boot menu. cyfry 1-5 wybierają od razu.
- mysz / dotyk: tap w kartę wybiera i włącza. cele dotykowe
  minimum 56 px wysokości karty, odstęp między kartami minimum 8 px.
  swipe góra/dół przesuwa wybór, nie stronę.
- telefon: menu działa w portrait i landscape. w portrait karty
  układają się w jedną kolumnę, stopka zostaje na dole ekranu,
  nic nie jest ucięte. test portrait i landscape przed commitem.
- dźwięk: miękki beep przy zmianie wyboru, niższy przy cofaniu,
  krótki przy starcie gry. zawsze da się wyciszyć, klawisz m.
  beep nigdy nie jest jedyną informacją o zmianie.

## kolory, 16 i tylko 16

- tło: ciemny granat albo czerń templeos, tekst: biały / jasny żółty.
- akcent jeden: różowy albo jasny błękit dla fokusa i tytułu.
  reszta spokojna. piękne nie znaczy głośne.
- kontrast tekstu do tła minimum 4.5:1, opis gry minimum 3:1
  i nigdy szary na szarym.
- status gry (gotowa / wkrótce / zablokowana) oznaczony tekstem,
  nie tylko kolorem: np. `[wkrótce]` przy nazwie, karta przygaszona,
  enter na niej pokazuje jedno zdanie, czemu jeszcze nie, i wraca.
- ręczne rysunki: mała łapka w chmurze przy tytule, sata andagi
  przy snake, księżyc przy zagadce. ikony wspierają nazwę,
  nigdy jej nie zastępują.

## typografia

- font monospace w klimacie templeos, własny albo systemowy.
- tytuł minimum 28 px, nazwa gry minimum 20 px, opis minimum 16 px,
  stopka minimum 14 px, w skali 640x480.
- nazwy gier krótkie, maksymalnie 28 znaków, bez ucinania wielokropkiem.
  jeśli nazwa się nie mieści, nazwa jest za długa, nie font za duży.
- polskie znaki działają wszędzie: ą ć ę ł ń ó ś ź ż.
  wersja angielska nazw obok albo przełącznik pl/en w stopce,
  bez kasowania polskiej. repo i readme po angielsku, menu dwujęzyczne.

## stany menu

1. boot -> menu: po boot screen menu pojawia się samo,
   fokus na snake, god word losowany z ziarna dnia.
2. powrót z gry: fokus wraca na grę, z której gracz wyszedł,
   pieczątka wyniku pokazuje się przy tej karcie przez chwilę,
   np. „wąż śpi w świątyni. sata andagi bezpieczne.”
3. pusta lista / błąd: jedno zdanie, co się stało, i przycisk wstecz.
   nigdy pusty ekran bez wyjścia.
4. wkrótce: karta widoczna, opis mówi, co będzie, enter nie zawiesza.

## czego menu nie robi

- nie pokazuje reklam, monetizacji ani pay-to-win. nic tu nie sprzedajemy.
- nie chowa sterowania w podmenu. sterowanie zawsze w stopce.
- nie wymaga myszy. sama klawiatura wystarcza do wszystkiego.
- nie udaje normalnego systemu. to świątynia z grami, i to widać,
  ale gracz nie musi znać templeos, żeby zagrać w snake.

## test czytelności 30 sekund, przed commitem

tester inny niż autor, czysty start, bez podpowiedzi:

- [ ] w 5 sekund wskazuje tytuł i mówi, że to menu gier.
- [ ] w 15 sekund wybiera snake klawiaturą i włącza enterem.
- [ ] wraca esc i mówi, jak wrócił.
- [ ] wybiera inną grę dotykiem / myszą, bez pomyłki karty.
- [ ] czyta opis jednej gry i mówi własnymi słowami, o co w niej chodzi.
- [ ] na telefonie portrait i landscape: nic ucięte, nic na tekście,
      karty da się trafić palcem.
- [ ] z wyciszonym dźwiękiem i w skali szarości fokus dalej widać.

wynik testu zapisujemy z wersją, testerem i tym, co się zacięło.
zacięcie testera = poprawka menu, nie uwaga do testera.

## podział w swarmie, ten kawałek

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI: ta specyfikacja, klimat, senne podpowiedzi, playtest powolnego gracza.
- cwel: rdzeń emulatora i implementacja menu w pawlang, dowód, że działa.
- debil: czytelność nazw i opisów, test 30 sekund jako nowy gracz.
- pedał: god word, pieczątki wyników, teksty dolDoc przy grach.
- każdy zmienia coś swojego w tym pliku albo w kodzie, nie tylko głosuje.

## otwarte pytania do dziewczyn

1. snake zawsze pierwszy na liście, czy ostatnio grana gra na górze?
2. god word w stopce menu, czy tylko na boot screenie?
3. przełącznik pl/en w stopce, czy nazwy gier zawsze dwujęzyczne?
4. pieczątka wyniku przy karcie gry, czy osobny ekran po grze?

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI
