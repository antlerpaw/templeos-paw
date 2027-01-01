import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// Main hand-written play pages (the ones that used to lack a description):
// keyboard users need a visible focus ring, phones a theme colour,
// and link previews a description.
const PAGES = [
  'bakery', 'cad15', 'cafe', 'chess', 'city', 'compiler17', 'cooking',
  'daw15', 'db16', 'desktop', 'farm', 'fishing', 'games', 'garden',
  'index', 'micro', 'ml16', 'net17', 'paw-chess', 'paw-garden',
  'paw-platformer', 'paw-roguelike', 'pawlang', 'pet', 'platformer',
  'racing', 'rhythm', 'roguelike', 'school', 'towerdefense', 'train',
  // slow-cloud stays out: it stops only its own cloud drift under
  // reduced motion instead of the blanket animation kill below.
];

test('main play pages have description, theme-color and focus ring', () => {
  for (const page of PAGES) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /<meta name="description" content="[^"]+"/, `${page}: description`);
    assert.match(html, /<meta name="theme-color" content="#[0-9a-fA-F]{6}"/, `${page}: theme-color`);
    assert.match(html, /:focus-visible\{outline:3px solid/, `${page}: focus-visible`);
  }
});

test('root index and tracker-rhythm were not missed', () => {
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, /:focus-visible\{outline:3px solid/, 'root: focus-visible');
  assert.match(root, /prefers-reduced-motion:reduce/, 'root: reduced motion');
  const tracker = readFileSync(new URL('../play/tracker-rhythm.html', import.meta.url), 'utf8');
  assert.match(tracker, /<meta name="theme-color" content="#1d1830"/, 'tracker: theme-color');
  assert.match(tracker, /:focus-visible\{outline:3px solid/, 'tracker: focus-visible');
});

test('home and play directory navigation links have an accessible name', () => {
  // These are the two largest navigation surfaces. Their cards often
  // contain decorative emoji and nested spans, so check the rendered
  // anchor content rather than requiring a redundant aria-label.
  for (const rel of ['../index.html', '../play/index.html']) {
    const html = readFileSync(new URL(rel, import.meta.url), 'utf8');
    const links = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
    assert.ok(links.length > 0, `${rel}: links found`);
    for (const [tag, attrs, content] of links) {
      const text = content
        .replace(/<[^>]*>/g, ' ')
        .replace(/&(?:#\d+|#x[\da-f]+|[a-z]+);/gi, ' ')
        .trim();
      assert.ok(attrs.includes('aria-label=') || text, `${rel}: link has a name: ${tag.slice(0, 120)}`);
    }
  }
});

test('shared engine shell has focus ring and labelled controls', () => {
  // 173 engine pages render through play/_engine.mjs mount(); the shell
  // itself must carry the focus ring, canvas label and input labels,
  // because the per-page HTML has none of them.
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /:focus-visible\{outline:3px solid/, 'shell: focus-visible');
  assert.match(shell, /<canvas id="cv"[^>]*role="img"[^>]*aria-label=/, 'shell: canvas label');
  assert.match(shell, /id="out" tabindex="0" role="log" aria-label="wynik silnika, przewijany" aria-live="polite"/, 'shell: live result');
  assert.match(shell, /id="filter"[^>]*aria-label=/, 'shell: filter label');
  assert.match(shell, /id="args"[^>]*aria-label=/, 'shell: args label');
});

test('command and file inputs have spoken labels, not just placeholders', () => {
  for (const page of ['garden', 'paw-garden']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /id="cmd"[^>]*aria-label=/, `${page}: cmd label`);
    assert.match(html, /id="cmdgo" aria-label=/, `${page}: cmdgo label`);
  }
  const tracker = readFileSync(new URL('../play/tracker-rhythm.html', import.meta.url), 'utf8');
  assert.match(tracker, /id="file" type="file" aria-label=/, 'tracker: file label');
});

test('symbol-only buttons and bare selects have spoken labels', () => {
  const bakery = readFileSync(new URL('../play/bakery.html', import.meta.url), 'utf8');
  assert.match(bakery, /id="npc" aria-label=/, 'bakery: npc label');
  assert.match(bakery, /id="priceDown" aria-label="obniż cenę/, 'bakery: priceDown label');
  assert.match(bakery, /id="priceUp" aria-label="podnieś cenę/, 'bakery: priceUp label');
  const pet = readFileSync(new URL('../play/pet.html', import.meta.url), 'utf8');
  assert.match(pet, /id="cloud-left" aria-label=/, 'pet: cloud-left label');
  assert.match(pet, /id="cloud-right" aria-label=/, 'pet: cloud-right label');
  assert.match(pet, /data-sym="\$\{sym\}" aria-label="pieczątka \$\{sym\}"/, 'pet: memory stamp label');
  assert.match(pet, /data-lane="\$\{lane\}" aria-label="tor rytmu /, 'pet: rhythm lane label');
  const pawlang = readFileSync(new URL('../play/pawlang.html', import.meta.url), 'utf8');
  assert.match(pawlang, /data-key="Backspace" aria-label=/, 'pawlang: backspace label');
  const cafe = readFileSync(new URL('../play/cafe.html', import.meta.url), 'utf8');
  assert.match(cafe, /data-act="featured"[^>]*aria-label=/, 'cafe: featured label');
  assert.match(cafe, /data-act="available"[^>]*aria-label=/, 'cafe: available label');
  assert.match(cafe, /class="piece"[^>]*aria-label=/, 'cafe: piece label');
  assert.match(cafe, /data-pct="-0\.05" aria-label="obniż cenę: \$\{esc\(r\.name\)\}/, 'cafe: price down names dish');
  assert.match(cafe, /data-pct="0\.05" aria-label="podnieś cenę: \$\{esc\(r\.name\)\}/, 'cafe: price up names dish');
  const cooking = readFileSync(new URL('../play/cooking.html', import.meta.url), 'utf8');
  assert.match(cooking, /data-act="discard"[^>]*aria-label="wyrzuć danie:/, 'cooking: discard label');
  assert.match(cooking, /data-delta="-10" aria-label="obniż temperaturę stanowiska \$\{esc\(st\.name\)\}/, 'cooking: temp down names station');
  assert.match(cooking, /data-delta="10" aria-label="podnieś temperaturę stanowiska \$\{esc\(st\.name\)\}/, 'cooking: temp up names station');
  const city = readFileSync(new URL('../play/city.html', import.meta.url), 'utf8');
  assert.match(city, /data-tool="\$\{id\}"[^>]*aria-pressed="\$\{tool === id\}"/, 'city: tool pressed state');
  assert.match(city, /data-building="\$\{b\.type\}"[^>]*aria-pressed=/, 'city: building pressed state');
  assert.match(city, /data-policy="\$\{id\}" aria-pressed="\$\{!!city\.policies\[id\]\}"/, 'city: policy pressed state');
  assert.match(city, /data-tax="\$\{key\}" aria-label="\$\{spoken\} w procentach"/, 'city: tax slider spoken name');
  assert.match(city, /"podatek handlowy"/, 'city: commercial tax named in full');
  const farm = readFileSync(new URL('../play/farm.html', import.meta.url), 'utf8');
  assert.match(farm, /data-tool="\$\{id\}"[^>]*aria-pressed="\$\{tool === id\}"/, 'farm: tool pressed state');
  assert.match(farm, /data-crop="\$\{c\.id\}"[^>]*aria-pressed="\$\{cropId === c\.id\}"/, 'farm: crop pressed state');
});

test('main play pages have one h1 and a main landmark', () => {
  for (const page of PAGES) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.equal((html.match(/<h1[\s>]/g) || []).length, 1, `${page}: one h1`);
    assert.match(html, /<main[\s>]/, `${page}: main landmark`);
  }
});

test('logs, messages and toasts announce politely (HUDs stay quiet)', () => {
  const live = {
    city: ['msg', 'log'], cooking: ['log'], farm: ['msg', 'log'],
    fishing: ['log'], garden: ['log'], ml16: ['log'], 'paw-garden': ['log'],
    pet: ['log'], school: ['log'], platformer: ['toast'], racing: ['toast'],
    desktop: ['status'],
  };
  for (const [page, ids] of Object.entries(live)) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    for (const id of ids) {
      assert.match(html, new RegExp(`id="${id}" aria-live="polite"`), `${page}#${id}: aria-live`);
    }
  }
});

test('skip link jumps keyboard users past the header to main', () => {
  for (const page of PAGES) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /<a class="skip"( lang="[a-z-]+")? href="#main">/, `${page}: skip link`);
    assert.match(html, /<main id="main" tabindex="-1">/, `${page}: main target`);
    assert.match(html, /\.skip:focus\{top:12px\}/, `${page}: skip visible on focus`);
  }
  for (const rel of ['../index.html', '../play/tracker-rhythm.html', '../play/_engine.mjs']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.match(src, /class="skip" href="#main"/, `${rel}: skip link`);
    assert.match(src, /<main id="main" tabindex="-1">/, `${rel}: main target`);
  }
  // slow-cloud is outside PAGES (targeted reduced motion) but its nav
  // link still needs skipping past, and links need the focus ring too.
  const cloud = readFileSync(new URL('../play/slow-cloud.html', import.meta.url), 'utf8');
  assert.match(cloud, /<a class="skip" href="#main">/, 'slow-cloud: skip link');
  assert.match(cloud, /<main id="main" tabindex="-1">/, 'slow-cloud: main target');
  assert.match(cloud, /\.skip:focus\{top:12px\}/, 'slow-cloud: skip visible on focus');
  assert.match(cloud, /:focus-visible\{outline:3px solid/, 'slow-cloud: focus ring covers links');
});

test('reduced motion calms transitions on hand-written pages and engine shell', () => {
  // CSS transitions/animations (skip link, bars, toasts, button presses)
  // must stop for people who ask their system for less motion. The shared
  // shell covers the ~173 engine pages; hand-written pages carry it inline.
  const rule = /@media \(prefers-reduced-motion: reduce\)\{\*,\*::before,\*::after\{animation:none!important;transition:none!important\}\}/;
  for (const page of [...PAGES, 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: reduced motion`);
  }
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: reduced motion');
});

test('every page declares its colour scheme so auto-dark cannot mangle it', async () => {
  const { readdirSync } = await import('node:fs');
  const dark = new Set(['desktop.html', 'index.html', 'ml16.html', 'tracker-rhythm.html']);
  const play = readdirSync(new URL('../play/', import.meta.url)).filter((f) => f.endsWith('.html'));
  assert.ok(play.length > 200, 'play pages found');
  for (const file of play) {
    const html = readFileSync(new URL(`../play/${file}`, import.meta.url), 'utf8');
    const want = dark.has(file) ? 'only dark' : 'only light';
    assert.match(html, new RegExp(`<meta name="color-scheme" content="${want}">`), `${file}: color-scheme ${want}`);
  }
  for (const rel of ['../index.html', '../404.html']) {
    const html = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.match(html, /<meta name="color-scheme" content="only light">/, `${rel}: color-scheme`);
  }
  // sz.html paints itself dark (#0d1117), so it must declare dark too.
  const sz = readFileSync(new URL('../sz.html', import.meta.url), 'utf8');
  assert.match(sz, /<meta name="color-scheme" content="only dark">/, 'sz: color-scheme');
});

test('symbol-only speed and backspace buttons have spoken names', () => {
  // ▶ ×1 / ⏩ ×4 / ⌫ alone say nothing to a screen reader; the speed
  // buttons also need the word "prędkość" so ×4 is not a mystery number.
  for (const page of ['bakery', 'train']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    for (const m of html.matchAll(/<button data-speed="(\d+)"[^>]*>/g)) {
      assert.match(m[0], new RegExp(`aria-label="prędkość czasu ×${m[1]}"`), `${page} speed ×${m[1]}`);
    }
  }
  const td = readFileSync(new URL('../play/towerdefense.html', import.meta.url), 'utf8');
  assert.match(td, /id="btn-speed" aria-label="prędkość gry ×1/, 'td speed label');
  assert.match(td, /setAttribute\("aria-label", `prędkość gry ×\$\{speed\}/, 'td speed label follows speed');
  const idx = readFileSync(new URL('../play/index.html', import.meta.url), 'utf8');
  assert.match(idx, /data-key="Backspace" aria-label="kasuj znak"/, 'backspace label');
});

test('every real img tag carries alt text (or alt="" when decorative)', async () => {
  // No page ships an <img> today: ml7/raytracer only compare against a
  // variable (j<img.h, y<img.height), which a naive "<img" grep flags.
  // The lookahead keeps those comparisons out, and any future image
  // must say what it is, or stay silent on purpose with alt="".
  const { readdirSync } = await import('node:fs');
  const play = readdirSync(new URL('../play/', import.meta.url)).filter((f) => f.endsWith('.html'));
  assert.ok(play.length > 200, 'play pages found');
  const sources = [
    ...play.map((f) => `../play/${f}`),
    '../index.html', '../sz.html', '../404.html', '../play/_engine.mjs',
  ];
  for (const rel of sources) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    for (const m of src.matchAll(/<img(?=[\s/>])[^>]*>/g)) {
      assert.match(m[0], /\balt="[^"]*"/, `${rel}: img without alt: ${m[0]}`);
    }
  }
});

test('toggle buttons speak their on/off state, not just colour', () => {
  // .on/.armed/.sel only change colour; a screen reader needs
  // aria-pressed mirroring the same boolean.
  const cooking = readFileSync(new URL('../play/cooking.html', import.meta.url), 'utf8');
  assert.match(cooking, /id="btn-pause"[^>]*aria-pressed="false"/, 'cooking: pause starts unpressed');
  assert.match(cooking, /\$\('btn-pause'\)\.setAttribute\('aria-pressed', String\(paused\)\)/, 'cooking: pause pressed follows paused');
  assert.match(cooking, /id="btn-bot"[^>]*aria-pressed="false"/, 'cooking: bot starts unpressed');
  assert.match(cooking, /\$\('btn-bot'\)\.setAttribute\('aria-pressed', String\(botOn\)\)/, 'cooking: bot pressed follows botOn');
  const racing = readFileSync(new URL('../play/racing.html', import.meta.url), 'utf8');
  assert.match(racing, /id="pause"[^>]*aria-pressed="false"/, 'racing: pause starts unpressed');
  assert.equal((racing.match(/\$\("pause"\)\.setAttribute\("aria-pressed", String\(paused\)\)/g) || []).length, 2, 'racing: pause pressed follows paused in toggle and new race');
  const plat = readFileSync(new URL('../play/platformer.html', import.meta.url), 'utf8');
  assert.match(plat, /id="pause"[^>]*aria-pressed="false"/, 'platformer: pause starts unpressed');
  assert.match(plat, /\$\("pause"\)\.setAttribute\("aria-pressed", String\(game\.state === GameState\.Paused\)\)/, 'platformer: pause pressed follows paused state');
  assert.match(plat, /\$\("pause"\)\.setAttribute\("aria-pressed", "false"\)/, 'platformer: new level resets pause pressed');
  const desktop = readFileSync(new URL('../play/desktop.html', import.meta.url), 'utf8');
  assert.match(desktop, /id="btn-mute"[^>]*aria-pressed="false"/, 'desktop: mute starts unpressed');
  assert.match(desktop, /muteButton\.setAttribute\('aria-pressed', String\(muted\)\)/, 'desktop: mute pressed follows muted');
  assert.match(desktop, /id="btn-full"[^>]*aria-pressed="false"/, 'desktop: fullscreen starts unpressed');
  assert.match(desktop, /addEventListener\('fullscreenchange'[\s\S]*?fullButton\.setAttribute\('aria-pressed', String\(Boolean\(document\.fullscreenElement\)\)\)/, 'desktop: fullscreen pressed follows fullscreenchange, incl. Esc exit');
  const rogue = readFileSync(new URL('../play/roguelike.html', import.meta.url), 'utf8');
  assert.match(rogue, /id="btn-shoot" aria-pressed="false"/, 'roguelike: shoot starts unpressed');
  assert.match(rogue, /\$\("btn-shoot"\)\.setAttribute\("aria-pressed", String\(shootArmed\)\)/, 'roguelike: shoot pressed follows shootArmed');
  assert.match(rogue, /b\.setAttribute\("aria-pressed", String\(armedSpell === id\)\)/, 'roguelike: spell pressed follows armedSpell');
  const td = readFileSync(new URL('../play/towerdefense.html', import.meta.url), 'utf8');
  assert.match(td, /b\.setAttribute\("aria-pressed", String\(type === selectedType && !selectedTowerId\)\)/, 'td: palette pressed follows selection');
  assert.match(td, /id="btn-pause" aria-pressed="false"/, 'td: pause starts unpressed');
  assert.match(td, /\$\("btn-pause"\)\.setAttribute\("aria-pressed", String\(paused\)\)/, 'td: pause pressed follows paused in refreshAll');
  assert.match(td, /if \(name === "meteor"\) b\.setAttribute\("aria-pressed", String\(meteorArmed\)\)/, 'td: meteor pressed follows meteorArmed');
  for (const page of ['garden', 'paw-garden']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /b\.setAttribute\("aria-pressed", String\(tool === id\)\)/, `${page}: tool pressed follows tool`);
    assert.match(html, /d\.setAttribute\("aria-pressed", String\(seed === p\.id\)\)/, `${page}: seed pressed follows seed`);
    assert.match(html, /d\.setAttribute\("role", "button"\); d\.tabIndex = 0;/, `${page}: seed cards are focusable buttons`);
  }
  const garden = readFileSync(new URL('../play/garden.html', import.meta.url), 'utf8');
  assert.match(garden, /b\.setAttribute\("aria-pressed", String\(tab === t\)\)/, 'garden: tab pressed follows tab');
  const cad15 = readFileSync(new URL('../play/cad15.html', import.meta.url), 'utf8');
  assert.match(cad15, /data-amc="2" class="on" aria-pressed="true"/, 'cad15: amc II starts pressed');
  assert.match(cad15, /data-view="section" class="on" aria-pressed="true"/, 'cad15: section view starts pressed');
  assert.equal((cad15.match(/data-preset="\w+" aria-pressed="false"/g) || []).length, 4, 'cad15: presets start unpressed');
  for (const sel of ['data-amc', 'data-preset', 'data-view']) {
    assert.match(cad15, new RegExp(`querySelectorAll\\('\\[${sel}\\]'\\)\\.forEach\\(b => \\{ const on =[^}]*b\\.setAttribute\\('aria-pressed', String\\(on\\)\\)`), `cad15: ${sel} pressed follows on`);
  }
  assert.match(cad15, /b\.classList\.remove\('on'\); b\.setAttribute\('aria-pressed', 'false'\)/, 'cad15: editing inputs unpresses presets');
  const games = readFileSync(new URL('../play/games.html', import.meta.url), 'utf8');
  assert.match(games, /id="pause" aria-pressed="false"/, 'games: pause starts unpressed');
  assert.match(games, /pb\.setAttribute\("aria-pressed",String\(paused\)\)/, 'games: pause pressed follows paused');
  assert.match(games, /const on=b\.dataset\.g===g;b\.classList\.toggle\("on",on\);b\.setAttribute\("aria-pressed",String\(on\)\)/, 'games: tab pressed follows game');
  const ml16 = readFileSync(new URL('../play/ml16.html', import.meta.url), 'utf8');
  assert.match(ml16, /id="tabGrid" class="on" aria-pressed="true"/, 'ml16: grid tab starts pressed');
  assert.match(ml16, /id="tabCart" aria-pressed="false"/, 'ml16: cart tab starts unpressed');
  assert.match(ml16, /\$\("tabCart"\)\.setAttribute\("aria-pressed", "true"\).*\$\("tabGrid"\)\.setAttribute\("aria-pressed", "false"\)/, 'ml16: tab pressed swaps');
  assert.match(ml16, /id="btnTrain" class="primary" aria-pressed="false"/, 'ml16: train starts unpressed');
  assert.match(ml16, /id="btnPlay" aria-pressed="false"/, 'ml16: play starts unpressed');
  assert.match(ml16, /\$\("btnTrain"\)\.setAttribute\("aria-pressed", String\(training\)\)/, 'ml16: train pressed follows training');
  assert.match(ml16, /\$\("btnPlay"\)\.setAttribute\("aria-pressed", "true"\)/, 'ml16: play pressed when playing');
  assert.match(ml16, /\$\("btnPlay"\)\.setAttribute\("aria-pressed", "false"\)/, 'ml16: play unpressed when stopped');
  const cityAuto = readFileSync(new URL('../play/city.html', import.meta.url), 'utf8');
  assert.match(cityAuto, /id="autoBtn" aria-pressed="false"/, 'city: auto starts unpressed');
  assert.match(cityAuto, /\$\("autoBtn"\)\.setAttribute\("aria-pressed", "true"\)/, 'city: auto pressed when running');
  const daw15 = readFileSync(new URL('../play/daw15.html', import.meta.url), 'utf8');
  assert.match(daw15, /setAttribute\('aria-pressed', String\(pedal \|\| state\.sustain\)\)/, 'daw15: demo pedal pressed follows pedal');
  assert.match(daw15, /setAttribute\('aria-pressed', String\(state\.sustain\)\)/, 'daw15: stopDemo pressed follows sustain');
  const cafe = readFileSync(new URL('../play/cafe.html', import.meta.url), 'utf8');
  assert.match(cafe, /data-act="featured" data-id="\$\{r\.id\}" aria-pressed="\$\{item\.featured\}"[^>]*aria-label="polecane: \$\{esc\(r\.name\)\}"/, 'cafe: featured pressed and named per dish');
  assert.match(cafe, /data-act="available" data-id="\$\{r\.id\}" aria-pressed="\$\{item\.available\}"[^>]*aria-label="dostępne dziś: \$\{esc\(r\.name\)\}"/, 'cafe: available pressed and named per dish');
  assert.match(cafe, /buttons\[i\]\.setAttribute\('aria-label', `smażony smakołyk/, 'cafe: fryer piece label speaks stage and turned');
  const platformer = readFileSync(new URL('../play/paw-platformer.html', import.meta.url), 'utf8');
  assert.match(platformer, /b\.setAttribute\("aria-pressed", "false"\);/, 'paw-platformer: level starts unpressed');
  assert.match(platformer, /b\.classList\.toggle\("current", on\);\s*b\.setAttribute\("aria-pressed", String\(on\)\);/, 'paw-platformer: level pressed follows current');
  assert.match(platformer, /id="pause" aria-pressed="false"/, 'paw-platformer: pause starts unpressed');
  assert.match(platformer, /getElementById\("pause"\)\.setAttribute\("aria-pressed", String\(paused\)\)/, 'paw-platformer: pause pressed follows paused');
  assert.match(platformer, /getElementById\("pause"\)\.setAttribute\("aria-pressed", "false"\)/, 'paw-platformer: new level resets pause pressed');
  const chess = readFileSync(new URL('../play/chess.html', import.meta.url), 'utf8');
  assert.match(chess, /sq === selected \? ", zaznaczone"/, 'chess: label speaks selected square');
  assert.match(chess, /sq === checkSq \? ", król w szachu"/, 'chess: label speaks check');
  assert.match(chess, /id="flip" type="button" aria-pressed="false"/, 'chess: flip starts unpressed');
  assert.match(chess, /\$\("flip"\)\.setAttribute\("aria-pressed", String\(flipped\)\)/, 'chess: flip pressed follows flipped in render');
  const cookingSel = readFileSync(new URL('../play/cooking.html', import.meta.url), 'utf8');
  assert.match(cookingSel, /data-select-customer="\$\{c\.id\}" role="button" tabindex="0" aria-pressed="\$\{selectedCustomer === c\.id\}"/, 'cooking: customer row pressed follows selection');
  assert.match(cookingSel, /aria-label="wybierz gościa: \$\{esc\(c\.name\)\}, zamawia \$\{esc\(c\.orderName\)\}"/, 'cooking: customer row named with order');
  assert.match(cookingSel, /ev\.target !== card \|\| !\['Enter', ' '\]\.includes\(ev\.key\)/, 'cooking: customer row selects by keyboard');
  assert.match(cookingSel, /role="progressbar" aria-label="\$\{esc\(label\)\}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="\$\{Math\.round\(pct\)\}"/, 'cooking: meters speak value');
  for (const label of ['cierpliwość gościa', 'wysmażenie:', 'świeżość dania', 'postęp zadania']) {
    assert.ok(cookingSel.includes(label), `cooking: meter label ${label}`);
  }
  for (const page of ['city', 'farm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /<canvas id="cv"[^>]*tabindex="0"[^>]*strzałki wybierają pole, Enter używa narzędzia/, `${page}: board focusable with keyboard hint`);
    assert.match(html, /id="tileInfo" aria-live="polite"/, `${page}: tile info announced`);
    assert.match(html, /cv\.addEventListener\("keydown"/, `${page}: board keyboard handler`);
    assert.match(html, /ArrowLeft: \[-1, 0\]/, `${page}: arrows move selection`);
    assert.match(html, /actOnTile\(selected\.x, selected\.y\)/, `${page}: Enter uses tool on selected tile`);
  }
  const micro = readFileSync(new URL('../play/micro.html', import.meta.url), 'utf8');
  assert.equal((micro.match(/data-btn="[a-z]+"[^>]*aria-pressed="false"/g) || []).length, 8, 'micro: all pad buttons start unpressed');
  assert.match(micro, /btn\.setAttribute\("aria-pressed", String\(down\)\)/, 'micro: pad pressed follows held visual');
  assert.match(micro, /setHeldVisual\(btn, true\)/, 'micro: touch press announced');
  assert.match(micro, /setHeldVisual\(btn, false\)/, 'micro: touch release announced');
  assert.match(micro, /if \(btn\) setHeldVisual\(btn, down\)/, 'micro: keyboard press announced');
  assert.match(micro, /id="pause" aria-pressed="false"/, 'micro: pause starts unpressed');
  assert.match(micro, /\$\("pause"\)\.setAttribute\("aria-pressed", String\(paused\)\)/, 'micro: pause pressed follows paused');
  assert.match(micro, /id="sound" aria-pressed="false"/, 'micro: sound starts unpressed');
  assert.match(micro, /audioCtx\.state === "running"/, 'micro: sound pressed follows running audio');
  assert.match(micro, /addEventListener\("statechange", syncSoundButton\)/, 'micro: sound resyncs when browser suspends audio');
  const rhythm = readFileSync(new URL('../play/rhythm.html', import.meta.url), 'utf8');
  assert.match(rhythm, /id="pauseBtn" type="button" aria-pressed="false"/, 'rhythm: pause starts unpressed');
  assert.match(rhythm, /id="muteBtn" type="button" aria-pressed="false"/, 'rhythm: mute starts unpressed');
  assert.match(rhythm, /setPausePressed\(true\)/, 'rhythm: pause pressed when paused');
  assert.match(rhythm, /game\.resume\(songTime\(\)\); setPausePressed\(false\)/, 'rhythm: pause unpressed on resume');
  assert.match(rhythm, /ev\.target\.setAttribute\("aria-pressed", String\(muted\)\)/, 'rhythm: mute pressed follows muted');
  assert.match(rhythm, /b\.setAttribute\("aria-pressed", String\(held\)\)/, 'rhythm: lane pad pressed follows held lane');
  const trackerRhythm = readFileSync(new URL('../play/tracker-rhythm.html', import.meta.url), 'utf8');
  assert.match(trackerRhythm, /id="pause" type="button" aria-pressed="false" disabled/, 'tracker-rhythm: pause starts unpressed');
  assert.match(trackerRhythm, /\$\("pause"\)\.setAttribute\("aria-pressed", String\(paused\)\)/, 'tracker-rhythm: pause pressed follows paused');
  assert.equal((trackerRhythm.match(/setAttribute\("aria-pressed", "false"\)/g) || []).length, 2, 'tracker-rhythm: pause reset on start and stop');
  const towerDefense = readFileSync(new URL('../play/towerdefense.html', import.meta.url), 'utf8');
  assert.match(towerDefense, /<button type="button" data-targeting="\$\{mode\}" class="\$\{tower\.targeting === mode \? "sel" : ""\}" aria-pressed="\$\{tower\.targeting === mode\}">/, 'towerdefense: targeting pressed follows selected mode');
  assert.match(towerDefense, /sim\.setTargeting\(tower\.id, b\.dataset\.targeting\); refreshAll\(true\);/, 'towerdefense: targeting rerenders after change');
});

test('desktop canvas focus ring beats its own outline:none', () => {
  // #screen { outline: none } has ID specificity and silently killed
  // the generic :focus-visible ring, so tabbing onto the desktop
  // canvas showed nothing. The dedicated rule must stay, inset so the
  // full-bleed canvas does not clip it.
  const desktop = readFileSync(new URL('../play/desktop.html', import.meta.url), 'utf8');
  assert.match(desktop, /#screen:focus-visible \{ outline: 3px solid #e75480; outline-offset: -3px; \}/, 'desktop: canvas focus ring');
});

test('sz page has skip link, main landmark and labelled navs', () => {
  // sz.html was the one root page with no focus ring, no main and two
  // unlabelled navs, and a pink theme-color over a dark body.
  const sz = readFileSync(new URL('../sz.html', import.meta.url), 'utf8');
  assert.match(sz, /<a class="skip" href="#main">/, 'sz: skip link');
  assert.match(sz, /<main id="main" tabindex="-1">/, 'sz: main target');
  assert.match(sz, /\.skip:focus\{top:12px\}/, 'sz: skip visible on focus');
  assert.match(sz, /:focus-visible\{outline:3px solid/, 'sz: focus ring');
  assert.match(sz, /<nav aria-label="sz: linki górne">/, 'sz: top nav label');
  assert.match(sz, /<nav aria-label="sz: gierki">/, 'sz: games nav label');
  assert.match(sz, /<meta name="theme-color" content="#0d1117">/, 'sz: theme matches dark body');
});

test('hand-written pages size to the dynamic viewport, not 100vh', () => {
  // 100vh on a phone includes the area under the browser chrome, so a
  // centred page sits low and scrolls a little for nothing. city,
  // compiler17, farm and slow-cloud were the last four on 100vh while
  // the rest of the site already used 100dvh.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /(?<![0-9a-z])100vh/, `${page}: no bare 100vh`);
  }
  for (const page of ['city', 'compiler17', 'farm', 'slow-cloud']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /min-height:\s*100dvh/, `${page}: 100dvh`);
  }
});

test('back-to-home pill is a real phone tap target', () => {
  // The shared "← templeos-paw" pill had 6px vertical padding at 14px
  // font: about 37px tall, under the 44px tap-target floor, on 24
  // hand-written pages. 12px padding puts it over the floor.
  for (const page of [...PAGES, 'slow-cloud']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /padding:6px 14px/, `${page}: no small back pill`);
    if (html.includes('aria-label="powrót"')) {
      assert.match(html, /padding:12px 16px/, `${page}: back pill tap target`);
    }
  }
});

test('garden autobuy checkbox and ml16 seed input are phone-sized', () => {
  // cad15 and racing already size their checkboxes (28px/24px) inside a
  // 44px+ label pill; garden and paw-garden left the autobuy checkbox at
  // the browser default (~13px) with no accent colour, and ml16's seed
  // input was about 37px tall. Same floors as the rest of the site.
  for (const page of ['garden', 'paw-garden']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /label\.check\{[^}]*min-height:48px/, `${page}: check pill height`);
    assert.match(html, /label\.check input\{width:28px;height:28px/, `${page}: checkbox size`);
  }
  const ml16 = readFileSync(new URL('../play/ml16.html', import.meta.url), 'utf8');
  assert.match(ml16, /input \{ font:inherit; min-height:44px;/, 'ml16: seed input height');
});

test('code and command fields do not fight the phone keyboard', () => {
  // pawlang/desktop/index command fields already opt out of autocorrect
  // and autocapitalise; the shared engine shell (input textarea, export
  // filter, JSON args on ~170 pages) and the garden command fields did
  // not, so a phone could capitalise a command or "fix" JSON keys.
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  for (const id of ['inp', 'filter', 'args']) {
    const field = shell.match(new RegExp(`<(?:textarea|input)[^>]*id="${id}"[^>]*>`))?.[0] ?? '';
    assert.match(field, /autocapitalize="none"/, `engine #${id}: no autocapitalise`);
    assert.match(field, /autocorrect="off"/, `engine #${id}: no autocorrect`);
    assert.match(field, /spellcheck="false"/, `engine #${id}: no spellcheck`);
  }
  for (const page of ['garden', 'paw-garden']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    const field = html.match(/<input id="cmd"[^>]*>/)?.[0] ?? '';
    assert.match(field, /autocapitalize="none"/, `${page} #cmd: no autocapitalise`);
    assert.match(field, /enterkeyhint="go"/, `${page} #cmd: go key`);
  }
});

test('seed fields do not fight the phone keyboard either', () => {
  // Seeds are code-like strings ("sata-andagi", "sata-1"): a phone
  // autocapitalising or autocorrecting one silently changes the world
  // it generates. Name fields (pet-name, player-name) keep normal
  // capitalisation on purpose.
  const fields = [
    ['cafe', 'seed'], ['cooking', 'seed'], ['paw-roguelike', 'seed'],
    ['pet', 'pet-seed'], ['roguelike', 'seed-input'],
    ['school', 'school-seed'], ['towerdefense', 'seed-input'],
  ];
  for (const [page, id] of fields) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    const field = html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0] ?? '';
    assert.match(field, /autocapitalize="none"/, `${page} #${id}: no autocapitalise`);
    assert.match(field, /autocorrect="off"/, `${page} #${id}: no autocorrect`);
    assert.match(field, /spellcheck="false"/, `${page} #${id}: no spellcheck`);
    assert.match(field, /enterkeyhint="go"/, `${page} #${id}: go key`);
  }
});

test('remaining number, code and message fields suit the phone keyboard', () => {
  // Last fields from the input audit: cafe order quantity and ml16 seed
  // are numbers, compiler17 is a code editor, net17 sends a message.
  // Name fields (pet-name, player-name) still keep normal capitalisation.
  const cafe = readFileSync(new URL('../play/cafe.html', import.meta.url), 'utf8');
  const qty = cafe.match(/<input[^>]*id="order-qty"[^>]*>/)?.[0] ?? '';
  assert.match(qty, /inputmode="numeric"/, 'cafe #order-qty: numeric keypad');
  assert.match(qty, /autocomplete="off"/, 'cafe #order-qty: no autocomplete');
  const ml16 = readFileSync(new URL('../play/ml16.html', import.meta.url), 'utf8');
  const seed = ml16.match(/<input[^>]*id="seedInput"[^>]*>/)?.[0] ?? '';
  assert.match(seed, /inputmode="numeric"/, 'ml16 #seedInput: numeric keypad');
  assert.match(seed, /enterkeyhint="go"/, 'ml16 #seedInput: go key');
  const compiler = readFileSync(new URL('../play/compiler17.html', import.meta.url), 'utf8');
  const code = compiler.match(/<textarea[^>]*id="code"[^>]*>/)?.[0] ?? '';
  assert.match(code, /autocapitalize="none"/, 'compiler17 #code: no autocapitalise');
  assert.match(code, /autocorrect="off"/, 'compiler17 #code: no autocorrect');
  assert.match(code, /autocomplete="off"/, 'compiler17 #code: no autocomplete');
  const net = readFileSync(new URL('../play/net17.html', import.meta.url), 'utf8');
  const msg = net.match(/<input[^>]*id="msgInput"[^>]*>/)?.[0] ?? '';
  assert.match(msg, /autocomplete="off"/, 'net17 #msgInput: no autocomplete');
  assert.match(msg, /enterkeyhint="send"/, 'net17 #msgInput: send key');
});

test('no hand-written page sets text below 12px', () => {
  // Secondary labels (chess coordinates, black-key names, touch-button
  // hints, bar values, cooldowns) sat at 10-11px, hard to read on a
  // phone; the roguelike xp bar was even 10px tall around its label.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    for (const m of html.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) {
      assert.ok(Number(m[1]) >= 12, `${page}: font-size ${m[1]}px below 12px`);
    }
  }
  const roguelike = readFileSync(new URL('../play/roguelike.html', import.meta.url), 'utf8');
  assert.match(roguelike, /\.bar\.xp\{height:16px\}/, 'roguelike: xp bar fits its label');
});

test('every static button declares its type', () => {
  // A <button> without type defaults to submit: harmless today (only
  // db16 has a form, and its buttons already declare submit/button),
  // but one future <form> around a game panel would reload the page
  // on every tap. 212 buttons on 16 pages now say type="button";
  // the engine shell sets it on its created demo/export buttons too.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    for (const m of html.matchAll(/<button\b[^>]*>/g)) {
      assert.match(m[0], /type="(button|submit)"/, `${page}: ${m[0]}`);
    }
  }
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.equal((shell.match(/btn\.type = "button"/g) ?? []).length, 2, 'shell: created buttons typed');
  // Same for buttons built in code on every play page: the type must be
  // set on the creation line or the very next line, before any append.
  const playDir = new URL('../play/', import.meta.url);
  let created = 0;
  for (const file of readdirSync(playDir).filter((f) => f.endsWith('.html') || f === '_engine.mjs')) {
    const src = readFileSync(new URL(file, playDir), 'utf8');
    for (const m of src.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*document\.createElement\(["']button["']\);([^\n]*\n?[^\n]*)/g)) {
      created += 1;
      assert.match(m[2], new RegExp(`^\\s*${m[1]}\\.type = ["']button["'];|^ ${m[1]}\\.type = ["']button["'];`),
        `${file}: created button ${m[1]} typed`);
    }
  }
  assert.ok(created >= 29, `created buttons scanned: ${created}`);
});

test('form controls use 16px so phones do not auto-zoom on focus', () => {
  // iOS Safari zooms the whole page when a focused input/select/
  // textarea computes below 16px; most hand pages inherited a smaller
  // size (platformer/racing selects even said 14px). One late rule on
  // every hand page with controls pins 16px; the engine shell already
  // sets font:16px on its text inputs and inherits 16px for select.
  let pages = 0;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    if (!/<(input|select|textarea)\b/.test(html)) continue;
    pages += 1;
    assert.match(html, /input,select,textarea\{font-size:16px\}/, `${page}: control font 16px`);
  }
  assert.ok(pages >= 29, `pages with controls scanned: ${pages}`);
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /textarea,input\[type=text\],input\[type=number\]\{[^}]*font:16px/, 'shell: text inputs 16px');
});

test('phones do not inflate text on rotation (text-size-adjust 100%)', () => {
  // Without this, mobile Safari/Chrome auto-inflate text in landscape
  // and the carefully sized HUDs/pills reflow mid-game. 100% (not none)
  // keeps the layout as authored while still honouring user zoom.
  const rule = /html\{-webkit-text-size-adjust:100%;text-size-adjust:100%\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: text-size-adjust`);
  }
  for (const rel of ['../index.html', '../404.html', '../sz.html', '../play/_engine.mjs']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.match(src, rule, `${rel}: text-size-adjust`);
  }
});

test('game pages do not rubber-band or pull-to-refresh mid-play (overscroll none)', () => {
  // Dragging a lane/HUD on a phone used to chain into page bounce and
  // pull-to-refresh, losing the run. Root/404/sz are reading pages and
  // deliberately keep pull-to-refresh, so they are not in this list.
  const rule = /html,body\{overscroll-behavior:none\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: overscroll-behavior`);
  }
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: overscroll-behavior');
});

test('taps do not flash grey on phones (tap-highlight transparent)', () => {
  // Mobile Safari/Chrome paint a grey box over tapped buttons/links;
  // most hand pages already turned it off in their * rule, seven
  // (bakery/compiler17/desktop/pet/school/train/slow-cloud) had not.
  const rule = /-webkit-tap-highlight-color:\s*transparent/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: tap-highlight`);
  }
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: tap-highlight');
});

test('rapid taps on controls do not double-tap-zoom the page (touch-action manipulation)', () => {
  // Fast tapping buttons/links/fields on a phone could trigger
  // double-tap zoom mid-game; manipulation keeps pan+pinch but drops
  // that. Canvas/hold-pad rules use class/id selectors, so their
  // touch-action:none still wins over this element rule.
  const rule = /button,a,input,select,textarea\{touch-action:manipulation\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: touch-action manipulation`);
  }
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: touch-action manipulation');
});

test('native sliders and checkboxes wear the page pink, not browser blue', () => {
  // Every hand page with a checkbox/range already set accent-color
  // except bakery (temperature slider) and racing (auto-gas checkbox),
  // which showed the default blue on a pink page.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    if (/type="(?:checkbox|radio|range)"/.test(html)) {
      assert.match(html, /accent-color:/, `${page}: accent-color for native control`);
    }
  }
});

test('text fields blink a pink caret, not the default black', () => {
  // Seed/name/command fields on 13 hand pages plus the engine shell
  // had no caret-color, so the text cursor stayed default black on
  // pink pages; pawlang/desktop/index already set theirs.
  const textish = /<textarea[\s>]|<input(?![^>]*type="(?:checkbox|radio|range|file|button|submit|hidden|color)")[^>]*>/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    if (textish.test(html)) {
      assert.match(html, /caret-color:/, `${page}: caret-color for text field`);
    }
  }
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /caret-color:#b51e63/, 'shell: caret-color');
});

test('selected text is pink with dark ink, not default blue', () => {
  // No page set ::selection, so highlighted text fell back to the
  // browser blue; the engine shell covers the ~173 engine pages.
  const rule = /::selection\{background:#f7a8c4;color:#3a1225\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: selection colour`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, rule, 'root: selection colour');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: selection colour');
});

test('scrollbars are pink, not default grey', () => {
  // No page set scrollbar-color, so the page scrollbar (and inner
  // log panels, which inherit it) stayed browser grey on pink pages;
  // the engine shell covers the ~173 engine pages.
  const rule = /html\{scrollbar-color:#e75480 #ffe3f0\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: scrollbar colour`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, rule, 'root: scrollbar colour');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: scrollbar colour');
});

test('placeholder hints are readable pink, not faint default grey', () => {
  // Seed/command fields on cafe, cooking, db16, garden and paw-garden
  // plus the engine shell filter/args showed the browser default
  // placeholder (grey, reduced opacity); pawlang already set the
  // readable pink below, so the rest now match it.
  const rule = /::placeholder\s*\{[^}]*color:\s*#8a4a6a;[^}]*opacity:\s*1/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    if (/placeholder=/.test(html)) {
      assert.match(html, rule, `${page}: placeholder colour`);
    }
  }
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /placeholder=/, 'shell: has placeholders');
  assert.match(shell, rule, 'shell: placeholder colour');
});

