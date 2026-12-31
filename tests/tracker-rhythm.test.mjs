// testy tracker-rhythm: parsery MOD/S3M/XM na syntetycznych plikach,
// chart (zasady pedala), scoring. bez cudzych plikow. - osaka
import test from "node:test";
import assert from "node:assert/strict";
import { parseTracker, parseMOD, parseS3M, parseXM, demoSong, DEMO_XM_URL,
         buildChart, judge, stampFor } from "../play/tracker-rhythm.mjs";

const bytes = (...a) => new Uint8Array(a.flat(Infinity));
function putText(b, o, s) { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); }
function put16le(b, o, v) { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; }
function put32le(b, o, v) { put16le(b, o, v & 65535); put16le(b, o + 2, (v >>> 16) & 65535); }

// --- syntetyczny MOD: 1 pattern, melodia C-2/E-2/G-2 + bas ---
function makeMOD() {
  const patSize = 64 * 4 * 4;
  const sampleLen = 64;
  const b = new Uint8Array(1084 + patSize + sampleLen * 2);
  putText(b, 0, "osaka test mod");
  const names = ["chmura lead", "sata bass"];
  names.forEach((name, i) => {
    const o = 20 + i * 30;
    putText(b, o, name);
    b[o + 22] = 0; b[o + 23] = sampleLen / 2; // dlugosc w slowach BE
    b[o + 25] = 64;
  });
  b[950] = 1; b[952] = 0;
  putText(b, 1080, "M.K.");
  const cell = (row, ch, period, inst) => {
    const o = 1084 + (row * 4 + ch) * 4;
    b[o] = ((period >> 8) & 15) | (inst & 240);
    b[o + 1] = period & 255;
    b[o + 2] = (inst & 15) << 4;
  };
  cell(0, 0, 428, 1); cell(4, 0, 339, 1); cell(8, 0, 285, 1); cell(12, 0, 214, 1);
  cell(0, 1, 856, 2); cell(8, 1, 856, 2);
  for (let i = 0; i < sampleLen * 2; i++)
    b[1084 + patSize + i] = Math.round(Math.sin(i / 4) * 100) & 255;
  return b;
}

// --- syntetyczny S3M ---
function makeS3M() {
  const b = new Uint8Array(4096);
  putText(b, 0, "osaka test s3m");
  b[28] = 0x1a; b[29] = 16;
  put16le(b, 32, 2);           // orders (1 + 255 koniec)
  put16le(b, 34, 2);           // instruments
  put16le(b, 36, 1);           // patterns
  putText(b, 44, "SCRM");
  b[48] = 64; b[49] = 6; b[50] = 120; b[51] = 48;
  b[64] = 0; b[65] = 8; b[66] = 255; // kanaly: L, R, off
  for (let i = 67; i < 96; i++) b[i] = 255;
  let p = 96;
  b[p++] = 0; b[p++] = 255;    // orders
  const ins0 = 0x200, ins1 = 0x260, pat = 0x300, smp0 = 0x400, smp1 = 0x440;
  put16le(b, p, ins0 / 16); p += 2;
  put16le(b, p, ins1 / 16); p += 2;
  put16le(b, p, pat / 16); p += 2;
  const instrument = (o, name, dataOff, len) => {
    b[o] = 1;
    b[o + 13] = (dataOff / 16) >> 16;
    put16le(b, o + 14, (dataOff / 16) & 65535);
    put32le(b, o + 16, len);
    b[o + 28] = 64; b[o + 31] = 0;
    put32le(b, o + 32, 8363);
    putText(b, o + 48, name);
    putText(b, o + 76, "SCRS");
  };
  instrument(ins0, "chmura lead", smp0, 64);
  instrument(ins1, "kick drum", smp1, 64);
  // pattern: row0 C-5 inst1 + kick, row4 E-5, row8 G-5, reszta pusta
  let q = pat + 2;
  const note = (ch, noteByte, inst) => { b[q++] = 32 | ch; b[q++] = noteByte; b[q++] = inst; };
  note(0, 0x50, 1); note(1, 0x30, 2); b[q++] = 0;
  for (let r = 1; r < 4; r++) b[q++] = 0;
  note(0, 0x54, 1); b[q++] = 0;
  for (let r = 5; r < 8; r++) b[q++] = 0;
  note(0, 0x57, 1); b[q++] = 0;
  for (let r = 9; r < 64; r++) b[q++] = 0;
  put16le(b, pat, q - pat);
  for (let i = 0; i < 128; i++) b[smp0 + i] = 128 + Math.round(Math.sin(i / 3) * 60);
  return b;
}

