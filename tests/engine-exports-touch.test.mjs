import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const engine = readFileSync(new URL('../play/_engine.mjs', import.meta.url), 'utf8');

test('export buttons are at least 44px tall for phone touch', () => {
  assert.match(engine, /\.exports button\{[^}]*min-height:44px/);
  assert.doesNotMatch(engine, /\.exports button\{[^}]*min-height:36px/);
});

test('export buttons say that a click runs them right away', () => {
  assert.match(engine, /eksport \$\{name\}, klasa, utwórz przez new z argumentami JSON/);
  assert.match(engine, /eksport \$\{name\}, funkcja, wywołaj z argumentami JSON/);
  assert.match(engine, /eksport \$\{name\}, wartość typu \$\{typeof v\}, pokaż wartość/);
});

test('back link is at least 44px tall for phone touch', () => {
  assert.match(engine, /a\.back\{[^}]*display:inline-flex[^}]*min-height:44px/);
});

test('engine tables name their columns for screen readers and eyes', () => {
  assert.match(engine, /<caption>tabela silnika: \$\{rows\.length\} wierszy, kolumny:/);
  assert.match(engine, /<thead><tr>\$\{keys\.map\(\(k\) => `<th scope="col">/);
  assert.match(engine, /<\/thead><tbody>/);
});

test('engine bars announce label, value and share of the largest', () => {
  assert.match(engine, /class="bar" role="img" aria-label="pasek: \$\{escHtml\(label\)\} = \$\{escHtml\(val\)\}, \$\{pct\.toFixed\(0\)\}% największej wartości"/);
});

test('export filter announces how many exports are shown', () => {
  assert.match(engine, /id="filter-count" aria-live="polite"/);
  assert.match(engine, /pokazano \$\{shown\} z \$\{names\.length\} eksportów/);
  assert.match(engine, /brak eksportów dla/);
});

test('engine header and input text cannot break the page markup', () => {
  assert.match(engine, /<h1>\$\{escHtml\(emoji\)\} \$\{escHtml\(title\)\}<\/h1>/);
  assert.match(engine, /<div class="tag">\$\{escHtml\(desc\)\}/);
  assert.match(engine, /<code>\$\{escHtml\(source\)\}<\/code>/);
  assert.match(engine, /<label for="inp">\$\{escHtml\(input\.label\)\}<\/label>/);
  assert.match(engine, /spellcheck="false">\$\{escHtml\(input\.value \?\? ""\)\}<\/textarea>/);
  assert.match(engine, /aria-label="rysunek silnika \$\{escHtml\(title\)\}"/);
});

test('export filter and args keep visible labels, not only placeholders', () => {
  assert.match(engine, /<label for="filter">szukaj eksportu<\/label>/);
  assert.match(engine, /<label for="args">argumenty JSON<\/label>/);
});

test('args field is described by the visible JSON hint', () => {
  assert.match(engine, /<p class="small" id="args-hint">kliknij funkcję\/klasę, podaj argumenty jako JSON/);
  assert.match(engine, /id="args"[^>]*aria-describedby="args-hint"/);
});

test('scrollable exports list is keyboard-focusable and named', () => {
  assert.match(engine, /<div class="exports" id="exports" tabindex="0" role="region" aria-label="lista eksportów silnika, przewijana"><\/div>/);
});

test('empty exports list (filter without hits) is not a keyboard stop', () => {
  assert.match(engine, /\.exports:empty\{display:none\}/);
  assert.match(engine, /if \(shown\) expBox\.setAttribute\("tabindex", "0"\); else expBox\.removeAttribute\("tabindex"\);/);
});

test('bad JSON args explain the expected list instead of a raw parse error', () => {
  assert.match(engine, /argumenty JSON nie chcą się przeczytać/);
  assert.match(engine, /przykład: \[1,2\] albo \["tekst"\]/);
  assert.match(engine, /if \(!Array\.isArray\(args\)\)/);
  assert.match(engine, /argumenty mają być listą JSON/);
});

test('scrollable result log is keyboard-focusable and named', () => {
  assert.match(engine, /<div id="out" tabindex="0" role="log" aria-label="wynik silnika, przewijany" aria-live="polite">/);
});

test('scrollable extra result (table or chart) is keyboard-focusable and named', () => {
  assert.match(engine, /<div id="extra" role="region" aria-label="dodatkowy wynik silnika: tabela albo wykres, przewijany"><\/div>/);
  assert.match(engine, /#extra\{overflow:auto;max-height:60dvh\}/);
});

test('empty extra result is neither shown nor a keyboard stop', () => {
  assert.match(engine, /#extra:empty\{display:none\}/);
  assert.match(engine, /extra\.innerHTML = ""; extra\.removeAttribute\("tabindex"\);/);
  assert.match(engine, /if \(!rows\?\.\length\) \{ ui\.log\("brak wierszy"\); return; \}\n      extra\.setAttribute\("tabindex", "0"\);/);
  assert.match(engine, /bars: \(items\) => \{\n      if \(!items\?\.\length\) \{ ui\.log\("brak słupków"\); return; \}\n      document\.getElementById\("extra"\)\.setAttribute\("tabindex", "0"\);/);
});

test('engine canvas carries fallback text when canvas is unavailable', () => {
  assert.match(engine, /<canvas id="cv"[^>]*>rysunek silnika \$\{escHtml\(title\)\}: twoja przeglądarka nie pokazuje canvas, ale wynik tekstowy powyżej dalej działa/);
});

test('demo buttons form a named group for screen readers', () => {
  assert.match(engine, /<div class="controls" id="demos" role="group" aria-label="dema silnika \$\{escHtml\(title\)\}"><\/div>/);
});

test('running demo announces busy state instead of leaving result empty', () => {
  assert.match(engine, /const running = `▶ \$\{demo\.label\} — liczę powoli… ☁️`;/);
  assert.match(engine, /out\.textContent = running; out\.setAttribute\("aria-busy", "true"\);/);
  assert.match(engine, /out\.removeAttribute\("aria-busy"\);/);
  assert.match(engine, /if \(out\.textContent === running\) out\.textContent = `▶ \$\{demo\.label\} — gotowe powoli ☁️`;/);
});

test('empty beep explains itself instead of throwing on a zero-length buffer', () => {
  assert.match(engine, /beep: async \(samples, sampleRate = 44100\) => \{\n      if \(!samples\?\.\length\) \{ ui\.log\("brak próbek dźwięku"\); return; \}/);
});

test('beep with bad sample rate explains itself instead of throwing in createBuffer', () => {
  assert.match(engine, /if \(!Number\.isFinite\(sampleRate\) \|\| sampleRate <= 0\) \{ ui\.log\("brak poprawnej częstotliwości próbkowania dźwięku"\); return; \}/);
});

test('beep turns non-finite samples into silence instead of NaN in the audio buffer', () => {
  assert.match(engine, /Float32Array\.from\(samples, \(s\) => Number\.isFinite\(s\) \? Math\.max\(-1, Math\.min\(1, s\)\) : 0\)/);
});

test('running export announces busy state instead of leaving result empty', () => {
  assert.match(engine, /const running = `▶ \$\{name\} — liczę powoli… ☁️`;/);
  assert.match(engine, /if \(out\.textContent === running\) out\.textContent = `▶ \$\{name\} — gotowe powoli ☁️`;/);
  assert.match(engine, /btn\.disabled = true; ui\.clear\(\);\n        \/\/ jak przy demie/);
});

test('bars turn non-finite values into empty bars instead of NaN widths', () => {
  assert.match(engine, /const mag = \(v\) => Number\.isFinite\(v\) \? Math\.abs\(v\) : 0;/);
  assert.match(engine, /const max = Math\.max\(\.\.\.items\.map\(\(i\) => mag\(i\?\.value\)\), 1e-9\);/);
  assert.match(engine, /470 \* mag\(it\?\.value\) \/ max/);
});

test('fmt shows NaN/Infinity as themselves instead of JSON null', () => {
  assert.match(engine, /if \(typeof v === "number" && !Number\.isFinite\(v\)\) return String\(v\);/);
  assert.match(engine, /if \(typeof val === "number" && !Number\.isFinite\(val\)\) return String\(val\);/);
});

test('table keeps columns from every row and formats object/null cells', () => {
  assert.match(engine, /const keys = \[\.\.\.new Set\(rows\.flatMap\(\(r\) => Object\.keys\(r \?\? \{\}\)\)\)\];/);
  assert.match(engine, /const cell = \(v\) => v === undefined \? "" : v === null \? "null" : typeof v === "object" \? fmt\(v\)\.replace\(/);
  assert.match(engine, /escHtml\(cell\(r\?\.\[k\]\)\)/);
  assert.doesNotMatch(engine, /escHtml\(r\[k\]\)/);
});

test('fmt shows nested Map/Set/RegExp/Error instead of empty JSON objects', () => {
  assert.match(engine, /const wrap = \{ \[`Map\(\$\{val\.size\}\)`\]: first20\(\[\.\.\.val\.entries\(\)\], val\.size\) \}; stack\.push\(wrap\); return wrap;/);
  assert.match(engine, /const wrap = \{ \[`Set\(\$\{val\.size\}\)`\]: first20\(\[\.\.\.val\], val\.size\) \}; stack\.push\(wrap\); return wrap;/);
  assert.match(engine, /if \(val instanceof RegExp\) return clipText\(String\(val\)\);/);
  // cycle guard runs before Map/Set so a self-referencing map cannot loop JSON
  assert.ok(engine.indexOf('if (stack.includes(val)) return "[cykl]"; stack.push(val);') < engine.indexOf('if (val instanceof Map)'));
});

test('bars format object labels/values and survive empty entries', () => {
  assert.match(engine, /const text = \(v\) => v === undefined \? "undefined" : v === null \? "null" : typeof v === "object" \|\| typeof v === "function" \? fmt\(v\)\.replace\(/);
  assert.match(engine, /const label = text\(i\?\.label\), val = valText\(i\?\.value\);/);
  assert.match(engine, /ctx\.fillText\(text\(it\?\.label\)\.slice\(0, 28\), 24, y - 6\);/);
  assert.doesNotMatch(engine, /escHtml\(i\?\.label\)/);
});

test('fmt shows Date/typed arrays/DataView/ArrayBuffer/Promise instead of null or {}', () => {
  assert.match(engine, /if \(v instanceof Date\) return Number\.isNaN\(v\.getTime\(\)\) \? "Date\(invalid\)"/);
  assert.match(engine, /if \(\(ArrayBuffer\.isView\(v\) && !\(v instanceof DataView\)\) \|\| isTypedArray\(v\)\) return fmtView\(v\);/);
  assert.match(engine, /if \(\(ArrayBuffer\.isView\(val\) && !\(val instanceof DataView\)\) \|\| isTypedArray\(val\)\) return fmtView\(val\);/);
  assert.match(engine, /const orig = this\?\.\[k\];/);
  assert.match(engine, /if \(orig instanceof Date\) return Number\.isNaN\(orig\.getTime\(\)\) \? "Date\(invalid\)"/);
  assert.match(engine, /if \(val instanceof DataView\) return `DataView\(\$\{val\.byteLength\} B\)`;/);
  assert.match(engine, /if \(val instanceof ArrayBuffer\) return `ArrayBuffer\(\$\{val\.byteLength\} B\)`;/);
  assert.match(engine, /if \(val instanceof Promise\) return "\[Promise\]";/);
  // WeakMap/WeakSet/WeakRef are opaque, not empty {} objects
  assert.match(engine, /if \(v instanceof WeakMap\) return "\[WeakMap\]";/);
  assert.match(engine, /if \(v instanceof WeakSet\) return "\[WeakSet\]";/);
  assert.match(engine, /if \(v instanceof WeakRef\) return v\.deref\(\) === undefined \? "\[WeakRef \(pusty\)\]" : "\[WeakRef\]";/);
  assert.match(engine, /if \(val instanceof WeakMap\) return "\[WeakMap\]";/);
  assert.match(engine, /if \(val instanceof WeakSet\) return "\[WeakSet\]";/);
  assert.match(engine, /if \(val instanceof WeakRef\) return val\.deref\(\) === undefined \? "\[WeakRef \(pusty\)\]" : "\[WeakRef\]";/);
});

test('fmt marks very deep nesting instead of blowing the stack', () => {
  assert.match(engine, /if \(val && typeof val === "object" && stack\.length >= 30\) return "\[głębiej …\]";/);
});

test('fmt throwing getter shows a marker, siblings survive', () => {
  assert.match(engine, /const hasGetter = \(v\) => \{ try \{ return Object\.values\(Object\.getOwnPropertyDescriptors\(v\)\)\.some\(\(d\) => d\.get\); \} catch \{ return false; \} \};/);
  assert.match(engine, /try \{ cut\.push\(resolveToJSON\(val\[i\], String\(i\)\)\); \} catch \{ cut\.push\("\[getter rzuca\]"\)/);
  assert.match(engine, /try \{ return \[ck, resolveToJSON\(val\[k\], k\)\]; \} catch \{ return \[ck, "\[getter rzuca\]"/);
});

test('fmt throwing toJSON shows a marker, siblings survive, good toJSON still works', () => {
  assert.match(engine, /const hasToJSON = \(v\) => \{ try \{ if \(v instanceof Date\) \{ try \{ v\.getTime\(\); return false; \} catch \{ return true; \} \}/);
  assert.match(engine, /try \{ return tj\.call\(v, k\); \} catch \{ return "\[toJSON rzuca\]"; \}/);
  assert.match(engine, /if \(hasToJSON\(v\)\) \{ let r; try \{ r = v\.toJSON\(""\)/);
});

test('fmt throwing proxy (ownKeys/revoked) shows a marker, siblings survive', () => {
  assert.match(engine, /try \{ if \(!ArrayBuffer\.isView\(v\) && !\(v instanceof String\) && \(!Array\.isArray\(v\) \|\| v\.length <= 1000\)\) Object\.keys\(v\); \}\s+catch \{ return "\[obiekt rzuca\]"; \}/);
  assert.match(engine, /let keys; try \{ keys = Object\.keys\(val\); \} catch \{ return "\[obiekt rzuca\]"; \}/);
  assert.match(engine, /if \(typeof v === "function"\) \{ try \{ return `\[function /);
  assert.match(engine, /if \(typeof val === "function"\) \{ try \{ return `\[fn /);
});

test('fmt throwing proxy get trap shows a field marker, siblings survive', () => {
  // the childToJSON probe already reads every field, so a throwing read
  // (get trap, no getter in the descriptor) forces the safe parent copy
  assert.match(engine, /const childToJSON = \(val, keys\) => keys\.some\(\(k\) => \{ try \{ return hasToJSON\(val\[k\]\); \} catch \{ return true; \} \}\);/);
  // nested array length read through a get trap gets the root marker too
  assert.match(engine, /if \(Array\.isArray\(val\)\) \{ try \{ arrLen = val\.length; \} catch \{ return "\[obiekt rzuca\]"; \} \}/);
});

test('fmt proxy on a builtin (Map/Set/Date/...) shows a marker, siblings survive', () => {
  // proxy passes instanceof but has no internal slots: size/getTime/
  // byteLength/deref/valueOf throw — root and nested get the marker
  assert.match(engine, /try \{\n  if \(v instanceof Date\)/);
  assert.match(engine, /\} catch \{ return "\[obiekt rzuca\]"; \}\n  \/\/ korzen nie ma rodzica/);
  assert.match(engine, /let has; try \{ has = i in val; \} catch \{ cut\.push\("\[getter rzuca\]"\); continue; \}/);
  assert.match(engine, /\} catch \{ try \{ return String\(v\); \} catch \{ return "\[obiekt rzuca\]"; \} \}/);
});

test('fmt proxy on a typed array shows a marker, not an index object', () => {
  // proxy fails ArrayBuffer.isView, so JSON showed {"0":1,...}; the
  // TypedArray base instanceof catches it and fmtView throws to marker
  assert.match(engine, /const isTypedArray = \(v\) => v instanceof Object\.getPrototypeOf\(Uint8Array\);/);
  assert.match(engine, /if \(\(ArrayBuffer\.isView\(v\) && !\(v instanceof DataView\)\) \|\| isTypedArray\(v\)\) return fmtView\(v\);/);
  assert.match(engine, /if \(\(ArrayBuffer\.isView\(val\) && !\(val instanceof DataView\)\) \|\| isTypedArray\(val\)\) return fmtView\(val\);/);
});

test('fmt revoked proxy nested shows the root marker, not toJSON marker', () => {
  // a revoked proxy throws on every read, not just toJSON, so nested it
  // gets "[obiekt rzuca]" like the root; a throwing toJSON getter alone
  // (keys readable) keeps "[toJSON rzuca]"
  assert.match(engine, /let tj;\n  try \{ tj = v\.toJSON; \} catch \{\n    try \{ if \(!ArrayBuffer\.isView\(v\) && !\(v instanceof String\) && \(!Array\.isArray\(v\) \|\| v\.length <= 1000\)\) Object\.keys\(v\); \}\n    catch \{ return "\[obiekt rzuca\]"; \}\n    return "\[toJSON rzuca\]";\n  \}/);
});

test('fmt shows SharedArrayBuffer instead of {}, guarded for non-isolated pages', () => {
  // SharedArrayBuffer is not an ArrayBuffer, so JSON showed {}; the
  // constructor itself is absent without cross-origin isolation, so the
  // typeof guard must stay or every fmt would throw ReferenceError
  assert.match(engine, /if \(typeof SharedArrayBuffer !== "undefined" && v instanceof SharedArrayBuffer\) return `SharedArrayBuffer\(\$\{v\.byteLength\} B\)`;/);
  assert.match(engine, /if \(typeof SharedArrayBuffer !== "undefined" && val instanceof SharedArrayBuffer\) return `SharedArrayBuffer\(\$\{val\.byteLength\} B\)`;/);
});

test('fmt shows URLSearchParams instead of {}', () => {
  // no toJSON and no own keys, so JSON showed {} at root and nested;
  // a proxy passes instanceof but String() brand-checks and throws
  // into the surrounding marker catch, siblings survive
  assert.match(engine, /if \(v instanceof URLSearchParams\) return `URLSearchParams\(\$\{clipText\(String\(v\)\)\}\)`;/);
  assert.match(engine, /if \(val instanceof URLSearchParams\) return `URLSearchParams\(\$\{clipText\(String\(val\)\)\}\)`;/);
});

test('fmt shows AggregateError error list, not just name and message', () => {
  // name/message alone drops the errors that are the point of the result;
  // the list is shallow (no fmt recursion), nested aggregates are depth
  // capped and a self-reference shows the cycle marker
  assert.match(engine, /const fmtError = \(v, depth = 0, path = new Set\(\)\) => \{/);
  assert.match(engine, /if \(typeof AggregateError !== "undefined" && v instanceof AggregateError && Array\.isArray\(v\.errors\)\) \{/);
  assert.match(engine, /if \(e === v\) return "\[cykl\]";/);
  assert.match(engine, /if \(val instanceof Error\) return fmtError\(val\);/);
});

test('fmt shows Error.cause chain, not just name and message', () => {
  // cause is non-enumerable, so name/message alone drops why it failed;
  // the ancestor path catches cause cycles (self, mutual, back to an
  // AggregateError parent) while a shared error in two branches is not
  // a cycle, and a throwing cause getter keeps the base line
  assert.match(engine, /if \(path\.has\(v\)\) return "\[cykl\]";/);
  assert.match(engine, /if \("cause" in v\) out \+= ` \[przyczyna: \$\{side\(v\.cause\)\}\]`;/);
  assert.match(engine, /if \(c instanceof Error\) return depth >= 5 \? "…" : fmtError\(c, depth \+ 1, path\);/);
  assert.match(engine, /\} catch \{ out \+= " \[przyczyna: \[obiekt rzuca\]\]"; \}/);
  assert.match(engine, /\} finally \{ path\.delete\(v\); \}/);
});

test('fmt shows generator/iterator label instead of {}, without consuming it', () => {
  // generators/iterators have no keys, so JSON showed {}; showing must
  // not call next (that would consume the result), and a bare next field
  // is not enough — a game-state object may have one without being an
  // iterator. A throwing next/tag getter falls back to plain JSON so
  // the object's other fields survive
  assert.match(engine, /const fmtIterator = \(v\) => \{/);
  assert.ok(engine.includes('if (typeof tag === "string" && /(^| )(AsyncGenerator|Generator|Iterator Helper|Iterator)$/.test(tag)) return `[${clipText(tag)}]`;'));
  assert.match(engine, /if \(typeof v\[Symbol\.asyncIterator\] === "function"\) return "\[AsyncIterator\]";/);
  assert.match(engine, /if \(typeof v\[Symbol\.iterator\] === "function"\) return "\[Iterator\]";/);
  assert.match(engine, /\} catch \{ return null; \}/);
  assert.match(engine, /const it = fmtIterator\(v\); if \(it\) return it;/);
  assert.match(engine, /const it = fmtIterator\(val\); if \(it\) return it;/);
  assert.doesNotMatch(engine, /fmtIterator[\s\S]{0,600}v\.next\(\)/);
});

test('fmt shows Intl label with locale and URL label instead of {} / bare href', () => {
  // Intl objects have no keys, so JSON showed {}; a forged toStringTag
  // must not be enough or a plain object would lose its fields, hence
  // instanceof a real Intl constructor. URL loses its type through
  // toJSON (bare href), at root, nested (safe copy) and in a Map alike
  assert.match(engine, /const fmtIntl = \(v\) => \{/);
  assert.match(engine, /const ctor = INTL_CTORS\.find\(\(c\) => v instanceof c\);/);
  assert.match(engine, /return `Intl\.\$\{ctor\.name\}\(\$\{clipText\(String\(locale\)\)\}\)`;/);
  assert.match(engine, /const intl = fmtIntl\(v\); if \(intl\) return intl;/);
  assert.match(engine, /const intl = fmtIntl\(val\); if \(intl\) return intl;/);
  assert.match(engine, /if \(v instanceof URL\) return `URL\(\$\{clipText\(v\.href\)\}\)`;/);
  assert.match(engine, /if \(orig instanceof URL\) return `URL\(\$\{clipText\(orig\.href\)\}\)`;/);
  assert.match(engine, /if \(v instanceof URL\) return `URL\(\$\{clipText\(v\.href\)\}\)`; \} catch \{ return "\[obiekt rzuca\]"; \}/);
});

test('fmt shows Headers/FormData/Blob/File label instead of {}', () => {
  // these have no keys, so JSON showed {}; Blob/File show size and type
  // (File also name), Headers names only (values may be a secret, e.g.
  // Authorization), FormData keys with text values or a file label.
  // Lists stop at 20 with a marker instead of counting the whole thing
  assert.match(engine, /const fmtWeb = \(v\) => \{/);
  assert.match(engine, /if \(typeof Blob !== "undefined" && v instanceof Blob\) return fmtBlob\(v\);/);
  assert.match(engine, /for \(const k of v\.keys\(\)\) \{ if \(names\.length >= 20\) \{ names\.push\("…"\); break; \} names\.push\(clipText\(k\)\); \}/);
  assert.match(engine, /for \(const \[k, val\] of v\.entries\(\)\) \{/);
  assert.match(engine, /const web = fmtWeb\(v\); if \(web\) return web;/);
  assert.match(engine, /const web = fmtWeb\(val\); if \(web\) return web;/);
  assert.doesNotMatch(engine, /fmtWeb[\s\S]{0,900}v\.get\(/);
});

test('fmt shows Request/Response/AbortSignal label instead of {}', () => {
  // no keys either: Request method+url without headers, Response status
  // without reading body, AbortSignal state without calling anything
  assert.match(engine, /if \(typeof Request !== "undefined" && v instanceof Request\)/);
  assert.match(engine, /return `Request\(\$\{clipText\(v\.method\)\} \$\{clipText\(v\.url\)\}\)`;/);
  assert.match(engine, /if \(typeof Response !== "undefined" && v instanceof Response\)/);
  assert.match(engine, /if \(typeof AbortSignal !== "undefined" && v instanceof AbortSignal\)/);
  assert.doesNotMatch(engine, /fmtWeb[\s\S]{0,600}v\.headers/);
});

test('fmt shows ImageData/CryptoKey label instead of {}', () => {
  // no keys either: ImageData size without pixels, CryptoKey metadata
  // only (type/algorithm/extractable/usages), never key material;
  // real global constructors only, guarded where they may not exist
  assert.match(engine, /if \(typeof ImageData !== "undefined" && v instanceof ImageData\)/);
  assert.match(engine, /return `ImageData\(\$\{v\.width\}×\$\{v\.height\}\)`;/);
  assert.match(engine, /if \(typeof CryptoKey !== "undefined" && v instanceof CryptoKey\)/);
  assert.match(engine, /return `CryptoKey\(\$\{clipText\(v\.type\)\} \$\{clipText\(v\.algorithm\?\./);
  assert.doesNotMatch(engine, /fmtWeb[\s\S]{0,1200}exportKey/);
});

test('fmt shows DOMException/Event label instead of {}', () => {
  // DOMException is not an Error in browsers and Event has no keys, so
  // JSON showed {}; exception name+message, event type and flags only,
  // never detail/target; real global constructors, guarded
  assert.match(engine, /if \(typeof DOMException !== "undefined" && v instanceof DOMException\)/);
  assert.match(engine, /return `DOMException\(\$\{clipText\(v\.name\)\}/);
  assert.match(engine, /if \(typeof Event !== "undefined" && v instanceof Event\)/);
  assert.match(engine, /v\.bubbles && "bubbles", v\.cancelable && "cancelable", v\.composed && "composed", v\.defaultPrevented && "defaultPrevented"/);
  assert.doesNotMatch(engine, /fmtWeb[\s\S]{0,1600}v\.detail/);
});

test('fmt shows TextEncoder/TextDecoder label instead of {}', () => {
  // neither has keys, so JSON showed {}; encoding and decoder flags only,
  // real global constructors, guarded
  assert.match(engine, /if \(typeof TextEncoder !== "undefined" && v instanceof TextEncoder\)/);
  assert.match(engine, /return `TextEncoder\(\$\{clipText\(v\.encoding\)\}\)`;/);
  assert.match(engine, /if \(typeof TextDecoder !== "undefined" && v instanceof TextDecoder\)/);
  assert.match(engine, /v\.fatal && "fatal", v\.ignoreBOM && "ignoreBOM"/);
});

test('fmt shows AbortController/BroadcastChannel/MutationObserver label instead of {}', () => {
  // none has keys, so JSON showed {}; signal state, channel name, plain
  // observer label only — takeRecords would drain its queue, never call it
  assert.match(engine, /if \(typeof AbortController !== "undefined" && v instanceof AbortController\)/);
  assert.match(engine, /v\.signal\.aborted \? "AbortController\(przerwany\)" : "AbortController"/);
  assert.match(engine, /if \(typeof BroadcastChannel !== "undefined" && v instanceof BroadcastChannel\)/);
  assert.match(engine, /return `BroadcastChannel\(\$\{clipText\(v\.name\)\}\)`;/);
  assert.match(engine, /if \(typeof MutationObserver !== "undefined" && v instanceof MutationObserver\)/);
  assert.doesNotMatch(engine, /v\.takeRecords/);
});

test('fmt shows stream label instead of {}', () => {
  // streams have no keys, so JSON showed {}; label + locked only, never
  // read/cancel/close them; real globals, guarded like the observers
  assert.match(engine, /if \(typeof ReadableStream !== "undefined" && v instanceof ReadableStream\)/);
  assert.match(engine, /if \(typeof WritableStream !== "undefined" && v instanceof WritableStream\)/);
  assert.match(engine, /if \(typeof TransformStream !== "undefined" && v instanceof TransformStream\)/);
  assert.match(engine, /v\.locked \? "ReadableStream\(locked\)" : "ReadableStream"/);
  assert.doesNotMatch(engine, /v\.(getReader|getWriter|cancel|close)\(/);
});

test('fmt shows Resize/Intersection/PerformanceObserver label instead of {}', () => {
  // none has keys, so JSON showed {}; plain label only, never takeRecords
  // (would drain the queue) nor observed targets; real globals, guarded
  assert.match(engine, /if \(typeof ResizeObserver !== "undefined" && v instanceof ResizeObserver\)/);
  assert.match(engine, /if \(typeof IntersectionObserver !== "undefined" && v instanceof IntersectionObserver\)/);
  assert.match(engine, /if \(typeof PerformanceObserver !== "undefined" && v instanceof PerformanceObserver\)/);
  assert.doesNotMatch(engine, /v\.takeRecords/);
});

test('fmt shows MessageChannel/MessagePort/EventTarget label instead of {}', () => {
  // ports and targets have no keys, so JSON showed {}; plain label only,
  // never start/post/close a port; port checked before its EventTarget base
  assert.match(engine, /if \(typeof MessageChannel !== "undefined" && v instanceof MessageChannel\)/);
  assert.match(engine, /if \(typeof MessagePort !== "undefined" && v instanceof MessagePort\)/);
  assert.match(engine, /if \(typeof EventTarget !== "undefined" && v instanceof EventTarget\)/);
  assert.doesNotMatch(engine, /v\.(start|postMessage)\(/);
});

test('fmt shows stream readers/writers/transforms/strategies label instead of {}', () => {
  // none has keys, so JSON showed {}; labels (writer desiredSize, strategy
  // highWaterMark, decoder encoding), never read/write/release/cancel/close
  for (const name of ['TextEncoderStream', 'TextDecoderStream', 'CompressionStream', 'DecompressionStream', 'ReadableStreamDefaultReader', 'ReadableStreamBYOBReader', 'WritableStreamDefaultWriter', 'ReadableStreamDefaultController', 'WritableStreamDefaultController', 'TransformStreamDefaultController', 'ByteLengthQueuingStrategy', 'CountQueuingStrategy'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /v\.(read|write|releaseLock)\(/);
});

test('fmt shows WebSocket/Navigator/Crypto/FinalizationRegistry label instead of {}', () => {
  // none has keys, so JSON showed {} (socket/navigator showed only the
  // EventTarget name); state + address without query, language/platform/
  // cores without userAgent, plain labels for crypto/registry; never
  // send/close the socket nor register a finalizer
  for (const name of ['WebSocket', 'Navigator', 'Crypto', 'SubtleCrypto', 'FinalizationRegistry'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.match(engine, /const u = new URL\(v\.url\); addr = ` \$\{clipText\(u\.origin \+ u\.pathname\)\}`;/);
  assert.doesNotMatch(engine, /v\.(send|register|unregister|getRandomValues|randomUUID)\(/);
  assert.doesNotMatch(engine, /v\.userAgent/);
});

test('fmt shows Performance/Worker/Location/History/Screen/Storage label instead of {}', () => {
  // none has keys, so JSON showed {} (workers showed only the EventTarget
  // name); plain labels, address without query/hash, history/storage
  // length only, screen size; never read state, storage values or entries
  for (const name of ['Performance', 'Worker', 'SharedWorker', 'Location', 'History', 'Screen', 'Storage'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.match(engine, /return `Location\(\$\{clipText\(v\.origin \+ v\.pathname\)\}\)`;/);
  assert.doesNotMatch(engine, /v\.(now|getEntries|terminate|getItem|key)\(/);
  // v.state is only the ServiceWorker lifecycle below, never History state
  assert.doesNotMatch(engine, /v\.(search|hash)\b/);
  assert.match(engine, /return `History\(\$\{v\.length\}\)`;/);
});

test('fmt shows CacheStorage/Cache/IDBFactory/ServiceWorker label instead of {}', () => {
  // none has keys, so JSON showed {} (SW types showed only the EventTarget
  // name); plain labels, script/scope without query, never list caches or
  // databases (async, names may be private) or touch the worker
  for (const name of ['CacheStorage', 'Cache', 'IDBFactory', 'ServiceWorker', 'ServiceWorkerRegistration', 'ServiceWorkerContainer'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.match(engine, /const u = new URL\(v\.scriptURL\); addr = `, \$\{clipText\(u\.origin \+ u\.pathname\)\}`;/);
  assert.match(engine, /const u = new URL\(v\.scope\); addr = `\(\$\{clipText\(u\.origin \+ u\.pathname\)\}\)`;/);
  assert.doesNotMatch(engine, /v\.(databases|open|delete|match|put|add|update|postMessage)\(/);
});

test('fmt shows Notification/PushManager/MediaDevices/MediaStream label instead of {}', () => {
  // none has keys, so JSON showed {} (notification/devices/stream showed
  // only the EventTarget name); plain labels, stream activity, track
  // kind/state without the device label; never read notification text,
  // subscription endpoint/keys, enumerate devices or stop a track
  for (const name of ['Notification', 'PushManager', 'PushSubscription', 'MediaDevices', 'MediaStream', 'MediaStreamTrack'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /v\.(enumerateDevices|getUserMedia|getDisplayMedia|getTracks|stop|subscribe|getSubscription|close)\(/);
  assert.doesNotMatch(engine, /v\.(endpoint|title|body|label)\b/);
});

test('fmt shows Geolocation/Permissions/Clipboard label instead of {}', () => {
  // none has keys, so JSON showed {} (permission status showed only the
  // EventTarget name); plain labels, permission state, clipboard item
  // type names only; never fetch position, query permissions, read or
  // write the clipboard, show coordinates, fetch/create/store
  // credentials, read the keyboard layout map, lock the keyboard,
  // post tasks, poll input, request an ink presenter, or read the
  // foldable device posture type, open/delete/list storage buckets,
  // or set the navigator login status
  for (const name of ['Geolocation', 'GeolocationPosition', 'GeolocationCoordinates', 'Permissions', 'PermissionStatus', 'Clipboard', 'ClipboardItem', 'CredentialsContainer', 'Keyboard', 'Scheduling', 'Ink', 'DevicePosture', 'StorageBucketManager', 'NavigatorLogin'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.match(engine, /return `PermissionStatus\(\$\{clipText\(v\.state\)\}\)`;/);
  assert.doesNotMatch(engine, /v\.(getCurrentPosition|watchPosition|query|read|readText|write|writeText|getType)\(/);
  assert.doesNotMatch(engine, /v\.(coords|latitude|longitude)\b/);
  assert.doesNotMatch(engine, /(CredentialsContainer|Keyboard)[^;]*v\.(get|create|store|preventSilentAccess|getLayoutMap|lock|unlock)\b/);
  assert.doesNotMatch(engine, /(Scheduling|Ink)[^;]*v\.(postTask|isInputPending|requestPresenter)\b/);
  assert.doesNotMatch(engine, /DevicePosture[^;]*v\.type\b/);
  assert.doesNotMatch(engine, /StorageBucketManager[^;]*v\.(open|delete|keys)\b/);
  assert.doesNotMatch(engine, /NavigatorLogin[^;]*v\.setStatus\b/);
});

test('fmt shows MediaSession/WakeLock/BatteryManager label instead of {}', () => {
  // none has keys, so JSON showed {} (sentinel/battery showed only the
  // EventTarget name); session playback state, sentinel type/released,
  // battery charging only; never read metadata title, set action
  // handlers, request a wake lock, release a sentinel or show level
  for (const name of ['MediaSession', 'MediaMetadata', 'WakeLock', 'WakeLockSentinel', 'BatteryManager'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.match(engine, /return `MediaSession\(\$\{clipText\(v\.playbackState\)\}\)`;/);
  assert.doesNotMatch(engine, /v\.(setActionHandler|request|release)\(/);
  assert.doesNotMatch(engine, /v\.(metadata|title|level)\b/);
});

test('fmt shows Presentation/RemotePlayback/LockManager label instead of {}', () => {
  // none has keys, so JSON showed {} (connection/availability/remote
  // playback showed only the EventTarget name); plain labels, connection
  // and remote playback state, availability value, lock mode only;
  // never start/reconnect/prompt, request a lock, query locks or show
  // a lock name or connection id/url, or read a receiver's
  // connection list
  for (const name of ['Presentation', 'PresentationRequest', 'PresentationReceiver', 'PresentationConnection', 'PresentationAvailability', 'RemotePlayback', 'LockManager', 'Lock'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.match(engine, /return `Lock\(\$\{clipText\(v\.mode\)\}\)`;/);
  assert.doesNotMatch(engine, /v\.(start|reconnect|prompt|watchAvailability|request|query|terminate|close)\(/);
  assert.doesNotMatch(engine, /v\.(name|id|url)\b.*Lock|Lock.*v\.(name|id|url)\b/);
  assert.doesNotMatch(engine, /PresentationReceiver[^;]*v\.connectionList\b/);
});

test('fmt shows SpeechSynthesis/Gamepad label instead of {}', () => {
  // none has keys, so JSON showed {} (synthesis/utterance showed only
  // the EventTarget name); synthesis speaking/pending/paused, utterance
  // and voice plain labels, gamepad connection and button/axis counts,
  // button pressed/touched; never speak/cancel, vibrate, read gamepads
  // or show utterance text, voice name or device id
  for (const name of ['SpeechSynthesis', 'SpeechSynthesisUtterance', 'SpeechSynthesisVoice', 'Gamepad', 'GamepadButton', 'GamepadHapticActuator'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.match(engine, /return `Gamepad\(\$\{v\.connected \? "podlaczony" : "odlaczony"\}, \$\{v\.buttons\.length\} przyciskow, \$\{v\.axes\.length\} osi\)`;/);
  assert.doesNotMatch(engine, /v\.(speak|cancel|pause|resume|getVoices|playEffect|reset)\(/);
  assert.doesNotMatch(engine, /v\.(text|voiceURI)\b/);
});

test('fmt shows Sensor label instead of {}', () => {
  // Sensor and subclasses (accelerometer, gyroscope, magnetometer,
  // ambient light, orientation) have no keys and showed only the
  // EventTarget name; own constructor name plus activated only,
  // never readings and never start/stop the sensor
  assert.match(engine, /if \(typeof Sensor !== "undefined" && v instanceof Sensor\)/);
  assert.match(engine, /return `\$\{clipText\(v\.constructor\?\.name \|\| "Sensor"\)\}\(\$\{v\.activated \? "aktywny" : "nieaktywny"\}\)`;/);
  assert.doesNotMatch(engine, /v\.(start|stop)\(\)[^;]*Sensor|Sensor[^;]*v\.(start|stop)\(\)/);
  assert.doesNotMatch(engine, /v\.(quaternion|illuminance)\b/);
});

test('fmt shows RTCPeerConnection/RTCDataChannel label instead of {}', () => {
  // none has keys, so JSON showed {} (peer connection and data channel
  // showed only the EventTarget name); connection and ready state,
  // sender/receiver plain labels, transceiver direction only; never
  // show SDP, ICE candidates, addresses or channel label, never send
  // data or close the connection/channel
  for (const name of ['RTCPeerConnection', 'RTCDataChannel', 'RTCRtpSender', 'RTCRtpReceiver', 'RTCRtpTransceiver'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.match(engine, /return `RTCPeerConnection\(\$\{clipText\(v\.connectionState\)\}\)`;/);
  assert.doesNotMatch(engine, /v\.(localDescription|remoteDescription|iceConnectionState)\b/);
  assert.doesNotMatch(engine, /RTCDataChannel[^;]*v\.(label|protocol|id)\b/);
});

test('fmt shows RTC description/ICE/stats and media source label instead of {}', () => {
  // plain labels only; SDP/ICE/stats carry addresses, certificate
  // fingerprints, recorder/source mime; never read those fields,
  // never start/stop recording or append buffers
  for (const name of ['RTCSessionDescription', 'RTCIceCandidate', 'RTCStatsReport', 'RTCCertificate', 'MediaRecorder', 'MediaSource', 'SourceBuffer'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /v\.(sdp|candidate|address|ip|fingerprints|mimeType|sourceBuffers|buffered)\b/);
  assert.doesNotMatch(engine, /v\.(appendBuffer|removeSourceBuffer|requestData)\(/);
});

test('fmt shows WebCodecs label instead of {}', () => {
  // plain labels only; frames/chunks carry pixels/samples, codecs
  // carry codec config; never copy pixels or drive encode/decode
  for (const name of ['VideoFrame', 'EncodedVideoChunk', 'EncodedAudioChunk', 'VideoEncoder', 'VideoDecoder', 'AudioEncoder', 'AudioDecoder', 'ImageDecoder'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /v\.(copyTo|allocationSize)\b/);
  assert.doesNotMatch(engine, /v\.(encode|decode|flush|reset)\(/);
});

test('fmt shows File System handle label instead of {}', () => {
  // plain labels only; handles carry the file/directory name and grant
  // read/write access, never read the name, open the file, ask for
  // permission or remove entries
  for (const name of ['FileSystemWritableFileStream', 'FileSystemSyncAccessHandle', 'FileSystemFileHandle', 'FileSystemDirectoryHandle', 'FileSystemHandle'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /FileSystem[^;]*v\.(name|kind)\b/);
  assert.doesNotMatch(engine, /v\.(getFile|createWritable|createSyncAccessHandle|queryPermission|requestPermission|removeEntry)\(/);
});

test('fmt shows IndexedDB label instead of {}', () => {
  // plain labels only; databases/stores/indexes carry names and cursors
  // carry keys and values, never read names, keys or values, and never
  // read, write, delete, continue a cursor or close the database
  for (const name of ['IDBOpenDBRequest', 'IDBRequest', 'IDBCursorWithValue', 'IDBCursor', 'IDBDatabase', 'IDBTransaction', 'IDBObjectStore', 'IDBIndex', 'IDBKeyRange'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /IDB[^;]*v\.(name|key|value|primaryKey|objectStoreNames|indexNames|keyPath)\b/);
  assert.doesNotMatch(engine, /v\.(get|getAll|put|add|delete|clear|continue|advance|close|transaction|objectStore|createObjectStore|deleteObjectStore)\(/);
});

test('fmt shows FontFace/CSS label instead of {}', () => {
  // plain labels only; fonts carry family/source and sheets carry
  // rules/href, never read those, never load fonts or edit rules
  for (const name of ['FontFace', 'FontFaceSet', 'CSSStyleSheet', 'StyleSheet', 'CSSRule', 'CSSRuleList'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(FontFace|CSS|StyleSheet)[^;]*v\.(family|source|status|cssRules|href|cssText|selectorText)\b/);
  assert.doesNotMatch(engine, /v\.(load|insertRule|deleteRule|replace|replaceSync)\(/);
});

test('fmt shows DOM geometry label instead of {}', () => {
  // plain labels only; never read coordinates, size or matrix values
  for (const name of ['DOMRect', 'DOMRectReadOnly', 'DOMPoint', 'DOMPointReadOnly', 'DOMMatrix', 'DOMMatrixReadOnly', 'DOMQuad'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /DOM(Rect|Point|Matrix|Quad)[^;]*v\.(x|y|z|w|width|height|top|right|bottom|left|a|b|c|d|e|f|m11|p1|p2|p3|p4)\b/);
});

test('fmt shows Range/Selection/DOM collection label instead of {}', () => {
  // plain labels only; never read selected text, collection contents
  // or style declarations
  for (const name of ['Range', 'Selection', 'CaretPosition', 'RadioNodeList', 'NodeList', 'HTMLOptionsCollection', 'HTMLCollection', 'DOMTokenList', 'DOMRectList', 'DOMStringList', 'NamedNodeMap', 'CSSStyleDeclaration'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(Range|Selection|CaretPosition|RadioNodeList|NodeList|HTMLOptionsCollection|HTMLCollection|DOMTokenList|DOMRectList|DOMStringList|NamedNodeMap|CSSStyleDeclaration)[^;]*v\.(toString|anchorNode|focusNode|offsetNode|offset|getClientRect|contains|value|selectedIndex|item|namedItem|getNamedItem|cssText|getPropertyValue)\b/);
});

test('fmt shows DOM parser/traversal label instead of {}', () => {
  // plain labels only; never parse/serialize, read attribute values or
  // mutation contents, or advance a walker/iterator
  for (const name of ['DOMParser', 'XMLSerializer', 'TreeWalker', 'NodeIterator', 'MutationRecord', 'Attr', 'DOMImplementation', 'XPathEvaluator', 'XPathExpression', 'XPathResult', 'XSLTProcessor'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(DOMParser|XMLSerializer|TreeWalker|NodeIterator|MutationRecord|Attr|DOMImplementation|XPathEvaluator|XPathExpression|XPathResult|XSLTProcessor)[^;]*v\.(parseFromString|serializeToString|nextNode|previousNode|firstChild|value|addedNodes|removedNodes|oldValue|evaluate|iterateNext|transformToFragment)\b/);
});

test('fmt shows registry/policy/file label instead of {}', () => {
  // plain labels only; never read element/policy/file names or drag
  // data, create a policy, or sanitize content
  for (const name of ['CustomElementRegistry', 'TrustedTypePolicyFactory', 'TrustedTypes', 'TrustedTypePolicy', 'Sanitizer', 'FileList', 'DataTransfer'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(CustomElementRegistry|TrustedTypePolicyFactory|TrustedTypes|TrustedTypePolicy|Sanitizer|FileList|DataTransfer)[^;]*v\.(get|define|createPolicy|createHTML|createScript|createScriptURL|defaultPolicy|emptyHTML|emptyScript|emptyScriptURL|sanitize|sanitizeFor|item|files|getData|setData|types)\b/);
});

test('fmt shows animation/navigation label instead of {}', () => {
  // plain labels only; never read keyframes, animation target, history
  // entry URL/state, or play/pause/cancel an animation, skip a
  // transition, or navigate
  for (const name of ['Animation', 'KeyframeEffect', 'DocumentTimeline', 'AnimationTimeline', 'ViewTransition', 'Navigation', 'NavigationHistoryEntry'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(Animation|KeyframeEffect|DocumentTimeline|AnimationTimeline|ViewTransition|Navigation|NavigationHistoryEntry)[^;]*v\.(play|pause|cancel|finish|reverse|commitStyles|persist|getKeyframes|setKeyframes|skipTransition|navigate|back|forward|reload|traverseTo|updateCurrentEntry|url|state|currentEntry|entries)\b/);
});

test('fmt shows event-stream/network/viewport/storage label instead of {}', () => {
  // plain labels only; never read the stream URL, link type/speed,
  // orientation, viewport size/scale, storage estimate, cookies or
  // reports, or close/lock/persist/write/observe anything
  for (const name of ['EventSource', 'NetworkInformation', 'ScreenOrientation', 'VisualViewport', 'StorageManager', 'CookieStore', 'ReportingObserver'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(EventSource|NetworkInformation|ScreenOrientation|VisualViewport|StorageManager|CookieStore|ReportingObserver)[^;]*v\.(close|lock|unlock|estimate|persist|persisted|get|getAll|set|delete|observe|disconnect|takeRecords|url|readyState|effectiveType|downlink|rtt|saveData|type|angle|width|height|scale|offsetLeft|offsetTop)\b/);
});

test('fmt shows DRM-keys/RTC-transport label instead of {}', () => {
  // plain labels only; never read the key system, session id, licence
  // statuses, certificates, candidates or transport state, or request
  // a licence, generate a request, close a session or stop transport
  for (const name of ['MediaKeySystemAccess', 'MediaKeys', 'MediaKeySession', 'MediaKeyStatusMap', 'RTCIceTransport', 'RTCDtlsTransport', 'RTCSctpTransport'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(MediaKeySystemAccess|MediaKeys|MediaKeySession|MediaKeyStatusMap|RTCIceTransport|RTCDtlsTransport|RTCSctpTransport)[^;]*v\.(createMediaKeys|getConfiguration|setServerCertificate|createSession|generateRequest|load|update|close|remove|get|has|forEach|getLocalCandidates|getRemoteCandidates|getSelectedCandidatePair|getLocalParameters|getRemoteParameters|getCertificates|start|stop|keySystem|sessionId|expiration|keyStatuses|state|component|role|iceTransport|dtlsTransport|maxMessageSize)\b/);
});

test('fmt shows MIDI/speech-recognition label instead of {}', () => {
  // plain labels only; never read port id/name/manufacturer, port lists,
  // language, grammar or results, or open/close a port, send MIDI,
  // or start/stop/abort recognition
  for (const name of ['MIDIAccess', 'MIDIInput', 'MIDIOutput', 'MIDIPort', 'SpeechRecognition', 'SpeechGrammar', 'SpeechGrammarList'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(MIDIAccess|MIDIInput|MIDIOutput|MIDIPort|SpeechRecognition|SpeechGrammar|SpeechGrammarList)[^;]*v\.(open|close|send|clear|start|stop|abort|addFromString|addFromURI|item|inputs|outputs|sysexEnabled|id|manufacturer|name|type|version|state|connection|lang|continuous|interimResults|maxAlternatives|grammars|src|weight|length)\\b/);
});

test('fmt shows idle/media-query/stylesheet/performance-entry label instead of {}', () => {
  // plain labels only; never read user/screen idle state, the media
  // query text, stylesheet addresses, or entry name/timings, and never
  // start detection, request permission or listen for changes
  for (const name of ['IdleDetector', 'MediaQueryList', 'StyleSheetList', 'PerformanceEntry'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(IdleDetector|MediaQueryList|StyleSheetList|PerformanceEntry)[^;]*v\.(start|requestPermission|addListener|removeListener|addEventListener|removeEventListener|item|userState|screenState|media|matches|length|name|entryType|startTime|duration|toJSON)\b/);
});

test('fmt shows WebGPU label instead of {}', () => {
  // plain labels only; never read adapter info, features, limits or
  // resource labels, and never request an adapter/device, map a
  // buffer, destroy a resource or submit/write through the queue
  for (const name of ['GPU', 'GPUAdapter', 'GPUDevice', 'GPUBuffer', 'GPUTexture', 'GPUTextureView', 'GPUSampler', 'GPUQueue'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(GPU|GPUAdapter|GPUDevice|GPUBuffer|GPUTexture|GPUTextureView|GPUSampler|GPUQueue)[^;]*v\.(requestAdapter|requestDevice|mapAsync|getMappedRange|unmap|destroy|submit|writeBuffer|writeTexture|onSubmittedWorkDone|info|features|limits|label|queue|size|usage|width|height|format)\b/);
});

test('fmt shows WebGL object label instead of {}', () => {
  // plain labels only; never read uniform/attribute name, type or
  // size, shader precision, and never delete buffers, textures,
  // programs, queries or sync objects through the context
  for (const name of ['WebGLBuffer', 'WebGLTexture', 'WebGLProgram', 'WebGLShader', 'WebGLFramebuffer', 'WebGLRenderbuffer', 'WebGLUniformLocation', 'WebGLActiveInfo', 'WebGLShaderPrecisionFormat', 'WebGLVertexArrayObject', 'WebGLQuery', 'WebGLSampler', 'WebGLSync', 'WebGLTransformFeedback'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(WebGLBuffer|WebGLTexture|WebGLProgram|WebGLShader|WebGLFramebuffer|WebGLRenderbuffer|WebGLUniformLocation|WebGLActiveInfo|WebGLShaderPrecisionFormat|WebGLVertexArrayObject|WebGLQuery|WebGLSampler|WebGLSync|WebGLTransformFeedback)[^;]*v\.(name|type|size|rangeMin|rangeMax|precision|deleteBuffer|deleteTexture|deleteProgram|deleteShader|deleteFramebuffer|deleteRenderbuffer|deleteVertexArray|deleteQuery|deleteSampler|deleteSync|deleteTransformFeedback)\b/);
});

test('fmt shows WebAssembly label instead of {}', () => {
  // plain labels only; never read module exports/imports, memory
  // buffer, table entries or global value, and never grow memory
  for (const name of ['Module', 'Instance', 'Memory', 'Table', 'Global', 'Tag', 'Exception'])
    assert.match(engine, new RegExp(`v instanceof WebAssembly\\.${name}`));
  assert.doesNotMatch(engine, /WebAssembly\.(Module|Instance|Memory|Table|Global|Tag|Exception)[^;]*v\.(exports|imports|buffer|value|grow|get|set|length|type|is|getArg)\b/);
});

test('fmt shows Touch label instead of {}', () => {
  // plain label, list count only; never coordinates, identifier,
  // target, radius or force of a touch point
  for (const name of ['Touch', 'TouchList'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(Touch|TouchList)[^;]*v\.(clientX|clientY|pageX|pageY|screenX|screenY|identifier|target|radiusX|radiusY|rotationAngle|force)\b/);
});

test('fmt shows AudioData label instead of {}', () => {
  // plain labels only; never copy audio samples or read color space
  for (const name of ['AudioData', 'VideoColorSpace'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(AudioData|VideoColorSpace)[^;]*v\.(copyTo|allocationSize|format|sampleRate|numberOfFrames|numberOfChannels|duration|timestamp|primaries|transfer|matrix|fullRange)\b/);
});

test('fmt shows remaining WebGPU labels instead of {}', () => {
  // plain labels only; never finish encoders, submit command buffers,
  // read shader code or configure the canvas context while formatting
  for (const name of ['GPUCommandEncoder', 'GPUCommandBuffer', 'GPURenderPassEncoder', 'GPUComputePassEncoder', 'GPURenderBundleEncoder', 'GPURenderBundle', 'GPURenderPipeline', 'GPUComputePipeline', 'GPUPipelineLayout', 'GPUBindGroup', 'GPUBindGroupLayout', 'GPUShaderModule', 'GPUQuerySet', 'GPUCanvasContext'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(GPUCommandEncoder|GPUCommandBuffer|GPURenderPassEncoder|GPUComputePassEncoder|GPURenderBundleEncoder|GPURenderBundle|GPURenderPipeline|GPUComputePipeline|GPUPipelineLayout|GPUBindGroup|GPUBindGroupLayout|GPUShaderModule|GPUQuerySet|GPUCanvasContext)[^;]*v\.(finish|submit|getCompilationInfo|configure|unconfigure|getCurrentTexture|destroy|label)\b/);
});

test('fmt shows TextMetrics and media track labels instead of {}', () => {
  // plain labels only; never text width, dataset values, validity flags,
  // buffered times or track label/language while formatting
  for (const name of ['TextMetrics', 'DOMStringMap', 'ValidityState', 'TimeRanges', 'TextTrack', 'VideoTrack', 'AudioTrack', 'MediaList'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(TextMetrics|DOMStringMap|ValidityState|TimeRanges|TextTrack|VideoTrack|AudioTrack|MediaList)[^;]*v\.(width|actualBoundingBoxLeft|valid|valueMissing|length|start|end|label|language|kind|mode|mediaText)\b/);
});

test('fmt shows track list and cue labels instead of {}', () => {
  // plain labels only; never track count, cue text or cue times
  for (const name of ['VTTCue', 'TextTrackCue', 'TextTrackList', 'VideoTrackList', 'AudioTrackList'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(VTTCue|TextTrackCue|TextTrackList|VideoTrackList|AudioTrackList)[^;]*v\.(length|text|startTime|endTime|id|getCueById|selectedIndex)\b/);
});

test('fmt shows observer entry labels instead of {}', () => {
  // plain labels only; never target, rects, sizes or performance
  // entry names/times while formatting
  for (const name of ['IntersectionObserverEntry', 'ResizeObserverEntry', 'ResizeObserverSize', 'PerformanceObserverEntryList'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(IntersectionObserverEntry|ResizeObserverEntry|ResizeObserverSize|PerformanceObserverEntryList)[^;]*v\.(target|boundingClientRect|intersectionRect|rootBounds|contentRect|borderBoxSize|contentBoxSize|devicePixelContentBoxSize|inlineSize|blockSize|getEntries|getEntriesByName|getEntriesByType)\b/);
});

test('fmt shows idle deadline and report labels instead of {}', () => {
  // plain labels only; never call timeRemaining or read report
  // type, url or body while formatting
  for (const name of ['IdleDeadline', 'Report', 'DeprecationReportBody', 'InterventionReportBody', 'CrashReportBody'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(IdleDeadline|Report|DeprecationReportBody|InterventionReportBody|CrashReportBody)[^;]*v\.(timeRemaining|didTimeout|type|url|body|message|reason|sourceFile|lineNumber|columnNumber)\b/);
});

test('fmt shows speech result and media error labels instead of {}', () => {
  // plain labels only; never read the transcript, confidence or
  // media error code/message while formatting
  for (const name of ['SpeechRecognitionResultList', 'SpeechRecognitionResult', 'SpeechRecognitionAlternative', 'MediaError'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(SpeechRecognitionResultList|SpeechRecognitionResult|SpeechRecognitionAlternative|MediaError)[^;]*v\.(transcript|confidence|isFinal|code|message)\b/);
});

test('fmt shows service worker manager labels instead of {}', () => {
  // plain labels only; never read sync tags, download urls/progress,
  // content index entries or preload headers while formatting
  for (const name of ['SyncManager', 'PeriodicSyncManager', 'BackgroundFetchManager', 'BackgroundFetchRegistration', 'NavigationPreloadManager', 'ContentIndex'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(SyncManager|PeriodicSyncManager|BackgroundFetchManager|BackgroundFetchRegistration|NavigationPreloadManager|ContentIndex)[^;]*v\.(id|downloaded|downloadTotal|uploaded|uploadTotal|result|failureReason|recordsAvailable|getTags|getIds|getAll)\b/);
});

test('fmt shows file reader, XHR and image capture labels instead of {}', () => {
  // plain labels only; never read file contents, XHR response/url or
  // camera track/photo capabilities while formatting
  for (const name of ['FileReader', 'XMLHttpRequestUpload', 'XMLHttpRequest', 'ImageCapture', 'PhotoCapabilities', 'MediaSettingsRange'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(FileReader|XMLHttpRequestUpload|XMLHttpRequest|ImageCapture|PhotoCapabilities|MediaSettingsRange)[^;]*v\.(result|error|readyState|response|responseText|responseURL|status|track|takePhoto|grabFrame|getPhotoCapabilities|getPhotoSettings|min|max|step)\b/);
});

test('fmt shows media capabilities, playback quality, keyboard layout and launch params labels instead of {}', () => {
  // plain labels only; never query codecs, read frame counters, keyboard
  // layout entries, or the launch target URL/files while formatting
  for (const name of ['MediaCapabilities', 'VideoPlaybackQuality', 'KeyboardLayoutMap', 'LaunchParams'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(MediaCapabilities|VideoPlaybackQuality|KeyboardLayoutMap|LaunchParams)[^;]*v\.(decodingInfo|encodingInfo|totalVideoFrames|droppedVideoFrames|corruptedVideoFrames|creationTime|get|has|entries|keys|values|targetURL|files)\b/);
});

test('fmt shows media device info, UA data and user activation labels instead of {}', () => {
  // plain labels only; never read device id/label, browser brands/platform
  // or activation state, and never query high-entropy UA values or input
  // device capabilities while formatting
  for (const name of ['InputDeviceInfo', 'MediaDeviceInfo', 'NavigatorUAData', 'UserActivation'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(InputDeviceInfo|MediaDeviceInfo|NavigatorUAData|UserActivation)[^;]*v\.(deviceId|groupId|kind|label|getCapabilities|brands|mobile|platform|getHighEntropyValues|hasBeenActive|isActive)\b/);
});

test('fmt shows byte controller, BYOB request, RTC transform and worklet labels instead of {}', () => {
  // plain labels only; never read the BYOB view, answer the request,
  // touch the transform streams or load worklet modules while formatting
  for (const name of ['ReadableByteStreamController', 'ReadableStreamBYOBRequest', 'RTCRtpScriptTransform', 'AudioWorklet', 'PaintWorklet', 'AnimationWorklet', 'Worklet'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof AnimationWorklet') < engine.indexOf('v instanceof Worklet'));
  assert.doesNotMatch(engine, /(ReadableByteStreamController|ReadableStreamBYOBRequest|RTCRtpScriptTransform|AudioWorklet|PaintWorklet|AnimationWorklet|Worklet)[^;]*v\.(byobRequest|desiredSize|view|respond|respondWithNewView|readable|writable|addModule)\b/);
});

test('fmt shows encoded RTC frame and track processor labels instead of {}', () => {
  // plain labels only; never read frame data or metadata, never touch
  // the processor readable stream while formatting
  for (const name of ['RTCEncodedAudioFrame', 'RTCEncodedVideoFrame', 'MediaStreamTrackProcessor'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(RTCEncodedAudioFrame|RTCEncodedVideoFrame|MediaStreamTrackProcessor)[^;]*v\.(data|timestamp|getMetadata|readable|track)\b/);
});

test('fmt shows WebTransport label instead of {}', () => {
  // none has keys, so JSON showed {} (the connection showed only the
  // EventTarget name); plain labels only, never the URL (may carry a
  // token), never open streams, send datagrams or close the transport
  for (const name of ['WebTransport', 'WebTransportBidirectionalStream', 'WebTransportDatagramDuplexStream', 'WebTransportError'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /WebTransport[^;]*v\.(url|datagrams|incomingBidirectionalStreams)\b/);
  assert.doesNotMatch(engine, /v\.(createBidirectionalStream|createUnidirectionalStream)\(/);
});

test('fmt shows XR label instead of {}', () => {
  // none has keys, so JSON showed {} (system/session showed only the
  // EventTarget name); plain labels only, never pose/position/matrix
  // (room location), never request/end a session or render
  for (const name of ['XRSystem', 'XRSession', 'XRFrame', 'XRView', 'XRViewport', 'XRRigidTransform', 'XRViewerPose', 'XRPose', 'XRInputSource', 'XRBoundedReferenceSpace', 'XRReferenceSpace', 'XRRenderState'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /XR[^;]*v\.(transform|position|matrix|views|boundsGeometry)\b/);
  assert.doesNotMatch(engine, /v\.(requestSession|end)\(/);
});

test('fmt shows Bluetooth/USB/Serial/HID label instead of {}', () => {
  // none has keys, so JSON showed {} (devices showed only the EventTarget
  // name); plain labels only, never device id/name/manufacturer/serial,
  // never request a device, connect, open or send reports
  for (const name of ['Bluetooth', 'BluetoothDevice', 'BluetoothRemoteGATTServer', 'BluetoothRemoteGATTService', 'BluetoothRemoteGATTCharacteristic', 'BluetoothRemoteGATTDescriptor', 'USB', 'USBDevice', 'USBConfiguration', 'USBInterface', 'USBAlternateInterface', 'USBEndpoint', 'Serial', 'SerialPort', 'HID', 'HIDDevice'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(Bluetooth|USB|Serial|HID)[^;]*v\.(id|name|manufacturerName|serialNumber|productName|vendorId|productId)\b/);
  assert.doesNotMatch(engine, /v\.(requestDevice|requestPort|getDevices|sendReport)\(/);
});

test('fmt shows Payment/Credential/NDEF label instead of {}', () => {
  // none has keys, so JSON showed {} (some showed only the EventTarget
  // name); plain labels only, never id, payment data, secrets or NFC
  // contents, never request payment/credential or start a scan
  for (const name of ['PaymentRequest', 'PaymentResponse', 'PasswordCredential', 'FederatedCredential', 'PublicKeyCredential', 'Credential', 'NDEFReader', 'NDEFMessage', 'NDEFRecord'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(Payment|Credential|NDEF)[^;]*v\.(id|details|password|data|records)\b/);
  assert.doesNotMatch(engine, /v\.(show|scan|write)\(/);
});

test('fmt shows Canvas/ImageBitmap/context label instead of {}', () => {
  // none has keys, so JSON showed {} (canvas showed only the EventTarget
  // name); canvas/bitmap size and plain context labels only, never
  // pixels, never getImageData/toDataURL/readPixels or draw
  for (const name of ['HTMLCanvasElement', 'OffscreenCanvas', 'ImageBitmap', 'CanvasRenderingContext2D', 'OffscreenCanvasRenderingContext2D', 'WebGL2RenderingContext', 'WebGLRenderingContext', 'ImageBitmapRenderingContext', 'CanvasGradient', 'CanvasPattern', 'Path2D'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.match(engine, /return `ImageBitmap\(\$\{v\.width\}×\$\{v\.height\}\)`;/);
  assert.doesNotMatch(engine, /v\.(getImageData|toDataURL|toBlob|readPixels|transferToImageBitmap)\(/);
});

test('fmt shows WebAudio label instead of {}', () => {
  // none has keys, so JSON showed {} (context showed only the EventTarget
  // name); context state/sampleRate, buffer metadata, node name and
  // in/out counts, param value and plain labels only, never samples,
  // never analyser data or resume/suspend/close/start/stop/connect
  for (const name of ['BaseAudioContext', 'AudioBuffer', 'AudioNode', 'AudioParam', 'AudioListener', 'PeriodicWave'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.match(engine, /return `AudioBuffer\(\$\{v\.numberOfChannels\} kanalow, \$\{v\.duration\.toFixed\(2\)\} s, \$\{v\.sampleRate\} Hz\)`;/);
  assert.doesNotMatch(engine, /v\.(getChannelData|copyFromChannel|copyToChannel|getFloatFrequencyData|getByteFrequencyData|getFloatTimeDomainData|getByteTimeDomainData)\(/);
});

test('fmt shared references are not cycles, only ancestors are', () => {
  assert.match(engine, /while \(stack\.length && stack\[stack\.length - 1\] !== this\) stack\.pop\(\);/);
  assert.doesNotMatch(engine, /const seen = new WeakSet\(\);/);
});

test('first log replaces placeholder/running status instead of gluing onto it', () => {
  assert.match(engine, /let outFresh = true;/);
  assert.match(engine, /out\.textContent = outFresh \|\| !out\.textContent \? line : out\.textContent \+ "\\n" \+ line; outFresh = false;/);
  assert.match(engine, /show: \(v\) => \{[^}]*outFresh = false; \}/);
  assert.match(engine, /clear: \(\) => \{ out\.textContent = ""; outFresh = true;/);
  assert.doesNotMatch(engine, /startsWith\("wybierz"\)/);
});

test('fmt truncation says how much is left instead of vanishing silently', () => {
  assert.match(engine, /const first20 = \(items, size\) => size > 20 \? \[\.\.\.items\.slice\(0, 20\), `… \(jeszcze \$\{size - 20\}\)`\] : items;/);
  assert.match(engine, /fmt\(first20\(\[\.\.\.v\.entries\(\)\], v\.size\)\)/);
  assert.match(engine, /fmt\(first20\(\[\.\.\.v\], v\.size\)\)/);
  assert.match(engine, /,… \(jeszcze \$\{v\.length - 32\}\)/);
  assert.match(engine, /s\.length > 6000 \? s\.slice\(0, 6000\) \+ `\\n… \(ucięte, jeszcze \$\{s\.length - 6000\} znaków\)` : s;/);
  // plain long arrays cut to first20 too; threshold 21 spares first20's own
  // 20+marker array (Map/Set) from being cut a second time
  assert.match(engine, /if \(Array\.isArray\(val\) && \(arrLen > 21 \|\| hasGetter\(val\) \|\| childToJSON\(val, Array\.from\(\{ length: arrLen \}, \(_, i\) => i\)\)\)\) \{/);
  // many-key objects cut to first 20 keys with a marker key saying how many hid;
  // a very long key clips like long text, collisions after the cut get a number
  assert.match(engine, /if \(keys\.length > 20 \|\| hasGetter\(val\) \|\| childToJSON\(val, keys\) \|\| keys\.some\(\(k\) => k\.length > 500\)\) \{/);
  assert.match(engine, /let ck = clipText\(k\);/);
  assert.match(engine, /entries\.push\(\[`… \(jeszcze \$\{keys\.length - 20\}\)`, "…"\]\);/);
  // long strings cut at 500 chars with a marker saying how many hid,
  // without splitting a surrogate pair at the cut
  assert.match(engine, /const clipText = \(t\) => \{/);
  assert.match(engine, /return cut \+ `… \(jeszcze \$\{t\.length - cut\.length\} znaków\)`;/);
  assert.match(engine, /if \(typeof val === "string"\) return clipText\(val\);/);
  // a long Error name and message clip the same way instead of eating the result
  assert.match(engine, /const base = `\$\{clipText\(String\(v\.name\)\)\}: \$\{clipText\(String\(v\.message\)\)\}`;/);
  // long function names and symbol descriptions clip too, nested and top-level
  assert.match(engine, /if \(typeof v === "function"\) \{ try \{ return `\[function /);
  assert.match(engine, /if \(typeof v === "symbol"\) return clipText\(String\(v\)\);/);
  assert.match(engine, /if \(typeof val === "function"\) \{ try \{ return `\[fn /);
  assert.match(engine, /if \(typeof val === "symbol"\) return clipText\(String\(val\)\);/);
  // a very large BigInt clips with a digit marker, suffix n stays visible
  assert.match(engine, /const fmtBigInt = \(v\) => \{/);
  assert.match(engine, /s\.length <= 500 \? s \+ "n" : s\.slice\(0, 500\) \+ `… \(jeszcze \$\{s\.length - 500\} cyfr\)n`;/);
  assert.match(engine, /if \(typeof v === "bigint"\) return fmtBigInt\(v\);/);
  assert.match(engine, /if \(typeof val === "bigint"\) return fmtBigInt\(val\);/);
  // a long typed-array constructor name clips like long text, empty -> TypedArray
  assert.match(engine, /const fmtView = \(v\) => `\$\{clipText\(v\.constructor\?\.name \|\| "TypedArray"\)\}/);
  // boxed primitives show their value: String is not an index object,
  // Number(NaN) is not null, Symbol is not {}, BigInt keeps its n
  assert.match(engine, /if \(val instanceof String\) return clipText\(String\(val\)\);/);
  assert.match(engine, /if \(val instanceof Number\) return Number\.isFinite\(Number\(val\)\) \? Number\(val\) : String\(val\);/);
  assert.match(engine, /if \(val instanceof Boolean\) return val\.valueOf\(\);/);
  assert.match(engine, /if \(val instanceof BigInt\) return fmtBigInt\(val\.valueOf\(\)\);/);
  assert.match(engine, /if \(val instanceof Symbol\) return clipText\(String\(val\.valueOf\(\)\)\);/);
  assert.doesNotMatch(engine, /\.slice\(0, 20\)\)/);
});

test('fmt shows track generator and RTC script transformer labels instead of {}', () => {
  // plain labels only; generator is a MediaStreamTrack subclass, so its
  // check must come first; never touch writable/readable/options or
  // generate key frames while formatting
  for (const name of ['MediaStreamTrackGenerator', 'RTCRtpScriptTransformer'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof MediaStreamTrackGenerator') < engine.indexOf('v instanceof MediaStreamTrack)'));
  assert.doesNotMatch(engine, /(MediaStreamTrackGenerator|RTCRtpScriptTransformer)[^;]*v\.(writable|readable|options|generateKeyFrame|sendKeyFrameRequest)\b/);
});

test('fmt shows trusted type and highlight labels instead of {}', () => {
  // plain labels only; never read the trusted HTML/script/URL content or
  // iterate highlight ranges while formatting
  for (const name of ['TrustedHTML', 'TrustedScript', 'TrustedScriptURL', 'Highlight', 'HighlightRegistry'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(TrustedHTML|TrustedScript|TrustedScriptURL|Highlight|HighlightRegistry)[^;]*v\.(toString|size|forEach|entries|values|keys|get|has|set|delete|clear|add)\b/);
});

test('fmt shows scroll timeline and URL pattern labels instead of {}', () => {
  // plain labels only; View/ScrollTimeline are AnimationTimeline
  // subclasses, so they must come first; never read scroll source,
  // range or progress, pattern syntax, or match URLs while formatting
  for (const name of ['ViewTimeline', 'ScrollTimeline', 'URLPattern'])
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof ViewTimeline') < engine.indexOf('v instanceof ScrollTimeline'));
  assert.ok(engine.indexOf('v instanceof ScrollTimeline') < engine.indexOf('v instanceof AnimationTimeline'));
  assert.doesNotMatch(engine, /(ViewTimeline|ScrollTimeline|URLPattern)[^;]*v\.(source|axis|startOffset|endOffset|subject|currentTime|protocol|username|password|hostname|port|pathname|search|hash|test|exec)\b/);
});

test('fmt shows CSS Typed OM value and style map labels instead of {}', () => {
  // plain labels only; subclasses before bases; never read value, unit,
  // operator, variable or declarations while formatting
  const names = ['CSSUnitValue', 'CSSMathValue', 'CSSNumericValue', 'CSSKeywordValue',
    'CSSUnparsedValue', 'CSSVariableReferenceValue', 'CSSTransformValue',
    'CSSPositionValue', 'CSSImageValue', 'CSSRGB', 'CSSHSL', 'CSSHWB',
    'CSSLab', 'CSSLCH', 'CSSOKLab', 'CSSOKLCH', 'CSSColor',
    'CSSColorValue', 'CSSStyleValue',
    'StylePropertyMap', 'StylePropertyMapReadOnly'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof CSSUnitValue') < engine.indexOf('v instanceof CSSNumericValue'));
  assert.ok(engine.indexOf('v instanceof CSSMathValue') < engine.indexOf('v instanceof CSSNumericValue'));
  assert.ok(engine.indexOf('v instanceof CSSNumericValue') < engine.indexOf('v instanceof CSSStyleValue'));
  assert.ok(engine.indexOf('v instanceof CSSPositionValue') < engine.indexOf('v instanceof CSSStyleValue'));
  assert.ok(engine.indexOf('v instanceof CSSImageValue') < engine.indexOf('v instanceof CSSStyleValue'));
  assert.ok(engine.indexOf('v instanceof CSSRGB') < engine.indexOf('v instanceof CSSColorValue'));
  assert.ok(engine.indexOf('v instanceof CSSHSL') < engine.indexOf('v instanceof CSSColorValue'));
  assert.ok(engine.indexOf('v instanceof CSSHWB') < engine.indexOf('v instanceof CSSColorValue'));
  assert.ok(engine.indexOf('v instanceof CSSLab') < engine.indexOf('v instanceof CSSColorValue'));
  assert.ok(engine.indexOf('v instanceof CSSLCH') < engine.indexOf('v instanceof CSSColorValue'));
  assert.ok(engine.indexOf('v instanceof CSSOKLab') < engine.indexOf('v instanceof CSSColorValue'));
  assert.ok(engine.indexOf('v instanceof CSSOKLCH') < engine.indexOf('v instanceof CSSColorValue'));
  assert.ok(engine.indexOf('v instanceof CSSColor)') < engine.indexOf('v instanceof CSSColorValue'));
  assert.ok(engine.indexOf('v instanceof CSSColorValue') < engine.indexOf('v instanceof CSSStyleValue'));
  assert.ok(engine.indexOf('v instanceof StylePropertyMap)') < engine.indexOf('v instanceof StylePropertyMapReadOnly'));
  assert.doesNotMatch(engine, /(CSSUnitValue|CSSMathValue|CSSNumericValue|CSSKeywordValue|CSSUnparsedValue|CSSVariableReferenceValue|CSSTransformValue|CSSPositionValue|CSSImageValue|CSSRGB|CSSHSL|CSSHWB|CSSLab|CSSLCH|CSSOKLab|CSSOKLCH|CSSColor|CSSColorValue|CSSStyleValue|StylePropertyMap|StylePropertyMapReadOnly)[^;]*v\.(value|unit|operator|values|variable|fallback|channels|alpha|colorSpace|r|g|b|h|s|l|w|a|c|toString|get|getAll|has|set|append|delete|clear|entries|keys|forEach|size|length)\b/);
});

test('fmt shows CSS math subclass and transform component labels instead of {}', () => {
  // plain labels only; math subclasses before CSSMathValue and transform
  // components before CSSTransformComponent; never read operands, bounds,
  // angles, axes, matrix or array entries while formatting
  const names = ['CSSMathSum', 'CSSMathProduct', 'CSSMathNegate', 'CSSMathInvert',
    'CSSMathMin', 'CSSMathMax', 'CSSMathClamp', 'CSSNumericArray', 'CSSPerspective',
    'CSSRotate', 'CSSScale', 'CSSTranslate', 'CSSSkew', 'CSSSkewX', 'CSSSkewY',
    'CSSMatrixComponent', 'CSSTransformComponent'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof CSSMathClamp') < engine.indexOf('v instanceof CSSMathValue'));
  assert.ok(engine.indexOf('v instanceof CSSMatrixComponent') < engine.indexOf('v instanceof CSSTransformComponent'));
  assert.ok(engine.indexOf('v instanceof CSSSkewY') < engine.indexOf('v instanceof CSSTransformComponent'));
  assert.doesNotMatch(engine, /(CSSMathSum|CSSMathProduct|CSSMathNegate|CSSMathInvert|CSSMathMin|CSSMathMax|CSSMathClamp|CSSNumericArray|CSSPerspective|CSSRotate|CSSScale|CSSTranslate|CSSSkew|CSSSkewX|CSSSkewY|CSSMatrixComponent|CSSTransformComponent)[^;]*v\.(values|lower|upper|value|angle|ax|ay|x|y|z|matrix|is2D|toString|length|forEach|entries|keys)\b/);
});

test('fmt shows performance entry subclass labels instead of {}', () => {
  // plain labels only; subclasses before PerformanceEntry and navigation
  // before resource timing; never read name, times, resource address,
  // shift value or element while formatting
  const names = ['PerformanceNavigationTiming', 'PerformanceResourceTiming',
    'PerformanceMark', 'PerformanceMeasure', 'PerformancePaintTiming',
    'PerformanceLongTaskTiming', 'TaskAttributionTiming', 'LayoutShift',
    'LargestContentfulPaint', 'PerformanceEventTiming',
    'LongAnimationFrameTiming', 'PerformanceScriptTiming',
    'PerformanceElementTiming', 'PerformanceTiming',
    'PerformanceNavigation', 'VisibilityStateEntry',
    'LayoutShiftAttribution', 'PerformanceServerTiming'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof PerformanceNavigationTiming') < engine.indexOf('v instanceof PerformanceResourceTiming'));
  assert.ok(engine.indexOf('v instanceof LargestContentfulPaint') < engine.indexOf('v instanceof PerformanceEntry)'));
  assert.ok(engine.indexOf('v instanceof PerformanceEventTiming') < engine.indexOf('v instanceof PerformanceEntry)'));
  assert.ok(engine.indexOf('v instanceof LongAnimationFrameTiming') < engine.indexOf('v instanceof PerformanceEntry)'));
  assert.ok(engine.indexOf('v instanceof PerformanceScriptTiming') < engine.indexOf('v instanceof PerformanceEntry)'));
  assert.ok(engine.indexOf('v instanceof PerformanceElementTiming') < engine.indexOf('v instanceof PerformanceEntry)'));
  assert.ok(engine.indexOf('v instanceof VisibilityStateEntry') < engine.indexOf('v instanceof PerformanceEntry)'));
  assert.doesNotMatch(engine, /(PerformanceNavigationTiming|PerformanceResourceTiming|PerformanceMark|PerformanceMeasure|PerformancePaintTiming|PerformanceLongTaskTiming|TaskAttributionTiming|LayoutShift|LargestContentfulPaint|PerformanceEventTiming|LongAnimationFrameTiming|PerformanceScriptTiming|PerformanceElementTiming|PerformanceTiming|PerformanceNavigation|VisibilityStateEntry|LayoutShiftAttribution|PerformanceServerTiming)[^;]*v\.(node|previousRect|currentRect|description|navigationStart|redirectCount|type|name|entryType|startTime|duration|detail|initiatorType|nextHopProtocol|renderTime|loadTime|size|id|url|value|hadRecentInput|sources|element|attribution|processingStart|processingEnd|interactionId|cancelable|target|blockingDuration|renderStart|styleAndLayoutStart|firstUIEventTimestamp|scripts|invoker|invokerType|sourceURL|sourceFunctionName|sourceCharPosition|forcedStyleAndLayoutDuration|pauseDuration|windowAttribution|identifier|intersectionRect|naturalHeight|naturalWidth|toJSON)\b/);
});

test('fmt shows CSS rule subclass labels instead of {}', () => {
  // plain labels only; subclasses before CSSRule and grouping rules
  // before CSSGroupingRule; never read selector, text, import address
  // or declarations while formatting
  const names = ['CSSStyleRule', 'CSSMediaRule', 'CSSSupportsRule',
    'CSSLayerBlockRule', 'CSSContainerRule', 'CSSScopeRule',
    'CSSStartingStyleRule', 'CSSKeyframesRule', 'CSSKeyframeRule',
    'CSSImportRule', 'CSSFontFaceRule', 'CSSPageRule', 'CSSNamespaceRule',
    'CSSCounterStyleRule', 'CSSLayerStatementRule', 'CSSPropertyRule',
    'CSSPositionTryRule', 'CSSFontFeatureValuesRule',
    'CSSFontPaletteValuesRule', 'CSSFunctionRule', 'CSSMarginRule',
    'CSSNestedDeclarations', 'CSSViewTransitionRule', 'CSSConditionRule',
    'CSSGroupingRule'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof CSSMediaRule') < engine.indexOf('v instanceof CSSConditionRule'));
  assert.ok(engine.indexOf('v instanceof CSSConditionRule') < engine.indexOf('v instanceof CSSGroupingRule'));
  assert.ok(engine.indexOf('v instanceof CSSGroupingRule') < engine.indexOf('v instanceof CSSRule)'));
  assert.doesNotMatch(engine, /(CSSStyleRule|CSSMediaRule|CSSSupportsRule|CSSLayerBlockRule|CSSContainerRule|CSSScopeRule|CSSStartingStyleRule|CSSKeyframesRule|CSSKeyframeRule|CSSImportRule|CSSFontFaceRule|CSSPageRule|CSSNamespaceRule|CSSCounterStyleRule|CSSLayerStatementRule|CSSPropertyRule|CSSPositionTryRule|CSSFontFeatureValuesRule|CSSFontPaletteValuesRule|CSSFunctionRule|CSSMarginRule|CSSNestedDeclarations|CSSViewTransitionRule|CSSConditionRule|CSSGroupingRule)[^;]*v\.(selectorText|cssText|style|href|media|conditionText|name|keyText|layerName|namespaceURI|prefix|syntax|inherits|initialValue|cssRules|insertRule|deleteRule|navigation|types)\b/);
});

test('fmt shows CSS animation subclass labels instead of {}', () => {
  // plain labels only; CSS subclasses before Animation and keyframe
  // effect before AnimationEffect; never read animation name, transition
  // property, target or keyframes while formatting
  const names = ['CSSAnimation', 'CSSTransition', 'AnimationEffect'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof CSSAnimation') < engine.indexOf('v instanceof Animation)'));
  assert.ok(engine.indexOf('v instanceof CSSTransition') < engine.indexOf('v instanceof Animation)'));
  assert.ok(engine.indexOf('v instanceof KeyframeEffect') < engine.indexOf('v instanceof AnimationEffect)'));
  assert.doesNotMatch(engine, /(CSSAnimation|CSSTransition|AnimationEffect)[^;]*v\.(animationName|transitionProperty|target|getKeyframes|setKeyframes|getTiming|updateTiming|pseudoElement|play|pause|cancel)\b/);
});

test('fmt shows XR layer and space labels instead of {}', () => {
  // plain labels only; layer subclasses before XRLayer and joint space
  // before XRSpace; never read pose, matrix, room polygon, hand joints
  // or hit-test results while formatting
  const names = ['XRWebGLLayer', 'XRQuadLayer', 'XRCylinderLayer',
    'XREquirectLayer', 'XRCubeLayer', 'XRProjectionLayer', 'XRLayer',
    'XRJointSpace', 'XRSpace', 'XRHand', 'XRInputSourceArray',
    'XRHitTestSource', 'XRHitTestResult', 'XRRay', 'XRAnchor',
    'XRPlane', 'XRMesh'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof XRQuadLayer') < engine.indexOf('v instanceof XRLayer)'));
  assert.ok(engine.indexOf('v instanceof XRJointSpace') < engine.indexOf('v instanceof XRSpace)'));
  assert.doesNotMatch(engine, /(XRWebGLLayer|XRQuadLayer|XRCylinderLayer|XREquirectLayer|XRCubeLayer|XRProjectionLayer|XRLayer|XRJointSpace|XRSpace|XRHand|XRInputSourceArray|XRHitTestSource|XRHitTestResult|XRRay|XRAnchor|XRPlane|XRMesh)[^;]*v\.(transform|matrix|boundsGeometry|get|values|createAnchor|delete|destroy|getPose|getHitTestResults|origin|direction|polygon|vertices|indices|jointName|handedness)\b/);
});

test('fmt shows SVG geometry and list labels instead of {}', () => {
  // plain labels only; never read coordinates, matrix, length, angle,
  // point/transform lists or animated attribute values while formatting
  const names = ['SVGLength', 'SVGAngle', 'SVGNumber', 'SVGPoint',
    'SVGMatrix', 'SVGRect', 'SVGTransform', 'SVGLengthList',
    'SVGNumberList', 'SVGPointList', 'SVGStringList', 'SVGTransformList',
    'SVGAnimatedLength', 'SVGAnimatedAngle', 'SVGAnimatedNumber',
    'SVGAnimatedInteger', 'SVGAnimatedBoolean', 'SVGAnimatedString',
    'SVGAnimatedEnumeration', 'SVGAnimatedRect',
    'SVGAnimatedTransformList', 'SVGAnimatedLengthList',
    'SVGAnimatedNumberList', 'SVGAnimatedPreserveAspectRatio',
    'SVGPreserveAspectRatio'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(SVGLength|SVGAngle|SVGNumber|SVGPoint|SVGMatrix|SVGRect|SVGTransform|SVGLengthList|SVGNumberList|SVGPointList|SVGStringList|SVGTransformList|SVGAnimatedLength|SVGAnimatedAngle|SVGAnimatedNumber|SVGAnimatedInteger|SVGAnimatedBoolean|SVGAnimatedString|SVGAnimatedEnumeration|SVGAnimatedRect|SVGAnimatedTransformList|SVGAnimatedLengthList|SVGAnimatedNumberList|SVGAnimatedPreserveAspectRatio|SVGPreserveAspectRatio)[^;]*v\.(x|y|width|height|a|b|c|d|e|f|value|valueInSpecifiedUnits|unitType|angle|numberOfItems|getItem|initialize|insertItemBefore|replaceItem|appendItem|removeItem|clear|baseVal|animVal|align|meetOrSlice|matrix|type|setMatrix|setTranslate|setScale|setRotate|setSkewX|setSkewY|convertToSpecifiedUnits|newValueSpecifiedUnits)\b/);
});

test('fmt shows drag item and static range labels instead of {}', () => {
  // plain labels only; never read drag kind/type, fetch the item file
  // or text, mutate the list, or read range containers and offsets
  const names = ['DataTransferItemList', 'DataTransferItem',
    'StaticRange', 'AbstractRange'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof StaticRange') < engine.indexOf('v instanceof AbstractRange)'));
  assert.ok(engine.indexOf('v instanceof Range)') < engine.indexOf('v instanceof AbstractRange)'));
  assert.doesNotMatch(engine, /(DataTransferItemList|DataTransferItem|StaticRange|AbstractRange)[^;]*v\.(kind|type|getAsFile|getAsString|webkitGetAsEntry|length|add|remove|clear|startContainer|startOffset|endContainer|endOffset|collapsed|commonAncestorContainer)\b/);
});

test('fmt shows source buffer and cue list labels instead of {}', () => {
  // plain labels only; never read list length, index into the list,
  // or look a cue up by id while formatting
  const names = ['SourceBufferList', 'TextTrackCueList'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(SourceBufferList|TextTrackCueList)[^;]*v\.(length|getCueById)\b/);
});

test('fmt shows image track labels instead of {}', () => {
  // plain labels only; never read track/frame counts, repetition
  // count, or the selected track while formatting
  const names = ['ImageTrackList', 'ImageTrack'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(ImageTrackList|ImageTrack)[^;]*v\.(length|selectedIndex|selectedTrack|frameCount|repetitionCount|animated)\b/);
});

test('fmt shows DTMF sender and RTP source labels instead of {}', () => {
  // plain labels only; never read the tone buffer, source id or
  // audio level, and never send tones while formatting
  const names = ['RTCDTMFSender', 'RTCRtpContributingSource', 'RTCRtpSynchronizationSource'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(RTCDTMFSender|RTCRtpContributingSource|RTCRtpSynchronizationSource)[^;]*v\.(toneBuffer|canInsertDTMF|insertDTMF|source|audioLevel|timestamp|rtpTimestamp)\b/);
});

test('fmt shows GPU compilation and adapter info labels instead of {}', () => {
  // plain labels only; never read the message text, shader position,
  // vendor or architecture while formatting
  const names = ['GPUCompilationInfo', 'GPUCompilationMessage', 'GPUAdapterInfo'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(GPUCompilationInfo|GPUCompilationMessage|GPUAdapterInfo)[^;]*v\.(messages|message|type|lineNum|linePos|offset|length|vendor|architecture|device|description)\b/);
});

test('fmt shows shape detector labels instead of {}', () => {
  // plain labels only; never read the code value, bounding box,
  // face landmarks or detected text, and never run detection
  const names = ['BarcodeDetector', 'FaceDetector', 'TextDetector', 'DetectedBarcode', 'DetectedFace', 'DetectedText'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(BarcodeDetector|FaceDetector|TextDetector|DetectedBarcode|DetectedFace|DetectedText)[^;]*v\.(detect|rawValue|format|boundingBox|cornerPoints|landmarks|text)\b/);
});

test('fmt shows window and screen labels instead of {}', () => {
  // plain labels only; never read size, position or screen names,
  // and never open a PiP window, show the keyboard or ask for screens
  const names = ['PictureInPictureWindow', 'DocumentPictureInPicture', 'VirtualKeyboard', 'ScreenDetails', 'ScreenDetailed', 'WindowControlsOverlay'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(PictureInPictureWindow|DocumentPictureInPicture|VirtualKeyboard|ScreenDetails|ScreenDetailed|WindowControlsOverlay)[^;]*v\.(width|height|left|top|label|window|requestWindow|show|hide|getScreenDetails|boundingRect|visible)\b/);
});


test('fmt shows browser helper labels instead of {}', () => {
  // plain labels only; never open the eyedropper, close anything,
  // schedule tasks, watch files or pick contacts
  const names = ['EyeDropper', 'CloseWatcher', 'Scheduler', 'LaunchQueue', 'FileSystemObserver', 'ContactsManager'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(EyeDropper|CloseWatcher|Scheduler|LaunchQueue|FileSystemObserver|ContactsManager)[^;]*v\.(open|close|destroy|postTask|yield|setConsumer|observe|disconnect|select|getProperties)\b/);
});


test('fmt shows DOM node labels instead of {}', () => {
  // plain labels only; never read text/comment content, fragment
  // children, doctype name or instruction data; subclasses first
  const names = ['ShadowRoot', 'DocumentFragment', 'DocumentType', 'ProcessingInstruction', 'CDATASection', 'Text', 'Comment', 'CharacterData'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof ShadowRoot') < engine.indexOf('v instanceof DocumentFragment'));
  assert.ok(engine.indexOf('v instanceof CDATASection') < engine.indexOf('v instanceof Text)'));
  assert.ok(engine.indexOf('v instanceof Comment') < engine.indexOf('v instanceof CharacterData'));
  assert.doesNotMatch(engine, /(ShadowRoot|DocumentFragment|DocumentType|ProcessingInstruction|CDATASection|Comment|CharacterData)[^;]*v\.(data|textContent|childNodes|children|name|target|host|mode)\b/);
});


test('fmt shows GPU error and capability labels instead of {}', () => {
  // plain labels only; never read error message, device-lost reason
  // or hardware limits/features; error subclasses first
  const names = ['GPUValidationError', 'GPUOutOfMemoryError', 'GPUInternalError', 'GPUPipelineError', 'GPUError', 'GPUDeviceLostInfo', 'GPUSupportedFeatures', 'GPUSupportedLimits'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof GPUValidationError') < engine.indexOf('v instanceof GPUError)'));
  assert.ok(engine.indexOf('v instanceof GPUPipelineError') < engine.indexOf('v instanceof GPUError)'));
  assert.doesNotMatch(engine, /(GPUValidationError|GPUOutOfMemoryError|GPUInternalError|GPUPipelineError|GPUDeviceLostInfo|GPUSupportedFeatures|GPUSupportedLimits)[^;]*v\.(message|reason|has|maxTextureDimension1D|maxBindGroups)\b/);
});


test('fmt shows pressure and task labels instead of {}', () => {
  // plain labels only; never read hardware pressure, task priority
  // or the controller signal; task signal before its base class
  const names = ['PressureObserver', 'PressureRecord', 'TaskController', 'TaskSignal'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.ok(engine.indexOf('v instanceof TaskSignal') < engine.indexOf('v instanceof AbortSignal'));
  assert.doesNotMatch(engine, /(PressureObserver|PressureRecord|TaskController|TaskSignal)[^;]*v\.(source|state|time|priority|signal)\b/);
});


test('fmt shows element internals and navigation labels instead of {}', () => {
  // plain labels only; never read form value, custom states, transition
  // types, destination url or history entry
  const names = ['ElementInternals', 'CustomStateSet', 'ViewTransitionTypeSet', 'NavigationTransition', 'NavigationActivation', 'NavigationDestination'];
  for (const name of names)
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
  assert.doesNotMatch(engine, /(ElementInternals|CustomStateSet|ViewTransitionTypeSet|NavigationTransition|NavigationActivation|NavigationDestination)[^;]*v\.(form|states|url|entry|from|navigationType|setFormValue|add|delete)\b/);
});


test('fmt shows otp identity and digital credential labels instead of generic', () => {
  // plain labels only, subclasses before Credential; never read the
  // one-time code, identity token, document data or credential id
  const names = ['OTPCredential', 'IdentityCredential', 'DigitalCredential'];
  for (const name of names) {
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
    assert.ok(engine.indexOf(`v instanceof ${name}`) < engine.indexOf('v instanceof Credential)'));
  }
  assert.doesNotMatch(engine, /(OTPCredential|IdentityCredential|DigitalCredential)[^;]*v\.(code|token|data|id|type)\b/);
});


test('fmt shows authenticator response labels instead of {}', () => {
  // plain labels only, subclasses before AuthenticatorResponse; never
  // read clientDataJSON, signature, attestation or user handle
  const names = ['AuthenticatorAssertionResponse', 'AuthenticatorAttestationResponse'];
  for (const name of names) {
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
    assert.ok(engine.indexOf(`v instanceof ${name}`) < engine.indexOf('v instanceof AuthenticatorResponse)'));
  }
  assert.match(engine, /if \(typeof AuthenticatorResponse !== "undefined" && v instanceof AuthenticatorResponse\)/);
  assert.doesNotMatch(engine, /(AuthenticatorAssertionResponse|AuthenticatorAttestationResponse|AuthenticatorResponse)[^;]*v\.(clientDataJSON|signature|attestationObject|authenticatorData|userHandle|getPublicKey|getAuthenticatorData)\b/);
});


test('fmt shows payment address and manager labels instead of {}', () => {
  // plain labels only; never read address fields, recipient, phone,
  // user hint or the payment instruments list
  const names = ['PaymentAddress', 'PaymentManager', 'PaymentInstruments'];
  for (const name of names) {
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
    assert.match(engine, new RegExp(`return "${name}";`));
  }
  assert.doesNotMatch(engine, /(PaymentAddress|PaymentManager|PaymentInstruments)[^;]*v\.(country|city|postalCode|addressLine|recipient|phone|organization|region|dependentLocality|sortingCode|userHint|instruments)\b/);
});


test('fmt shows disposable stack labels instead of {}', () => {
  // label plus disposed state only; never call dispose/defer/adopt/use/move
  const names = ['DisposableStack', 'AsyncDisposableStack'];
  for (const name of names) {
    assert.match(engine, new RegExp(`if \\(typeof ${name} !== "undefined" && v instanceof ${name}\\)`));
    assert.match(engine, new RegExp(`return v\\.disposed \\? "${name}\\(zwolniony\\)" : "${name}";`));
  }
  assert.doesNotMatch(engine, /(DisposableStack|AsyncDisposableStack)[^;]*v\.(dispose|defer|adopt|use|move|disposeAsync)\b/);
});


test('fmt shows ShadowRealm label instead of {}', () => {
  // plain label only; never evaluate code or import values for a preview
  assert.match(engine, /if \(typeof ShadowRealm !== "undefined" && v instanceof ShadowRealm\)/);
  assert.match(engine, /return "ShadowRealm";/);
  assert.doesNotMatch(engine, /ShadowRealm[^;]*v\.(evaluate|importValue)\b/);
});


test('fmt shows Temporal type and ISO value instead of plain text', () => {
  // type name plus ISO value only; never date arithmetic or zone conversion
  for (const name of ['Instant', 'ZonedDateTime', 'PlainDateTime', 'PlainDate', 'PlainTime', 'PlainYearMonth', 'PlainMonthDay', 'Duration']) {
    assert.match(engine, new RegExp(`"${name}"`));
  }
  assert.match(engine, /const fmtTemporal = \(v\) => \{/);
  assert.match(engine, /return `Temporal\.\$\{ctor\.name\}\(\$\{clipText\(v\.toString\(\)\)\}\)`;/);
  // root, nested value, nested original (toJSON ran first) and safe copy
  assert.match(engine, /const temporal = fmtTemporal\(v\); if \(temporal\) return temporal;/);
  assert.match(engine, /const temporal = fmtTemporal\(val\); if \(temporal\) return temporal;/);
  assert.match(engine, /const t = fmtTemporal\(orig\); if \(t\) return t;/);
  assert.match(engine, /const t = fmtTemporal\(v\); if \(t\) return t;/);
  assert.doesNotMatch(engine, /fmtTemporal[^;]*\.(add|subtract|until|since|withTimeZone|toZonedDateTime|toPlainDate|round|total)\b/);
});


test('fmt shows Intl.Locale tag instead of {}', () => {
  // Locale has no resolvedOptions/toJSON: tag from toString only,
  // never maximize/minimize or piece-by-piece language parsing
  assert.match(engine, /"DurationFormat", "Locale"/);
  assert.match(engine, /if \(ctor\.name === "Locale"\) return `Intl\.Locale\(\$\{clipText\(v\.toString\(\)\)\}\)`;/);
  assert.doesNotMatch(engine, /fmtIntl[^;]*\.(maximize|minimize)\b/);
});


test('fmt shows SuppressedError new and suppressed errors', () => {
  // name/message alone lose both sides; error/suppressed go through
  // the same shallow side formatter as cause, cycles via the path set
  assert.match(engine, /if \(typeof SuppressedError !== "undefined" && v instanceof SuppressedError\)/);
  assert.match(engine, /out \+= ` \[nowy: \$\{side\(v\.error\)\}; stłumiony: \$\{side\(v\.suppressed\)\}\]`;/);
  assert.match(engine, /if \("cause" in v\) out \+= ` \[przyczyna: \$\{side\(v\.cause\)\}\]`;/);
});


test('fmt shows WebTransport uni streams before base streams', () => {
  // receive/send streams subclass Readable/WritableStream, so their
  // own labels must come first; never read, write, cancel or close
  for (const name of ['WebTransportReceiveStream', 'WebTransportSendStream'])
    assert.match(engine, new RegExp(`v instanceof ${name}`));
  assert.ok(engine.indexOf('WebTransportReceiveStream') < engine.indexOf('v instanceof ReadableStream'));
  assert.ok(engine.indexOf('WebTransportSendStream') < engine.indexOf('v instanceof WritableStream'));
});