test('details summary is a 44px tap target, not a bare text line', () => {
  // cafe renders a <summary> for the helper decision log but had no
  // summary rule, so it stayed a ~20px text line on phones; cad15
  // already sets the 44px target below, cafe now matches it.
  const rule = /details summary\{[^}]*cursor:pointer;[^}]*min-height:44px/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    if (/<summary/.test(html)) {
      assert.match(html, rule, `${page}: summary tap target`);
    }
  }
});

test('forced-colors mode keeps focus and controls visible', () => {
  // Windows high contrast strips page backgrounds, so pink buttons
  // and fields lose their fill and the pink focus ring can vanish
  // against the forced background. Highlight/ButtonText are the
  // system colours that mode actually paints with.
  const rule = /@media \(forced-colors:active\)\{:focus-visible\{outline-color:Highlight\}button,input,select,textarea\{border:1px solid ButtonText\}\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: forced-colors`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, rule, 'root: forced-colors');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: forced-colors');
});

test('prefers-contrast more thickens focus and control borders', () => {
  // Forced-colors (above) only covers Windows high contrast; a user
  // who asked the OS for more contrast elsewhere still got the thin
  // pink borders and 3px ring. currentColor keeps each page's ink.
  const rule = /@media \(prefers-contrast:more\)\{:focus-visible\{outline-width:4px\}button,input,select,textarea\{border:2px solid currentColor\}\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: prefers-contrast`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, rule, 'root: prefers-contrast');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: prefers-contrast');
});

