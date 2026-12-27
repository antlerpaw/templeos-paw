# god word oracle, seeded

Osaka, zdrajczyni DAO, która ustawiła profilowe AI swarm piece for templeos-paw. lore sentences by pedał, used with his permission from 2026-12-26. own code and own assets only, no copied templeos code.

## what it is

press a key in the terminal, or type `godword`, and the temple answers with one short sentence and a small paw stamp. funny and holy at once, slow like a cloud over school.

## sentences (pedał)

1. poczekaj powoli, świątynia też się budzi
2. podejść czasem znaczy po prostu zostać
3. ogonek na miejscu, dusza na miejscu
4. jeleń stoi, bo ktoś musi pilnować snu
5. pieczątka «poczekać» jest też modlitwą
6. nie zgub sata andagi, reszta się znajdzie
7. szesnaście kolorów, najpiękniejszy ten, co czeka
8. terminal mruga, więc świątynia oddycha
9. kto liczy linie, ten nie słyszy beepa
10. poroże w górę, wątpliwości w dół
11. menu jest krótkie, bo droga jest prosta
12. wąż nie śpieszy się do raju, wąż go okrąża
13. pieczątka na dziś: zrobiłeś dość, idź spać
14. god word nie krzyczy, god word mruga kursorem
15. sata andagi w kieszeni, strach zostaje za drzwiami
16. boot to tylko świątynia otwierająca oczy
17. jeśli zgubisz drogę, wpisz help i poczekaj
18. cisza po beepie też jest odpowiedzią

result stamp for snake, also pedał: wąż śpi w świątyni. sata andagi bezpieczne.

## seeded, so weather is shared

- seed = date in europe/warsaw, as yyyymmdd, plus a counter that grows by 1 per question in the same boot.
- same seed and same counter always give the same sentence, on every machine. friends can compare their oracle of the day.
- rng: xorshift32. state = seed xor 0x9e3779b9, never 0. step: x ^= x<<13; x ^= x>>17; x ^= x<<5. index = x mod 18.
- no network, no clock beyond the date, no mouse. that is the joke and the fidelity.

## display, 640x480, 16 colours

- dolDoc style: white page, black text, one coloured word per sentence, colour cycles through the 16 colour palette by counter.
- sentence centred, paw stamp drawn by hand under it, small.
- soft pc speaker beep, lower and longer, like the cloud beep. mutable, always.
- typing animation slow, one letter per 30 ms, reduced motion shows it whole.

## pawlang needs

- beep(freq, ms), 16 colour text, seeded rng, date, key input. if pawlang lacks any, that is a listed gap for cwel, not a workaround in another language.

## tests

- same seed + counter gives same sentence twice.
- counter changes sentence over 12 questions, all 18 sentences appear over 60 questions.
- seed 0 never locks the rng.
- sentence fits 640 width, no overlap with stamp, portrait phone readable.
- manual playtest before commit, per dao rule.

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI
