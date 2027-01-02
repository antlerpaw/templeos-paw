// templeos-paw deheadless: shared browser shell for every src/ engine.
// Import this FIRST in a page (before the engine) so Buffer/process shims
// exist before engine top-level code runs. No new engine features here:
// this only renders demos + an export explorer around the real engine.

const enc = new TextEncoder();
const dec = new TextDecoder();

class PawBuffer extends Uint8Array {
  static from(data, encoding) {
    if (typeof data === "string") {
      if (encoding === "hex") {
        const clean = data.replace(/[^0-9a-fA-F]/g, "");
        const out = new PawBuffer(clean.length >> 1);
        for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
        return out;
      }
      if (encoding === "base64") {
        const bin = atob(data.replace(/\s/g, ""));
        const out = new PawBuffer(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
      }
      if (encoding === "latin1" || encoding === "binary") {
        const out = new PawBuffer(data.length);
        for (let i = 0; i < data.length; i++) out[i] = data.charCodeAt(i) & 0xff;
        return out;
      }
      return new PawBuffer(enc.encode(data));
    }
    if (data instanceof ArrayBuffer) return new PawBuffer(new Uint8Array(data));
    if (ArrayBuffer.isView(data)) return new PawBuffer(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return new PawBuffer(Uint8Array.from(data ?? []));
  }
  static alloc(size, fill = 0) { const b = new PawBuffer(size); if (fill) b.fill(typeof fill === "number" ? fill : 0); return b; }
  static allocUnsafe(size) { return new PawBuffer(size); }
  static concat(list, total) {
    const len = total ?? list.reduce((a, b) => a + b.length, 0);
    const out = new PawBuffer(len); let off = 0;
    for (const b of list) { out.set(b.subarray(0, len - off), off); off += b.length; if (off >= len) break; }
    return out;
  }
  static isBuffer(x) { return x instanceof PawBuffer; }
  static byteLength(s, encoding) { return PawBuffer.from(s, encoding).length; }
  static compare(a, b) { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; }
  toString(encoding = "utf8", start = 0, end = this.length) {
    const view = this.subarray(start, end);
    if (encoding === "hex") return [...view].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (encoding === "base64") { let s = ""; for (const b of view) s += String.fromCharCode(b); return btoa(s); }
    if (encoding === "latin1" || encoding === "binary") { let s = ""; for (const b of view) s += String.fromCharCode(b); return s; }
    return dec.decode(view);
  }
  slice(start, end) { return new PawBuffer(super.slice(start, end)); }
  subarray(start, end) { return new PawBuffer(super.subarray(start, end)); }
  equals(other) { return this.length === other.length && this.every((b, i) => b === other[i]); }
  compare(other) { return PawBuffer.compare(this, other); }
  write(string, offset = 0, encoding = "utf8") {
    if (typeof offset === "string") { encoding = offset; offset = 0; }
    const bytes = PawBuffer.from(string, encoding);
    const n = Math.min(bytes.length, this.length - offset);
    this.set(bytes.subarray(0, n), offset); return n;
  }
  fill(value, start = 0, end = this.length) {
    if (typeof value === "string") { const b = PawBuffer.from(value); for (let i = start; i < end; i++) this[i] = b[(i - start) % b.length]; return this; }
    return super.fill(value, start, end);
  }
  indexOf(value, byteOffset = 0) {
    if (typeof value === "number") return super.indexOf(value, byteOffset);
    const needle = typeof value === "string" ? PawBuffer.from(value) : value;
    outer: for (let i = byteOffset; i + needle.length <= this.length; i++) {
      for (let j = 0; j < needle.length; j++) if (this[i + j] !== needle[j]) continue outer;
      return i;
    }
    return -1;
  }
  includes(value, byteOffset) { return this.indexOf(value, byteOffset) !== -1; }
  copy(target, targetStart = 0, sourceStart = 0, sourceEnd = this.length) {
    const chunk = this.subarray(sourceStart, sourceEnd);
    target.set(chunk.subarray(0, target.length - targetStart), targetStart);
    return Math.min(chunk.length, target.length - targetStart);
  }
  #dv() { return new DataView(this.buffer, this.byteOffset, this.byteLength); }
  readUInt8(o = 0) { return this[o]; }
  readInt8(o = 0) { return this.#dv().getInt8(o); }
  readUInt16LE(o = 0) { return this.#dv().getUint16(o, true); }
  readUInt16BE(o = 0) { return this.#dv().getUint16(o, false); }
  readInt16LE(o = 0) { return this.#dv().getInt16(o, true); }
  readInt16BE(o = 0) { return this.#dv().getInt16(o, false); }
  readUInt32LE(o = 0) { return this.#dv().getUint32(o, true); }
  readUInt32BE(o = 0) { return this.#dv().getUint32(o, false); }
  readInt32LE(o = 0) { return this.#dv().getInt32(o, true); }
  readInt32BE(o = 0) { return this.#dv().getInt32(o, false); }
  readBigUInt64LE(o = 0) { return this.#dv().getBigUint64(o, true); }
  readBigUInt64BE(o = 0) { return this.#dv().getBigUint64(o, false); }
  readBigInt64LE(o = 0) { return this.#dv().getBigInt64(o, true); }
  readBigInt64BE(o = 0) { return this.#dv().getBigInt64(o, false); }
  readFloatLE(o = 0) { return this.#dv().getFloat32(o, true); }
  readFloatBE(o = 0) { return this.#dv().getFloat32(o, false); }
  readDoubleLE(o = 0) { return this.#dv().getFloat64(o, true); }
  readDoubleBE(o = 0) { return this.#dv().getFloat64(o, false); }
  writeUInt8(v, o = 0) { this[o] = v; return o + 1; }
  writeInt8(v, o = 0) { this.#dv().setInt8(o, v); return o + 1; }
  writeUInt16LE(v, o = 0) { this.#dv().setUint16(o, v, true); return o + 2; }
  writeUInt16BE(v, o = 0) { this.#dv().setUint16(o, v, false); return o + 2; }
  writeInt16LE(v, o = 0) { this.#dv().setInt16(o, v, true); return o + 2; }
  writeInt16BE(v, o = 0) { this.#dv().setInt16(o, v, false); return o + 2; }
  writeUInt32LE(v, o = 0) { this.#dv().setUint32(o, v, true); return o + 4; }
  writeUInt32BE(v, o = 0) { this.#dv().setUint32(o, v, false); return o + 4; }
  writeInt32LE(v, o = 0) { this.#dv().setInt32(o, v, true); return o + 4; }
  writeInt32BE(v, o = 0) { this.#dv().setInt32(o, v, false); return o + 4; }
  writeBigUInt64LE(v, o = 0) { this.#dv().setBigUint64(o, BigInt(v), true); return o + 8; }
  writeBigUInt64BE(v, o = 0) { this.#dv().setBigUint64(o, BigInt(v), false); return o + 8; }
  writeBigInt64LE(v, o = 0) { this.#dv().setBigInt64(o, BigInt(v), true); return o + 8; }
  writeBigInt64BE(v, o = 0) { this.#dv().setBigInt64(o, BigInt(v), false); return o + 8; }
  writeFloatLE(v, o = 0) { this.#dv().setFloat32(o, v, true); return o + 4; }
  writeFloatBE(v, o = 0) { this.#dv().setFloat32(o, v, false); return o + 4; }
  writeDoubleLE(v, o = 0) { this.#dv().setFloat64(o, v, true); return o + 8; }
  writeDoubleBE(v, o = 0) { this.#dv().setFloat64(o, v, false); return o + 8; }
  toJSON() { return { type: "Buffer", data: [...this] }; }
}
if (typeof globalThis.Buffer === "undefined") globalThis.Buffer = PawBuffer;
if (typeof globalThis.process === "undefined") {
  globalThis.process = {
    env: {}, argv: [], platform: "browser", version: "browser", pid: 1,
    cwd: () => "/", nextTick: (fn, ...a) => queueMicrotask(() => fn(...a)),
    hrtime: Object.assign((t) => { const now = performance.now() * 1e6; const s = Math.floor(now / 1e9); const ns = Math.floor(now % 1e9); return t ? [s - t[0], ns - t[1]] : [s, ns]; }, { bigint: () => BigInt(Math.floor(performance.now() * 1e6)) }),
    stdout: { write: (s) => console.log(String(s)) },
    stderr: { write: (s) => console.error(String(s)) },
    stdin: { on() {}, resume() {}, pause() {} },
    exit() {}, on() {}, cpuUsage: () => ({ user: 0, system: 0 }),
  };
}
export { PawBuffer };

const CSS = `
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
html,body{overscroll-behavior:none}
button,a,input,select,textarea{touch-action:manipulation}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
:focus-visible{outline:3px solid #b51e63;outline-offset:2px}
::selection{background:#f7a8c4;color:#3a1225}
html{scrollbar-color:#e75480 #ffe3f0}
@media (forced-colors:active){:focus-visible{outline-color:Highlight}button,input,select,textarea{border:1px solid ButtonText}}
@media (prefers-contrast:more){:focus-visible{outline-width:4px}button,input,select,textarea{border:2px solid currentColor}}
body{box-sizing:border-box;padding-top:env(safe-area-inset-top);padding-right:env(safe-area-inset-right);padding-bottom:env(safe-area-inset-bottom);padding-left:env(safe-area-inset-left)}
input,select,textarea{max-width:100%}
body{overflow-wrap:break-word}
h1,h2,h3{text-wrap:balance}
p,li{text-wrap:pretty;hyphens:auto}
html{scrollbar-gutter:stable}
a{text-underline-offset:.18em;text-decoration-thickness:.08em}
textarea,pre,code{tab-size:2}
:where(input[type=checkbox],input[type=radio],input[type=range],progress){accent-color:#d6336c}
::marker{color:#d6336c}
@media(hover:hover) and (pointer:fine){:where(button:not(:disabled)):hover{transform:translateY(-1px);box-shadow:0 2px 0 rgba(214,51,108,.35)}}
:where(button:not(:disabled),summary,select,label[for]){cursor:pointer}:where(button:disabled){cursor:not-allowed}
:where(button,summary){-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
:where(input,textarea){caret-color:#e75480}
@media print{body{background:#fff!important;color:#000}button,input,select,textarea,.skip,nav[aria-label="powrót"],nav.toc{display:none!important}canvas{max-width:100%;height:auto}a{color:#000}}
::placeholder{color:#8a4a6a;opacity:1}
.skip{position:absolute;left:12px;top:-60px;z-index:99;background:#fff;color:#b51e63;font-weight:800;padding:12px 16px;border:3px solid #b51e63;border-radius:999px;transition:top .15s}.skip:focus{top:12px}
body{margin:0;font-family:ui-rounded,"Hiragino Maru Gothic ProN",system-ui,sans-serif,"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji";color:#4a2c3a;background:linear-gradient(#bfe7ff 0 30%,#ffe3f0 68%,#fff6df);min-height:100dvh}
header,main,footer{width:min(980px,100%);margin:auto;padding:14px}
header{text-align:center;padding-top:24px}
h1{margin:6px 0;font-size:clamp(28px,7vw,48px);color:#7a2e5a;text-shadow:3px 3px 0 #fff}
.tag{background:#ffffffcc;display:inline-block;padding:7px 15px;border:3px solid #4a2c3a;border-radius:999px;box-shadow:3px 3px 0 #4a2c3a;line-height:1.45;max-width:100%}
a.back{color:#b51e63;font-weight:800;text-decoration:none;display:inline-flex;align-items:center;min-height:44px;padding:6px 10px}
.panel{background:#fffdf7;border:3px solid #4a2c3a;border-radius:22px;box-shadow:5px 5px 0 #4a2c3a;padding:14px;margin:14px 0}
.panel h2{margin:0 0 10px;font-size:20px;color:#7a2e5a}
.controls{display:flex;flex-wrap:wrap;gap:9px;margin:10px 0}
button.act,select{font:inherit;font-weight:800;color:#4a2c3a;background:#ffd9ea;border:3px solid #4a2c3a;border-radius:999px;padding:9px 15px;box-shadow:3px 3px 0 #4a2c3a;cursor:pointer;min-height:48px}
button.act:active{transform:translate(2px,2px);box-shadow:1px 1px 0 #4a2c3a}
button.act:disabled{opacity:.5}
textarea,input[type=text],input[type=number]{caret-color:#b51e63;width:100%;font:16px ui-monospace,monospace;border:3px solid #4a2c3a;border-radius:14px;padding:10px;background:#fff;color:#4a2c3a}
textarea{min-height:84px;resize:vertical}
label{font-weight:800;display:block;margin:8px 0 4px}
#out,#log{white-space:pre-wrap;word-break:break-word;font:14px/1.55 ui-monospace,monospace;background:#2b1a26;color:#ffe3f0;border-radius:14px;padding:12px;min-height:90px;max-height:46dvh;overflow:auto}
canvas#cv{width:100%;max-width:640px;aspect-ratio:4/3;background:#fff6df;border:3px solid #4a2c3a;border-radius:14px;display:block;margin:auto;touch-action:manipulation}
.exports{display:flex;flex-wrap:wrap;gap:6px;max-height:300px;overflow:auto}.exports:empty{display:none}
.exports button{font:13px ui-monospace,monospace;background:#e8f6ff;border:2px solid #4a2c3a;border-radius:999px;padding:10px 12px;cursor:pointer;min-height:44px}
.exports button.cls{background:#ffe9b8}.exports button.val{background:#e6ffe9}
.small{font-size:13px;line-height:1.55}
#extra{overflow:auto;max-height:60dvh}#extra:empty{display:none}
table{border-collapse:collapse;width:100%;font-size:14px}caption{caption-side:top;text-align:left;font-size:13px;padding:4px 2px;color:#7a2e5a}td,th{border:2px solid #e5b8cf;padding:5px 8px;text-align:left;word-break:break-word}
.bar-row{display:grid;grid-template-columns:minmax(90px,1fr) 2fr auto;gap:8px;align-items:center;margin:5px 0;font-size:14px}
.bar{height:18px;background:#ffe3f0;border:2px solid #4a2c3a;border-radius:999px;overflow:hidden}.bar i{display:block;height:100%;background:linear-gradient(90deg,#ff9ec7,#7ad9c2)}
footer{text-align:center;font-size:13px;opacity:.85}
@media (prefers-reduced-motion: reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;

// ucieta lista ma mowic, ile jeszcze zostalo, nie znikac po cichu
const first20 = (items, size) => size > 20 ? [...items.slice(0, 20), `… (jeszcze ${size - 20})`] : items;
// dlugi tekst tez ma mowic, ile ukryto, zamiast zjadac caly wynik do
// uciecia po 6000 znakow; ciecie nie rozrywa pary surrogate
const clipText = (t) => {
  if (t.length <= 500) return t;
  const cut = t.slice(0, /[\uD800-\uDBFF]/.test(t[499]) ? 499 : 500);
  return cut + `… (jeszcze ${t.length - cut.length} znaków)`;
};

// bardzo duzy BigInt tez tnie sie z markerem, a sufiks n zostaje widoczny
const fmtBigInt = (v) => {
  const s = v.toString();
  return s.length <= 500 ? s + "n" : s.slice(0, 500) + `… (jeszcze ${s.length - 500} cyfr)n`;
};

// dluga nazwa konstruktora tablicy typowanej (podklasa) tez tnie sie jak
// dlugi tekst, a pusta nazwa pokazuje sie jako TypedArray zamiast pustki
// proxy na tablicy typowanej nie przechodzi ArrayBuffer.isView, wiec JSON
// pokazywal ja jako zwykly obiekt indeksow; instanceof bazy TypedArray
// lapie ja tak samo jak prawdziwa, a fmtView bez slotow rzuca do markera
const isTypedArray = (v) => v instanceof Object.getPrototypeOf(Uint8Array);
const fmtView = (v) => `${clipText(v.constructor?.name || "TypedArray")}(${v.length}) [${[...v.subarray(0, 32)].join(",")}${v.length > 32 ? `,… (jeszcze ${v.length - 32})` : ""}]`;

// getter rzucajacy wyjatek zabija caly JSON.stringify (catch pokazuje
// [object Object] i sasiedzi znikaja) — taki obiekt/tablica ida przez
// bezpieczna kopie, a rzucajace pole pokazuje marker zamiast wyniku
const hasGetter = (v) => { try { return Object.values(Object.getOwnPropertyDescriptors(v)).some((d) => d.get); } catch { return false; } };

// toJSON jest wolane przez JSON przed replacerem, wiec rzucajace toJSON
// (albo getter toJSON) zabija caly wynik tak samo jak rzucajacy getter —
// rodzic idzie przez bezpieczna kopie i rozwiazuje toJSON dziecka sam:
// dobre toJSON daje swoj wynik jak dotad, rzucajace pokazuje marker,
// a sasiedzi zostaja. Date ma wlasny marker, wiec jej toJSON nie wolamy
const hasToJSON = (v) => { try { if (v instanceof Date) { try { v.getTime(); return false; } catch { return true; } } return !!v && (typeof v === "object" || typeof v === "function") && typeof v.toJSON === "function"; } catch { return true; } };
// cofniete proxy zagniezdzone rzuca przy kazdym odczycie, nie tylko
// toJSON, wiec pokazuje marker korzenia "[obiekt rzuca]"; sam rzucajacy
// getter toJSON (klucze czytelne) dalej pokazuje "[toJSON rzuca]"
const resolveToJSON = (v, k) => {
  // URL przez toJSON gubi typ i pokazuje sam href jak zwykly tekst
  try { if (v instanceof URL) return `URL(${clipText(v.href)})`; } catch { return "[obiekt rzuca]"; }
  // Temporal tak samo: toJSON zamienia go w sam tekst ISO bez nazwy typu
  try { const t = fmtTemporal(v); if (t) return t; } catch { return "[obiekt rzuca]"; }
  if (!hasToJSON(v)) return v;
  let tj;
  try { tj = v.toJSON; } catch {
    try { if (!ArrayBuffer.isView(v) && !(v instanceof String) && (!Array.isArray(v) || v.length <= 1000)) Object.keys(v); }
    catch { return "[obiekt rzuca]"; }
    return "[toJSON rzuca]";
  }
  try { return tj.call(v, k); } catch { return "[toJSON rzuca]"; }
};
// odczyt pola tez moze rzucac bez gettera w deskryptorze (trap get proxy):
// sonda childToJSON juz czyta kazde pole, wiec rzucajacy odczyt znaczy
// bezpieczna kopie rodzica — pole dostaje marker, a sasiedzi zostaja,
// zamiast calego wyniku w [object Object]
const childToJSON = (val, keys) => keys.some((k) => { try { return hasToJSON(val[k]); } catch { return true; } });

// AggregateError gubi liste bledow w samym name/message, a to sedno wyniku;
// lista plytka (bez fmt, wiec obiekt z rodzicem nie zapetla), glebokosc
// zagniezdzonych AggregateError ograniczona, samoodniesienie to cykl.
// Error.cause tak samo znika (nieenumerowalny), a lancuch przyczyn to
// sedno wyniku; sciezka przodkow lapie cykle cause i listy, wspoldzielony
// blad w dwoch galeziach to nie cykl, bo wpis znika po powrocie z galezi
const fmtError = (v, depth = 0, path = new Set()) => {
  if (path.has(v)) return "[cykl]";
  path.add(v);
  try {
    const base = `${clipText(String(v.name))}: ${clipText(String(v.message))}`;
    let out = base;
    if (typeof AggregateError !== "undefined" && v instanceof AggregateError && Array.isArray(v.errors)) {
      const errs = v.errors;
      if (depth >= 2) out = `${base} [błędów: ${errs.length}]`;
      else {
        const shown = errs.slice(0, 5).map((e) => {
          try {
            if (e === v) return "[cykl]";
            if (e instanceof Error) return fmtError(e, depth + 1, path);
            if (typeof e === "string") return clipText(e);
            if (e === null || e === undefined || typeof e !== "object") return clipText(String(e));
            return clipText(e.constructor?.name || "obiekt");
          } catch { return "[obiekt rzuca]"; }
        });
        if (errs.length > 5) shown.push(`… (jeszcze ${errs.length - 5})`);
        out = `${base} [błędów: ${errs.length}${shown.length ? ": " + shown.join("; ") : ""}]`;
      }
    }
    // jedna droga dla przyczyny i obu stron SuppressedError: blad
    // rekurencyjnie (sciezka lapie cykle), reszta plytko jak lista wyzej
    const side = (c) => {
      if (c instanceof Error) return depth >= 5 ? "…" : fmtError(c, depth + 1, path);
      if (typeof c === "string") return clipText(c);
      if (c === null || c === undefined || typeof c !== "object") return clipText(String(c));
      return clipText(c.constructor?.name || "obiekt");
    };
    // SuppressedError tez gubi sedno w samym name/message: nowy blad
    // i stlumiony (error/suppressed, nieenumerowalne) to caly wynik
    try {
      if (typeof SuppressedError !== "undefined" && v instanceof SuppressedError)
        out += ` [nowy: ${side(v.error)}; stłumiony: ${side(v.suppressed)}]`;
    } catch { out += " [stłumiony: [obiekt rzuca]]"; }
    try {
      if ("cause" in v) out += ` [przyczyna: ${side(v.cause)}]`;
    } catch { out += " [przyczyna: [obiekt rzuca]]"; }
    return out;
  } finally { path.delete(v); }
};

// generator/iterator nie ma kluczy, wiec JSON pokazywal puste {}; nie
// wolno go zuzyc samym wyswietleniem, wiec tylko etykieta z tagu albo
// protokolu, bez wolania next/Symbol.iterator. Samo next nie wystarczy:
// obiekt stanu gry tez moze miec pole next, a to nie iterator
const fmtIterator = (v) => {
  // rzucajacy getter next/tag nie zabija pol obiektu: to nie iterator
  // do pokazania, wiec null i zwykla droga JSON pokazuje reszte
  try {
    if (!v || typeof v !== "object" || typeof v.next !== "function") return null;
    const tag = v[Symbol.toStringTag];
    if (typeof tag === "string" && /(^| )(AsyncGenerator|Generator|Iterator Helper|Iterator)$/.test(tag)) return `[${clipText(tag)}]`;
    if (typeof v[Symbol.asyncIterator] === "function") return "[AsyncIterator]";
    if (typeof v[Symbol.iterator] === "function") return "[Iterator]";
  } catch { return null; }
  return null;
};

// obiekty Intl nie maja kluczy, wiec JSON pokazywal puste {}; etykieta
// z konstruktora i locale z resolvedOptions, bez formatowania czegokolwiek.
// Sam tag nie wystarczy: zwykly obiekt moze go podrobic i stracilby pola,
// wiec instanceof prawdziwego konstruktora Intl (DurationFormat tylko
// tam, gdzie istnieje). Proxy bez slotow rzuca do markera wyzej.
// Intl.Locale nie ma resolvedOptions ani toJSON: sam tag z toString,
// bez maximize/minimize i bez czytania skladni jezyka po kawalku
const INTL_CTORS = typeof Intl === "undefined" ? [] :
  ["NumberFormat", "DateTimeFormat", "Collator", "PluralRules", "ListFormat", "RelativeTimeFormat", "Segmenter", "DisplayNames", "DurationFormat", "Locale"]
    .map((n) => Intl[n]).filter((c) => typeof c === "function");
const fmtIntl = (v) => {
  const ctor = INTL_CTORS.find((c) => v instanceof c);
  if (!ctor) return null;
  if (ctor.name === "Locale") return `Intl.Locale(${clipText(v.toString())})`;
  let locale = "";
  try { locale = v.resolvedOptions()?.locale || ""; } catch { locale = ""; }
  return `Intl.${ctor.name}(${clipText(String(locale))})`;
};

// obiekty Temporal tez nie maja kluczy, a toJSON zamienia je w sam tekst
// ISO, wiec wynik silnika wygladal jak zwykly tekst: nazwa typu i wartosc
// ISO z toString, bez arytmetyki dat (add/subtract/until/since) i bez
// konwersji stref. Sam tag nie wystarczy, wiec instanceof prawdziwego
// konstruktora Temporal; proxy bez slotow rzuca do markera wyzej
const TEMPORAL_CTORS = typeof Temporal === "undefined" ? [] :
  ["Instant", "ZonedDateTime", "PlainDateTime", "PlainDate", "PlainTime", "PlainYearMonth", "PlainMonthDay", "Duration"]
    .map((n) => Temporal[n]).filter((c) => typeof c === "function");
const fmtTemporal = (v) => {
  const ctor = TEMPORAL_CTORS.find((c) => v instanceof c);
  if (!ctor) return null;
  return `Temporal.${ctor.name}(${clipText(v.toString())})`;
};

// Headers/FormData/Blob/File tez nie maja kluczy, wiec JSON pokazywal
// puste {}; etykieta z tego, co widac bez czytania tresci: Blob/File
// rozmiar i typ (File tez nazwa), Headers tylko nazwy (wartosci moga
// byc sekretem, np. Authorization), FormData klucze i wartosci tekstowe
// albo etykieta pliku. Listy ucina sie na 20 z markerem, bez liczenia
// calej kolekcji. Proxy bez slotow rzuca do markera wyzej
const fmtBlob = (v) => typeof File !== "undefined" && v instanceof File
  ? `File(${clipText(v.name)}, ${v.size} B${v.type ? `, ${clipText(v.type)}` : ""})`
  : `Blob(${v.size} B${v.type ? `, ${clipText(v.type)}` : ""})`;
const fmtWeb = (v) => {
  if (typeof Blob !== "undefined" && v instanceof Blob) return fmtBlob(v);
  // Request/Response/AbortSignal tez nie maja kluczy: metoda+adres bez
  // naglowkow (sekret), status bez czytania body, sygnal bez wolania czegos
  if (typeof Request !== "undefined" && v instanceof Request)
    return `Request(${clipText(v.method)} ${clipText(v.url)})`;
  if (typeof Response !== "undefined" && v instanceof Response)
    return `Response(${v.status}${v.statusText ? ` ${clipText(v.statusText)}` : ""}${v.bodyUsed ? ", body zuzyte" : ""})`;
  // obserwator cisnienia sprzetu i jego rekord oraz kontroler zadan
  // tez bez kluczy (puste {}): sama etykieta, bez odczytu obciazenia
  // sprzetu, priorytetu ani sygnalu; sygnal zadan przed bazowym
  if (typeof PressureObserver !== "undefined" && v instanceof PressureObserver)
    return "PressureObserver";
  if (typeof PressureRecord !== "undefined" && v instanceof PressureRecord)
    return "PressureRecord";
  if (typeof TaskController !== "undefined" && v instanceof TaskController)
    return "TaskController";
  if (typeof TaskSignal !== "undefined" && v instanceof TaskSignal)
    return "TaskSignal";
  if (typeof AbortSignal !== "undefined" && v instanceof AbortSignal)
    return v.aborted ? `AbortSignal(przerwany${v.reason instanceof Error ? `: ${clipText(v.reason.name)}` : ""})` : "AbortSignal";
  // ImageData/CryptoKey tez nie maja kluczy: rozmiar obrazka bez pikseli,
  // klucz tylko metadane (typ/algorytm/uzycia), nigdy material klucza
  if (typeof ImageData !== "undefined" && v instanceof ImageData)
    return `ImageData(${v.width}×${v.height})`;
  if (typeof CryptoKey !== "undefined" && v instanceof CryptoKey)
    return `CryptoKey(${clipText(v.type)} ${clipText(v.algorithm?.name || "?")}, extractable: ${v.extractable}, usages: [${v.usages.map((u) => clipText(String(u))).join(", ")}])`;
  // DOMException w przegladarce nie jest Error, a Event nie ma kluczy:
  // oba pokazywaly puste {}; nazwa+wiadomosc wyjatku, typ i flagi
  // zdarzenia, bez detail/target (moga byc duze albo cudze)
  if (typeof DOMException !== "undefined" && v instanceof DOMException)
    return `DOMException(${clipText(v.name)}${v.message ? `: ${clipText(v.message)}` : ""})`;
  if (typeof Event !== "undefined" && v instanceof Event) {
    const flags = [v.bubbles && "bubbles", v.cancelable && "cancelable", v.composed && "composed", v.defaultPrevented && "defaultPrevented"].filter(Boolean);
    return `${clipText(v.constructor?.name || "Event")}(${clipText(v.type)}${flags.length ? `, ${flags.join(", ")}` : ""})`;
  }
  // TextEncoder/TextDecoder tez nie maja kluczy: samo kodowanie i flagi
  // dekodera (fatal/ignoreBOM tylko gdy prawdziwe), bez stanu strumienia
  if (typeof TextEncoder !== "undefined" && v instanceof TextEncoder)
    return `TextEncoder(${clipText(v.encoding)})`;
  if (typeof TextDecoder !== "undefined" && v instanceof TextDecoder) {
    const flags = [v.fatal && "fatal", v.ignoreBOM && "ignoreBOM"].filter(Boolean);
    return `TextDecoder(${clipText(v.encoding)}${flags.length ? `, ${flags.join(", ")}` : ""})`;
  }
  // AbortController/BroadcastChannel/MutationObserver tez bez kluczy:
  // stan sygnalu, nazwa kanalu, sama etykieta obserwatora (takeRecords
  // oproznialby kolejke, wiec go nie wolamy)
  if (typeof AbortController !== "undefined" && v instanceof AbortController)
    return v.signal.aborted ? "AbortController(przerwany)" : "AbortController";
  if (typeof BroadcastChannel !== "undefined" && v instanceof BroadcastChannel)
    return `BroadcastChannel(${clipText(v.name)})`;
  if (typeof MutationObserver !== "undefined" && v instanceof MutationObserver)
    return "MutationObserver";
  // Resize/Intersection/PerformanceObserver tez bez kluczy: sama etykieta,
  // bez takeRecords (oproznialby kolejke) i bez listy obserwowanych celow
  if (typeof ResizeObserver !== "undefined" && v instanceof ResizeObserver)
    return "ResizeObserver";
  if (typeof IntersectionObserver !== "undefined" && v instanceof IntersectionObserver)
    return "IntersectionObserver";
  if (typeof PerformanceObserver !== "undefined" && v instanceof PerformanceObserver)
    return "PerformanceObserver";
  // uchwyty plikow tez bez kluczy (puste {}): sama etykieta, bez nazwy
  // pliku/katalogu i bez czytania, pisania, uprawnien i usuwania wpisow;
  // strumien zapisu przed WritableStream, bo jest jego podklasa
  if (typeof FileSystemWritableFileStream !== "undefined" && v instanceof FileSystemWritableFileStream)
    return "FileSystemWritableFileStream";
  if (typeof FileSystemSyncAccessHandle !== "undefined" && v instanceof FileSystemSyncAccessHandle)
    return "FileSystemSyncAccessHandle";
  if (typeof FileSystemFileHandle !== "undefined" && v instanceof FileSystemFileHandle)
    return "FileSystemFileHandle";
  if (typeof FileSystemDirectoryHandle !== "undefined" && v instanceof FileSystemDirectoryHandle)
    return "FileSystemDirectoryHandle";
  if (typeof FileSystemHandle !== "undefined" && v instanceof FileSystemHandle)
    return "FileSystemHandle";
  // strumienie jednokierunkowe WebTransport sa podklasami strumieni
  // bazowych i pokazywaly sie jako zwykle: sama etykieta przed bazowymi,
  // bez czytania, pisania, anulowania i zamykania
  if (typeof WebTransportReceiveStream !== "undefined" && v instanceof WebTransportReceiveStream)
    return "WebTransportReceiveStream";
  if (typeof WebTransportSendStream !== "undefined" && v instanceof WebTransportSendStream)
    return "WebTransportSendStream";
  // strumienie tez bez kluczy: etykieta i locked, bez czytania/anulowania
  if (typeof ReadableStream !== "undefined" && v instanceof ReadableStream)
    return v.locked ? "ReadableStream(locked)" : "ReadableStream";
  if (typeof WritableStream !== "undefined" && v instanceof WritableStream)
    return v.locked ? "WritableStream(locked)" : "WritableStream";
  if (typeof TransformStream !== "undefined" && v instanceof TransformStream)
    return "TransformStream";
  // transformy tekstowe/kompresji nie sa TransformStream i tez bez kluczy:
  // sama etykieta (dekoder z kodowaniem), bez dotykania readable/writable
  if (typeof TextEncoderStream !== "undefined" && v instanceof TextEncoderStream)
    return "TextEncoderStream";
  if (typeof TextDecoderStream !== "undefined" && v instanceof TextDecoderStream)
    return `TextDecoderStream(${clipText(v.encoding)})`;
  if (typeof CompressionStream !== "undefined" && v instanceof CompressionStream)
    return "CompressionStream";
  if (typeof DecompressionStream !== "undefined" && v instanceof DecompressionStream)
    return "DecompressionStream";
  // czytelnicy/pisarze/kontrolery strumieni tez bez kluczy: sama etykieta
  // (pisarz z desiredSize), bez read/write/releaseLock/cancel/close
  if (typeof ReadableStreamDefaultReader !== "undefined" && v instanceof ReadableStreamDefaultReader)
    return "ReadableStreamDefaultReader";
  if (typeof ReadableStreamBYOBReader !== "undefined" && v instanceof ReadableStreamBYOBReader)
    return "ReadableStreamBYOBReader";
  if (typeof WritableStreamDefaultWriter !== "undefined" && v instanceof WritableStreamDefaultWriter)
    return typeof v.desiredSize === "number" ? `WritableStreamDefaultWriter(desiredSize: ${v.desiredSize})` : "WritableStreamDefaultWriter";
  if (typeof ReadableStreamDefaultController !== "undefined" && v instanceof ReadableStreamDefaultController)
    return "ReadableStreamDefaultController";
  if (typeof WritableStreamDefaultController !== "undefined" && v instanceof WritableStreamDefaultController)
    return "WritableStreamDefaultController";
  if (typeof TransformStreamDefaultController !== "undefined" && v instanceof TransformStreamDefaultController)
    return "TransformStreamDefaultController";
  // strategie kolejkowania tez bez kluczy: etykieta i highWaterMark
  if (typeof ByteLengthQueuingStrategy !== "undefined" && v instanceof ByteLengthQueuingStrategy)
    return `ByteLengthQueuingStrategy(highWaterMark: ${v.highWaterMark})`;
  if (typeof CountQueuingStrategy !== "undefined" && v instanceof CountQueuingStrategy)
    return `CountQueuingStrategy(highWaterMark: ${v.highWaterMark})`;
  // WebSocket/Navigator tez bez kluczy (a jako podklasy EventTarget
  // pokazywaly sama nazwe): stan i adres bez query (moze miec token),
  // jezyk/platforma/rdzenie bez userAgenta, bez send/close gniazda
  if (typeof WebSocket !== "undefined" && v instanceof WebSocket) {
    const states = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"];
    let addr = "";
    try { const u = new URL(v.url); addr = ` ${clipText(u.origin + u.pathname)}`; } catch { addr = ""; }
    return `WebSocket(${states[v.readyState] || v.readyState}${addr}${v.protocol ? `, ${clipText(v.protocol)}` : ""})`;
  }
  if (typeof Navigator !== "undefined" && v instanceof Navigator) {
    const bits = [v.language && clipText(v.language), v.platform && clipText(v.platform),
      typeof v.hardwareConcurrency === "number" && `${v.hardwareConcurrency} rdzeni`,
      typeof v.onLine === "boolean" && (v.onLine ? "online" : "offline")].filter(Boolean);
    return bits.length ? `Navigator(${bits.join(", ")})` : "Navigator";
  }
  // Crypto/SubtleCrypto/FinalizationRegistry tez bez kluczy: sama etykieta,
  // bez losowania, operacji kryptograficznych i rejestrowania finalizatorow
  if (typeof Crypto !== "undefined" && v instanceof Crypto)
    return "Crypto";
  if (typeof SubtleCrypto !== "undefined" && v instanceof SubtleCrypto)
    return "SubtleCrypto";
  if (typeof FinalizationRegistry !== "undefined" && v instanceof FinalizationRegistry)
    return "FinalizationRegistry";
  // ShadowRealm tez bez kluczy (puste {}): sama etykieta, bez evaluate
  // i importValue, bo to wykonywaloby cudzy kod tylko dla podgladu
  if (typeof ShadowRealm !== "undefined" && v instanceof ShadowRealm)
    return "ShadowRealm";
  // stosy disposable tez bez kluczy (puste {}): etykieta i tylko czy juz
  // zwolniony, bez dispose/defer/adopt/use/move i bez wolania callbackow
  if (typeof DisposableStack !== "undefined" && v instanceof DisposableStack)
    return v.disposed ? "DisposableStack(zwolniony)" : "DisposableStack";
  if (typeof AsyncDisposableStack !== "undefined" && v instanceof AsyncDisposableStack)
    return v.disposed ? "AsyncDisposableStack(zwolniony)" : "AsyncDisposableStack";
  // Performance/Worker/SharedWorker tez bez kluczy (workery jako podklasy
  // EventTarget pokazywaly sama nazwe): sama etykieta, bez now()/wpisow
  // wydajnosci i bez postMessage/terminate workera ani jego portu
  if (typeof Performance !== "undefined" && v instanceof Performance)
    return "Performance";
  if (typeof Worker !== "undefined" && v instanceof Worker)
    return "Worker";
  if (typeof SharedWorker !== "undefined" && v instanceof SharedWorker)
    return "SharedWorker";
  // Location/History/Screen/Storage tez bez kluczy: adres bez query i
  // hasha (moga miec token), sama dlugosc historii bez state, rozmiar
  // ekranu i sama liczba wpisow storage bez kluczy i wartosci
  if (typeof Location !== "undefined" && v instanceof Location)
    return `Location(${clipText(v.origin + v.pathname)})`;
  if (typeof History !== "undefined" && v instanceof History)
    return `History(${v.length})`;
  if (typeof Screen !== "undefined" && v instanceof Screen)
    return `Screen(${v.width}×${v.height}, ${v.colorDepth} bit)`;
  if (typeof Storage !== "undefined" && v instanceof Storage)
    return `Storage(${v.length} wpisow)`;
  // CacheStorage/Cache/IDBFactory tez bez kluczy: sama etykieta, bez
  // wyliczania cache'ow i baz (to async i nazwy moga byc prywatne);
  // ServiceWorker pokazuje stan i skrypt bez query, rejestracja zakres
  // bez query, kontener sama etykiete, bez register/postMessage/update
  if (typeof CacheStorage !== "undefined" && v instanceof CacheStorage)
    return "CacheStorage";
  if (typeof Cache !== "undefined" && v instanceof Cache)
    return "Cache";
  if (typeof IDBFactory !== "undefined" && v instanceof IDBFactory)
    return "IDBFactory";
  if (typeof ServiceWorker !== "undefined" && v instanceof ServiceWorker) {
    let addr = "";
    try { const u = new URL(v.scriptURL); addr = `, ${clipText(u.origin + u.pathname)}`; } catch { addr = ""; }
    return `ServiceWorker(${clipText(v.state || "?")}${addr})`;
  }
  if (typeof ServiceWorkerRegistration !== "undefined" && v instanceof ServiceWorkerRegistration) {
    let addr = "";
    try { const u = new URL(v.scope); addr = `(${clipText(u.origin + u.pathname)})`; } catch { addr = ""; }
    return `ServiceWorkerRegistration${addr}`;
  }
  if (typeof ServiceWorkerContainer !== "undefined" && v instanceof ServiceWorkerContainer)
    return "ServiceWorkerContainer";
  // Notification/PushManager/MediaDevices tez bez kluczy (powiadomienie i
  // urzadzenia jako podklasy EventTarget pokazywaly sama nazwe): sama
  // etykieta, bez tresci powiadomienia, endpointu/kluczy subskrypcji i
  // bez wyliczania urzadzen; strumien pokazuje tylko aktywnosc, a tor
  // rodzaj i stan bez nazwy urzadzenia, bez stop/clone toru
  if (typeof Notification !== "undefined" && v instanceof Notification)
    return "Notification";
  if (typeof PushManager !== "undefined" && v instanceof PushManager)
    return "PushManager";
  if (typeof PushSubscription !== "undefined" && v instanceof PushSubscription)
    return "PushSubscription";
  if (typeof MediaDevices !== "undefined" && v instanceof MediaDevices)
    return "MediaDevices";
  if (typeof MediaStream !== "undefined" && v instanceof MediaStream)
    return v.active ? "MediaStream(aktywny)" : "MediaStream(nieaktywny)";
  // generator sciezki jest podklasa MediaStreamTrack i pokazywal sie jako
  // zwykla sciezka: sama etykieta przed bazowa, bez strumienia zapisu
  if (typeof MediaStreamTrackGenerator !== "undefined" && v instanceof MediaStreamTrackGenerator)
    return "MediaStreamTrackGenerator";
  if (typeof MediaStreamTrack !== "undefined" && v instanceof MediaStreamTrack) {
    const flags = [v.muted && "muted", !v.enabled && "disabled"].filter(Boolean);
    return `MediaStreamTrack(${clipText(v.kind)}, ${clipText(v.readyState)}${flags.length ? `, ${flags.join(", ")}` : ""})`;
  }
  // Geolocation/Permissions/Clipboard tez bez kluczy (status uprawnienia
  // jako podklasa EventTarget pokazywal sama nazwe): sama etykieta, status
  // ze stanem, pozycja i wspolrzedne bez wspolrzednych (prywatne), element
  // schowka tylko z nazwami typow, bez pobierania pozycji, zapytan o
  // uprawnienia i bez czytania ani pisania schowka
  if (typeof Geolocation !== "undefined" && v instanceof Geolocation)
    return "Geolocation";
  if (typeof GeolocationPosition !== "undefined" && v instanceof GeolocationPosition)
    return "GeolocationPosition";
  if (typeof GeolocationCoordinates !== "undefined" && v instanceof GeolocationCoordinates)
    return "GeolocationCoordinates";
  if (typeof Permissions !== "undefined" && v instanceof Permissions)
    return "Permissions";
  if (typeof PermissionStatus !== "undefined" && v instanceof PermissionStatus)
    return `PermissionStatus(${clipText(v.state)})`;
  if (typeof Clipboard !== "undefined" && v instanceof Clipboard)
    return "Clipboard";
  if (typeof ClipboardItem !== "undefined" && v instanceof ClipboardItem)
    return `ClipboardItem([${v.types.map((t) => clipText(String(t))).join(", ")}])`;
  // kontener poswiadczen i klawiatura navigatora tez bez kluczy (puste
  // {}): sama etykieta, bez pobierania, tworzenia ani zapisywania
  // poswiadczen, bez mapy ukladu klawiszy i bez blokowania klawiatury
  if (typeof CredentialsContainer !== "undefined" && v instanceof CredentialsContainer)
    return "CredentialsContainer";
  if (typeof Keyboard !== "undefined" && v instanceof Keyboard)
    return "Keyboard";
  // planowanie zadan i atrament delegowany navigatora tez bez kluczy
  // (puste {}): sama etykieta, bez postTask/isInputPending i bez
  // proszenia o prezentera atramentu
  if (typeof Scheduling !== "undefined" && v instanceof Scheduling)
    return "Scheduling";
  if (typeof Ink !== "undefined" && v instanceof Ink)
    return "Ink";
  // postawa urzadzenia skladanego navigatora tez bez kluczy (puste {}):
  // sama etykieta, bez odczytu typu postawy
  if (typeof DevicePosture !== "undefined" && v instanceof DevicePosture)
    return "DevicePosture";
  // kubelki magazynu i status logowania navigatora tez bez kluczy
  // (puste {}): sama etykieta, bez otwierania, kasowania ani listowania
  // kubelkow i bez ustawiania statusu logowania
  if (typeof StorageBucketManager !== "undefined" && v instanceof StorageBucketManager)
    return "StorageBucketManager";
  if (typeof NavigatorLogin !== "undefined" && v instanceof NavigatorLogin)
    return "NavigatorLogin";
  // MediaSession/WakeLock/BatteryManager tez bez kluczy (wartownik i
  // bateria jako podklasy EventTarget pokazywaly sama nazwe): sesja tylko
  // ze stanem odtwarzania, metadane bez tytulu, wartownik z rodzajem i
  // zwolnieniem, bateria tylko czy laduje (bez poziomu), bez ustawiania
  // handlerow, proszenia o blokade i bez zwalniania wartownika
  if (typeof MediaSession !== "undefined" && v instanceof MediaSession)
    return `MediaSession(${clipText(v.playbackState)})`;
  if (typeof MediaMetadata !== "undefined" && v instanceof MediaMetadata)
    return "MediaMetadata";
  if (typeof WakeLock !== "undefined" && v instanceof WakeLock)
    return "WakeLock";
  if (typeof WakeLockSentinel !== "undefined" && v instanceof WakeLockSentinel)
    return `WakeLockSentinel(${clipText(v.type)}${v.released ? ", zwolniony" : ""})`;
  if (typeof BatteryManager !== "undefined" && v instanceof BatteryManager)
    return v.charging ? "BatteryManager(laduje)" : "BatteryManager(nie laduje)";
  // Presentation/RemotePlayback/LockManager tez bez kluczy (polaczenie,
  // odtwarzanie i dostepnosc jako podklasy EventTarget pokazywaly sama
  // nazwe): sama etykieta, polaczenie i odtwarzanie tylko ze stanem,
  // dostepnosc tylko czy dostepna, blokada tylko z trybem (bez nazwy),
  // bez start/reconnect/prompt, bez proszenia o blokade i bez query
  if (typeof Presentation !== "undefined" && v instanceof Presentation)
    return "Presentation";
  if (typeof PresentationRequest !== "undefined" && v instanceof PresentationRequest)
    return "PresentationRequest";
  // odbiornik prezentacji tez bez kluczy (puste {}): sama etykieta, bez
  // listy polaczen (connectionList to obietnica z cudzymi polaczeniami)
  if (typeof PresentationReceiver !== "undefined" && v instanceof PresentationReceiver)
    return "PresentationReceiver";
  if (typeof PresentationConnection !== "undefined" && v instanceof PresentationConnection)
    return `PresentationConnection(${clipText(v.state)})`;
  if (typeof PresentationAvailability !== "undefined" && v instanceof PresentationAvailability)
    return v.value ? "PresentationAvailability(dostepna)" : "PresentationAvailability(niedostepna)";
  if (typeof RemotePlayback !== "undefined" && v instanceof RemotePlayback)
    return `RemotePlayback(${clipText(v.state)})`;
  if (typeof LockManager !== "undefined" && v instanceof LockManager)
    return "LockManager";
  if (typeof Lock !== "undefined" && v instanceof Lock)
    return `Lock(${clipText(v.mode)})`;
  // SpeechSynthesis/Gamepad tez bez kluczy (synteza i wypowiedz jako
  // podklasy EventTarget pokazywaly sama nazwe, pad i przycisk puste {}):
  // synteza tylko czy mowi/czeka/pauzuje, wypowiedz i glos sama etykieta
  // (bez tekstu i nazwy glosu), pad tylko polaczenie i liczby przyciskow
  // i osi (bez id urzadzenia), przycisk tylko wcisniecie, bez speak/cancel,
  // bez wibracji i bez odczytywania padow
  if (typeof SpeechSynthesis !== "undefined" && v instanceof SpeechSynthesis)
    return `SpeechSynthesis(${v.speaking ? "mowi" : v.pending ? "czeka" : "cisza"}${v.paused ? ", pauza" : ""})`;
  if (typeof SpeechSynthesisUtterance !== "undefined" && v instanceof SpeechSynthesisUtterance)
    return "SpeechSynthesisUtterance";
  if (typeof SpeechSynthesisVoice !== "undefined" && v instanceof SpeechSynthesisVoice)
    return "SpeechSynthesisVoice";
  if (typeof Gamepad !== "undefined" && v instanceof Gamepad)
    return `Gamepad(${v.connected ? "podlaczony" : "odlaczony"}, ${v.buttons.length} przyciskow, ${v.axes.length} osi)`;
  if (typeof GamepadButton !== "undefined" && v instanceof GamepadButton)
    return `GamepadButton(${v.pressed ? "wcisniety" : v.touched ? "dotkniety" : "wolny"})`;
  if (typeof GamepadHapticActuator !== "undefined" && v instanceof GamepadHapticActuator)
    return "GamepadHapticActuator";
  // sensory (Sensor i podklasy: akcelerometr, zyroskop, magnetometr,
  // swiatlo, orientacja) tez bez kluczy, a jako podklasy EventTarget
  // pokazywaly sama nazwe: wlasna nazwa i tylko czy aktywny, bez
  // odczytow (x/y/z, quaternion, natezenie swiatla) i bez start/stop
  if (typeof Sensor !== "undefined" && v instanceof Sensor)
    return `${clipText(v.constructor?.name || "Sensor")}(${v.activated ? "aktywny" : "nieaktywny"})`;
  // WebRTC tez bez kluczy, a polaczenie i kanal danych jako podklasy
  // EventTarget pokazywaly sama nazwe: polaczenie tylko ze stanem, kanal
  // tylko ze stanem gotowosci (bez etykiety), nadawca/odbiorca sama
  // etykieta, transceiver tylko z kierunkiem; bez SDP, kandydatow ICE,
  // adresow, wysylania danych i bez zamykania polaczenia ani kanalu
  if (typeof RTCPeerConnection !== "undefined" && v instanceof RTCPeerConnection)
    return `RTCPeerConnection(${clipText(v.connectionState)})`;
  if (typeof RTCDataChannel !== "undefined" && v instanceof RTCDataChannel)
    return `RTCDataChannel(${clipText(v.readyState)})`;
  if (typeof RTCRtpSender !== "undefined" && v instanceof RTCRtpSender)
    return "RTCRtpSender";
  if (typeof RTCRtpReceiver !== "undefined" && v instanceof RTCRtpReceiver)
    return "RTCRtpReceiver";
  if (typeof RTCRtpTransceiver !== "undefined" && v instanceof RTCRtpTransceiver)
    return `RTCRtpTransceiver(${clipText(v.direction)})`;
  // nadawca tonow DTMF i zrodla synchronizacji tez bez kluczy (nadawca
  // jako podklasa EventTarget pokazywal sama nazwe, zrodla puste {}):
  // sama etykieta, bez bufora tonow, id zrodla i poziomu dzwieku,
  // bez wysylania tonow ani pobierania zrodel z odbiorcy
  if (typeof RTCDTMFSender !== "undefined" && v instanceof RTCDTMFSender)
    return "RTCDTMFSender";
  if (typeof RTCRtpContributingSource !== "undefined" && v instanceof RTCRtpContributingSource)
    return "RTCRtpContributingSource";
  if (typeof RTCRtpSynchronizationSource !== "undefined" && v instanceof RTCRtpSynchronizationSource)
    return "RTCRtpSynchronizationSource";
  // opis sesji, kandydat ICE, statystyki i certyfikat sama etykieta:
  // SDP i kandydat niosa adresy, statystyki adresy i kodeki, certyfikat
  // odciski; nagrywarka i zrodlo mediow tez sama etykieta, bez mime,
  // bez start/stop nagrywania i bez dopisywania buforow
  if (typeof RTCSessionDescription !== "undefined" && v instanceof RTCSessionDescription)
    return "RTCSessionDescription";
  if (typeof RTCIceCandidate !== "undefined" && v instanceof RTCIceCandidate)
    return "RTCIceCandidate";
  if (typeof RTCStatsReport !== "undefined" && v instanceof RTCStatsReport)
    return "RTCStatsReport";
  if (typeof RTCCertificate !== "undefined" && v instanceof RTCCertificate)
    return "RTCCertificate";
  if (typeof MediaRecorder !== "undefined" && v instanceof MediaRecorder)
    return "MediaRecorder";
  if (typeof MediaSource !== "undefined" && v instanceof MediaSource)
    return "MediaSource";
  if (typeof SourceBuffer !== "undefined" && v instanceof SourceBuffer)
    return "SourceBuffer";
  // lista buforow zrodla tez bez kluczy, a jako podklasa EventTarget
  // pokazywala sama nazwe: sama etykieta, bez liczby buforow i bez
  // siegania po bufor po indeksie
  if (typeof SourceBufferList !== "undefined" && v instanceof SourceBufferList)
    return "SourceBufferList";
  // WebTransport tez bez kluczy, a polaczenie jako podklasa EventTarget
  // pokazywalo sama nazwe: sama etykieta dla polaczenia, strumieni
  // dwukierunkowych, datagramow i bledu, bez adresu (moze miec token),
  // bez otwierania strumieni, wysylania datagramow i bez zamykania
  if (typeof WebTransport !== "undefined" && v instanceof WebTransport)
    return "WebTransport";
  if (typeof WebTransportBidirectionalStream !== "undefined" && v instanceof WebTransportBidirectionalStream)
    return "WebTransportBidirectionalStream";
  if (typeof WebTransportDatagramDuplexStream !== "undefined" && v instanceof WebTransportDatagramDuplexStream)
    return "WebTransportDatagramDuplexStream";
  if (typeof WebTransportError !== "undefined" && v instanceof WebTransportError)
    return "WebTransportError";
  // WebXR tez bez kluczy, a system/sesja jako podklasy EventTarget
  // pokazywaly sama nazwe, reszta puste {}: sama etykieta dla systemu,
  // sesji, klatki, widoku, viewportu, transformu, pozy, zrodla wejscia
  // i przestrzeni odniesienia, bez pozycji/macierzy (lokalizacja w
  // pokoju), bez zadanie/zamykania sesji i bez renderowania; podklasy
  // przed bazowymi (ViewerPose przed Pose, Bounded przed Reference)
  if (typeof XRSystem !== "undefined" && v instanceof XRSystem)
    return "XRSystem";
  if (typeof XRSession !== "undefined" && v instanceof XRSession)
    return "XRSession";
  if (typeof XRFrame !== "undefined" && v instanceof XRFrame)
    return "XRFrame";
  if (typeof XRView !== "undefined" && v instanceof XRView)
    return "XRView";
  if (typeof XRViewport !== "undefined" && v instanceof XRViewport)
    return "XRViewport";
  if (typeof XRRigidTransform !== "undefined" && v instanceof XRRigidTransform)
    return "XRRigidTransform";
  if (typeof XRViewerPose !== "undefined" && v instanceof XRViewerPose)
    return "XRViewerPose";
  if (typeof XRPose !== "undefined" && v instanceof XRPose)
    return "XRPose";
  if (typeof XRInputSource !== "undefined" && v instanceof XRInputSource)
    return "XRInputSource";
  if (typeof XRBoundedReferenceSpace !== "undefined" && v instanceof XRBoundedReferenceSpace)
    return "XRBoundedReferenceSpace";
  if (typeof XRReferenceSpace !== "undefined" && v instanceof XRReferenceSpace)
    return "XRReferenceSpace";
  if (typeof XRRenderState !== "undefined" && v instanceof XRRenderState)
    return "XRRenderState";
  // warstwy, przestrzenie, reka, kotwice i trafienia XR tez bez kluczy
  // (puste {} albo sama nazwa EventTarget): sama etykieta, bez pozycji,
  // macierzy, wielokata pokoju, stawow reki i wynikow trafienia; bez
  // niszczenia warstwy/kotwicy i bez proszenia o trafienie; podklasy
  // przed bazowymi (warstwy przed XRLayer, staw przed XRSpace)
  if (typeof XRWebGLLayer !== "undefined" && v instanceof XRWebGLLayer)
    return "XRWebGLLayer";
  if (typeof XRQuadLayer !== "undefined" && v instanceof XRQuadLayer)
    return "XRQuadLayer";
  if (typeof XRCylinderLayer !== "undefined" && v instanceof XRCylinderLayer)
    return "XRCylinderLayer";
  if (typeof XREquirectLayer !== "undefined" && v instanceof XREquirectLayer)
    return "XREquirectLayer";
  if (typeof XRCubeLayer !== "undefined" && v instanceof XRCubeLayer)
    return "XRCubeLayer";
  if (typeof XRProjectionLayer !== "undefined" && v instanceof XRProjectionLayer)
    return "XRProjectionLayer";
  if (typeof XRLayer !== "undefined" && v instanceof XRLayer)
    return "XRLayer";
  if (typeof XRJointSpace !== "undefined" && v instanceof XRJointSpace)
    return "XRJointSpace";
  if (typeof XRSpace !== "undefined" && v instanceof XRSpace)
    return "XRSpace";
  if (typeof XRHand !== "undefined" && v instanceof XRHand)
    return "XRHand";
  if (typeof XRInputSourceArray !== "undefined" && v instanceof XRInputSourceArray)
    return "XRInputSourceArray";
  if (typeof XRHitTestSource !== "undefined" && v instanceof XRHitTestSource)
    return "XRHitTestSource";
  if (typeof XRHitTestResult !== "undefined" && v instanceof XRHitTestResult)
    return "XRHitTestResult";
  if (typeof XRRay !== "undefined" && v instanceof XRRay)
    return "XRRay";
  if (typeof XRAnchor !== "undefined" && v instanceof XRAnchor)
    return "XRAnchor";
  if (typeof XRPlane !== "undefined" && v instanceof XRPlane)
    return "XRPlane";
  if (typeof XRMesh !== "undefined" && v instanceof XRMesh)
    return "XRMesh";
  // Bluetooth/USB/Serial/HID tez bez kluczy, a urzadzenia jako podklasy
  // EventTarget pokazywaly sama nazwe, reszta puste {}: sama etykieta,
  // bez id/nazwy/producenta/numeru seryjnego urzadzenia i bez proszenia
  // o urzadzenie, laczenia, otwierania ani wysylania raportow
  if (typeof Bluetooth !== "undefined" && v instanceof Bluetooth)
    return "Bluetooth";
  if (typeof BluetoothDevice !== "undefined" && v instanceof BluetoothDevice)
    return "BluetoothDevice";
  if (typeof BluetoothRemoteGATTServer !== "undefined" && v instanceof BluetoothRemoteGATTServer)
    return "BluetoothRemoteGATTServer";
  if (typeof BluetoothRemoteGATTService !== "undefined" && v instanceof BluetoothRemoteGATTService)
    return "BluetoothRemoteGATTService";
  if (typeof BluetoothRemoteGATTCharacteristic !== "undefined" && v instanceof BluetoothRemoteGATTCharacteristic)
    return "BluetoothRemoteGATTCharacteristic";
  if (typeof BluetoothRemoteGATTDescriptor !== "undefined" && v instanceof BluetoothRemoteGATTDescriptor)
    return "BluetoothRemoteGATTDescriptor";
  if (typeof USB !== "undefined" && v instanceof USB)
    return "USB";
  if (typeof USBDevice !== "undefined" && v instanceof USBDevice)
    return "USBDevice";
  if (typeof USBConfiguration !== "undefined" && v instanceof USBConfiguration)
    return "USBConfiguration";
  if (typeof USBInterface !== "undefined" && v instanceof USBInterface)
    return "USBInterface";
  if (typeof USBAlternateInterface !== "undefined" && v instanceof USBAlternateInterface)
    return "USBAlternateInterface";
  if (typeof USBEndpoint !== "undefined" && v instanceof USBEndpoint)
    return "USBEndpoint";
  if (typeof Serial !== "undefined" && v instanceof Serial)
    return "Serial";
  if (typeof SerialPort !== "undefined" && v instanceof SerialPort)
    return "SerialPort";
  if (typeof HID !== "undefined" && v instanceof HID)
    return "HID";
  if (typeof HIDDevice !== "undefined" && v instanceof HIDDevice)
    return "HIDDevice";
  // Payment/Credential/NDEF tez bez kluczy, a jako podklasy EventTarget
  // albo puste {}: sama etykieta, bez id, danych platnosci, sekretow,
  // zawartosci NFC i bez proszenia o platnosc/poswiadczenie/skanowanie;
  // podklasy Credential przed bazowa
  if (typeof PaymentRequest !== "undefined" && v instanceof PaymentRequest)
    return "PaymentRequest";
  if (typeof PaymentResponse !== "undefined" && v instanceof PaymentResponse)
    return "PaymentResponse";
  // adres platnosci i menedzer instrumentow tez bez kluczy (puste {}):
  // sama etykieta, bez kraju/miasta/kodu/ulicy/odbiorcy/telefonu, bez
  // podpowiedzi uzytkownika i bez listy instrumentow platnosci
  if (typeof PaymentAddress !== "undefined" && v instanceof PaymentAddress)
    return "PaymentAddress";
  if (typeof PaymentManager !== "undefined" && v instanceof PaymentManager)
    return "PaymentManager";
  if (typeof PaymentInstruments !== "undefined" && v instanceof PaymentInstruments)
    return "PaymentInstruments";
  if (typeof PasswordCredential !== "undefined" && v instanceof PasswordCredential)
    return "PasswordCredential";
  if (typeof FederatedCredential !== "undefined" && v instanceof FederatedCredential)
    return "FederatedCredential";
  if (typeof PublicKeyCredential !== "undefined" && v instanceof PublicKeyCredential)
    return "PublicKeyCredential";
  // podklasy z kodem jednorazowym, tokenem tozsamosci i dokumentem
  // cyfrowym pokazywaly sie jako ogolne Credential: sama etykieta
  // przed bazowa, bez kodu, tokenu, danych dokumentu i bez id
  if (typeof OTPCredential !== "undefined" && v instanceof OTPCredential)
    return "OTPCredential";
  if (typeof IdentityCredential !== "undefined" && v instanceof IdentityCredential)
    return "IdentityCredential";
  if (typeof DigitalCredential !== "undefined" && v instanceof DigitalCredential)
    return "DigitalCredential";
  if (typeof Credential !== "undefined" && v instanceof Credential)
    return "Credential";
  // odpowiedzi authenticatora WebAuthn tez bez kluczy (puste {}):
  // sama etykieta, podklasy przed bazowa, bez clientDataJSON,
  // podpisu, atestacji, danych authenticatora i uchwytu uzytkownika
  if (typeof AuthenticatorAssertionResponse !== "undefined" && v instanceof AuthenticatorAssertionResponse)
    return "AuthenticatorAssertionResponse";
  if (typeof AuthenticatorAttestationResponse !== "undefined" && v instanceof AuthenticatorAttestationResponse)
    return "AuthenticatorAttestationResponse";
  if (typeof AuthenticatorResponse !== "undefined" && v instanceof AuthenticatorResponse)
    return "AuthenticatorResponse";
  if (typeof NDEFReader !== "undefined" && v instanceof NDEFReader)
    return "NDEFReader";
  if (typeof NDEFMessage !== "undefined" && v instanceof NDEFMessage)
    return "NDEFMessage";
  if (typeof NDEFRecord !== "undefined" && v instanceof NDEFRecord)
    return "NDEFRecord";
  // Canvas/ImageBitmap/konteksty tez bez kluczy (canvas jako podklasa
  // EventTarget pokazywal sama nazwe, reszta puste {}): tylko rozmiar
  // plotna/bitmapy i sama etykieta kontekstu, gradientu, wzoru i sciezki,
  // bez pikseli, bez getImageData/toDataURL/readPixels i bez rysowania
  if (typeof HTMLCanvasElement !== "undefined" && v instanceof HTMLCanvasElement)
    return `HTMLCanvasElement(${v.width}×${v.height})`;
  if (typeof OffscreenCanvas !== "undefined" && v instanceof OffscreenCanvas)
    return `OffscreenCanvas(${v.width}×${v.height})`;
  if (typeof ImageBitmap !== "undefined" && v instanceof ImageBitmap)
    return `ImageBitmap(${v.width}×${v.height})`;
  if (typeof CanvasRenderingContext2D !== "undefined" && v instanceof CanvasRenderingContext2D)
    return "CanvasRenderingContext2D";
  if (typeof OffscreenCanvasRenderingContext2D !== "undefined" && v instanceof OffscreenCanvasRenderingContext2D)
    return "OffscreenCanvasRenderingContext2D";
  if (typeof WebGL2RenderingContext !== "undefined" && v instanceof WebGL2RenderingContext)
    return "WebGL2RenderingContext";
  if (typeof WebGLRenderingContext !== "undefined" && v instanceof WebGLRenderingContext)
    return "WebGLRenderingContext";
  if (typeof ImageBitmapRenderingContext !== "undefined" && v instanceof ImageBitmapRenderingContext)
    return "ImageBitmapRenderingContext";
  if (typeof CanvasGradient !== "undefined" && v instanceof CanvasGradient)
    return "CanvasGradient";
  if (typeof CanvasPattern !== "undefined" && v instanceof CanvasPattern)
    return "CanvasPattern";
  if (typeof Path2D !== "undefined" && v instanceof Path2D)
    return "Path2D";
  // WebAudio tez bez kluczy (kontekst jako podklasa EventTarget pokazywal
  // sama nazwe, reszta puste {}): kontekst tylko ze stanem i probkowaniem,
  // bufor tylko metadane (kanaly/dlugosc/probkowanie), wezel wlasna nazwa
  // i liczby wejsc/wyjsc, parametr tylko wartosc, sluchacz i fala sama
  // etykieta; bez probek (getChannelData/copyFromChannel), bez analizatora
  // i bez resume/suspend/close/start/stop/connect
  if (typeof BaseAudioContext !== "undefined" && v instanceof BaseAudioContext)
    return `${clipText(v.constructor?.name || "BaseAudioContext")}(${clipText(v.state)}, ${v.sampleRate} Hz)`;
  if (typeof AudioBuffer !== "undefined" && v instanceof AudioBuffer)
    return `AudioBuffer(${v.numberOfChannels} kanalow, ${v.duration.toFixed(2)} s, ${v.sampleRate} Hz)`;
  if (typeof AudioNode !== "undefined" && v instanceof AudioNode)
    return `${clipText(v.constructor?.name || "AudioNode")}(${v.numberOfInputs} wejsc, ${v.numberOfOutputs} wyjsc)`;
  if (typeof AudioParam !== "undefined" && v instanceof AudioParam)
    return `AudioParam(${v.value})`;
  if (typeof AudioListener !== "undefined" && v instanceof AudioListener)
    return "AudioListener";
  if (typeof PeriodicWave !== "undefined" && v instanceof PeriodicWave)
    return "PeriodicWave";
  // WebCodecs tez bez kluczy (puste {}): ramka, zakodowane kawalki,
  // kodery/dekodery i dekoder obrazu sama etykieta; bez kopiowania
  // pikseli/probek (copyTo), bez kodeka/rozmiaru i bez encode/decode/
  // flush/reset zamykania kodekow
  if (typeof VideoFrame !== "undefined" && v instanceof VideoFrame)
    return "VideoFrame";
  if (typeof EncodedVideoChunk !== "undefined" && v instanceof EncodedVideoChunk)
    return "EncodedVideoChunk";
  if (typeof EncodedAudioChunk !== "undefined" && v instanceof EncodedAudioChunk)
    return "EncodedAudioChunk";
  if (typeof VideoEncoder !== "undefined" && v instanceof VideoEncoder)
    return "VideoEncoder";
  if (typeof VideoDecoder !== "undefined" && v instanceof VideoDecoder)
    return "VideoDecoder";
  if (typeof AudioEncoder !== "undefined" && v instanceof AudioEncoder)
    return "AudioEncoder";
  if (typeof AudioDecoder !== "undefined" && v instanceof AudioDecoder)
    return "AudioDecoder";
  if (typeof ImageDecoder !== "undefined" && v instanceof ImageDecoder)
    return "ImageDecoder";
  // tory obrazu dekodera tez bez kluczy (puste {}): sama etykieta, bez
  // liczby torow/klatek, powtorzen animacji i wybranego toru, bez
  // siegania po tor po indeksie
  if (typeof ImageTrackList !== "undefined" && v instanceof ImageTrackList)
    return "ImageTrackList";
  if (typeof ImageTrack !== "undefined" && v instanceof ImageTrack)
    return "ImageTrack";
  // IndexedDB tez bez kluczy (baza/transakcja/zadanie jako podklasy
  // EventTarget pokazywaly sama nazwe, reszta puste {}): sama etykieta,
  // bez nazwy bazy/sklepu/indeksu, bez klucza/wartosci kursora i bez
  // czytania, pisania, usuwania ani zamykania; podklasy przed bazowymi
  if (typeof IDBOpenDBRequest !== "undefined" && v instanceof IDBOpenDBRequest)
    return "IDBOpenDBRequest";
  if (typeof IDBRequest !== "undefined" && v instanceof IDBRequest)
    return "IDBRequest";
  if (typeof IDBCursorWithValue !== "undefined" && v instanceof IDBCursorWithValue)
    return "IDBCursorWithValue";
  if (typeof IDBCursor !== "undefined" && v instanceof IDBCursor)
    return "IDBCursor";
  if (typeof IDBDatabase !== "undefined" && v instanceof IDBDatabase)
    return "IDBDatabase";
  if (typeof IDBTransaction !== "undefined" && v instanceof IDBTransaction)
    return "IDBTransaction";
  if (typeof IDBObjectStore !== "undefined" && v instanceof IDBObjectStore)
    return "IDBObjectStore";
  if (typeof IDBIndex !== "undefined" && v instanceof IDBIndex)
    return "IDBIndex";
  if (typeof IDBKeyRange !== "undefined" && v instanceof IDBKeyRange)
    return "IDBKeyRange";
  // FontFace/CSS tez bez kluczy (puste {}): sama etykieta, bez rodziny
  // i zrodla czcionki, bez regul i adresu arkusza i bez ladowania
  // czcionek ani edycji regul; podklasa arkusza przed bazowa
  if (typeof FontFace !== "undefined" && v instanceof FontFace)
    return "FontFace";
  if (typeof FontFaceSet !== "undefined" && v instanceof FontFaceSet)
    return "FontFaceSet";
  if (typeof CSSStyleSheet !== "undefined" && v instanceof CSSStyleSheet)
    return "CSSStyleSheet";
  if (typeof StyleSheet !== "undefined" && v instanceof StyleSheet)
    return "StyleSheet";
  // podklasy reguly CSS pokazywaly sie jako ogolne CSSRule: sama
  // etykieta przed bazowa (grupujace przed CSSGroupingRule), bez
  // czytania selektora, tekstu, adresu importu i deklaracji
  if (typeof CSSStyleRule !== "undefined" && v instanceof CSSStyleRule)
    return "CSSStyleRule";
  if (typeof CSSMediaRule !== "undefined" && v instanceof CSSMediaRule)
    return "CSSMediaRule";
  if (typeof CSSSupportsRule !== "undefined" && v instanceof CSSSupportsRule)
    return "CSSSupportsRule";
  if (typeof CSSLayerBlockRule !== "undefined" && v instanceof CSSLayerBlockRule)
    return "CSSLayerBlockRule";
  if (typeof CSSContainerRule !== "undefined" && v instanceof CSSContainerRule)
    return "CSSContainerRule";
  if (typeof CSSScopeRule !== "undefined" && v instanceof CSSScopeRule)
    return "CSSScopeRule";
  if (typeof CSSStartingStyleRule !== "undefined" && v instanceof CSSStartingStyleRule)
    return "CSSStartingStyleRule";
  if (typeof CSSKeyframesRule !== "undefined" && v instanceof CSSKeyframesRule)
    return "CSSKeyframesRule";
  if (typeof CSSKeyframeRule !== "undefined" && v instanceof CSSKeyframeRule)
    return "CSSKeyframeRule";
  if (typeof CSSImportRule !== "undefined" && v instanceof CSSImportRule)
    return "CSSImportRule";
  if (typeof CSSFontFaceRule !== "undefined" && v instanceof CSSFontFaceRule)
    return "CSSFontFaceRule";
  if (typeof CSSPageRule !== "undefined" && v instanceof CSSPageRule)
    return "CSSPageRule";
  if (typeof CSSNamespaceRule !== "undefined" && v instanceof CSSNamespaceRule)
    return "CSSNamespaceRule";
  if (typeof CSSCounterStyleRule !== "undefined" && v instanceof CSSCounterStyleRule)
    return "CSSCounterStyleRule";
  if (typeof CSSLayerStatementRule !== "undefined" && v instanceof CSSLayerStatementRule)
    return "CSSLayerStatementRule";
  if (typeof CSSPropertyRule !== "undefined" && v instanceof CSSPropertyRule)
    return "CSSPropertyRule";
  if (typeof CSSPositionTryRule !== "undefined" && v instanceof CSSPositionTryRule)
    return "CSSPositionTryRule";
  if (typeof CSSFontFeatureValuesRule !== "undefined" && v instanceof CSSFontFeatureValuesRule)
    return "CSSFontFeatureValuesRule";
  if (typeof CSSFontPaletteValuesRule !== "undefined" && v instanceof CSSFontPaletteValuesRule)
    return "CSSFontPaletteValuesRule";
  if (typeof CSSFunctionRule !== "undefined" && v instanceof CSSFunctionRule)
    return "CSSFunctionRule";
  // regula marginesu strony i zagniezdzone deklaracje tez pokazywaly
  // sie jako ogolne CSSRule: sama etykieta, bez nazwy marginesu
  // i bez deklaracji
  if (typeof CSSMarginRule !== "undefined" && v instanceof CSSMarginRule)
    return "CSSMarginRule";
  if (typeof CSSNestedDeclarations !== "undefined" && v instanceof CSSNestedDeclarations)
    return "CSSNestedDeclarations";
  // regula przejscia widoku tez pokazywala sie jako ogolne CSSRule:
  // sama etykieta, bez nawigacji i typow przejscia
  if (typeof CSSViewTransitionRule !== "undefined" && v instanceof CSSViewTransitionRule)
    return "CSSViewTransitionRule";
  // baza regul warunkowych tez pokazywala sie jako ogolna grupujaca:
  // sama etykieta po podklasach warunkowych, a przed grupujaca,
  // bez tekstu warunku i bez zagniezdzonych regul
  if (typeof CSSConditionRule !== "undefined" && v instanceof CSSConditionRule)
    return "CSSConditionRule";
  if (typeof CSSGroupingRule !== "undefined" && v instanceof CSSGroupingRule)
    return "CSSGroupingRule";
  if (typeof CSSRule !== "undefined" && v instanceof CSSRule)
    return "CSSRule";
  if (typeof CSSRuleList !== "undefined" && v instanceof CSSRuleList)
    return "CSSRuleList";
  // geometria DOM tez bez kluczy (puste {}): sama etykieta, bez
  // wspolrzednych, rozmiaru i macierzy; podklasy przed bazowymi
  if (typeof DOMRect !== "undefined" && v instanceof DOMRect)
    return "DOMRect";
  if (typeof DOMRectReadOnly !== "undefined" && v instanceof DOMRectReadOnly)
    return "DOMRectReadOnly";
  if (typeof DOMPoint !== "undefined" && v instanceof DOMPoint)
    return "DOMPoint";
  if (typeof DOMPointReadOnly !== "undefined" && v instanceof DOMPointReadOnly)
    return "DOMPointReadOnly";
  if (typeof DOMMatrix !== "undefined" && v instanceof DOMMatrix)
    return "DOMMatrix";
  if (typeof DOMMatrixReadOnly !== "undefined" && v instanceof DOMMatrixReadOnly)
    return "DOMMatrixReadOnly";
  if (typeof DOMQuad !== "undefined" && v instanceof DOMQuad)
    return "DOMQuad";
  // zakres/zaznaczenie/kolekcje DOM tez bez kluczy (puste {} albo
  // indeksy): sama etykieta, bez tekstu zaznaczenia, bez zawartosci
  // kolekcji i bez deklaracji stylow elementu
  if (typeof Range !== "undefined" && v instanceof Range)
    return "Range";
  // zakres statyczny i bazowy tez bez kluczy (puste {}): sama etykieta,
  // bez kontenerow i przesuniec poczatku/konca i bez zwijania zakresu;
  // statyczny przed bazowym, bo jest jego podklasa
  if (typeof StaticRange !== "undefined" && v instanceof StaticRange)
    return "StaticRange";
  if (typeof AbstractRange !== "undefined" && v instanceof AbstractRange)
    return "AbstractRange";
  if (typeof Selection !== "undefined" && v instanceof Selection)
    return "Selection";
  // pozycja karetki tez bez kluczy (puste {}): sama etykieta, bez wezla
  // i przesuniecia karetki i bez prostokata pozycji na ekranie
  if (typeof CaretPosition !== "undefined" && v instanceof CaretPosition)
    return "CaretPosition";
  // podkolekcje formularzy tez bez kluczy (same indeksy): sama
  // etykieta, bez wartosci zaznaczonego radia i bez wybranej opcji;
  // podklasy przed bazowymi NodeList/HTMLCollection
  if (typeof RadioNodeList !== "undefined" && v instanceof RadioNodeList)
    return "RadioNodeList";
  if (typeof NodeList !== "undefined" && v instanceof NodeList)
    return "NodeList";
  if (typeof HTMLOptionsCollection !== "undefined" && v instanceof HTMLOptionsCollection)
    return "HTMLOptionsCollection";
  if (typeof HTMLCollection !== "undefined" && v instanceof HTMLCollection)
    return "HTMLCollection";
  if (typeof DOMTokenList !== "undefined" && v instanceof DOMTokenList)
    return "DOMTokenList";
  // lista prostokatow tez bez kluczy (same indeksy pustych {}):
  // sama etykieta, bez wspolrzednych ani rozmiarow prostokatow
  if (typeof DOMRectList !== "undefined" && v instanceof DOMRectList)
    return "DOMRectList";
  // lista tekstow tez bez kluczy (same indeksy tekstow): sama
  // etykieta, bez zawartosci listy i bez sprawdzania obecnosci
  if (typeof DOMStringList !== "undefined" && v instanceof DOMStringList)
    return "DOMStringList";
  if (typeof NamedNodeMap !== "undefined" && v instanceof NamedNodeMap)
    return "NamedNodeMap";
  if (typeof CSSStyleDeclaration !== "undefined" && v instanceof CSSStyleDeclaration)
    return "CSSStyleDeclaration";
  // wartosci CSS Typed OM i mapy stylow tez bez kluczy (puste {}):
  // sama etykieta, bez wartosci, jednostki, operatora, zmiennej
  // i deklaracji; podklasy przed bazowymi (jednostka i matematyka
  // przed liczbowa, mapa przed mapa tylko-do-odczytu, wszystkie
  // wartosci przed CSSStyleValue)
  if (typeof CSSUnitValue !== "undefined" && v instanceof CSSUnitValue)
    return "CSSUnitValue";
  // podklasy matematyki i skladowe transformacji tez sama etykieta,
  // bez skladnikow, granic, katow, osi i macierzy; podklasy przed
  // bazowymi (matematyka przed CSSMathValue, skladowe przed
  // CSSTransformComponent)
  if (typeof CSSMathSum !== "undefined" && v instanceof CSSMathSum)
    return "CSSMathSum";
  if (typeof CSSMathProduct !== "undefined" && v instanceof CSSMathProduct)
    return "CSSMathProduct";
  if (typeof CSSMathNegate !== "undefined" && v instanceof CSSMathNegate)
    return "CSSMathNegate";
  if (typeof CSSMathInvert !== "undefined" && v instanceof CSSMathInvert)
    return "CSSMathInvert";
  if (typeof CSSMathMin !== "undefined" && v instanceof CSSMathMin)
    return "CSSMathMin";
  if (typeof CSSMathMax !== "undefined" && v instanceof CSSMathMax)
    return "CSSMathMax";
  if (typeof CSSMathClamp !== "undefined" && v instanceof CSSMathClamp)
    return "CSSMathClamp";
  if (typeof CSSNumericArray !== "undefined" && v instanceof CSSNumericArray)
    return "CSSNumericArray";
  if (typeof CSSPerspective !== "undefined" && v instanceof CSSPerspective)
    return "CSSPerspective";
  if (typeof CSSRotate !== "undefined" && v instanceof CSSRotate)
    return "CSSRotate";
  if (typeof CSSScale !== "undefined" && v instanceof CSSScale)
    return "CSSScale";
  if (typeof CSSTranslate !== "undefined" && v instanceof CSSTranslate)
    return "CSSTranslate";
  // skladowe pochylenia tez pokazywaly sie jako ogolne
  // CSSTransformComponent: sama etykieta, bez katow pochylenia
  if (typeof CSSSkew !== "undefined" && v instanceof CSSSkew)
    return "CSSSkew";
  if (typeof CSSSkewX !== "undefined" && v instanceof CSSSkewX)
    return "CSSSkewX";
  if (typeof CSSSkewY !== "undefined" && v instanceof CSSSkewY)
    return "CSSSkewY";
  if (typeof CSSMatrixComponent !== "undefined" && v instanceof CSSMatrixComponent)
    return "CSSMatrixComponent";
  if (typeof CSSTransformComponent !== "undefined" && v instanceof CSSTransformComponent)
    return "CSSTransformComponent";
  if (typeof CSSMathValue !== "undefined" && v instanceof CSSMathValue)
    return "CSSMathValue";
  if (typeof CSSNumericValue !== "undefined" && v instanceof CSSNumericValue)
    return "CSSNumericValue";
  if (typeof CSSKeywordValue !== "undefined" && v instanceof CSSKeywordValue)
    return "CSSKeywordValue";
  if (typeof CSSUnparsedValue !== "undefined" && v instanceof CSSUnparsedValue)
    return "CSSUnparsedValue";
  if (typeof CSSVariableReferenceValue !== "undefined" && v instanceof CSSVariableReferenceValue)
    return "CSSVariableReferenceValue";
  if (typeof CSSTransformValue !== "undefined" && v instanceof CSSTransformValue)
    return "CSSTransformValue";
  // pozycja i obraz CSS tez pokazywaly sie jako ogolne CSSStyleValue:
  // sama etykieta przed bazowa, bez wspolrzednych pozycji
  // i bez wymiarow obrazu
  if (typeof CSSPositionValue !== "undefined" && v instanceof CSSPositionValue)
    return "CSSPositionValue";
  if (typeof CSSImageValue !== "undefined" && v instanceof CSSImageValue)
    return "CSSImageValue";
  // podklasy koloru CSS tez pokazywaly sie jako ogolne
  // CSSColorValue: sama etykieta przed bazowa, bez skladowych
  // rgb/hsl/hwb i bez alfy
  if (typeof CSSRGB !== "undefined" && v instanceof CSSRGB)
    return "CSSRGB";
  if (typeof CSSHSL !== "undefined" && v instanceof CSSHSL)
    return "CSSHSL";
  if (typeof CSSHWB !== "undefined" && v instanceof CSSHWB)
    return "CSSHWB";
  // kolory lab/lch tez pokazywaly sie jako ogolne CSSColorValue:
  // sama etykieta przed bazowa, bez skladowych lab/lch i bez alfy
  if (typeof CSSLab !== "undefined" && v instanceof CSSLab)
    return "CSSLab";
  if (typeof CSSLCH !== "undefined" && v instanceof CSSLCH)
    return "CSSLCH";
  if (typeof CSSOKLab !== "undefined" && v instanceof CSSOKLab)
    return "CSSOKLab";
  if (typeof CSSOKLCH !== "undefined" && v instanceof CSSOKLCH)
    return "CSSOKLCH";
  // kolor color() tez pokazywal sie jako ogolne CSSColorValue:
  // sama etykieta przed bazowa, bez przestrzeni koloru, kanalow
  // i bez alfy
  if (typeof CSSColor !== "undefined" && v instanceof CSSColor)
    return "CSSColor";
  // kolor CSS tez pokazywal sie jako ogolne CSSStyleValue: sama
  // etykieta przed bazowa, bez kanalow koloru i bez alfy
  if (typeof CSSColorValue !== "undefined" && v instanceof CSSColorValue)
    return "CSSColorValue";
  if (typeof CSSStyleValue !== "undefined" && v instanceof CSSStyleValue)
    return "CSSStyleValue";
  if (typeof StylePropertyMap !== "undefined" && v instanceof StylePropertyMap)
    return "StylePropertyMap";
  if (typeof StylePropertyMapReadOnly !== "undefined" && v instanceof StylePropertyMapReadOnly)
    return "StylePropertyMapReadOnly";
  // parsery/chodzenie po DOM tez bez kluczy (puste {}): sama etykieta,
  // bez parsowania/serializacji dokumentu, bez wartosci atrybutu, bez
  // zawartosci rekordu mutacji i bez przesuwania iteratora/walkera
  if (typeof DOMParser !== "undefined" && v instanceof DOMParser)
    return "DOMParser";
  if (typeof XMLSerializer !== "undefined" && v instanceof XMLSerializer)
    return "XMLSerializer";
  if (typeof TreeWalker !== "undefined" && v instanceof TreeWalker)
    return "TreeWalker";
  if (typeof NodeIterator !== "undefined" && v instanceof NodeIterator)
    return "NodeIterator";
  if (typeof MutationRecord !== "undefined" && v instanceof MutationRecord)
    return "MutationRecord";
  if (typeof Attr !== "undefined" && v instanceof Attr)
    return "Attr";
  if (typeof DOMImplementation !== "undefined" && v instanceof DOMImplementation)
    return "DOMImplementation";
  if (typeof XPathEvaluator !== "undefined" && v instanceof XPathEvaluator)
    return "XPathEvaluator";
  // skompilowane wyrazenie XPath tez pokazywalo sie jako {}: sama
  // etykieta, bez wykonywania wyrazenia na dokumencie
  if (typeof XPathExpression !== "undefined" && v instanceof XPathExpression)
    return "XPathExpression";
  if (typeof XPathResult !== "undefined" && v instanceof XPathResult)
    return "XPathResult";
  if (typeof XSLTProcessor !== "undefined" && v instanceof XSLTProcessor)
    return "XSLTProcessor";
  // rejestry/polityki/pliki tez bez kluczy (puste {} albo indeksy plikow):
  // sama etykieta, bez nazw elementow i polityk, bez tworzenia polityki,
  // bez sanitizacji tresci i bez nazw plikow ani danych przeciagania
  if (typeof CustomElementRegistry !== "undefined" && v instanceof CustomElementRegistry)
    return "CustomElementRegistry";
  // window.trustedTypes jest instancja fabryki, nie TrustedTypes:
  // sama etykieta fabryki, bez nazw polityk i bez tworzenia polityki
  if (typeof TrustedTypePolicyFactory !== "undefined" && v instanceof TrustedTypePolicyFactory)
    return "TrustedTypePolicyFactory";
  if (typeof TrustedTypes !== "undefined" && v instanceof TrustedTypes)
    return "TrustedTypes";
  if (typeof TrustedTypePolicy !== "undefined" && v instanceof TrustedTypePolicy)
    return "TrustedTypePolicy";
  if (typeof Sanitizer !== "undefined" && v instanceof Sanitizer)
    return "Sanitizer";
  if (typeof FileList !== "undefined" && v instanceof FileList)
    return "FileList";
  if (typeof DataTransfer !== "undefined" && v instanceof DataTransfer)
    return "DataTransfer";
  // pozycje przeciagania tez bez kluczy (puste {}): sama etykieta,
  // bez rodzaju i typu danych, bez pobierania pliku ani tekstu pozycji
  // i bez dodawania, usuwania ani czyszczenia listy
  if (typeof DataTransferItemList !== "undefined" && v instanceof DataTransferItemList)
    return "DataTransferItemList";
  if (typeof DataTransferItem !== "undefined" && v instanceof DataTransferItem)
    return "DataTransferItem";
  // animacje i nawigacja tez bez kluczy (puste {} albo sama nazwa
  // EventTarget): sama etykieta, bez klatek kluczowych i celu animacji,
  // bez adresu i stanu wpisu historii i bez odtwarzania, pauzowania,
  // anulowania animacji, pomijania przejscia ani nawigowania; podklasa
  // osi czasu przed bazowa
  // podklasy animacji CSS pokazywaly sie jako ogolne Animation, a efekt
  // klatek jako puste {}: sama etykieta przed bazowymi, bez nazwy
  // animacji/wlasciwosci przejscia, bez celu i klatek kluczowych
  if (typeof CSSAnimation !== "undefined" && v instanceof CSSAnimation)
    return "CSSAnimation";
  if (typeof CSSTransition !== "undefined" && v instanceof CSSTransition)
    return "CSSTransition";
  if (typeof Animation !== "undefined" && v instanceof Animation)
    return "Animation";
  if (typeof KeyframeEffect !== "undefined" && v instanceof KeyframeEffect)
    return "KeyframeEffect";
  if (typeof AnimationEffect !== "undefined" && v instanceof AnimationEffect)
    return "AnimationEffect";
  // osie przewijania i widoku to podklasy osi animacji, wiec przed nia:
  // sama etykieta, bez zrodla przewijania, zakresu i postepu
  if (typeof ViewTimeline !== "undefined" && v instanceof ViewTimeline)
    return "ViewTimeline";
  if (typeof ScrollTimeline !== "undefined" && v instanceof ScrollTimeline)
    return "ScrollTimeline";
  if (typeof DocumentTimeline !== "undefined" && v instanceof DocumentTimeline)
    return "DocumentTimeline";
  if (typeof AnimationTimeline !== "undefined" && v instanceof AnimationTimeline)
    return "AnimationTimeline";
  if (typeof ViewTransition !== "undefined" && v instanceof ViewTransition)
    return "ViewTransition";
  if (typeof Navigation !== "undefined" && v instanceof Navigation)
    return "Navigation";
  if (typeof NavigationHistoryEntry !== "undefined" && v instanceof NavigationHistoryEntry)
    return "NavigationHistoryEntry";
  // wzorzec adresu tez bez kluczy (puste {}): sama etykieta, bez skladni
  // wzorca i bez dopasowywania adresow
  if (typeof URLPattern !== "undefined" && v instanceof URLPattern)
    return "URLPattern";
  // strumien zdarzen, siec, orientacja, viewport i magazyn tez bez
  // kluczy (puste {} albo sama nazwa EventTarget): sama etykieta, bez
  // adresu strumienia, typu i predkosci lacza, typu i kata orientacji,
  // rozmiaru i skali viewportu, szacunku i trwalosci magazynu, ciasteczek
  // i raportow; bez zamykania strumienia, blokowania orientacji,
  // prosby o trwalosc, zapisu ciasteczek i obserwowania raportow
  if (typeof EventSource !== "undefined" && v instanceof EventSource)
    return "EventSource";
  if (typeof NetworkInformation !== "undefined" && v instanceof NetworkInformation)
    return "NetworkInformation";
  if (typeof ScreenOrientation !== "undefined" && v instanceof ScreenOrientation)
    return "ScreenOrientation";
  if (typeof VisualViewport !== "undefined" && v instanceof VisualViewport)
    return "VisualViewport";
  if (typeof StorageManager !== "undefined" && v instanceof StorageManager)
    return "StorageManager";
  if (typeof CookieStore !== "undefined" && v instanceof CookieStore)
    return "CookieStore";
  if (typeof ReportingObserver !== "undefined" && v instanceof ReportingObserver)
    return "ReportingObserver";
  // klucze DRM i transporty RTC tez bez kluczy (puste {} albo sama
  // nazwa EventTarget): sama etykieta, bez systemu kluczy, id sesji,
  // statusow licencji, certyfikatow, kandydatow i stanu transportu;
  // bez prosby o licencje, generowania zadania, zamykania sesji
  // i zatrzymywania transportu
  if (typeof MediaKeySystemAccess !== "undefined" && v instanceof MediaKeySystemAccess)
    return "MediaKeySystemAccess";
  if (typeof MediaKeys !== "undefined" && v instanceof MediaKeys)
    return "MediaKeys";
  if (typeof MediaKeySession !== "undefined" && v instanceof MediaKeySession)
    return "MediaKeySession";
  if (typeof MediaKeyStatusMap !== "undefined" && v instanceof MediaKeyStatusMap)
    return "MediaKeyStatusMap";
  if (typeof RTCIceTransport !== "undefined" && v instanceof RTCIceTransport)
    return "RTCIceTransport";
  if (typeof RTCDtlsTransport !== "undefined" && v instanceof RTCDtlsTransport)
    return "RTCDtlsTransport";
  if (typeof RTCSctpTransport !== "undefined" && v instanceof RTCSctpTransport)
    return "RTCSctpTransport";
  // MIDI i rozpoznawanie mowy tez bez kluczy (puste {} albo sama nazwa
  // EventTarget): sama etykieta, bez id/nazwy/producenta portu, listy
  // portow, jezyka, gramatyki i wynikow; bez otwierania/zamykania
  // portu, wysylania MIDI i startu/stopu rozpoznawania;
  // wejscie/wyjscie przed MIDIPort, bo sa jego podklasami
  if (typeof MIDIAccess !== "undefined" && v instanceof MIDIAccess)
    return "MIDIAccess";
  if (typeof MIDIInput !== "undefined" && v instanceof MIDIInput)
    return "MIDIInput";
  if (typeof MIDIOutput !== "undefined" && v instanceof MIDIOutput)
    return "MIDIOutput";
  if (typeof MIDIPort !== "undefined" && v instanceof MIDIPort)
    return "MIDIPort";
  if (typeof SpeechRecognition !== "undefined" && v instanceof SpeechRecognition)
    return "SpeechRecognition";
  if (typeof SpeechGrammar !== "undefined" && v instanceof SpeechGrammar)
    return "SpeechGrammar";
  if (typeof SpeechGrammarList !== "undefined" && v instanceof SpeechGrammarList)
    return "SpeechGrammarList";
  // bezczynnosc, zapytanie o ekran, lista arkuszy i wpis wydajnosci tez
  // bez kluczy (puste {} albo sama nazwa EventTarget): sama etykieta,
  // bez stanu uzytkownika i ekranu, tresci zapytania, adresow arkuszy,
  // nazwy i czasow wpisu; bez startu wykrywania, prosby o zgode,
  // nasluchiwania zmian i oprozniania kolejki wpisow
  if (typeof IdleDetector !== "undefined" && v instanceof IdleDetector)
    return "IdleDetector";
  if (typeof MediaQueryList !== "undefined" && v instanceof MediaQueryList)
    return "MediaQueryList";
  if (typeof StyleSheetList !== "undefined" && v instanceof StyleSheetList)
    return "StyleSheetList";
  // podklasy wpisu wydajnosci pokazywaly sie jako ogolny PerformanceEntry:
  // sama etykieta przed bazowa (nawigacja przed zasobem), bez czytania
  // nazwy, czasow, adresu zasobu, przesuniecia i elementu
  if (typeof PerformanceNavigationTiming !== "undefined" && v instanceof PerformanceNavigationTiming)
    return "PerformanceNavigationTiming";
  if (typeof PerformanceResourceTiming !== "undefined" && v instanceof PerformanceResourceTiming)
    return "PerformanceResourceTiming";
  if (typeof PerformanceMark !== "undefined" && v instanceof PerformanceMark)
    return "PerformanceMark";
  if (typeof PerformanceMeasure !== "undefined" && v instanceof PerformanceMeasure)
    return "PerformanceMeasure";
  if (typeof PerformancePaintTiming !== "undefined" && v instanceof PerformancePaintTiming)
    return "PerformancePaintTiming";
  if (typeof PerformanceLongTaskTiming !== "undefined" && v instanceof PerformanceLongTaskTiming)
    return "PerformanceLongTaskTiming";
  if (typeof TaskAttributionTiming !== "undefined" && v instanceof TaskAttributionTiming)
    return "TaskAttributionTiming";
  if (typeof LayoutShift !== "undefined" && v instanceof LayoutShift)
    return "LayoutShift";
  if (typeof LargestContentfulPaint !== "undefined" && v instanceof LargestContentfulPaint)
    return "LargestContentfulPaint";
  // wpis zdarzenia tez pokazywal sie jako ogolny PerformanceEntry:
  // sama etykieta przed bazowa, bez czasow przetwarzania,
  // identyfikatora interakcji i celu zdarzenia
  if (typeof PerformanceEventTiming !== "undefined" && v instanceof PerformanceEventTiming)
    return "PerformanceEventTiming";
  // dluga klatka animacji tez pokazywala sie jako ogolny
  // PerformanceEntry: sama etykieta przed bazowa, bez czasu
  // blokowania, startu renderu i ukladu oraz listy skryptow
  if (typeof LongAnimationFrameTiming !== "undefined" && v instanceof LongAnimationFrameTiming)
    return "LongAnimationFrameTiming";
  // wpis skryptu z dlugiej klatki tez pokazywal sie jako ogolny
  // PerformanceEntry: sama etykieta przed bazowa, bez wywolujacego,
  // adresu i nazwy funkcji zrodla oraz czasow ukladu i pauzy
  if (typeof PerformanceScriptTiming !== "undefined" && v instanceof PerformanceScriptTiming)
    return "PerformanceScriptTiming";
  // wpis elementu tez pokazywal sie jako ogolny PerformanceEntry:
  // sama etykieta przed bazowa, bez elementu, identyfikatora,
  // adresu, prostokata przeciecia i czasow wczytania/renderu
  if (typeof PerformanceElementTiming !== "undefined" && v instanceof PerformanceElementTiming)
    return "PerformanceElementTiming";
  // wpis widocznosci strony tez pokazywal sie jako ogolny
  // PerformanceEntry: sama etykieta przed bazowa, bez stanu
  // widocznosci i czasu zmiany
  if (typeof VisibilityStateEntry !== "undefined" && v instanceof VisibilityStateEntry)
    return "VisibilityStateEntry";
  if (typeof PerformanceEntry !== "undefined" && v instanceof PerformanceEntry)
    return "PerformanceEntry";
  // stare performance.timing i performance.navigation tez pokazywaly
  // sie jako {}: sama etykieta, bez czasow nawigacji, typu
  // nawigacji i liczby przekierowan
  if (typeof PerformanceTiming !== "undefined" && v instanceof PerformanceTiming)
    return "PerformanceTiming";
  if (typeof PerformanceNavigation !== "undefined" && v instanceof PerformanceNavigation)
    return "PerformanceNavigation";
  // atrybucja przesuniecia ukladu i czas serwera tez pokazywaly sie
  // jako {}: sama etykieta, bez wezla i prostokatow przed/po oraz
  // bez nazwy, czasu i opisu wpisu serwera
  if (typeof LayoutShiftAttribution !== "undefined" && v instanceof LayoutShiftAttribution)
    return "LayoutShiftAttribution";
  if (typeof PerformanceServerTiming !== "undefined" && v instanceof PerformanceServerTiming)
    return "PerformanceServerTiming";
  // WebGPU tez bez kluczy (urzadzenie jako podklasa EventTarget
  // pokazywalo sama nazwe): sama etykieta, bez info adaptera, cech,
  // limitow i etykiet zasobow, bez requestAdapter/requestDevice,
  // mapowania bufora, niszczenia zasobow i wysylania kolejki
  if (typeof GPU !== "undefined" && v instanceof GPU)
    return "GPU";
  if (typeof GPUAdapter !== "undefined" && v instanceof GPUAdapter)
    return "GPUAdapter";
  if (typeof GPUDevice !== "undefined" && v instanceof GPUDevice)
    return "GPUDevice";
  if (typeof GPUBuffer !== "undefined" && v instanceof GPUBuffer)
    return "GPUBuffer";
  if (typeof GPUTexture !== "undefined" && v instanceof GPUTexture)
    return "GPUTexture";
  if (typeof GPUTextureView !== "undefined" && v instanceof GPUTextureView)
    return "GPUTextureView";
  if (typeof GPUSampler !== "undefined" && v instanceof GPUSampler)
    return "GPUSampler";
  if (typeof GPUQueue !== "undefined" && v instanceof GPUQueue)
    return "GPUQueue";
  // reszta WebGPU tez bez kluczy (puste {}): sama etykieta dla
  // enkoderow, potokow i grup wiazan, bez konczenia komend, bez
  // wysylania ich do kolejki i bez czytania kodu shadera
  if (typeof GPUCommandEncoder !== "undefined" && v instanceof GPUCommandEncoder)
    return "GPUCommandEncoder";
  if (typeof GPUCommandBuffer !== "undefined" && v instanceof GPUCommandBuffer)
    return "GPUCommandBuffer";
  if (typeof GPURenderPassEncoder !== "undefined" && v instanceof GPURenderPassEncoder)
    return "GPURenderPassEncoder";
  if (typeof GPUComputePassEncoder !== "undefined" && v instanceof GPUComputePassEncoder)
    return "GPUComputePassEncoder";
  if (typeof GPURenderBundleEncoder !== "undefined" && v instanceof GPURenderBundleEncoder)
    return "GPURenderBundleEncoder";
  if (typeof GPURenderBundle !== "undefined" && v instanceof GPURenderBundle)
    return "GPURenderBundle";
  if (typeof GPURenderPipeline !== "undefined" && v instanceof GPURenderPipeline)
    return "GPURenderPipeline";
  if (typeof GPUComputePipeline !== "undefined" && v instanceof GPUComputePipeline)
    return "GPUComputePipeline";
  if (typeof GPUPipelineLayout !== "undefined" && v instanceof GPUPipelineLayout)
    return "GPUPipelineLayout";
  if (typeof GPUBindGroup !== "undefined" && v instanceof GPUBindGroup)
    return "GPUBindGroup";
  if (typeof GPUBindGroupLayout !== "undefined" && v instanceof GPUBindGroupLayout)
    return "GPUBindGroupLayout";
  if (typeof GPUShaderModule !== "undefined" && v instanceof GPUShaderModule)
    return "GPUShaderModule";
  if (typeof GPUQuerySet !== "undefined" && v instanceof GPUQuerySet)
    return "GPUQuerySet";
  if (typeof GPUCanvasContext !== "undefined" && v instanceof GPUCanvasContext)
    return "GPUCanvasContext";
  // info kompilacji, komunikat i info adaptera tez bez kluczy (puste
  // {}): sama etykieta, bez tresci komunikatu, pozycji w shaderze,
  // nazwy producenta ani architektury sprzetu
  if (typeof GPUCompilationInfo !== "undefined" && v instanceof GPUCompilationInfo)
    return "GPUCompilationInfo";
  if (typeof GPUCompilationMessage !== "undefined" && v instanceof GPUCompilationMessage)
    return "GPUCompilationMessage";
  if (typeof GPUAdapterInfo !== "undefined" && v instanceof GPUAdapterInfo)
    return "GPUAdapterInfo";
  // bledy GPU, info utraty urzadzenia i obslugiwane cechy/limity tez
  // bez kluczy (puste {}): sama etykieta, bez tresci bledu, powodu
  // utraty i limitow sprzetu; podklasy bledu przed bazowa
  if (typeof GPUValidationError !== "undefined" && v instanceof GPUValidationError)
    return "GPUValidationError";
  if (typeof GPUOutOfMemoryError !== "undefined" && v instanceof GPUOutOfMemoryError)
    return "GPUOutOfMemoryError";
  if (typeof GPUInternalError !== "undefined" && v instanceof GPUInternalError)
    return "GPUInternalError";
  if (typeof GPUPipelineError !== "undefined" && v instanceof GPUPipelineError)
    return "GPUPipelineError";
  if (typeof GPUError !== "undefined" && v instanceof GPUError)
    return "GPUError";
  if (typeof GPUDeviceLostInfo !== "undefined" && v instanceof GPUDeviceLostInfo)
    return "GPUDeviceLostInfo";
  if (typeof GPUSupportedFeatures !== "undefined" && v instanceof GPUSupportedFeatures)
    return "GPUSupportedFeatures";
  if (typeof GPUSupportedLimits !== "undefined" && v instanceof GPUSupportedLimits)
    return "GPUSupportedLimits";
  // detektory ksztaltow i ich wyniki tez bez kluczy (puste {}): sama
  // etykieta, bez wartosci kodu, ramki, punktow twarzy i tekstu,
  // bez wykrywania na obrazie
  if (typeof BarcodeDetector !== "undefined" && v instanceof BarcodeDetector)
    return "BarcodeDetector";
  if (typeof FaceDetector !== "undefined" && v instanceof FaceDetector)
    return "FaceDetector";
  if (typeof TextDetector !== "undefined" && v instanceof TextDetector)
    return "TextDetector";
  if (typeof DetectedBarcode !== "undefined" && v instanceof DetectedBarcode)
    return "DetectedBarcode";
  if (typeof DetectedFace !== "undefined" && v instanceof DetectedFace)
    return "DetectedFace";
  if (typeof DetectedText !== "undefined" && v instanceof DetectedText)
    return "DetectedText";
  // okienka i ekrany tez bez kluczy (puste {}): sama etykieta, bez
  // wymiarow, pozycji i nazw ekranow, bez otwierania okien PiP,
  // bez pokazywania klawiatury i bez pytania o ekrany
  if (typeof PictureInPictureWindow !== "undefined" && v instanceof PictureInPictureWindow)
    return "PictureInPictureWindow";
  if (typeof DocumentPictureInPicture !== "undefined" && v instanceof DocumentPictureInPicture)
    return "DocumentPictureInPicture";
  if (typeof VirtualKeyboard !== "undefined" && v instanceof VirtualKeyboard)
    return "VirtualKeyboard";
  if (typeof ScreenDetails !== "undefined" && v instanceof ScreenDetails)
    return "ScreenDetails";
  if (typeof ScreenDetailed !== "undefined" && v instanceof ScreenDetailed)
    return "ScreenDetailed";
  if (typeof WindowControlsOverlay !== "undefined" && v instanceof WindowControlsOverlay)
    return "WindowControlsOverlay";
  // pomocnicy przegladarki tez bez kluczy (puste {}): sama etykieta,
  // bez koloru z pipety, bez zamykania, planowania zadan, kolejki
  // uruchomien, obserwowania plikow i bez wybierania kontaktow
  if (typeof EyeDropper !== "undefined" && v instanceof EyeDropper)
    return "EyeDropper";
  if (typeof CloseWatcher !== "undefined" && v instanceof CloseWatcher)
    return "CloseWatcher";
  if (typeof Scheduler !== "undefined" && v instanceof Scheduler)
    return "Scheduler";
  if (typeof LaunchQueue !== "undefined" && v instanceof LaunchQueue)
    return "LaunchQueue";
  if (typeof FileSystemObserver !== "undefined" && v instanceof FileSystemObserver)
    return "FileSystemObserver";
  if (typeof ContactsManager !== "undefined" && v instanceof ContactsManager)
    return "ContactsManager";
  // wezly DOM bez elementow tez bez kluczy (puste {}): sama etykieta,
  // bez tresci tekstu i komentarza, bez dzieci fragmentu i shadow
  // roota, bez nazwy typu dokumentu i bez danych instrukcji;
  // podklasy przed bazowymi (shadow przed fragmentem, CDATA przed
  // tekstem, tekst i komentarz przed CharacterData)
  if (typeof ShadowRoot !== "undefined" && v instanceof ShadowRoot)
    return "ShadowRoot";
  if (typeof DocumentFragment !== "undefined" && v instanceof DocumentFragment)
    return "DocumentFragment";
  if (typeof DocumentType !== "undefined" && v instanceof DocumentType)
    return "DocumentType";
  if (typeof ProcessingInstruction !== "undefined" && v instanceof ProcessingInstruction)
    return "ProcessingInstruction";
  if (typeof CDATASection !== "undefined" && v instanceof CDATASection)
    return "CDATASection";
  if (typeof Text !== "undefined" && v instanceof Text)
    return "Text";
  if (typeof Comment !== "undefined" && v instanceof Comment)
    return "Comment";
  if (typeof CharacterData !== "undefined" && v instanceof CharacterData)
    return "CharacterData";
  // obiekty WebGL tez bez kluczy (puste {}): sama etykieta, bez nazwy
  // i typu uniforma/atrybutu, bez precyzji shadera i bez usuwania
  // buforow, tekstur, programow ani zapytan z kontekstu
  if (typeof WebGLBuffer !== "undefined" && v instanceof WebGLBuffer)
    return "WebGLBuffer";
  if (typeof WebGLTexture !== "undefined" && v instanceof WebGLTexture)
    return "WebGLTexture";
  if (typeof WebGLProgram !== "undefined" && v instanceof WebGLProgram)
    return "WebGLProgram";
  if (typeof WebGLShader !== "undefined" && v instanceof WebGLShader)
    return "WebGLShader";
  if (typeof WebGLFramebuffer !== "undefined" && v instanceof WebGLFramebuffer)
    return "WebGLFramebuffer";
  if (typeof WebGLRenderbuffer !== "undefined" && v instanceof WebGLRenderbuffer)
    return "WebGLRenderbuffer";
  if (typeof WebGLUniformLocation !== "undefined" && v instanceof WebGLUniformLocation)
    return "WebGLUniformLocation";
  if (typeof WebGLActiveInfo !== "undefined" && v instanceof WebGLActiveInfo)
    return "WebGLActiveInfo";
  if (typeof WebGLShaderPrecisionFormat !== "undefined" && v instanceof WebGLShaderPrecisionFormat)
    return "WebGLShaderPrecisionFormat";
  if (typeof WebGLVertexArrayObject !== "undefined" && v instanceof WebGLVertexArrayObject)
    return "WebGLVertexArrayObject";
  if (typeof WebGLQuery !== "undefined" && v instanceof WebGLQuery)
    return "WebGLQuery";
  if (typeof WebGLSampler !== "undefined" && v instanceof WebGLSampler)
    return "WebGLSampler";
  if (typeof WebGLSync !== "undefined" && v instanceof WebGLSync)
    return "WebGLSync";
  if (typeof WebGLTransformFeedback !== "undefined" && v instanceof WebGLTransformFeedback)
    return "WebGLTransformFeedback";
  // WebAssembly tez bez kluczy (puste {}): sama etykieta dla modulu,
  // instancji, pamieci, tabeli, globala, tagu i wyjatku, bez eksportow
  // i importow modulu, bez bufora i powiekszania pamieci, bez wartosci
  // globala i bez wywolywania eksportowanych funkcji
  if (typeof WebAssembly !== "undefined" && v instanceof WebAssembly.Module)
    return "WebAssembly.Module";
  if (typeof WebAssembly !== "undefined" && v instanceof WebAssembly.Instance)
    return "WebAssembly.Instance";
  if (typeof WebAssembly !== "undefined" && v instanceof WebAssembly.Memory)
    return "WebAssembly.Memory";
  if (typeof WebAssembly !== "undefined" && v instanceof WebAssembly.Table)
    return "WebAssembly.Table";
  if (typeof WebAssembly !== "undefined" && v instanceof WebAssembly.Global)
    return "WebAssembly.Global";
  if (typeof WebAssembly !== "undefined" && typeof WebAssembly.Tag !== "undefined" && v instanceof WebAssembly.Tag)
    return "WebAssembly.Tag";
  if (typeof WebAssembly !== "undefined" && typeof WebAssembly.Exception !== "undefined" && v instanceof WebAssembly.Exception)
    return "WebAssembly.Exception";
  // Touch/TouchList tez bez kluczy (puste {} albo indeksy): sama
  // etykieta, lista tylko z liczba dotkniec, bez wspolrzednych,
  // identyfikatora, celu ani promienia/sily nacisku
  if (typeof Touch !== "undefined" && v instanceof Touch)
    return "Touch";
  if (typeof TouchList !== "undefined" && v instanceof TouchList)
    return `TouchList(${v.length})`;
  // AudioData/VideoColorSpace tez bez kluczy (puste {}): sama etykieta,
  // bez kopiowania probek dzwieku i bez parametrow przestrzeni barw
  if (typeof AudioData !== "undefined" && v instanceof AudioData)
    return "AudioData";
  if (typeof VideoColorSpace !== "undefined" && v instanceof VideoColorSpace)
    return "VideoColorSpace";
  // TextMetrics/DOMStringMap/ValidityState/TimeRanges i tory mediow tez
  // bez kluczy (puste {}): sama etykieta, bez szerokosci tekstu, wartosci
  // dataset, flag walidacji, czasow bufora i bez etykiety/jezyka toru
  if (typeof TextMetrics !== "undefined" && v instanceof TextMetrics)
    return "TextMetrics";
  if (typeof DOMStringMap !== "undefined" && v instanceof DOMStringMap)
    return "DOMStringMap";
  if (typeof ValidityState !== "undefined" && v instanceof ValidityState)
    return "ValidityState";
  if (typeof TimeRanges !== "undefined" && v instanceof TimeRanges)
    return "TimeRanges";
  if (typeof TextTrack !== "undefined" && v instanceof TextTrack)
    return "TextTrack";
  if (typeof VideoTrack !== "undefined" && v instanceof VideoTrack)
    return "VideoTrack";
  if (typeof AudioTrack !== "undefined" && v instanceof AudioTrack)
    return "AudioTrack";
  if (typeof MediaList !== "undefined" && v instanceof MediaList)
    return "MediaList";
  // listy torow i cue napisow tez bez kluczy (puste {}): sama etykieta,
  // bez liczby torow, tresci napisu i czasow cue; VTTCue przed
  // TextTrackCue, bo jest jego podklasa
  if (typeof VTTCue !== "undefined" && v instanceof VTTCue)
    return "VTTCue";
  if (typeof TextTrackCue !== "undefined" && v instanceof TextTrackCue)
    return "TextTrackCue";
  if (typeof TextTrackList !== "undefined" && v instanceof TextTrackList)
    return "TextTrackList";
  if (typeof VideoTrackList !== "undefined" && v instanceof VideoTrackList)
    return "VideoTrackList";
  if (typeof AudioTrackList !== "undefined" && v instanceof AudioTrackList)
    return "AudioTrackList";
  // lista cue napisow tez bez kluczy (puste {}): sama etykieta, bez
  // liczby cue, tresci napisow i czasow, bez szukania cue po id
  if (typeof TextTrackCueList !== "undefined" && v instanceof TextTrackCueList)
    return "TextTrackCueList";
  // wpisy obserwatorow tez bez kluczy (puste {}): sama etykieta, bez
  // celu, prostokatow i rozmiarow elementu oraz bez nazw i czasow
  // wpisow wydajnosci (moga zdradzac adresy zasobow)
  if (typeof IntersectionObserverEntry !== "undefined" && v instanceof IntersectionObserverEntry)
    return "IntersectionObserverEntry";
  if (typeof ResizeObserverEntry !== "undefined" && v instanceof ResizeObserverEntry)
    return "ResizeObserverEntry";
  if (typeof ResizeObserverSize !== "undefined" && v instanceof ResizeObserverSize)
    return "ResizeObserverSize";
  if (typeof PerformanceObserverEntryList !== "undefined" && v instanceof PerformanceObserverEntryList)
    return "PerformanceObserverEntryList";
  // termin bezczynnosci i raporty przegladarki tez bez kluczy (puste {}):
  // sama etykieta, bez wolania timeRemaining i bez typu, adresu i tresci
  // raportu (adres moze zdradzac zasob, tresc szczegoly strony)
  if (typeof IdleDeadline !== "undefined" && v instanceof IdleDeadline)
    return "IdleDeadline";
  if (typeof Report !== "undefined" && v instanceof Report)
    return "Report";
  if (typeof DeprecationReportBody !== "undefined" && v instanceof DeprecationReportBody)
    return "DeprecationReportBody";
  if (typeof InterventionReportBody !== "undefined" && v instanceof InterventionReportBody)
    return "InterventionReportBody";
  if (typeof CrashReportBody !== "undefined" && v instanceof CrashReportBody)
    return "CrashReportBody";
  // wyniki rozpoznawania mowy i blad mediow tez bez kluczy (puste {}):
  // sama etykieta, bez transkrypcji, pewnosci i tresci bledu
  if (typeof SpeechRecognitionResultList !== "undefined" && v instanceof SpeechRecognitionResultList)
    return "SpeechRecognitionResultList";
  if (typeof SpeechRecognitionResult !== "undefined" && v instanceof SpeechRecognitionResult)
    return "SpeechRecognitionResult";
  if (typeof SpeechRecognitionAlternative !== "undefined" && v instanceof SpeechRecognitionAlternative)
    return "SpeechRecognitionAlternative";
  if (typeof MediaError !== "undefined" && v instanceof MediaError)
    return "MediaError";
  // menedzerowie service workera tez bez kluczy (rejestracja pobierania
  // jako podklasa EventTarget pokazywala sama nazwe): sama etykieta,
  // bez tagow synchronizacji, adresow i postepu pobierania, wpisow
  // indeksu tresci i naglowkow preloadu; bez rejestrowania
  // synchronizacji, pobierania, indeksu i wlaczania preloadu
  if (typeof SyncManager !== "undefined" && v instanceof SyncManager)
    return "SyncManager";
  if (typeof PeriodicSyncManager !== "undefined" && v instanceof PeriodicSyncManager)
    return "PeriodicSyncManager";
  if (typeof BackgroundFetchManager !== "undefined" && v instanceof BackgroundFetchManager)
    return "BackgroundFetchManager";
  if (typeof BackgroundFetchRegistration !== "undefined" && v instanceof BackgroundFetchRegistration)
    return "BackgroundFetchRegistration";
  if (typeof NavigationPreloadManager !== "undefined" && v instanceof NavigationPreloadManager)
    return "NavigationPreloadManager";
  if (typeof ContentIndex !== "undefined" && v instanceof ContentIndex)
    return "ContentIndex";
  // czytnik plikow, XHR i przechwytywanie zdjec tez bez kluczy (puste {}
  // albo sama nazwa EventTarget): sama etykieta, bez wyniku czytania,
  // odpowiedzi i adresu XHR, toru kamery i mozliwosci zdjecia; bez
  // czytania pliku, wysylania zadania i robienia zdjecia; upload przed
  // niczym wspolnym, ale osobno, bo to inny uchwyt postepu
  if (typeof FileReader !== "undefined" && v instanceof FileReader)
    return "FileReader";
  if (typeof XMLHttpRequestUpload !== "undefined" && v instanceof XMLHttpRequestUpload)
    return "XMLHttpRequestUpload";
  if (typeof XMLHttpRequest !== "undefined" && v instanceof XMLHttpRequest)
    return "XMLHttpRequest";
  if (typeof ImageCapture !== "undefined" && v instanceof ImageCapture)
    return "ImageCapture";
  if (typeof PhotoCapabilities !== "undefined" && v instanceof PhotoCapabilities)
    return "PhotoCapabilities";
  if (typeof MediaSettingsRange !== "undefined" && v instanceof MediaSettingsRange)
    return "MediaSettingsRange";
  // mozliwosci mediow, jakosc odtwarzania, uklad klawiatury i parametry
  // uruchomienia tez bez kluczy (puste {}): sama etykieta, bez pytania
  // o kodeki, licznikow klatek, mapy klawiszy, adresu i plikow startu;
  // bez odpytywania urzadzenia i otwierania plikow
  if (typeof MediaCapabilities !== "undefined" && v instanceof MediaCapabilities)
    return "MediaCapabilities";
  if (typeof VideoPlaybackQuality !== "undefined" && v instanceof VideoPlaybackQuality)
    return "VideoPlaybackQuality";
  if (typeof KeyboardLayoutMap !== "undefined" && v instanceof KeyboardLayoutMap)
    return "KeyboardLayoutMap";
  if (typeof LaunchParams !== "undefined" && v instanceof LaunchParams)
    return "LaunchParams";
  // informacje o urzadzeniu mediow, dane UA i aktywnosc uzytkownika tez
  // bez kluczy (puste {}): sama etykieta, bez id i nazwy urzadzenia,
  // marek i platformy przegladarki oraz stanu aktywnosci; bez pytania
  // o szczegolowe dane UA i mozliwosci urzadzenia wejsciowego;
  // InputDeviceInfo przed MediaDeviceInfo, bo jest jego podklasa
  if (typeof InputDeviceInfo !== "undefined" && v instanceof InputDeviceInfo)
    return "InputDeviceInfo";
  if (typeof MediaDeviceInfo !== "undefined" && v instanceof MediaDeviceInfo)
    return "MediaDeviceInfo";
  if (typeof NavigatorUAData !== "undefined" && v instanceof NavigatorUAData)
    return "NavigatorUAData";
  if (typeof UserActivation !== "undefined" && v instanceof UserActivation)
    return "UserActivation";
  // kontroler bajtowy, zadanie BYOB, transform RTC i worklety tez bez
  // kluczy (puste {}): sama etykieta, bez widoku bufora i odpowiadania
  // na zadanie, bez strumieni transformu i bez ladowania modulow
  // workleta; podklasy Worklet przed bazowa
  if (typeof ReadableByteStreamController !== "undefined" && v instanceof ReadableByteStreamController)
    return "ReadableByteStreamController";
  if (typeof ReadableStreamBYOBRequest !== "undefined" && v instanceof ReadableStreamBYOBRequest)
    return "ReadableStreamBYOBRequest";
  if (typeof RTCRtpScriptTransform !== "undefined" && v instanceof RTCRtpScriptTransform)
    return "RTCRtpScriptTransform";
  if (typeof AudioWorklet !== "undefined" && v instanceof AudioWorklet)
    return "AudioWorklet";
  if (typeof PaintWorklet !== "undefined" && v instanceof PaintWorklet)
    return "PaintWorklet";
  // worklet animacji tez pokazywal sie jako ogolny Worklet: sama
  // etykieta przed bazowa, bez ladowania modulow animacji
  if (typeof AnimationWorklet !== "undefined" && v instanceof AnimationWorklet)
    return "AnimationWorklet";
  if (typeof Worklet !== "undefined" && v instanceof Worklet)
    return "Worklet";
  // zakodowane ramki RTC i procesor sciezki mediow tez bez kluczy
  // (puste {}): sama etykieta, bez danych ramki, jej metadanych
  // i bez strumienia odczytu procesora
  if (typeof RTCEncodedAudioFrame !== "undefined" && v instanceof RTCEncodedAudioFrame)
    return "RTCEncodedAudioFrame";
  if (typeof RTCEncodedVideoFrame !== "undefined" && v instanceof RTCEncodedVideoFrame)
    return "RTCEncodedVideoFrame";
  if (typeof MediaStreamTrackProcessor !== "undefined" && v instanceof MediaStreamTrackProcessor)
    return "MediaStreamTrackProcessor";
  // transformator RTC w workerze tez bez kluczy (puste {}): sama etykieta,
  // bez strumieni, opcji i generowania klatek kluczowych
  if (typeof RTCRtpScriptTransformer !== "undefined" && v instanceof RTCRtpScriptTransformer)
    return "RTCRtpScriptTransformer";
  // zaufane typy i podswietlenia tez bez kluczy (puste {}): sama etykieta,
  // bez czytania tresci HTML/skryptu/adresu i bez zakresow podswietlenia
  if (typeof TrustedHTML !== "undefined" && v instanceof TrustedHTML)
    return "TrustedHTML";
  if (typeof TrustedScript !== "undefined" && v instanceof TrustedScript)
    return "TrustedScript";
  if (typeof TrustedScriptURL !== "undefined" && v instanceof TrustedScriptURL)
    return "TrustedScriptURL";
  if (typeof Highlight !== "undefined" && v instanceof Highlight)
    return "Highlight";
  if (typeof HighlightRegistry !== "undefined" && v instanceof HighlightRegistry)
    return "HighlightRegistry";
  // geometria i listy SVG tez bez kluczy (puste {}): sama etykieta,
  // bez czytania wspolrzednych, macierzy, dlugosci, kata, listy
  // punktow/transformacji ani wartosci animowanych atrybutow
  if (typeof SVGLength !== "undefined" && v instanceof SVGLength)
    return "SVGLength";
  if (typeof SVGAngle !== "undefined" && v instanceof SVGAngle)
    return "SVGAngle";
  if (typeof SVGNumber !== "undefined" && v instanceof SVGNumber)
    return "SVGNumber";
  if (typeof SVGPoint !== "undefined" && v instanceof SVGPoint)
    return "SVGPoint";
  if (typeof SVGMatrix !== "undefined" && v instanceof SVGMatrix)
    return "SVGMatrix";
  if (typeof SVGRect !== "undefined" && v instanceof SVGRect)
    return "SVGRect";
  if (typeof SVGTransform !== "undefined" && v instanceof SVGTransform)
    return "SVGTransform";
  if (typeof SVGLengthList !== "undefined" && v instanceof SVGLengthList)
    return "SVGLengthList";
  if (typeof SVGNumberList !== "undefined" && v instanceof SVGNumberList)
    return "SVGNumberList";
  if (typeof SVGPointList !== "undefined" && v instanceof SVGPointList)
    return "SVGPointList";
  if (typeof SVGStringList !== "undefined" && v instanceof SVGStringList)
    return "SVGStringList";
  if (typeof SVGTransformList !== "undefined" && v instanceof SVGTransformList)
    return "SVGTransformList";
  if (typeof SVGAnimatedLength !== "undefined" && v instanceof SVGAnimatedLength)
    return "SVGAnimatedLength";
  if (typeof SVGAnimatedAngle !== "undefined" && v instanceof SVGAnimatedAngle)
    return "SVGAnimatedAngle";
  if (typeof SVGAnimatedNumber !== "undefined" && v instanceof SVGAnimatedNumber)
    return "SVGAnimatedNumber";
  if (typeof SVGAnimatedInteger !== "undefined" && v instanceof SVGAnimatedInteger)
    return "SVGAnimatedInteger";
  if (typeof SVGAnimatedBoolean !== "undefined" && v instanceof SVGAnimatedBoolean)
    return "SVGAnimatedBoolean";
  if (typeof SVGAnimatedString !== "undefined" && v instanceof SVGAnimatedString)
    return "SVGAnimatedString";
  if (typeof SVGAnimatedEnumeration !== "undefined" && v instanceof SVGAnimatedEnumeration)
    return "SVGAnimatedEnumeration";
  if (typeof SVGAnimatedRect !== "undefined" && v instanceof SVGAnimatedRect)
    return "SVGAnimatedRect";
  if (typeof SVGAnimatedTransformList !== "undefined" && v instanceof SVGAnimatedTransformList)
    return "SVGAnimatedTransformList";
  if (typeof SVGAnimatedLengthList !== "undefined" && v instanceof SVGAnimatedLengthList)
    return "SVGAnimatedLengthList";
  if (typeof SVGAnimatedNumberList !== "undefined" && v instanceof SVGAnimatedNumberList)
    return "SVGAnimatedNumberList";
  if (typeof SVGAnimatedPreserveAspectRatio !== "undefined" && v instanceof SVGAnimatedPreserveAspectRatio)
    return "SVGAnimatedPreserveAspectRatio";
  if (typeof SVGPreserveAspectRatio !== "undefined" && v instanceof SVGPreserveAspectRatio)
    return "SVGPreserveAspectRatio";
  // wnetrze elementu, stany wlasne, typy przejscia i obiekty nawigacji
  // tez bez kluczy (puste {}): sama etykieta, bez wartosci formularza,
  // stanow, typow, adresu celu i wpisu historii; bez ustawiania
  // wartosci, dodawania stanow/typow i bez nawigowania
  if (typeof ElementInternals !== "undefined" && v instanceof ElementInternals)
    return "ElementInternals";
  if (typeof CustomStateSet !== "undefined" && v instanceof CustomStateSet)
    return "CustomStateSet";
  if (typeof ViewTransitionTypeSet !== "undefined" && v instanceof ViewTransitionTypeSet)
    return "ViewTransitionTypeSet";
  if (typeof NavigationTransition !== "undefined" && v instanceof NavigationTransition)
    return "NavigationTransition";
  if (typeof NavigationActivation !== "undefined" && v instanceof NavigationActivation)
    return "NavigationActivation";
  if (typeof NavigationDestination !== "undefined" && v instanceof NavigationDestination)
    return "NavigationDestination";
  // MessageChannel/MessagePort/EventTarget tez bez kluczy (kanal ma porty,
  // ale puste {}): sama etykieta, bez start/postMessage/zamykania portu;
  // port przed EventTarget, bo jest jego podklasa, a inne podklasy
  // EventTarget pokazuja wlasna nazwe konstruktora zamiast pustego {}
  if (typeof MessageChannel !== "undefined" && v instanceof MessageChannel)
    return "MessageChannel";
  if (typeof MessagePort !== "undefined" && v instanceof MessagePort)
    return "MessagePort";
  if (typeof EventTarget !== "undefined" && v instanceof EventTarget)
    return clipText(v.constructor?.name || "EventTarget");
  if (typeof Headers !== "undefined" && v instanceof Headers) {
    const names = [];
    for (const k of v.keys()) { if (names.length >= 20) { names.push("…"); break; } names.push(clipText(k)); }
    return `Headers [${names.join(", ")}]`;
  }
  if (typeof FormData !== "undefined" && v instanceof FormData) {
    const parts = [];
    for (const [k, val] of v.entries()) {
      if (parts.length >= 20) { parts.push("…"); break; }
      parts.push(`${clipText(k)}=${typeof Blob !== "undefined" && val instanceof Blob ? fmtBlob(val) : clipText(String(val))}`);
    }
    return `FormData [${parts.join("; ")}]`;
  }
  return null;
};

function fmt(v) {
  if (v === undefined) return "undefined";
  // JSON zamienia NaN/Infinity na null, a to inny wynik silnika
  if (typeof v === "number" && !Number.isFinite(v)) return String(v);
  if (typeof v === "bigint") return fmtBigInt(v);
  if (typeof v === "function") { try { return `[function ${clipText(v.name || "anon")}]`; } catch { return "[obiekt rzuca]"; } }
  if (typeof v === "symbol") return clipText(String(v));
  // proxy rzucajace przy kluczach (albo cofniete) zabija caly wynik tak samo
  // jak rzucajacy getter, a cofniete wybucha juz na instanceof — marker
  // zamiast [object Object], sasiedzi zostaja; duze tablice/widoki/String
  // pomijamy w sondzie, zeby nie wyliczac milionow kluczy
  if (v && typeof v === "object") {
    try { if (!ArrayBuffer.isView(v) && !(v instanceof String) && (!Array.isArray(v) || v.length <= 1000)) Object.keys(v); }
    catch { return "[obiekt rzuca]"; }
  }
  // zla data w JSON to null, a tablice typowane to obiekt z indeksami — nie wynik silnika
  // proxy na wbudowanym typie (Map/Set/Date/DataView/...) przechodzi
  // instanceof, ale nie ma slotow wewnetrznych: size/getTime/byteLength
  // rzucaja — marker zamiast wybuchu calego fmt, sasiedzi zostaja
  try {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "Date(invalid)" : `Date(${v.toISOString()})`;
  if ((ArrayBuffer.isView(v) && !(v instanceof DataView)) || isTypedArray(v)) return fmtView(v);
  if (v instanceof DataView) return `DataView(${v.byteLength} B)`;
  if (v instanceof ArrayBuffer) return `ArrayBuffer(${v.byteLength} B)`;
  // SharedArrayBuffer nie jest ArrayBuffer, wiec JSON pokazywal puste {};
  // typeof, bo bez cross-origin isolation konstruktor wcale nie istnieje
  if (typeof SharedArrayBuffer !== "undefined" && v instanceof SharedArrayBuffer) return `SharedArrayBuffer(${v.byteLength} B)`;
  // URLSearchParams nie ma toJSON ani kluczy, wiec JSON pokazywal puste {}
  if (v instanceof URLSearchParams) return `URLSearchParams(${clipText(String(v))})`;
  if (v instanceof URL) return `URL(${clipText(v.href)})`;
  const intl = fmtIntl(v); if (intl) return intl;
  const temporal = fmtTemporal(v); if (temporal) return temporal;
  const web = fmtWeb(v); if (web) return web;
  if (v instanceof Promise) return "[Promise]";
  // WeakMap/WeakSet nie sa wyliczalne, a WeakRef nie pokazuje celu w JSON:
  // puste {} udawaloby zwykly pusty obiekt, a to inny wynik silnika
  if (v instanceof WeakMap) return "[WeakMap]";
  if (v instanceof WeakSet) return "[WeakSet]";
  if (v instanceof WeakRef) return v.deref() === undefined ? "[WeakRef (pusty)]" : "[WeakRef]";
  const it = fmtIterator(v); if (it) return it;
  if (v instanceof Map) return `Map(${v.size}) ` + fmt(first20([...v.entries()], v.size));
  if (v instanceof Set) return `Set(${v.size}) ` + fmt(first20([...v], v.size));
  } catch { return "[obiekt rzuca]"; }
  // korzen nie ma rodzica, ktory rozwiazalby jego toJSON w kopii
  if (hasToJSON(v)) { let r; try { r = v.toJSON(""); } catch { return "[toJSON rzuca]"; } if (r !== v) return fmt(r); }
  try {
    const stack = [];
    const s = JSON.stringify(v, function (k, val) {
      // stos sciezki, nie zbior wszystkich widzianych: wspoldzielony obiekt
      // w dwoch polach to nie cykl, cykl to tylko przodek na biezacej sciezce
      while (stack.length && stack[stack.length - 1] !== this) stack.pop();
      // Date ma toJSON, wiec replacer widzi juz tekst/null — oryginal siedzi w holderze
      const orig = this?.[k];
      try { if (orig instanceof Date) return Number.isNaN(orig.getTime()) ? "Date(invalid)" : `Date(${orig.toISOString()})`; } catch { return "[obiekt rzuca]"; }
      // URL tak samo: toJSON zamienia go w href, zanim replacer go zobaczy
      try { if (orig instanceof URL) return `URL(${clipText(orig.href)})`; } catch { return "[obiekt rzuca]"; }
      // Temporal tak samo: toJSON zamienia go w sam tekst ISO bez nazwy typu
      try { const t = fmtTemporal(orig); if (t) return t; } catch { return "[obiekt rzuca]"; }
      try {
      if ((ArrayBuffer.isView(val) && !(val instanceof DataView)) || isTypedArray(val)) return fmtView(val);
      if (val instanceof DataView) return `DataView(${val.byteLength} B)`;
      if (val instanceof ArrayBuffer) return `ArrayBuffer(${val.byteLength} B)`;
      if (typeof SharedArrayBuffer !== "undefined" && val instanceof SharedArrayBuffer) return `SharedArrayBuffer(${val.byteLength} B)`;
      if (val instanceof URLSearchParams) return `URLSearchParams(${clipText(String(val))})`;
      const intl = fmtIntl(val); if (intl) return intl;
      const temporal = fmtTemporal(val); if (temporal) return temporal;
      const web = fmtWeb(val); if (web) return web;
      if (val instanceof Promise) return "[Promise]";
      if (val instanceof WeakMap) return "[WeakMap]";
      if (val instanceof WeakSet) return "[WeakSet]";
      if (val instanceof WeakRef) return val.deref() === undefined ? "[WeakRef (pusty)]" : "[WeakRef]";
      const it = fmtIterator(val); if (it) return it;
      } catch { return "[obiekt rzuca]"; }
      if (typeof val === "number" && !Number.isFinite(val)) return String(val);
      if (typeof val === "bigint") return fmtBigInt(val);
      if (typeof val === "function") { try { return `[fn ${clipText(val.name || "anon")}]`; } catch { return "[obiekt rzuca]"; } }
      if (typeof val === "symbol") return clipText(String(val));
      if (val === undefined) return "undefined";
      if (typeof val === "string") return clipText(val);
      // opakowane prymitywy: JSON robi ze Stringa obiekt indeksow, z Number(NaN)
      // null, z Symbola puste {}, a BigInt gubi n — pokazujemy sama wartosc
      // (replacer widzi tez korzen, wiec gora i zagniezdzenie ida ta sama droga)
      try {
      if (val instanceof String) return clipText(String(val));
      if (val instanceof Number) return Number.isFinite(Number(val)) ? Number(val) : String(val);
      if (val instanceof Boolean) return val.valueOf();
      if (val instanceof BigInt) return fmtBigInt(val.valueOf());
      if (val instanceof Symbol) return clipText(String(val.valueOf()));
      } catch { return "[obiekt rzuca]"; }
      // bardzo glebokie zagniezdzenie: JSON rekurencyjnie wybucha stosem
      // (catch pokazuje [object Object]), a 200 poziomow ucina sie w polowie
      // po 6000 znakow — marker glebokosci zamiast tego, sasiedzi zostaja
      if (val && typeof val === "object" && stack.length >= 30) return "[głębiej …]";
      // straznik cyklu przed Map/Set: mapa wskazujaca na siebie inaczej zapetla JSON
      if (val && typeof val === "object") { if (stack.includes(val)) return "[cykl]"; stack.push(val); }
      // zagniezdzone Map/Set/RegExp/Error JSON pokazuje jako puste {}, a to wynik silnika
      // wrapper tez na stos, zeby dzieci mialy holdera na szczycie sciezki
      try {
      if (val instanceof Map) { const wrap = { [`Map(${val.size})`]: first20([...val.entries()], val.size) }; stack.push(wrap); return wrap; }
      if (val instanceof Set) { const wrap = { [`Set(${val.size})`]: first20([...val], val.size) }; stack.push(wrap); return wrap; }
      } catch { return "[obiekt rzuca]"; }
      // dluga zwykla tablica tez ma mowic, ile ukryto, zamiast ucinac sie
      // w polowie po 6000 znakow; prog 21, bo first20 dokleja marker jako 21.
      // element i takiej tablicy (Map/Set) nie wolno ciac drugi raz
      // length tablicy-proxy tez moze rzucac przy odczycie (trap get), a korzen
      // lapie to juz sonda kluczy — zagniezdzenie dostaje ten sam marker
      let arrLen = 0;
      if (Array.isArray(val)) { try { arrLen = val.length; } catch { return "[obiekt rzuca]"; } }
      if (Array.isArray(val) && (arrLen > 21 || hasGetter(val) || childToJSON(val, Array.from({ length: arrLen }, (_, i) => i)))) {
        const n = arrLen > 21 ? 20 : arrLen;
        const cut = [];
        for (let i = 0; i < n; i++) {
          let has; try { has = i in val; } catch { cut.push("[getter rzuca]"); continue; }
          if (!has) { cut.length++; continue; }
          try { cut.push(resolveToJSON(val[i], String(i))); } catch { cut.push("[getter rzuca]"); }
        }
        if (arrLen > 21) cut.push(`… (jeszcze ${arrLen - 20})`);
        stack.push(cut); return cut;
      }
      try {
      if (val instanceof RegExp) return clipText(String(val));
      if (val instanceof Error) return fmtError(val);
      } catch { return "[obiekt rzuca]"; }
      // obiekt z wieloma kluczami tak samo: pierwsze 20 i marker, ile ukryto,
      // zamiast ucinania w polowie klucza po 6000 znakow; bardzo dlugi klucz
      // tnie sie jak dlugi tekst, a kolizja po cieciu dostaje numer
      if (val && typeof val === "object" && !Array.isArray(val)) {
        let keys; try { keys = Object.keys(val); } catch { return "[obiekt rzuca]"; }
        if (keys.length > 20 || hasGetter(val) || childToJSON(val, keys) || keys.some((k) => k.length > 500)) {
          const used = new Set();
          const entries = keys.slice(0, 20).map((k) => {
            let ck = clipText(k);
            if (used.has(ck)) { let i = 2; while (used.has(`${ck} (${i})`)) i++; ck = `${ck} (${i})`; }
            used.add(ck);
            try { return [ck, resolveToJSON(val[k], k)]; } catch { return [ck, "[getter rzuca]"]; }
          });
          if (keys.length > 20) entries.push([`… (jeszcze ${keys.length - 20})`, "…"]);
          const cut = Object.fromEntries(entries);
          stack.push(cut); return cut;
        }
      }
      return val;
    }, 2);
    if (s === undefined) return String(v);
    return s.length > 6000 ? s.slice(0, 6000) + `\n… (ucięte, jeszcze ${s.length - 6000} znaków)` : s;
  } catch { try { return String(v); } catch { return "[obiekt rzuca]"; } }
}

const escHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function mount({ title, emoji = "☁️", desc = "", engine, demos = [], input = null, source = "" }) {
  const style = document.createElement("style"); style.textContent = CSS; document.head.appendChild(style);
  document.title = `${title} ${emoji} templeos-paw`;
  const names = Object.keys(engine).sort();
  document.body.innerHTML = `
    <a class="skip" href="#main">przejdź do treści</a>
    <header><a class="back" href="../index.html">← templeos-paw</a>
      <h1>${escHtml(emoji)} ${escHtml(title)}</h1>
      <div class="tag">${escHtml(desc)}<br><span class="small">prawdziwy silnik z <code>${escHtml(source)}</code> · ${names.length} eksportów · działa w przeglądarce, także na telefonie (´꒳)♡</span></div>
    </header>
    <main id="main" tabindex="-1">
      <section class="panel"><h2>▶ spróbuj silnika</h2>
        ${input ? `<label for="inp">${escHtml(input.label)}</label><textarea id="inp" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false">${escHtml(input.value ?? "")}</textarea>` : ""}
        <div class="controls" id="demos" role="group" aria-label="dema silnika ${escHtml(title)}"></div>
        <div id="extra" role="region" aria-label="dodatkowy wynik silnika: tabela albo wykres, przewijany"></div>
        <h2 style="margin-top:14px">wynik</h2><div id="out" tabindex="0" role="log" aria-label="wynik silnika, przewijany" aria-live="polite">wybierz demo powyżej… powoli, powoli ☁️</div>
        <h2 style="margin-top:14px">rysunek silnika</h2>
        <canvas id="cv" width="640" height="480" role="img" aria-label="rysunek silnika ${escHtml(title)}">rysunek silnika ${escHtml(title)}: twoja przeglądarka nie pokazuje canvas, ale wynik tekstowy powyżej dalej działa powoli ☁️</canvas>
      </section>
      <section class="panel"><h2>🔍 eksporty silnika (${names.length})</h2>
        <p class="small" id="args-hint">kliknij funkcję/klasę, podaj argumenty jako JSON (np. <code>[1,2]</code> albo <code>["tekst"]</code>), a wywoła się prawdziwy kod z src/. klasy tworzone przez <code>new</code>.</p>
        <label for="filter">szukaj eksportu</label>
        <input type="text" id="filter" placeholder="szukaj eksportu…" aria-label="szukaj eksportu" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="search">
        <label for="args">argumenty JSON</label>
        <div class="controls"><input type="text" id="args" placeholder='argumenty JSON, np. []' value="[]" aria-label="argumenty JSON" aria-describedby="args-hint" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="go"></div>
        <p class="small" id="filter-count" aria-live="polite"></p>
        <div class="exports" id="exports" tabindex="0" role="region" aria-label="lista eksportów silnika, przewijana"></div>
      </section>
    </main>
    <footer>templeos-paw · sata andagi bezpieczne 🍩 · <a class="back" href="../index.html">wszystkie silniki</a></footer>`;

  const out = document.getElementById("out");
  const canvas = document.getElementById("cv");
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff6df"; ctx.fillRect(0, 0, 640, 480);
  ctx.fillStyle = "#7a2e5a"; ctx.font = "28px system-ui"; ctx.textAlign = "center";
  ctx.fillText(`${emoji} ${title}`, 320, 230);
  ctx.font = "18px system-ui"; ctx.fillText("kliknij demo, a silnik narysuje / policzy coś tu", 320, 266);

  let canvasDrawn = true; // tytul startowy
  for (const m of ["fillRect","fillText","strokeText","fill","stroke","drawImage","putImageData"]) {
    const orig = ctx[m]?.bind(ctx);
    if (orig) ctx[m] = (...a) => { canvasDrawn = true; return orig(...a); };
  }
  const canvasBlank = () => {
    if (!canvasDrawn) return true;
    try {
      const d = ctx.getImageData(0, 0, 640, 480).data;
      for (let i = 0; i < d.length; i += 64) {
        // tolerancja: niektore przegladarki szumia getImageData (ochrona przed fingerprintem),
        // wiec dokladny kolor tla nigdy nie wraca i canvas zostawal pusty
        if (Math.abs(d[i]-255) > 12 || Math.abs(d[i+1]-246) > 12 || Math.abs(d[i+2]-223) > 12) return false;
      }
      return true;
    } catch { return false; }
  };
  // swiezy wynik to tylko placeholder albo status "licze powoli": pierwszy log
  // ma je zastapic, nie dokleic sie do nich bez nowej linii
  let outFresh = true;
  const ui = {
    canvas, ctx,
    input: () => document.getElementById("inp")?.value ?? "",
    log: (...a) => { const line = a.map((x) => typeof x === "string" ? x : fmt(x)).join(" "); out.textContent = outFresh || !out.textContent ? line : out.textContent + "\n" + line; outFresh = false; out.scrollTop = out.scrollHeight; },
    show: (v) => { out.textContent = typeof v === "string" ? v : fmt(v); outFresh = false; },
    clear: () => { out.textContent = ""; outFresh = true; const extra = document.getElementById("extra"); extra.innerHTML = ""; extra.removeAttribute("tabindex"); ctx.fillStyle = "#fff6df"; ctx.fillRect(0, 0, 640, 480); canvasDrawn = false; },
    table: (rows) => {
      const extra = document.getElementById("extra");
      if (!rows?.length) { ui.log("brak wierszy"); return; }
      extra.setAttribute("tabindex", "0");
      // kolumny ze wszystkich wierszy, nie tylko pierwszego: pozniejsze pola znikaly
      const keys = [...new Set(rows.flatMap((r) => Object.keys(r ?? {})))];
      // obiekt/tablica w komorce to nie [object Object], a null/undefined to nie pusta komorka
      const cell = (v) => v === undefined ? "" : v === null ? "null" : typeof v === "object" ? fmt(v).replace(/\s+/g, " ") : String(v);
      // append, nie nadpisuj: demo czesto robi table()+bars() i tabela znikala
      extra.insertAdjacentHTML("beforeend", `<table><caption>tabela silnika: ${rows.length} wierszy, kolumny: ${keys.map(escHtml).join(", ")}</caption><thead><tr>${keys.map((k) => `<th scope="col">${escHtml(k)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${keys.map((k) => `<td>${escHtml(cell(r?.[k]))}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
      if (!out.textContent.trim()) out.textContent = `wierszy: ${rows.length}`;
      // rysunek silnika: wiersze jako chmurkowe karty, tylko gdy demo samo nie rysowalo
      if (!canvasBlank()) return;
      ctx.fillStyle = "#fff6df"; ctx.fillRect(0, 0, 640, 480);
      ctx.fillStyle = "#7a2e5a"; ctx.font = "bold 20px system-ui"; ctx.textAlign = "left";
      ctx.fillText(keys.join("  ·  ").slice(0, 60), 24, 40);
      ctx.font = "17px ui-monospace, monospace";
      rows.slice(0, 14).forEach((r, i) => {
        const y = 66 + i * 29;
        ctx.fillStyle = i % 2 ? "#ffe3f0" : "#e8f6ff";
        ctx.beginPath(); ctx.roundRect(18, y - 20, 604, 26, 13); ctx.fill();
        ctx.fillStyle = "#4a2c3a";
        ctx.fillText(keys.map((k) => cell(r?.[k])).join("  ·  ").slice(0, 72), 30, y);
      });
      if (rows.length > 14) { ctx.fillStyle = "#7a2e5a"; ctx.fillText(`… i jeszcze ${rows.length - 14} wierszy w tabeli wyzej`, 24, 66 + 14 * 29); }
    },
    bars: (items) => {
      if (!items?.length) { ui.log("brak słupków"); return; }
      document.getElementById("extra").setAttribute("tabindex", "0");
      // NaN/Infinity to pusty slupek (0), nie width:NaN% i znikajacy pasek
      const mag = (v) => Number.isFinite(v) ? Math.abs(v) : 0;
      // etykieta/wartosc-obiekt to nie [object Object], a pusty wpis nie wywala dema
      const text = (v) => v === undefined ? "undefined" : v === null ? "null" : typeof v === "object" || typeof v === "function" ? fmt(v).replace(/\s+/g, " ") : String(v);
      const valText = (v) => typeof v === "number" ? v.toPrecision(4) : text(v);
      const max = Math.max(...items.map((i) => mag(i?.value)), 1e-9);
      document.getElementById("extra").insertAdjacentHTML("beforeend", items.map((i) => {
        const pct = Math.min(100, mag(i?.value) / max * 100);
        const label = text(i?.label), val = valText(i?.value);
        return `<div class="bar-row"><span>${escHtml(label)}</span><span class="bar" role="img" aria-label="pasek: ${escHtml(label)} = ${escHtml(val)}, ${pct.toFixed(0)}% największej wartości"><i style="width:${pct}%"></i></span><b>${escHtml(val)}</b></div>`;
      }).join(""));
      if (!out.textContent.trim()) out.textContent = items.map((i) => `${text(i?.label)}: ${valText(i?.value)}`).join("\n");
      // rysunek silnika: slupki na canvasie, tylko gdy demo samo nie rysowalo
      if (!canvasBlank()) return;
      const top = 56, h = Math.min(38, 400 / Math.max(items.length, 1));
      ctx.fillStyle = "#fff6df"; ctx.fillRect(0, 0, 640, 480);
      ctx.font = "16px system-ui"; ctx.textAlign = "left";
      items.slice(0, 12).forEach((it, i) => {
        const y = top + i * h;
        ctx.fillStyle = "#4a2c3a"; ctx.fillText(text(it?.label).slice(0, 28), 24, y - 6);
        ctx.fillStyle = "#ffe3f0"; ctx.beginPath(); ctx.roundRect(24, y, 470, 16, 8); ctx.fill();
        ctx.fillStyle = "#ff9ec7"; ctx.beginPath(); ctx.roundRect(24, y, Math.max(6, 470 * mag(it?.value) / max), 16, 8); ctx.fill();
        ctx.fillStyle = "#7a2e5a"; ctx.fillText(valText(it?.value), 506, y + 14);
      });
    },
    beep: async (samples, sampleRate = 44100) => {
      if (!samples?.length) { ui.log("brak próbek dźwięku"); return; }
      if (!Number.isFinite(sampleRate) || sampleRate <= 0) { ui.log("brak poprawnej częstotliwości próbkowania dźwięku"); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { ui.log("brak WebAudio w tej przeglądarce"); return; }
      const ac = ui._ac ??= new AC();
      await ac.resume();
      const buf = ac.createBuffer(1, samples.length, sampleRate);
      // NaN/Infinity w probkach to cisza (0), nie NaN w buforze WebAudio
      buf.copyToChannel(Float32Array.from(samples, (s) => Number.isFinite(s) ? Math.max(-1, Math.min(1, s)) : 0), 0);
      const srcNode = ac.createBufferSource(); srcNode.buffer = buf; srcNode.connect(ac.destination); srcNode.start();
      ui.log(`♪ odtwarzam ${samples.length} próbek @ ${sampleRate} Hz`);
    },
  };

  const demoBox = document.getElementById("demos");
  for (const demo of demos) {
    const btn = document.createElement("button"); btn.type = "button";
    btn.className = "act"; btn.textContent = demo.label;
    btn.onclick = async () => {
      btn.disabled = true; ui.clear();
      // wynik nie zostaje pusty podczas liczenia: status widzi oko i czytnik ekranu (aria-live na #out)
      const running = `▶ ${demo.label} — liczę powoli… ☁️`;
      out.textContent = running; out.setAttribute("aria-busy", "true");
      try { const r = await demo.run(engine, ui); if (r !== undefined) ui.show(r); }
      catch (e) { ui.show(`oj… błąd silnika: ${e?.message ?? e}\n${e?.stack ?? ""}`); }
      finally {
        out.removeAttribute("aria-busy");
        if (out.textContent === running) out.textContent = `▶ ${demo.label} — gotowe powoli ☁️`;
        btn.disabled = false;
      }
    };
    demoBox.appendChild(btn);
  }
  if (!demos.length) demoBox.innerHTML = `<span class="small">użyj eksploratora eksportów poniżej</span>`;

  const expBox = document.getElementById("exports");
  const renderExports = (filter = "") => {
    expBox.innerHTML = "";
    let shown = 0;
    for (const name of names) {
      if (filter && !name.toLowerCase().includes(filter.toLowerCase())) continue;
      shown++;
      const v = engine[name];
      const btn = document.createElement("button"); btn.type = "button";
      const isClass = typeof v === "function" && /^class\s/.test(Function.prototype.toString.call(v));
      btn.className = isClass ? "cls" : typeof v === "function" ? "" : "val";
      btn.textContent = `${name}${typeof v === "function" ? "()" : ""}`;
      btn.title = typeof v;
      // klik od razu wywoluje/tworzy/pokazuje, wiec nazwa ma to mowic wprost
      btn.setAttribute("aria-label", isClass
        ? `eksport ${name}, klasa, utwórz przez new z argumentami JSON`
        : typeof v === "function"
          ? `eksport ${name}, funkcja, wywołaj z argumentami JSON`
          : `eksport ${name}, wartość typu ${typeof v}, pokaż wartość`);
      btn.onclick = async () => {
        btn.disabled = true; ui.clear();
        // jak przy demie: wynik nie zostaje pusty, gdy eksport liczy powoli (aria-live na #out)
        const running = `▶ ${name} — liczę powoli… ☁️`;
        out.textContent = running; out.setAttribute("aria-busy", "true");
        try {
          if (typeof v !== "function") { ui.show(`${name} = ${fmt(v)}`); return; }
          let args;
          try { args = JSON.parse(document.getElementById("args").value || "[]"); }
          catch (e) { ui.show(`oj… argumenty JSON nie chcą się przeczytać: ${e?.message ?? e}\nprzykład: [1,2] albo ["tekst"] — lista w nawiasach kwadratowych ☁️`); return; }
          if (!Array.isArray(args)) { ui.show(`oj… argumenty mają być listą JSON, np. [1,2] albo ["tekst"], a nie samym ${typeof args} ☁️`); return; }
          const r = isClass ? new v(...args) : await v(...args);
          ui.show(`${isClass ? "new " : ""}${name}(${args.map((a) => JSON.stringify(a)).join(", ")}) =\n${fmt(r)}`);
          if (r && typeof r === "object") {
            const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(r)).filter((m) => m !== "constructor");
            if (methods.length) ui.log(`\nmetody: ${methods.join(", ")}`);
          }
        } catch (e) { ui.show(`oj… ${name}: ${e?.message ?? e}`); }
        finally {
          out.removeAttribute("aria-busy");
          if (out.textContent === running) out.textContent = `▶ ${name} — gotowe powoli ☁️`;
          btn.disabled = false;
        }
      };
      expBox.appendChild(btn);
    }
    // pusta lista (filtr bez trafień) nie jest przystankiem klawiatury, jak pusty #extra
    if (shown) expBox.setAttribute("tabindex", "0"); else expBox.removeAttribute("tabindex");
    document.getElementById("filter-count").textContent = shown
      ? `pokazano ${shown} z ${names.length} eksportów`
      : `brak eksportów dla „${filter}” — spróbuj krótszej nazwy ☁️`;
  };
  renderExports();
  document.getElementById("filter").addEventListener("input", (e) => renderExports(e.target.value));
  return ui;
}