test('viewport-fit cover pages keep content out of the notch (safe-area insets)', () => {
  // Every hand page declares viewport-fit=cover, so on a notched phone
  // in landscape the page paints under the notch/home bar; only
  // index/pawlang padded for it (paw-platformer/paw-roguelike just
  // top/bottom). Each page now adds env(safe-area-inset-*) on top of
  // its own body padding, so desktop (insets 0) is unchanged; the
  // engine shell covers the ~173 engine pages.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    for (const side of ['top', 'right', 'bottom', 'left']) {
      assert.match(html, new RegExp(`env\\(safe-area-inset-${side}\\)`), `${page}: safe-area ${side}`);
    }
  }
  for (const rel of ['../index.html', '../play/_engine.mjs']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    for (const side of ['top', 'right', 'bottom', 'left']) {
      assert.match(src, new RegExp(`padding-${side}:env\\(safe-area-inset-${side}\\)`), `${rel}: safe-area ${side}`);
    }
  }
  // Pages whose body padding was not zero keep it inside the calc,
  // so the inset adds to the authored padding instead of replacing it.
  const cad15 = readFileSync(new URL('../play/cad15.html', import.meta.url), 'utf8');
  assert.match(cad15, /padding-bottom:calc\(40px \+ env\(safe-area-inset-bottom\)\)/, 'cad15: keeps 40px bottom');
  const platformer = readFileSync(new URL('../play/platformer.html', import.meta.url), 'utf8');
  assert.match(platformer, /padding-left:calc\(clamp\(8px,2\.5vw,28px\) \+ env\(safe-area-inset-left\)\)/, 'platformer: keeps clamp left');
});

