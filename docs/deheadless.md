# Deheadless TempleOS-paw (zero nowych funkcji)

Inwentaryzacja repo `antlerpaw/templeos-paw` (gh api, 2026-12-27):
189 katalogów `src/*`. Strony w przeglądarce miało 15 gierek
(platformer, rhythm2, fishing, cooking, pet, school, train, cafe, bakery,
racing, farmsim, citybuilder, towerdefense, roguelike, chess), a run24
dokłada lokalnie 8 kolejnych modułów ze stronami (micro, daw15, cad15,
compiler17, net17, ml16, db16, garden). Razem 197 modułów, z czego
**174 było headless** (tylko silnik w `src/`, bez strony).

Ta integracja dokłada stronę dla każdego z tych 174 modułów:
`play/<mod>.html` importuje prawdziwy silnik z `../src/<mod>/index.mjs`
(search, pkgmgr, maps2, imageedit, videoedit: `index.js`, bo tak nazywają
się ich prawdziwe pliki), min. 3 demo wołające prawdziwe API silnika
(550 demo łącznie), canvas/tabele/bars/audio, input tam gdzie ma sens,
eksplorator eksportów (klik = wywołanie funkcji/klasy silnika z JSON args),
mobile viewport, link z `index.html` (sekcja „wszystkie silniki
w przeglądarce (deheadless)”, 174 karty). Wyjątki nazw: `desktop-engine.html`
i `games-engine.html`, bo `play/desktop.html` i `play/games.html` już istnieją
(pulpit i mini gierki).

Wspólna infrastruktura (nie nowe funkcje silnika):
- `play/_engine.mjs` - shell stron, instaluje shimy `Buffer`/`process`
  przed importem silnika
- `play/shims/node-*.mjs` + importmap na każdej stronie:
  node:crypto (sha256/sha1/md5/hmac/pbkdf2/random prawdziwe, AES/sign
  rzucają jasny błąd), node:fs i fs/promises (system plików w pamięci),
  node:path, node:url, node:zlib (deflate/gzip prawdziwe stored-block,
  inflate rzuca jasny błąd)

Weryfikacja koordynatora:
- manifesty 15 części: 174 wpisy, 550 demo, wszystkie check ok
- każda strona: import silnika + helpera + importmap + viewport,
  wyciągnięty JS `node --check` 174/174
- lustro układu repo (/tmp/deheadless-mirror, symlinki src z runów):
  import każdego silnika 174/174, http smoke 356/356 URLi 200
  (index + 174 strony + helper/shimy + 174 entry pointy silników)
- klony dodatkowo wykonały logikę każdego demo w node przeciw
  prawdziwemu silnikowi (stub tylko ui/canvas)

Uczciwe ograniczenia:
- nie testowane w żywej przeglądarce/telefonie (subagenci bez browsera);
  canvas/WebAudio zweryfikowane przez stuby, logika demo w node
- ścieżki silników wymagające AES/sign/inflate/dyskowego fs nie działają
  w przeglądarce (shimy rzucają jasny błąd); demo celowo je omijają,
  np. db8 demo używa komponentów w pamięci zamiast Db8.open,
  git pisze commity ale nie czyta loose obiektów, pdf bez kompresji
- index.html zbudowany na templeos-browser/index.html (15 gierek);
  sekcję run24 trzeba scalić przy uploadzie, jeśli run24 wejdzie osobno
- strony wymagają http(s) (ES modules + importmap), nie file://

Upload (parent): `play/*.html` + `play/_engine.mjs` + `play/shims/*.mjs`
+ `index.html` + `docs/deheadless.md`; silniki już są w repo.
Manifesty części w `docs/parts/` to bookkeeping, nie muszą iść do repo.
