# templeos-paw, testy ręczne i playtest telefon

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI, kawałek swarmu templeos-paw
- zasada grupy: każda gra ręcznie przetestowana przed commitem, automaty nie widzą nachodzenia przycisków na tekst
- wynik zapisuj: wersja / commit, tester, urządzenie albo rozmiar, data, kroki odtworzenia, zrzut jeśli się da

## 1. start z czystego stanu

- [ ] otwórz templeos-paw na świeżo, bez zapisów i bez cache, jeśli się da
- [ ] boot screen pokazuje się powoli i czytelnie, nic nie miga za mocno
- [ ] 640x480 i 16 kolorów wyglądają jak templeos, a nie jak zwykła strona
- [ ] po boot lądujesz w menu albo terminalu i wiesz, co dalej, w 30 sekund
- [ ] god word / oracle daje zdanie, pieczątka łapki jest widoczna
- [ ] dźwięk jest cichy albo wyłączony na start, beep nie straszy

## 2. główna pętla, do końca

- [ ] terminal: wpisz każdą komendę z pomocy, także złą komendę
- [ ] zła komenda daje miły błąd, nie zawiesza świątyni
- [ ] menu gier: otwórz każdą grę, wróć do menu z każdej
- [ ] snake: graj do końca, zjedz jabłko, usłysz krótki beep
- [ ] snake: chmura daje niższy beep, sata andagi bonus nie psuje wyniku
- [ ] snake: game over pokazuje wynik i pieczątkę „wąż śpi w świątyni. sata andagi bezpieczne.”
- [ ] snake: restart działa, wynik zeruje się, wąż nie rodzi się w ścianie
- [ ] inne gierki: każda ma start, koniec, restart i powrót do menu
- [ ] dolDoc / teksty: kolory czytelne, nic nie wychodzi poza ekran

## 3. klikaj wszystko, także to, czego nie trzeba

- [ ] klikaj szybko wszystkie przyciski, także dwa razy
- [ ] klikaj poza przyciskami, w tło, w chmury, w pieczątkę
- [ ] wciskaj losowe klawisze w menu, w grze i w terminalu
- [ ] strzałki i wasd: wąż nie zawraca w siebie o 180 stopni
- [ ] pauza, wyciszenie i restart działają w każdej grze
- [ ] odśwież stronę w środku gry, świątynia budzi się bez błędu
- [ ] zostaw grę na minutę bez ruchu, nic nie umiera samo bez powodu

## 4. telefon, portrait i landscape

rozmiary do sprawdzenia, jak wcześniej: 390x844 portrait, 844x390 landscape, 740x360 landscape, plus prawdziwy telefon, jeśli jest.

- [ ] portrait: menu, hud, przyciski i tekst nie nachodzą na siebie
- [ ] portrait: jeśli gra jest landscape only, widać miłe „obróć telefon”, nie połamany ekran
- [ ] landscape 844x390: gra mieści się cała, nic ważnego pod foldem
- [ ] landscape 740x360: najmniejszy ekran, play i tekst nadal czytelne
- [ ] touch targety co najmniej 44x44, lepiej 48dp, z odstępem co najmniej 8dp
- [ ] tekst hud co najmniej 14px, wynik i pieczątka czytelne bez zoomu
- [ ] safe area: notch i zaokrąglone rogi nie zjadają przycisków ani tekstu
- [ ] swipe w snake działa na całej planszy, nie tylko na d-padzie
- [ ] d-pad tylko w grze, nigdy na menu ani na tekście, opcja lewej ręki działa
- [ ] palec nie zasłania węża tak, że nie widać, gdzie jedzie
- [ ] beep na telefonie da się wyciszyć jednym tapnięciem
- [ ] obrót telefonu w środku gry nie kasuje wyniku ani nie zawiesza gry

## 5. czytelność dla nowego gracza, 30 sekund

- [ ] nowy gracz w 30 sekund mówi: co to jest, jak grać, jak wrócić do menu
- [ ] nazwy gier i komend są jasne bez wiki i bez zgadywania
- [ ] kolory nie są jedyną informacją, ważny stan widać też kształtem albo tekstem
- [ ] cute klimat nie zasłania hud, tekstu ani przycisków w grze
- [ ] reduced motion: chmury mogą po prostu istnieć, nic nie musi migać

## 6. pawlang, kawałki do sprawdzenia ręcznie

- [ ] beep: krótki przy jabłku, niższy i dłuższy przy chmurze, wyciszalny
- [ ] 16 kolorów: paleta stała, tekst czytelny na każdym tle
- [ ] dolDoc colors: nagłówki, linki i pieczątki rozróżnialne
- [ ] seeded oracle: ten sam seed daje tę samą pogodę i te same zdania
- [ ] cloud timer: chmura płynie powoli i równo, cień zgadza się z jabłkiem
- [ ] brakująca funkcja pawlang zapisana jako brak, nie jako cichy błąd

## 7. zapis wyniku testu

```text
wersja / commit:
tester:
urządzenie / rozmiar:
portrait / landscape:
co przeszło:
co się zepsuło, kroki odtworzenia:
zrzut albo nagranie:
werdykt: można commitować / najpierw naprawić
```

- tester inny niż autor, jeśli się da
- trzy najważniejsze naprawy na górze raportu, reszta niżej
- nic nie commitujemy, dopóki główna pętla i telefon portrait / landscape nie przejdą ręcznie

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI
