export const RARITIES = [
  { tier: 1, id: 'common', label: 'zwykła', color: 'biały', valueMul: 1, weightMul: 1 },
  { tier: 2, id: 'uncommon', label: 'niecodzienna', color: 'miętowy', valueMul: 1.8, weightMul: 0.42 },
  { tier: 3, id: 'rare', label: 'rzadka', color: 'błękitny', valueMul: 3.6, weightMul: 0.16 },
  { tier: 4, id: 'epic', label: 'chmurna', color: 'fioletowy', valueMul: 8, weightMul: 0.045 },
  { tier: 5, id: 'legendary', label: 'legendarna', color: 'złoty', valueMul: 22, weightMul: 0.008 },
];
export const SEASONS = [
  { id: 'spring', label: 'wiosna', tempBase: 13, biteMul: 1.12 },
  { id: 'summer', label: 'lato', tempBase: 21, biteMul: 1.05 },
  { id: 'autumn', label: 'jesien', tempBase: 11, biteMul: 1.18 },
  { id: 'winter', label: 'zima', tempBase: 3, biteMul: 0.72 },
];
export const WEATHERS = [
  { id: 'sunny', label: 'słonecznie', biteMul: 0.92, castMul: 1, tempDelta: 3, icon: '*' },
  { id: 'cloudy', label: 'chmurnie i miękko', biteMul: 1.15, castMul: 1, tempDelta: 0, icon: '~' },
  { id: 'drizzle', label: 'mżawka', biteMul: 1.28, castMul: 0.96, tempDelta: -1, icon: ',' },
  { id: 'rain', label: 'deszcz', biteMul: 1.18, castMul: 0.9, tempDelta: -2, icon: '/' },
  { id: 'windy', label: 'wietrznie', biteMul: 0.88, castMul: 0.82, tempDelta: -1, icon: '>' },
  { id: 'fog', label: 'mgła nad wodą', biteMul: 1.08, castMul: 0.94, tempDelta: -1, icon: '=' },
  { id: 'storm', label: 'burza daleko', biteMul: 0.55, castMul: 0.7, tempDelta: -3, icon: '!' },
  { id: 'snow', label: 'śnieżek', biteMul: 0.8, castMul: 0.92, tempDelta: -5, icon: '.' },
  { id: 'golden', label: 'złote popołudnie', biteMul: 1.35, castMul: 1.03, tempDelta: 1, icon: 'o' },
];
function species(id, name, rarity, habitats, seasons, hours, baitTags, size, value, fight, depth, blurb) {
  return { id, name, rarity, habitats, seasons, hours, baitTags,
    minCm: size[0], maxCm: size[1], weightCoeff: size[2], baseValue: value,
    fight: { power: fight[0], stamina: fight[1], speed: fight[2], erratic: fight[3] },
    depth: { min: depth[0], max: depth[1] }, blurb };
}
export const SPECIES = [
  species('cloud-minnow', 'chmurka plotkowa', 1, ['pond', 'lake'], ['spring', 'summer', 'autumn'], [6, 20], ['crumb', 'sweet'], [6, 14, 0.008], 4, [1, 2, 2, 2], [0.2, 1.2], 'mała i biała jak kawałek chmury, który zgubił drogę'),
  species('sata-guppy', 'sata gupik', 1, ['pond', 'stream'], ['spring', 'summer'], [7, 19], ['sweet', 'crumb'], [5, 11, 0.007], 5, [1, 2, 3, 3], [0.2, 1], 'pachnie lekko cukrem pudrem, chyba tylko w wyobraźni'),
  species('reed-perch', 'okoń trzcinowy', 1, ['lake', 'pond'], ['spring', 'summer', 'autumn', 'winter'], [5, 21], ['worm', 'insect'], [12, 34, 0.014], 11, [3, 4, 3, 2], [0.6, 3], 'patrzy z trzcin tak, jakby znal wszystkie plotki'),
  species('mud-carp', 'karp błotnisty', 1, ['pond', 'lake'], ['spring', 'summer', 'autumn'], [4, 23], ['sweet', 'corn', 'crumb'], [24, 68, 0.02], 18, [5, 8, 2, 1], [0.8, 4], 'powolny, okrągły i bardzo przekonany o sobie'),
  species('silver-bream', 'leszcz srebrny', 1, ['lake', 'river'], ['spring', 'autumn', 'winter'], [5, 20], ['worm', 'corn'], [18, 46, 0.013], 13, [3, 5, 2, 1], [1, 5], 'błyszczy jak łyżeczka zgubiona w trawie'),
  species('tiny-catfish', 'sumik kieszonkowy', 2, ['river', 'pond'], ['summer', 'autumn'], [18, 5], ['worm', 'meat'], [20, 55, 0.016], 24, [5, 7, 2, 2], [1, 4], 'ma wąsy większe od planow na wieczor'),
  species('jelonek-darter', 'jelonkowa strzałka', 2, ['stream', 'lake'], ['spring', 'summer'], [6, 18], ['insect', 'sweet'], [9, 22, 0.009], 21, [2, 3, 6, 5], [0.3, 1.6], 'skacze nad wodą jak mały jelonek przez plotek'),
  species('afternoon-tench', 'lin popołudniowy', 2, ['pond', 'lake'], ['summer', 'autumn'], [13, 20], ['corn', 'sweet', 'worm'], [22, 52, 0.019], 29, [4, 8, 1, 1], [0.7, 3.4], 'budzi sie dopiero, gdy słońce robi sie miękkie'),
  species('rain-trout', 'pstrąg deszczowy', 2, ['stream', 'river'], ['spring', 'autumn', 'winter'], [5, 19], ['insect', 'lure'], [18, 44, 0.012], 34, [4, 5, 6, 4], [0.4, 2.4], 'lubi krople i udaje, ze to aplauz'),
  species('moon-roach', 'płoć księżycowa', 2, ['lake', 'river'], ['spring', 'summer', 'autumn', 'winter'], [19, 4], ['crumb', 'glow'], [14, 32, 0.011], 26, [2, 4, 3, 2], [0.5, 2.8], 'w nocy ma oczy jak dwie małe latarnie'),
  species('pumpkin-bass', 'bas dyniowy', 2, ['lake', 'pond'], ['summer', 'autumn'], [6, 20], ['lure', 'insect'], [20, 48, 0.017], 32, [5, 6, 4, 3], [0.6, 3.2], 'pomarańczowy bok i bardzo poważna mina'),
  species('snow-pikelet', 'szczupaczek śnieżny', 3, ['lake', 'river'], ['winter', 'spring'], [6, 17], ['lure', 'meat'], [35, 82, 0.009], 68, [7, 7, 7, 3], [0.8, 4.5], 'czeka pod lodem i liczy bąbelki'),
  species('cloud-koi', 'koi chmurny', 3, ['pond', 'garden'], ['spring', 'summer', 'autumn'], [7, 19], ['sweet', 'crumb'], [28, 66, 0.018], 85, [4, 9, 3, 2], [0.5, 2.6], 'płynie tak wolno, ze chmury zazdroszczą'),
  species('stamp-eel', 'węgorz pieczątkowy', 3, ['river', 'lake'], ['summer', 'autumn'], [20, 4], ['meat', 'worm'], [45, 105, 0.006], 92, [6, 9, 5, 6], [1.2, 6], 'na boku ma wzór jak okrągła pieczątka'),
  species('jelonek-carp', 'karp jelonkowy', 3, ['lake', 'garden'], ['spring', 'summer'], [6, 18], ['sweet', 'corn'], [30, 72, 0.021], 98, [6, 10, 3, 2], [0.8, 3.8], 'na głowie ma dwie plamki jak małe różki'),
  species('golden-crucian', 'karaś złoty', 3, ['pond', 'garden'], ['spring', 'summer', 'autumn'], [8, 18], ['sweet', 'crumb', 'corn'], [16, 38, 0.016], 110, [3, 6, 2, 2], [0.4, 2.2], 'wygląda jak moneta, która nauczyła sie pływać'),
  species('storm-sturgeon', 'jesiotr burzowy', 4, ['river', 'deep'], ['autumn', 'winter'], [4, 22], ['meat', 'lure'], [70, 150, 0.008], 260, [10, 14, 4, 3], [2.5, 9], 'grzmi cicho, gdy zmienia kierunek'),
  species('afternoon-lady-fish', 'ryba pani popołudnie', 4, ['lake', 'garden'], ['summer'], [14, 19], ['sweet', 'glow'], [24, 50, 0.013], 300, [5, 8, 5, 5], [0.6, 3], 'pojawia sie, gdy herbata stygnie na tarasie'),
  species('cloud-whalelet', 'wielorybek chmurny', 4, ['deep', 'lake'], ['spring', 'autumn'], [5, 9], ['glow', 'sweet'], [55, 120, 0.024], 340, [9, 15, 2, 1], [2, 8], 'okrągły jak chmura i śpiewa pod woda'),
  species('sata-andagi-king', 'król sata andagi', 5, ['pond', 'garden', 'lake'], ['summer'], [15, 18], ['sweet'], [32, 64, 0.03], 900, [8, 16, 4, 4], [0.5, 2.5], 'okrągły, złoty i pachnie świeżym ciastem'),
  species('deer-moon-leviathan', 'jelonkowy lewiatan księżyca', 5, ['deep', 'lake'], ['winter'], [21, 2], ['glow', 'meat'], [110, 210, 0.011], 1400, [13, 20, 5, 4], [3, 11], 'różki z piany i oczy jak zimowe gwiazdy'),
  species('brook-char', 'golczyk potokowy', 2, ['stream'], ['spring', 'summer', 'autumn', 'winter'], [5, 18], ['insect', 'worm'], [16, 40, 0.011], 30, [4, 5, 5, 3], [0.3, 2], 'zimna woda i ciepłe kropki'),
  species('glass-anchovy', 'sardela szklana', 2, ['lake', 'deep'], ['spring', 'summer'], [6, 12], ['glow', 'crumb'], [8, 18, 0.005], 28, [1, 2, 7, 6], [0.8, 3.5], 'widać przez nia całe jezioro i trochę nieba'),
  species('moss-bullhead', 'głowacz mszysty', 1, ['stream', 'river'], ['spring', 'summer', 'autumn', 'winter'], [0, 23], ['worm', 'meat'], [8, 20, 0.015], 8, [2, 3, 2, 1], [0.3, 1.8], 'siedzi na kamieniu i udaje kamień z oczami'),
  species('bubble-frogfish', 'żaboryba bąbelkowa', 3, ['pond', 'garden'], ['spring', 'summer'], [9, 17], ['insect', 'sweet'], [10, 26, 0.02], 76, [3, 5, 3, 7], [0.2, 1.4], 'wypuszcza bąbelki w kształcie serc, czasem'),
  species('ink-squidlet', 'kałamarniczka atramentowa', 3, ['deep', 'river'], ['autumn', 'winter'], [17, 23], ['lure', 'meat'], [18, 45, 0.01], 88, [5, 6, 6, 8], [1.5, 6], 'pisze w wodzie listy, których nikt nie czyta'),
  species('ribbon-weatherfish', 'piskorz wstażkowy', 2, ['stream', 'pond'], ['spring', 'autumn'], [4, 10], ['worm', 'crumb'], [12, 28, 0.006], 24, [2, 4, 5, 6], [0.2, 1.2], 'przed deszczem robi kokardkę z siebie'),
  species('crown-zander', 'sandacz koronny', 3, ['lake', 'deep', 'river'], ['spring', 'autumn', 'winter'], [17, 6], ['lure', 'meat'], [40, 92, 0.01], 120, [8, 9, 5, 3], [1.5, 7], 'ma płetwę jak mała korona i zero pokory'),
  species('tea-garden-goldfish', 'złota rybka herbaciana', 4, ['garden'], ['spring', 'summer'], [10, 16], ['sweet', 'crumb'], [12, 30, 0.014], 280, [3, 7, 4, 6], [0.3, 1.5], 'spełnia drobne życzenia, głównie o przekąskach'),
  species('frost-burbot', 'miętus mroźny', 3, ['deep', 'river', 'lake'], ['winter'], [18, 5], ['meat', 'worm'], [38, 88, 0.012], 105, [7, 10, 3, 2], [2, 8], 'zima jest dla niego latem, tylko ciszej'),
  species('sunbeam-ide', 'jaź słoneczny', 2, ['river', 'lake'], ['spring', 'summer'], [7, 19], ['insect', 'corn'], [24, 55, 0.013], 36, [5, 6, 4, 2], [0.7, 3.6], 'łapie światło bokiem jak lusterko'),
  species('pudding-blobfish', 'budyniowa ryba galaretka', 4, ['deep'], ['summer', 'autumn'], [12, 20], ['sweet', 'glow'], [20, 48, 0.028], 320, [4, 12, 1, 3], [3, 10], 'miękka, okrągła i bardzo dumna z tego'),
  species('stamp-collector-crabfish', 'rybokrab zbieracz pieczątek', 4, ['garden', 'pond'], ['spring', 'autumn'], [9, 15], ['crumb', 'sweet', 'corn'], [14, 34, 0.022], 290, [6, 9, 2, 5], [0.3, 1.8], 'zbiera okrągłe ślady i chowa je pod kamieniem'),
  species('wind-dace', 'kleń wiatrowy', 1, ['river', 'stream'], ['spring', 'summer', 'autumn'], [6, 20], ['insect', 'crumb'], [15, 38, 0.011], 12, [3, 4, 5, 3], [0.4, 2.6], 'płynie pod wiatr, bo tak jest ciekawiej'),
  species('sleepy-bitterling', 'różanka senna', 2, ['pond', 'garden'], ['spring', 'summer'], [8, 14], ['crumb', 'sweet'], [6, 13, 0.009], 22, [1, 3, 2, 2], [0.2, 1], 'ziewa tak często, ze bąbelki mają harmonogram'),
  species('elder-pike', 'szczupak starszy', 4, ['lake', 'river'], ['spring', 'autumn', 'winter'], [5, 11], ['lure', 'meat'], [65, 135, 0.008], 310, [11, 13, 6, 3], [1, 6], 'pamięta każda przynętę od stu lat'),
];
function lake(id, name, tags, depthMax, clarity, current, fee, spots, blurb) {
  return { id, name, tags, depthMax, clarity, current, fee, spots, blurb };
}
function spot(id, name, depth, cover, bonus) {
  return { id, name, depth, cover, bonus };
}
export const LAKES = [
  lake('cloud-pond', 'Staw Chmurny', ['pond'], 3, 0.8, 0.1, 0, [
    spot('willow', 'pod wierzba', 1.2, 0.7, 1.1), spot('middle', 'środek stawu', 2.4, 0.2, 1),
    spot('reeds', 'przy trzcinach', 0.8, 0.9, 1.18)], 'woda odbija chmury tak dobrze, ze ryby patrzą w górę'),
  lake('sata-garden', 'Ogród Sata Andagi', ['garden', 'pond'], 2.4, 0.95, 0.05, 15, [
    spot('tea-bridge', 'mostek herbaciany', 1, 0.5, 1.15), spot('stone-lantern', 'kamienna latarnia', 1.7, 0.6, 1.22),
    spot('plum-shade', 'cień śliwy', 0.7, 0.8, 1.08)], 'małe jeziorko pachnie ciastem i deszczem'),
  lake('jelonek-lake', 'Jezioro Jelonkowe', ['lake'], 9, 0.85, 0.25, 10, [
    spot('deer-shore', 'brzeg jelonka', 2, 0.6, 1.12), spot('deep-bowl', 'głęboka misa', 7.5, 0.1, 1.3),
    spot('lily-field', 'pole lilii', 1.4, 0.85, 1.16)], 'rano nad brzegiem stoi mgła w kształcie małych różków'),
  lake('afternoon-lake', 'Jezioro Pani Popołudnie', ['lake', 'garden'], 6, 0.9, 0.15, 20, [
    spot('terrace', 'taras z herbata', 1.8, 0.4, 1.2), spot('golden-bay', 'złota zatoka', 3.2, 0.3, 1.28),
    spot('quiet-pier', 'cichy pomost', 2.5, 0.5, 1.1)], 'o piętnastej woda robi sie koloru miodu'),
  lake('ribbon-stream', 'Potok Wstażkowy', ['stream'], 2.2, 1, 0.8, 0, [
    spot('stones', 'kamienie do skakania', 0.7, 0.6, 1.12), spot('pool', 'wirujący dołek', 1.9, 0.4, 1.25),
    spot('fern', 'paprociowy zakręt', 1.1, 0.9, 1.15)], 'potok zawija sie jak wstążka na prezencie'),
  lake('stamp-river', 'Rzeka Pieczątkowa', ['river'], 7, 0.65, 0.65, 8, [
    spot('post-bridge', 'most pocztowy', 3, 0.4, 1.14), spot('slow-bend', 'wolny zakręt', 4.5, 0.5, 1.2),
    spot('rapids', 'małe bystrza', 1.6, 0.3, 1.05)], 'każdy wir zostawia okrągły ślad na wodzie'),
  lake('deep-cloud', 'Głębina Chmurna', ['deep', 'lake'], 14, 0.55, 0.2, 30, [
    spot('shelf', 'polka skalna', 5, 0.4, 1.2), spot('abyss', 'nad przepaścią', 11, 0.1, 1.45),
    spot('sunken-bell', 'zatopiony dzwon', 8, 0.6, 1.35)], 'tak głęboko, ze dźwięk wraca po chwili'),
  lake('winter-mirror', 'Zimowe Lustro', ['lake', 'deep'], 10, 0.92, 0.1, 12, [
    spot('ice-hole', 'przerembel', 4, 0.2, 1.18), spot('pine-shadow', 'cień sosen', 2.6, 0.7, 1.12),
    spot('far-shore', 'daleki brzeg', 6.5, 0.2, 1.3)], 'zima woda śpi pod cienka szyba'),
  lake('rain-paddy', 'Deszczowe Pólko', ['pond', 'stream'], 1.8, 0.7, 0.35, 0, [
    spot('ditch', 'row z żaba', 0.6, 0.8, 1.1), spot('gate', 'przy bramce', 1.2, 0.5, 1.08),
    spot('young-rice', 'młody ryż', 0.9, 0.9, 1.2)], 'po deszczu całe pole mruga do nieba'),
  lake('moon-harbor', 'Port Księżycowy', ['river', 'deep'], 12, 0.6, 0.5, 25, [
    spot('lanterns', 'rzad latarni', 3.5, 0.4, 1.22), spot('old-boat', 'stara łódź', 5.5, 0.7, 1.3),
    spot('channel', 'kanał portowy', 9, 0.2, 1.38)], 'nocą latarnie robią na wodzie złota drogę'),
];
export const BAITS = [
  { id: 'crumb', name: 'okruszek chleba', tags: ['crumb'], price: 2, attract: 0.9, uses: 1 },
  { id: 'sata-andagi', name: 'sata andagi (kawałek)', tags: ['sweet', 'crumb'], price: 7, attract: 1.35, uses: 1 },
  { id: 'honey-dough', name: 'ciasto miodowe', tags: ['sweet'], price: 5, attract: 1.15, uses: 1 },
  { id: 'corn', name: 'kukurydza słodka', tags: ['corn', 'sweet'], price: 3, attract: 1.02, uses: 1 },
  { id: 'worm', name: 'dzdzownica', tags: ['worm', 'meat'], price: 4, attract: 1.12, uses: 1 },
  { id: 'cricket', name: 'swierszcz', tags: ['insect'], price: 6, attract: 1.2, uses: 1 },
  { id: 'glow-pellet', name: 'świecący granulat', tags: ['glow'], price: 11, attract: 1.28, uses: 1 },
  { id: 'shrimp', name: 'krewetka', tags: ['meat'], price: 9, attract: 1.22, uses: 1 },
  { id: 'cloud-lure', name: 'błystka chmurka', tags: ['lure', 'glow'], price: 28, attract: 1.3, uses: 12 },
  { id: 'jelonek-spoon', name: 'łyżeczka jelonkowa', tags: ['lure'], price: 36, attract: 1.38, uses: 16 },
  { id: 'stamp-spinner', name: 'wirująca pieczątka', tags: ['lure'], price: 44, attract: 1.45, uses: 20 },
  { id: 'afternoon-tea-boilie', name: 'kulka herbaciana popołudniowa', tags: ['sweet', 'glow'], price: 14, attract: 1.42, uses: 1 },
  { id: 'moss-fly', name: 'muszka mszysta', tags: ['insect', 'lure'], price: 18, attract: 1.25, uses: 8 },
  { id: 'royal-sata', name: 'królewskie sata andagi', tags: ['sweet'], price: 25, attract: 1.8, uses: 1 },
];
export const RODS = [
  { id: 'twig', name: 'patyk z ogrodu', price: 0, power: 2, control: 2, castRange: 12, sensitivity: 2, durability: 40 },
  { id: 'bamboo', name: 'wędka bambusowa', price: 60, power: 4, control: 4, castRange: 20, sensitivity: 4, durability: 90 },
  { id: 'cloud-fiber', name: 'wędka z wlókna chmurnego', price: 180, power: 6, control: 7, castRange: 30, sensitivity: 7, durability: 140 },
  { id: 'jelonek-carbon', name: 'karbon jelonkowy', price: 420, power: 8, control: 8, castRange: 38, sensitivity: 8, durability: 180 },
  { id: 'afternoon-glass', name: 'szkło popołudniowe', price: 750, power: 9, control: 10, castRange: 44, sensitivity: 10, durability: 210 },
  { id: 'stamp-master', name: 'wędka mistrza pieczątek', price: 1200, power: 11, control: 11, castRange: 50, sensitivity: 11, durability: 280 },
  { id: 'moon-reed', name: 'trzcina księżycowa', price: 650, power: 7, control: 9, castRange: 40, sensitivity: 12, durability: 160 },
  { id: 'deep-bell', name: 'wędka głębokiego dzwonu', price: 950, power: 12, control: 7, castRange: 46, sensitivity: 6, durability: 320 },
];
export const LINES = [
  { id: 'thread', name: 'nitka krawiecka', price: 0, strength: 18, stretch: 0.4, visibility: 0.7 },
  { id: 'mono-4', name: 'żyłka 4 kg', price: 20, strength: 34, stretch: 0.55, visibility: 0.5 },
  { id: 'mono-8', name: 'żyłka 8 kg', price: 55, strength: 52, stretch: 0.5, visibility: 0.55 },
  { id: 'braid-12', name: 'plecionka 12 kg', price: 130, strength: 72, stretch: 0.2, visibility: 0.65 },
  { id: 'cloud-silk', name: 'jedwab chmurny', price: 300, strength: 88, stretch: 0.65, visibility: 0.15 },
  { id: 'jelonek-line', name: 'żyłka jelonkowa', price: 220, strength: 80, stretch: 0.45, visibility: 0.3 },
  { id: 'stamp-wire', name: 'drut pieczątkowy', price: 480, strength: 115, stretch: 0.1, visibility: 0.8 },
  { id: 'afternoon-thread', name: 'nic popołudniowa', price: 520, strength: 102, stretch: 0.7, visibility: 0.1 },
];
export const NPCS = [
  { id: 'pani-popoldnie', name: 'Pani Popołudnie', home: 'afternoon-lake', role: 'herbaciana wędkarka',
    likes: ['sweet', 'glow'], giftFish: ['afternoon-tench', 'afternoon-lady-fish'],
    lines: ['herbata już stygnie, więc ryby zaraz przyjdą', 'o piętnastej woda mówi ciszej', 'sata andagi? do herbaty czy na haczyk?'] },
  { id: 'jelonek', name: 'Jelonek', home: 'jelonek-lake', role: 'mały przewodnik brzegów',
    likes: ['insect', 'crumb'], giftFish: ['jelonek-darter', 'jelonek-carp'],
    lines: ['widzialem rybę, miała różki jak ja', 'nie biegaj po pomoście, woda sie budzi', 'chmura nad jeziorem wygląda jak sata andagi'] },
  { id: 'pan-pieczątka', name: 'Pan Pieczątka', home: 'stamp-river', role: 'kolekcjoner pieczątek',
    likes: ['crumb', 'corn'], giftFish: ['stamp-eel', 'stamp-collector-crabfish'],
    lines: ['każda ryba to list, trzeba tylko pieczątki', 'zbieraj powoli, album nie ucieknie', 'okrągły ślad na wodzie to już prawie pieczątka'] },
  { id: 'babcia-chmura', name: 'Babcia Chmura', home: 'cloud-pond', role: 'strażniczka stawu',
    likes: ['sweet'], giftFish: ['cloud-minnow', 'cloud-koi'],
    lines: ['siadaj, chmury dzisiaj płyną nisko', 'ryba lubi cierpliwych i tych z ciastem', 'jak wiatr ucichnie, plotki zaczną szeptać'] },
  { id: 'kapitan-księżyca', name: 'Kapitan Księżyca', home: 'moon-harbor', role: 'nocny rybak',
    likes: ['glow', 'meat'], giftFish: ['moon-roach', 'deer-moon-leviathan'],
    lines: ['nocą żyłka świeci sama z siebie', 'latarnie karmią ryby światłem', 'nie śpiesz sie, księżyca też nie'] },
  { id: 'mała-mzawa', name: 'Mała Mżawka', home: 'rain-paddy', role: 'dziecko deszczu',
    likes: ['insect', 'sweet'], giftFish: ['bubble-frogfish', 'ribbon-weatherfish'],
    lines: ['deszcz to tylko woda, która wraca do domu', 'żaba powiedziała, ze dziś biorą', 'moje kalosze mają własne jezioro'] },
  { id: 'strażnik-dzwonu', name: 'Strażnik Dzwonu', home: 'deep-cloud', role: 'głębinowy mnich',
    likes: ['meat', 'glow'], giftFish: ['cloud-whalelet', 'pudding-blobfish'],
    lines: ['głębina dzwoni, gdy ryba zmienia zdanie', 'duża ryba najpierw sprawdza twoja cierpliwość', 'cisza też jest przynęta'] },
  { id: 'sprzedawczyni-sata', name: 'Sprzedawczyni Sata', home: 'sata-garden', role: 'cukierniczka',
    likes: ['sweet', 'crumb'], giftFish: ['sata-guppy', 'sata-andagi-king'],
    lines: ['świeże sata andagi, jeszcze ciepłe', 'ryby też lubią słodkie, tylko nie mów im za dużo', 'jedno dla ciebie, jedno dla wody'] },
];
function quest(id, title, giver, kind, target, amount, reward, text) {
  return { id, title, giver, kind, target, amount, reward, text };
}
export const QUESTS = [
  quest('first-cloud', 'pierwsza chmurka', 'babcia-chmura', 'catch_species', 'cloud-minnow', 1, 30, 'złap chmurkę plotkowa na Stawie Chmurnym'),
  quest('sata-taste', 'smak sata', 'sprzedawczyni-sata', 'catch_species', 'sata-guppy', 2, 55, 'pokaz, ze sata andagi działa też na ryby'),
  quest('ten-fish', 'dziesięć spokojnych ryb', 'babcia-chmura', 'catch_count', null, 10, 80, 'złap dziesięć ryb, bez pośpiechu'),
  quest('jelonek-hello', 'powitanie jelonka', 'jelonek', 'catch_species', 'jelonek-darter', 1, 70, 'złap jelonkowa strzałkę'),
  quest('afternoon-tea', 'herbata o piętnastej', 'pani-popoldnie', 'catch_species', 'afternoon-tench', 1, 110, 'lin popołudniowy do herbaty'),
  quest('stamp-album', 'album pieczątek', 'pan-pieczątka', 'stamps', null, 3, 120, 'zdobądź trzy pieczątki'),
  quest('rare-one', 'rzadka wizyta', 'kapitan-księżyca', 'catch_rarity', 3, 1, 160, 'złap rybę co najmniej rzadka'),
  quest('heavy-basket', 'ciężki koszyk', 'strażnik-dzwonu', 'total_weight', null, 5, 180, 'złap łącznie 5 kg ryb'),
  quest('visit-lakes', 'wędrówka brzegami', 'jelonek', 'visit_lakes', null, 4, 140, 'odwiedz cztery różne miejsca'),
  quest('sell-well', 'dobry targ', 'sprzedawczyni-sata', 'sell_value', null, 300, 150, 'sprzedaj ryby za łącznie 300 monet'),
  quest('night-watch', 'nocna wachta', 'kapitan-księżyca', 'catch_species', 'moon-roach', 2, 130, 'płoć księżycowa lubi noc'),
  quest('garden-koi', 'koi z ogrodu', 'pani-popoldnie', 'catch_species', 'cloud-koi', 1, 220, 'koi chmurny z ogrodu sata'),
  quest('deep-bell', 'dzwon głębiny', 'strażnik-dzwonu', 'catch_rarity', 4, 1, 420, 'ryba chmurna albo lepsza'),
  quest('king-sata', 'król ciasta', 'sprzedawczyni-sata', 'catch_species', 'sata-andagi-king', 1, 1000, 'legenda lata i sata andagi'),
  quest('many-species', 'encyklopedia rośnie', 'pan-pieczątka', 'species_count', null, 12, 260, 'odkryj dwanaście gatunków'),
  quest('perfect-cast', 'rzut jak chmura', 'jelonek', 'perfect_casts', null, 5, 90, 'wykonaj piec idealnych rzutów'),
];
export const STAMPS = [
  { id: 'first-fish', name: 'pierwsza ryba', icon: 'o', check: 'catches>=1' },
  { id: 'ten-fish', name: 'dziesiatka', icon: '10', check: 'catches>=10' },
  { id: 'fifty-fish', name: 'piecdziesiatka', icon: '50', check: 'catches>=50' },
  { id: 'rare', name: 'rzadka pieczątka', icon: 'R', check: 'bestRarity>=3' },
  { id: 'epic', name: 'chmurna pieczątka', icon: 'C', check: 'bestRarity>=4' },
  { id: 'legendary', name: 'złota pieczątka', icon: '*', check: 'bestRarity>=5' },
  { id: 'collector-10', name: 'kolekcjoner 10', icon: 'K', check: 'species>=10' },
  { id: 'collector-25', name: 'kolekcjoner 25', icon: 'K2', check: 'species>=25' },
  { id: 'heavy-2kg', name: 'ryba 2 kg', icon: '2k', check: 'heaviest>=2' },
  { id: 'heavy-8kg', name: 'ryba 8 kg', icon: '8k', check: 'heaviest>=8' },
  { id: 'traveler', name: 'wędrowiec brzegów', icon: 'W', check: 'lakes>=5' },
  { id: 'rich', name: 'pełna sakiewka', icon: '$', check: 'earned>=1000' },
  { id: 'sata-friend', name: 'przyjaciel sata', icon: 'S', check: 'sataCatches>=5' },
  { id: 'perfect-10', name: 'mistrz rzutu', icon: 'P', check: 'perfectCasts>=10' },
  { id: 'night-owl', name: 'nocna sowa', icon: 'N', check: 'nightCatches>=5' },
  { id: 'friend-all', name: 'przyjaciel wszystkich', icon: 'F', check: 'friends>=4' },
];
export const byId = (list) => new Map(list.map((item) => [item.id, item]));
export const SPECIES_BY_ID = byId(SPECIES);
export const LAKES_BY_ID = byId(LAKES);
export const BAITS_BY_ID = byId(BAITS);
export const RODS_BY_ID = byId(RODS);
export const LINES_BY_ID = byId(LINES);
export const NPCS_BY_ID = byId(NPCS);
export const QUESTS_BY_ID = byId(QUESTS);
export const WEATHER_BY_ID = byId(WEATHERS);
export function rarityOf(tier) {
  return RARITIES.find((r) => r.tier === tier) ?? RARITIES[0];
}
export function seasonOfDay(day) {
  const dayInYear = ((day - 1) % 112 + 112) % 112;
  return SEASONS[Math.floor(dayInYear / 28)];
}
export function validateCatalog() {
  const problems = [];
  const checkUnique = (list, label) => {
    const seen = new Set();
    for (const item of list) {
      if (seen.has(item.id)) problems.push(`${label}: duplicate ${item.id}`);
      seen.add(item.id);
    }
  };
  checkUnique(SPECIES, 'species');
  checkUnique(LAKES, 'lakes');
  checkUnique(BAITS, 'baits');
  checkUnique(RODS, 'rods');
  checkUnique(LINES, 'lines');
  checkUnique(NPCS, 'npcs');
  checkUnique(QUESTS, 'quests');
  checkUnique(STAMPS, 'stamps');
  const baitTags = new Set(BAITS.flatMap((b) => b.tags));
  const lakeTags = new Set(LAKES.flatMap((l) => l.tags));
  for (const fish of SPECIES) {
    if (!fish.habitats.some((tag) => lakeTags.has(tag))) problems.push(`species ${fish.id} has no lake`);
    if (!fish.baitTags.some((tag) => baitTags.has(tag))) problems.push(`species ${fish.id} has no bait`);
    if (fish.minCm >= fish.maxCm) problems.push(`species ${fish.id} size range`);
    if (fish.rarity < 1 || fish.rarity > 5) problems.push(`species ${fish.id} rarity`);
  }
  for (const lakeItem of LAKES) {
    if (!lakeItem.spots.length) problems.push(`lake ${lakeItem.id} has no spots`);
    for (const spotItem of lakeItem.spots) {
      if (spotItem.depth > lakeItem.depthMax) problems.push(`spot ${spotItem.id} deeper than lake`);
    }
  }
  for (const questItem of QUESTS) {
    if (!NPCS_BY_ID.has(questItem.giver)) problems.push(`quest ${questItem.id} giver`);
    if (questItem.kind === 'catch_species' && !SPECIES_BY_ID.has(questItem.target)) {
      problems.push(`quest ${questItem.id} target species`);
    }
  }
  for (const npc of NPCS) {
    if (!LAKES_BY_ID.has(npc.home)) problems.push(`npc ${npc.id} home`);
    for (const fishId of npc.giftFish) {
      if (!SPECIES_BY_ID.has(fishId)) problems.push(`npc ${npc.id} gift ${fishId}`);
    }
  }
  return problems;
}