// --- syntetyczny XM ---
function makeXM() {
  const headerSize = 276;
  const patRows = 16, channels = 2;
  // pattern data: row0: C-5 inst1 / kick; row4 E-5; row8 G-5; row12 keyoff
  const cells = [];
  for (let r = 0; r < patRows; r++) {
    const row = [{}, {}];
    if (r === 0) { row[0] = { note: 61, inst: 1 }; row[1] = { note: 37, inst: 2 }; }
    if (r === 4) row[0] = { note: 65, inst: 1 };
    if (r === 8) row[0] = { note: 68, inst: 1 };
    if (r === 12) row[0] = { note: 97 };
    cells.push(row);
  }
  const packed = [];
  for (const row of cells) for (const c of row) {
    if (!c.note && !c.inst) { packed.push(0x80); continue; }
    let flags = 0x80; const tail = [];
    if (c.note) { flags |= 1; tail.push(c.note); }
    if (c.inst) { flags |= 2; tail.push(c.inst); }
    packed.push(flags, ...tail);
  }
  const instSize = 263, sampleLen = 64;
  const total = 60 + headerSize + 9 + packed.length +
    2 * (instSize + 40 + sampleLen);
  const b = new Uint8Array(total);
  putText(b, 0, "Extended Module: ");
  putText(b, 17, "osaka test xm");
  b[37] = 0x1a;
  putText(b, 38, "osaka tracker");
  put16le(b, 58, 0x0104);
  put32le(b, 60, headerSize);
  put16le(b, 64, 1); put16le(b, 66, 0);
  put16le(b, 68, channels); put16le(b, 70, 1); put16le(b, 72, 2);
  put16le(b, 74, 1); put16le(b, 76, 6); put16le(b, 78, 120);
  b[80] = 0;
  let p = 60 + headerSize;
  put32le(b, p, 9); b[p + 4] = 0;
  put16le(b, p + 5, patRows); put16le(b, p + 7, packed.length);
  b.set(packed, p + 9);
  p += 9 + packed.length;
  for (const name of ["chmura lead", "kick drum"]) {
    put32le(b, p, instSize);
    putText(b, p + 4, name);
    put16le(b, p + 27, 1);
    put32le(b, p + 29, 40);
    const hp = p + instSize;
    put32le(b, hp, sampleLen);
    b[hp + 12] = 64; b[hp + 15] = 128;
    putText(b, hp + 18, name);
    let prev = 0;
    for (let i = 0; i < sampleLen; i++) {
      const v = Math.round(Math.sin(i / 3) * 80);
      b[hp + 40 + i] = (v - prev) & 255; prev = v;
    }
    p = hp + 40 + sampleLen;
  }
  return b;
}

test("MOD: tytul, kanaly, nuty, sample", () => {
  const s = parseMOD(makeMOD());
  assert.equal(s.title, "osaka test mod");
  assert.equal(s.channels, 4);
  assert.equal(s.samples[0].data.length, 64);
  const mel = s.notes.filter(n => n.kind === "melody");
  assert.equal(mel.length, 4);
  assert.deepEqual(mel.map(n => n.midi), [48, 52, 55, 60]);
  assert.ok(s.notes.some(n => n.kind === "bass"));
  assert.ok(mel[1].time > mel[0].time);
});

test("S3M: tytul, tempo, nuty, perkusja", () => {
  const s = parseS3M(makeS3M());
  assert.equal(s.title, "osaka test s3m");
  assert.equal(s.bpm, 120);
  assert.equal(s.channels, 2);
  const mel = s.notes.filter(n => n.kind === "melody");
  assert.deepEqual(mel.map(n => n.midi), [72, 76, 79]);
  assert.ok(s.notes.some(n => n.kind === "perc"));
  assert.equal(s.samples[0].data.length, 64);
});

test("XM: tytul, nuty, keyoff, delta sample", () => {
  const s = parseXM(makeXM());
  assert.equal(s.title, "osaka test xm");
  assert.equal(s.bpm, 120);
  assert.equal(s.channels, 2);
  const mel = s.notes.filter(n => n.kind === "melody");
  assert.deepEqual(mel.map(n => n.midi), [72, 76, 79]);
  assert.ok(s.notes.some(n => n.off));
  assert.ok(s.notes.some(n => n.kind === "perc"));
  assert.ok(Math.abs(s.samples[0].data[10]) > 0.01);
});