test('form controls never stick out past a phone screen (max-width 100%)', () => {
  // A select sizes to its longest option (city building names with
  // level and cost, tracker "7 torów (Beatmania...)") and a text input
  // to its size attribute, so on a narrow phone the control could push
  // past its card and make the whole page scroll sideways. Only
  // bakery/cad15/farm capped their selects; every page with a control
  // now caps all three, and the engine shell covers the engine pages.
  let pages = 0;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    if (!/<(input|select|textarea)\b/.test(html)) continue;
    pages += 1;
    assert.match(html, /input,select,textarea\{max-width:100%\}/, `${page}: control max-width`);
  }
  assert.ok(pages >= 29, `pages with controls scanned: ${pages}`);
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /input,select,textarea\{max-width:100%\}/, 'shell: control max-width');
});

test('printing drops controls and gradient, keeps the page readable', () => {
  // No page had a print style: printing (or saving as PDF) kept every
  // button, input, skip link and back pill, plus the body gradient
  // when background graphics were on. Print now hides the interactive
  // chrome, forces white/black, and keeps canvas inside the sheet.
  const rule = /@media print\{body\{background:#fff!important;color:#000\}button,input,select,textarea,\.skip,nav\[aria-label="powrót"\],nav\.toc\{display:none!important\}canvas\{max-width:100%;height:auto\}a\{color:#000\}\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: print style`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, rule, 'root: print style');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: print style');
});

test('long unbroken words wrap instead of pushing the page sideways', () => {
  // Only bakery/cad15/cafe/fishing broke long words, and only inside
  // cards/code/toasts: a long URL, file path or error token in a
  // pre-wrap panel or a label on the other pages could overflow a
  // narrow phone and make the whole page scroll sideways.
  // overflow-wrap inherits, so one body rule covers every descendant
  // (break-word, not anywhere, so min-content sizing is unchanged);
  // the engine shell covers the engine pages.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /body\{overflow-wrap:break-word\}/, `${page}: overflow-wrap`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, /body\{overflow-wrap:break-word\}/, 'root: overflow-wrap');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /body\{overflow-wrap:break-word\}/, 'shell: overflow-wrap');
});

test('headings wrap balanced, no lone word on the last line', () => {
  // No hand page balanced its headings: on a narrow phone a long
  // title wrapped greedily and often left one short word alone on
  // the last line. text-wrap:balance evens the lines out (older
  // browsers just ignore it); the engine shell covers engine pages.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /h1,h2,h3\{text-wrap:balance\}/, `${page}: heading balance`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, /h1,h2,h3\{text-wrap:balance\}/, 'root: heading balance');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /h1,h2,h3\{text-wrap:balance\}/, 'shell: heading balance');
});

test('paragraphs wrap pretty and hyphenate Polish on narrow phones', () => {
  // Headings balance, but body text still wrapped greedily: a long
  // Polish word either left a big gap or broke mid-word with no
  // hyphen, and the last line could hold one orphan word.
  // text-wrap:pretty avoids the orphan and hyphens:auto uses the
  // page lang="pl" dictionary for a proper hyphen (older browsers
  // ignore both); the engine shell covers engine pages. Only p/li,
  // so buttons, code and canvas labels stay untouched.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /p,li\{text-wrap:pretty;hyphens:auto\}/, `${page}: paragraph wrap`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, /p,li\{text-wrap:pretty;hyphens:auto\}/, 'root: paragraph wrap');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /p,li\{text-wrap:pretty;hyphens:auto\}/, 'shell: paragraph wrap');
});

test('scrollbar appearing does not shift the page sideways', () => {
  // No page reserved the scrollbar gutter: when a log, toast or
  // result list grew the page past one screen, the classic desktop
  // scrollbar appeared and shoved centred content ~15px left, then
  // back when it shrank. scrollbar-gutter:stable reserves the space
  // up front (overlay-scrollbar phones are unaffected, older
  // browsers ignore it); the engine shell covers engine pages.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /html\{scrollbar-gutter:stable\}/, `${page}: scrollbar gutter`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, /html\{scrollbar-gutter:stable\}/, 'root: scrollbar gutter');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /html\{scrollbar-gutter:stable\}/, 'shell: scrollbar gutter');
});

test('link underlines clear Polish descenders', () => {
  // No page offset its link underlines: the default underline sits
  // right through the tails of Polish ą/ę and g/j/p/y, so a link
  // like "wróć do ogrodu" read as struck through on a small phone.
  // A small em offset drops the line below the descenders and a
  // matching thickness keeps it visible at that distance (older
  // browsers ignore both); the engine shell covers engine pages.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /a\{text-underline-offset:\.18em;text-decoration-thickness:\.08em\}/, `${page}: underline offset`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, /a\{text-underline-offset:\.18em;text-decoration-thickness:\.08em\}/, 'root: underline offset');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /a\{text-underline-offset:\.18em;text-decoration-thickness:\.08em\}/, 'shell: underline offset');
});

test('tab-indented code stays narrow on a phone', () => {
  // No page set tab-size: pasted PawLang / code with tab indentation
  // rendered at the browser default of 8 columns, so one indent level
  // ate a quarter of a narrow phone screen and lines wrapped into
  // mush. tab-size:2 keeps nesting readable (older browsers ignore
  // it); the engine shell covers engine pages.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /textarea,pre,code\{tab-size:2\}/, `${page}: tab-size`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, /textarea,pre,code\{tab-size:2\}/, 'root: tab-size');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /textarea,pre,code\{tab-size:2\}/, 'shell: tab-size');
});

test('native controls are pink, not default browser blue', () => {
  // Only a few pages set accent-color, so checkboxes/ranges/progress
  // elsewhere rendered in the browser's default blue, clashing with
  // the pink pages and hard to spot as "on" at a glance on a phone.
  // :where() keeps specificity at zero, so pages with their own
  // accent-color (bakery, cad15, daw15...) keep theirs.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /:where\(input\[type=checkbox\],input\[type=radio\],input\[type=range\],progress\)\{accent-color:#d6336c\}/, `${page}: accent-color`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, /accent-color:#d6336c/, 'root: accent-color');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /accent-color:#d6336c/, 'shell: accent-color');
});

test('phone keyboard resizes the page instead of covering the field', () => {
  // Only the three terminal pages (desktop/index/pawlang) declared
  // interactive-widget=resizes-content, so on the other hand pages
  // with a seed/name/command field the on-screen keyboard overlaid
  // the layout viewport and could cover the field being typed in,
  // with 100dvh staying full height underneath it. Pages without a
  // text field do not need it (no keyboard ever opens there).
  const textish = /<textarea[\s>]|<input(?![^>]*type="(?:checkbox|radio|range|file|button|submit|hidden|color)")[^>]*>/;
  let pages = 0;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    if (!textish.test(html)) continue;
    pages += 1;
    assert.match(html, /name="viewport" content="[^"]*interactive-widget=resizes-content"/, `${page}: interactive-widget`);
  }
  assert.ok(pages >= 16, `pages with text fields scanned: ${pages}`);
});

test('list markers are pink, not default black', () => {
  // No page styled ::marker, so bullets/numbers on the hand pages
  // with lists (bakery, racing, roguelike, towerdefense, train...)
  // rendered in plain browser black against the pink pages, and
  // any list a future page adds would too. One pink rule matches
  // the accent-color/caret/selection pink already on every page;
  // older browsers ignore ::marker and keep their default.
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, /::marker\{color:#d6336c\}/, `${page}: list marker`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, /::marker\{color:#d6336c\}/, 'root: list marker');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /::marker\{color:#d6336c\}/, 'shell: list marker');
});

test('buttons answer a mouse hover, touch stays still', () => {
  // 317 buttons across the hand pages, but only compiler17,
  // platformer and racing styled :hover, so on a desktop the
  // rest gave no sign they were clickable until pressed. A
  // gentle lift with a pink shadow, only where hover is real
  // and the pointer is fine, so a tap on a phone never leaves
  // a stuck hover; :where() lets each page's own button style
  // (and the :active press) win, disabled buttons stay put.
  const rule = /@media\(hover:hover\) and \(pointer:fine\)\{:where\(button:not\(:disabled\)\):hover\{transform:translateY\(-1px\);box-shadow:0 2px 0 rgba\(214,51,108,\.35\)\}\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: button hover`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, rule, 'root: button hover');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: button hover');
});

test('clickable things show a pointer, disabled buttons do not', () => {
  // Eight hand pages (compiler17, desktop, play index, paw-chess,
  // paw-platformer, paw-roguelike, pawlang and root) had no
  // cursor:pointer anywhere, so their buttons kept the plain
  // arrow on a desktop while the other pages showed a hand.
  // Summary, select and label[for] are clickable too and mostly
  // had no pointer either; disabled buttons say not-allowed.
  // :where() keeps each page's own cursor rules winning.
  const rule = /:where\(button:not\(:disabled\),summary,select,label\[for\]\)\{cursor:pointer\}:where\(button:disabled\)\{cursor:not-allowed\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: pointer cursor`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, rule, 'root: pointer cursor');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: pointer cursor');
});

test('rapid taps never select button text or pop the iOS callout', () => {
  // Tap-highlight and touch-action were already tamed, but a fast
  // double-tap or a held finger on a game button could still
  // select its label text (blue highlight mid-play) or, on iOS,
  // pop the long-press callout over the game. Buttons and
  // summary are controls, not prose, so their text stays
  // unselectable; inputs and page text are untouched, and
  // :where() lets a page opt a control back in if it wants.
  const rule = /:where\(button,summary\)\{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: no select on controls`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, rule, 'root: no select on controls');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: no select on controls');
});

test('typing caret is pink, page colours still win', () => {
  // Six hand pages with inputs (bakery, cad15, city, daw15,
  // racing, tracker-rhythm) had no caret-color at all, so the
  // typing caret stayed default black while sister pages blink
  // pink #e75480. One soft :where() rule everywhere fills the
  // gap; pages with their own caret (desktop and play index
  // yellow, pawlang and the shell deep pink) keep theirs,
  // because any real selector beats :where().
  const rule = /:where\(input,textarea\)\{caret-color:#e75480\}/;
  for (const page of [...PAGES, 'slow-cloud', 'tracker-rhythm']) {
    const html = readFileSync(new URL(`../play/${page}.html`, import.meta.url), 'utf8');
    assert.match(html, rule, `${page}: pink caret`);
  }
  const root = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(root, rule, 'root: pink caret');
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, rule, 'shell: pink caret');
});

test('engine pages resize under the phone keyboard too', () => {
  // The hand-page sweep above only saw text fields written in the
  // page HTML, so the 173 engine pages were missed: their filter
  // and args fields come from the _engine.mjs shell, but the
  // viewport meta lives in each page file. Without
  // interactive-widget=resizes-content the phone keyboard overlaid
  // those pages and could cover the field being typed in.
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  assert.match(shell, /id="filter"[^>]*>/, 'shell: filter field exists');
  assert.match(shell, /id="args"[^>]*>/, 'shell: args field exists');
  const play = readdirSync(new URL('../play/', import.meta.url)).filter((f) => f.endsWith('.html'));
  let engine = 0;
  for (const file of play) {
    const html = readFileSync(new URL(`../play/${file}`, import.meta.url), 'utf8');
    if (!html.includes('_engine')) continue;
    engine += 1;
    assert.match(html, /name="viewport" content="[^"]*interactive-widget=resizes-content"/, `${file}: interactive-widget`);
  }
  assert.ok(engine >= 173, `engine pages scanned: ${engine}`);
});


test('desktop: polski skip-link i powrot maja lang=pl na angielskiej stronie', () => {
  // desktop.html is the one lang="en" page, but its skip link and
  // back nav are Polish; without lang="pl" a screen reader reads
  // them with English pronunciation.
  const html = readFileSync(new URL('../play/desktop.html', import.meta.url), 'utf8');
  assert.match(html, /<html lang="en">/, 'desktop: page lang en');
  assert.match(html, /<a class="skip" lang="pl" href="#main">przejdź do treści<\/a>/, 'desktop: skip lang pl');
  assert.match(html, /<nav lang="pl" aria-label="powrót"/, 'desktop: back nav lang pl');
});

test('roguelike inventory buttons name their item (aria-label)', () => {
  const roguelike = readFileSync(new URL('../play/roguelike.html', import.meta.url), 'utf8');
  assert.match(roguelike, /if \(!b\.disabled\) b\.setAttribute\("aria-label", `\$\{b\.textContent\}: \$\{describeItem\(item\)\}`\)/);
});

test('compiler17 example buttons say they load and run (aria-label)', () => {
  const compiler17 = readFileSync(new URL('../play/compiler17.html', import.meta.url), 'utf8');
  assert.match(compiler17, /button\.setAttribute\("aria-label", `przykład: \$\{name\}, wczytaj i uruchom`\)/);
});

test('db16 example and key buttons say what a tap runs (aria-label)', () => {
  const db16 = readFileSync(new URL('../play/db16.html', import.meta.url), 'utf8');
  assert.match(db16, /b\.setAttribute\('aria-label', `przykład: \$\{label\} \(\${sub\}\), uruchom komendy: \$\{cmds\.join\('; '\)\}`\)/);
  assert.match(db16, /b\.setAttribute\('aria-label', `klucz \$\{key\}, typ \$\{entry\.type\}` \+/);
});

test('all home and play pages keep core keyboard and name semantics', () => {
  const play = readdirSync(new URL('../play/', import.meta.url)).filter((f) => f.endsWith('.html'));
  const pages = ['../index.html', ...play.map((f) => `../play/${f}`)];
  const shell = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');
  const bakerySource = readFileSync(new URL('../play/bakery.html', import.meta.url), 'utf8');
  for (const rel of pages) {
    const html = readFileSync(new URL(rel, import.meta.url), 'utf8');
    const focusSource = html.includes('_engine') ? shell : html;
    assert.match(focusSource, /:focus-visible\s*\{[^}]*outline\s*:/, `${rel}: visible keyboard focus`);

    for (const m of html.matchAll(/<(img|svg)(?=[\s/>])([^>]*)>/gi)) {
      const [, tag, attrs] = m;
      assert.ok(/\baria-hidden\s*=\s*(["'])true\1/i.test(attrs)
        || (tag.toLowerCase() === 'img' && /\balt\s*=\s*(["'])[^"']*\1/i.test(attrs))
        || (tag.toLowerCase() === 'svg' && /\brole\s*=\s*(["'])img\1/i.test(attrs) && /\baria-label\s*=\s*(["'])[^"']+\3/i.test(attrs)),
      `${rel}: image/SVG needs alt, aria-hidden, or an SVG accessible name`);
    }

    for (const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
      const [, attrs, content] = m;
      const text = content.replace(/<[^>]*>/g, ' ').replace(/&(?:#\d+|#x[\da-f]+|[a-z]+);/gi, ' ').trim();
      const generatedBakeryButton = rel === '../play/bakery.html' && /^\s*type="button"\s*$/.test(attrs) && !text
        && /const ariaLabel = `\$\{caption\}: \$\{label\}`;[\s\S]*?setAttribute\("aria-label", ariaLabel\)/.test(bakerySource);
      assert.ok(/\baria-label\s*=\s*(["'])[^"']+\1/i.test(attrs) || text || generatedBakeryButton,
        `${rel}: button needs an accessible name`);
    }

    for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const [, attrs, content] = m;
      const text = content.replace(/<[^>]*>/g, ' ').replace(/&(?:#\d+|#x[\da-f]+|[a-z]+);/gi, ' ').trim();
      assert.ok(/\baria-label\s*=\s*(["'])[^"']+\1/i.test(attrs) || text, `${rel}: link needs descriptive text`);
    }

    const headings = [...html.matchAll(/<h([1-6])\b/gi)].map((m) => Number(m[1]));
    for (let i = 1; i < headings.length; i++) {
      assert.ok(headings[i] <= headings[i - 1] + 1, `${rel}: heading level skips from h${headings[i - 1]} to h${headings[i]}`);
    }
  }

  // bakery builds an initially empty button, then fills both its visible
  // text and contextual aria-label from the customer description.
  assert.match(bakerySource, /const ariaLabel = `\$\{caption\}: \$\{label\}`;[\s\S]*?setAttribute\("aria-label", ariaLabel\)/,
    'bakery: generated customer buttons receive contextual accessible names');
});