test("parseTracker rozpoznaje format po tresci", () => {
  assert.equal(parseTracker(makeMOD(), "x.bin").format, "MOD");
  assert.equal(parseTracker(makeS3M(), "x.bin").format, "S3M");
  assert.equal(parseTracker(makeXM(), "x.bin").format, "XM");
});

test("chart: 4 = tylko melodia, 7 = melodia+perkusja, bas nigdy", () => {
  const s = demoSong();
  const c4 = buildChart(s, { lanes: 4, difficulty: "sata" });
  const c7 = buildChart(s, { lanes: 7, difficulty: "sata" });
  assert.ok(c4.length > 20);
  assert.ok(c4.every(n => n.kind === "melody" && n.lane >= 0 && n.lane < 4));
  assert.ok(c7.some(n => n.kind === "perc"));
  assert.ok(c7.every(n => n.kind !== "bass" && n.lane >= 0 && n.lane < 7));
});

test("chart: sen i chmura zero nut poza beatem, sen rzadszy", () => {
  const s = demoSong();
  const beat = 60 / s.bpm;
  for (const d of ["sen", "chmura"]) {
    const c = buildChart(s, { lanes: 4, difficulty: d });
    assert.ok(c.length > 0, d);
    for (const n of c)
      assert.ok(Math.abs(n.time / beat - Math.round(n.time / beat)) < 1e-6,
        `${d} nuta poza beatem: ${n.time}`);
  }
  const sen = buildChart(s, { lanes: 4, difficulty: "sen" });
  const chmura = buildChart(s, { lanes: 4, difficulty: "chmura" });
  const swit = buildChart(s, { lanes: 7, difficulty: "swit" });
  assert.ok(sen.length < chmura.length);
  assert.ok(swit.length >= chmura.length);
});

test("chart: brak scian - max 2 nuty naraz, tory wolne", () => {
  const s = demoSong();
  for (const d of ["sen", "chmura", "sata", "swit"]) {
    const c = buildChart(s, { lanes: 7, difficulty: d });
    const byTime = new Map();
    for (const n of c) byTime.set(n.time, (byTime.get(n.time) || 0) + 1);
    assert.ok(Math.max(...byTime.values()) <= 2, d);
    const seen = new Set(c.map(n => n.time + ":" + n.lane));
    assert.equal(seen.size, c.length, d);
  }
});

test("scoring: progi i pieczatki pedala", () => {
  assert.equal(judge(0), "perfect");
  assert.equal(judge(0.045), "perfect");
  assert.equal(judge(-0.08), "great");
  assert.equal(judge(0.13), "good");
  assert.equal(judge(0.2), "miss");
  assert.equal(stampFor(90), "rytm znaleziony. chmura tańczy.");
  assert.equal(stampFor(40), "koniec utworu. sata andagi całe.");
});

test("demo: 120 bpm, chart grywalny, audio sample istnieja", () => {
  const s = demoSong();
  assert.equal(s.bpm, 120);
  assert.ok(s.duration > 25 && s.duration < 40);
  assert.ok(s.samples.every(x => x.data.length > 1000));
  assert.ok(buildChart(s, { lanes: 4, difficulty: "chmura" }).length >= 16);
});
void bytes;

test("player: planuje nuty demo na fake webaudio", async () => {
  const { TrackerPlayer } = await import("../play/tracker-rhythm.mjs");
  let started = 0;
  const gain = () => ({ gain: { value: 0, setValueAtTime() {}, setTargetAtTime() {},
    cancelScheduledValues() {} }, connect() {} });
  const ctx = { sampleRate: 44100, currentTime: 0,
    createBuffer: (ch, len, sr) => ({ length: len, duration: len / sr, copyToChannel() {} }),
    createBufferSource: () => ({ buffer: null, playbackRate: { value: 1 },
      connect() {}, start() { started++; }, stop() {} }),
    createGain: gain, createStereoPanner: () => ({ pan: { value: 0 }, connect() {} }) };
  const s = demoSong();
  const p = new TrackerPlayer(s, ctx, gain());
  p.start(0.1);
  // przewin zegar i wymus ticki schedulera
  ctx.currentTime = 5;
  await new Promise(r => setTimeout(r, 120));
  p.stop();
  assert.ok(started > 10, "zaplanowano nut: " + started);
});

test("pawlang: rdzen scoringu tracker-rhythm.paw", async (t) => {
  let createInterpreter;
  try {
    ({ createInterpreter } = await import("../src/pawlang/index.mjs"));
  } catch { t.skip("brak src/pawlang poza repo"); return; }
  const fs = await import("node:fs");
  const src = fs.readFileSync(
    new URL("../pawlang/games/tracker-rhythm.paw", import.meta.url), "utf8");
  const interp = createInterpreter({ handlers: { key: [], tick: [] } });
  const { exports } = interp.eval(src);
  const call = (n, a) => interp.callValue(exports[n], a);
  assert.equal(call("judge", [10]), "perfect");
  assert.equal(call("judge", [-80]), "great");
  assert.equal(call("judge", [200]), "miss");
  assert.equal(call("stamp_text", [90]), "rytm znaleziony. chmura tanczy.");
  assert.equal(call("stamp_text", [10]), "koniec utworu. sata andagi cale.");
  const st = call("scorer_new", []);
  call("scorer_hit", [st, "perfect"]);
  call("scorer_hit", [st, "miss"]);
  assert.equal(st.score, 300);
  assert.equal(st.combo, 0);
});

test("demo xm pedala: plik z DEMO_XM_URL parsuje sie i buduje chart", async () => {
  const fs = await import("node:fs");
  assert.ok(DEMO_XM_URL && DEMO_XM_URL.endsWith(".xm"));
  const url = new URL("../play/" + DEMO_XM_URL.replace(/^\.\//, ""), import.meta.url);
  const s = parseTracker(new Uint8Array(fs.readFileSync(url)),
    "chmura-nad-sata-andagi.xm");
  assert.equal(s.format, "XM");
  assert.equal(s.bpm, 120);
  assert.equal(s.channels, 7);
  assert.ok(s.notes.some(n => n.kind === "bass")); // bas tylko tlo
  assert.ok(s.notes.filter(n => n.kind === "perc").length > 50);
  const beat = 60 / s.bpm;
  for (const lanes of [4, 7]) {
    const c = buildChart(s, { lanes, difficulty: "chmura" });
    assert.ok(c.length > 40, "lanes " + lanes);
    assert.ok(c.every(n => n.kind !== "bass"));
    assert.ok(c.every(n =>
      Math.abs(n.time / beat - Math.round(n.time / beat)) < 1e-6));
  }
});

test("tracker-BLK #1798/#1828: fold/tofu/pasek/lead-in/trudnosc", async () => {
  const fs = await import("node:fs");
  const html = fs.readFileSync(new URL("../play/tracker-rhythm.html", import.meta.url), "utf8");
  // plansza i sterowanie przed panelem plikow (receptory nad foldem)
  assert.ok(html.indexOf('id="stage"') < html.indexOf('id="drop"'));
  assert.ok(html.indexOf('id="start"') < html.indexOf('id="stage"'));
  // zero tofu: kaomoji i emoji precz
  assert.ok(!/[☁🍩🍡⏸↺꒳]/.test(html));
  // pasek postepu: start 0%, nie 50% celnosci
  assert.ok(html.includes("#cloudbar i{display:block;height:100%;width:0%"));
  assert.ok(html.includes("postęp utworu"));
  assert.ok(!html.includes('Math.max(4, accuracy())'));
  // pierwsza nuta: lead-in = caly czas podejscia
  assert.ok(html.includes("approach() + 0.6"));
  // trudnosc/tryb zablokowane w trakcie gry
  assert.ok(html.includes('$("difficulty").disabled = true'));
  assert.ok(html.includes("if (playing) return;"));
  // holdy sen nie zalewaja planszy
  const s = demoSong(); const beat = 60 / s.bpm;
  for (const n of buildChart(s, { lanes: 4, difficulty: "sen" }))
    assert.ok(n.hold <= beat * 2 + 1e-9, "sen hold " + n.hold);
});

test("suwaki: widocna wartosc i aria-valuetext z jednostka", async () => {
  const fs = await import("node:fs");
  const html = fs.readFileSync(new URL("../play/tracker-rhythm.html", import.meta.url), "utf8");
  assert.ok(html.includes('id="volumeVal">80%'));
  assert.ok(html.includes('aria-valuetext="80 procent"'));
  assert.ok(html.includes('aria-valuetext="0 milisekund"'));
  assert.ok(html.includes('$("volume").setAttribute("aria-valuetext"'));
  assert.ok(html.includes('$("offset").setAttribute("aria-valuetext"'));
});
