// tracker-rhythm.mjs - odtwarzacz trackerow MOD/S3M/XM jako gra rytmiczna
// templeos-paw, kawalek osaki (parser + chart + audio webaudio).
// plik gracza wczytywany lokalnie w przegladarce, nic nie wysylamy.
// demo: wlasny .xm pedala "chmura i sata andagi" (120 bpm, 4/4),
// wczytany z DEMO_XM_URL ponizej; syntetyczne demo osaki zostaje
// jako fallback, gdyby plik nie doszedl. - osaka

export const DEMO_XM_URL = "./chmura-nad-sata-andagi.xm"; // xm pedala

export const DIFFICULTIES = {
  sen:      { label: "sen",            grid: 1,    minGapBeats: 2,   maxChord: 1, holds: true,  maxPerSec: 2, maxHoldBeats: 2 },
  chmura:   { label: "chmura",         grid: 1,    minGapBeats: 1,   maxChord: 1, holds: true,  maxPerSec: 3, maxHoldBeats: 3 },
  sata:     { label: "sata andagi",    grid: 0.5,  minGapBeats: 0.5, maxChord: 2, holds: true,  maxPerSec: 5, maxHoldBeats: 4 },
  swit:     { label: "świt świątyni",  grid: 0.25, minGapBeats: 0.25,maxChord: 2, holds: true,  maxPerSec: 7, maxHoldBeats: 4 },
};
// sen i chmura: zero nut poza beatem (grid = caly beat).

export const JUDGEMENTS = {
  perfect: { label: "idealnie",              score: 300, weight: 1 },
  great:   { label: "dobrze-powoli",         score: 200, weight: 0.8 },
  good:    { label: "spóźniona-chmura",      score: 100, weight: 0.5 },
  miss:    { label: "zgubione-sata-andagi",  score: 0,   weight: 0 },
};
export const WINDOWS = { perfect: 0.045, great: 0.09, good: 0.14 };

export function judge(deltaSec) {
  const a = Math.abs(deltaSec);
  if (a <= WINDOWS.perfect) return "perfect";
  if (a <= WINDOWS.great) return "great";
  if (a <= WINDOWS.good) return "good";
  return "miss";
}
export function stampFor(accuracy) {
  if (accuracy >= 70) return "rytm znaleziony. chmura tańczy.";
  return "koniec utworu. sata andagi całe.";
}
export function stampName(accuracy) {
  if (accuracy >= 95) return "całe powolne popołudnie";
  if (accuracy >= 85) return "jelenik";
  if (accuracy >= 70) return "sata andagi";
  if (accuracy >= 50) return "chmurka";
  return "drzemka";
}

// ---------- helpers ----------
const u8 = (b, o) => b[o] || 0;
const u16le = (b, o) => (b[o] || 0) | ((b[o + 1] || 0) << 8);
const u32le = (b, o) => ((b[o] || 0) | ((b[o + 1] || 0) << 8) |
  ((b[o + 2] || 0) << 16) | ((b[o + 3] || 0) << 24)) >>> 0;
const i8 = (b, o) => { const v = b[o] || 0; return v > 127 ? v - 256 : v; };
function text(b, o, n) {
  let s = "";
  for (let i = 0; i < n && o + i < b.length; i++) {
    const c = b[o + i];
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s.trim();
}
const clamp = (v, a, z) => Math.max(a, Math.min(z, v));

const PERC_WORDS = /drum|kick|snare|hat|perc|tom|clap|bongo|conga|shaker|cymbal|ride|crash|bd|sd|hh/i;
function isPercName(name) { return !!name && PERC_WORDS.test(name); }
// bas po nazwie instrumentu tez jest tlem wizualnym (zasada pedala),
// nie tylko po niskiej wysokosci nuty. - osaka
const BASS_WORDS = /bass|\bbas\b|sub[- ]?bass/i;
function isBassName(name) { return !!name && BASS_WORDS.test(name); }

// wspolny model utworu:
// { format, title, channels, bpm, duration, notes, bassNotes, samples, instruments }
// note: { time, channel, midi, instrument, volume(0..1|null), pan(-1..1|null),
//         rate (Hz odtwarzania sampla), sample (indeks), kind: melody|bass|perc,
//         off: bool (note off/cut), offset (sample offset) }
// sample: { name, data: Float32Array, loopStart, loopEnd (w samplach, -1 brak), volume }

function classify(song) {
  for (const n of song.notes) {
    if (n.off) { n.kind = "off"; continue; }
    const inst = song.instruments[n.instrument] || {};
    if (isPercName(inst.name) || isPercName((song.samples[n.sample] || {}).name)) n.kind = "perc";
    else if (isBassName(inst.name) || isBassName((song.samples[n.sample] || {}).name) ||
             (n.midi != null && n.midi < 45)) n.kind = "bass";
    else n.kind = "melody";
  }
  song.bassNotes = song.notes.filter(n => n.kind === "bass" || n.kind === "perc");
  song.duration = song.notes.reduce((m, n) => Math.max(m, n.time), 0) + 2;
  return song;
}

// ---------- MOD ----------
const MOD_PERIODS = [856,808,762,720,678,640,604,570,538,508,480,453,
  428,404,381,360,339,320,302,285,269,254,240,226,
  214,202,190,180,170,160,151,143,135,127,120,113];
function periodToMidi(period) {
  let best = 0, bd = 1e9;
  MOD_PERIODS.forEach((p, i) => { const d = Math.abs(p - period); if (d < bd) { bd = d; best = i; } });
  return 36 + best; // C-1 = 36
}
export function parseMOD(b) {
  if (b.length < 1084) throw new Error("za krotki plik MOD");
  const magic = text(b, 1080, 4);
  let channels = 4;
  if (/^[0-9]CHN$/.test(magic)) channels = +magic[0];
  else if (/^[0-9][0-9]CH$/.test(magic) || /^[0-9][0-9]CN$/.test(magic)) channels = +magic.slice(0, 2);
  else if (magic === "FLT8" || magic === "CD81" || magic === "OCTA") channels = 8;
  else if (!["M.K.", "M!K!", "FLT4", "4CHN", ""].includes(magic) && magic.length === 4 && !/^[ -~]{4}$/.test(magic))
    throw new Error("nieznany MOD: " + magic);
  const title = text(b, 0, 20) || "(bez tytulu)";
  const samples = [], instruments = [];
  for (let i = 0; i < 31; i++) {
    const o = 20 + i * 30;
    const len = u16le(b, o + 22) * 2; // slowa -> bajty (big endian nizej)
    const length = (((b[o + 22] << 8) | b[o + 23]) * 2);
    const finetune = (b[o + 24] & 15) > 7 ? (b[o + 24] & 15) - 16 : (b[o + 24] & 15);
    const volume = clamp(b[o + 25], 0, 64) / 64;
    const loopStart = ((b[o + 26] << 8) | b[o + 27]) * 2;
    const loopLen = ((b[o + 28] << 8) | b[o + 29]) * 2;
    samples.push({ name: text(b, o, 22), length, finetune, volume,
      loopStart: loopLen > 2 ? loopStart : -1,
      loopEnd: loopLen > 2 ? loopStart + loopLen : -1, data: null });
    instruments.push({ name: text(b, o, 22) });
    void len;
  }
  const songLen = clamp(b[950], 1, 128);
  const orders = Array.from(b.slice(952, 952 + songLen));
  const nPatterns = Math.max(...orders, 0) + 1;
  const patSize = 64 * channels * 4;
  const patBase = 1084;
  // dane sampli za patternami
  let sampleOff = patBase + nPatterns * patSize;
  for (const s of samples) {
    const data = new Float32Array(s.length);
    for (let i = 0; i < s.length && sampleOff + i < b.length; i++)
      data[i] = i8(b, sampleOff + i) / 128;
    s.data = data; sampleOff += s.length;
  }
  const notes = [];
  let time = 0, speed = 6, bpm = 125, orderIdx = 0, guard = 0;
  const chanInst = new Array(channels).fill(0);
  while (orderIdx < orders.length && guard++ < 1024) {
    const pat = orders[orderIdx];
    let jumpTo = -1, breakRow = -1;
    for (let row = 0; row < 64; row++) {
      if (breakRow >= 0 && row < breakRow) continue;
      const rowTime = time;
      let nextSpeed = null, nextBpm = null;
      for (let ch = 0; ch < channels; ch++) {
        const o = patBase + pat * patSize + (row * channels + ch) * 4;
        if (o + 3 >= b.length) continue;
        const period = ((b[o] & 15) << 8) | b[o + 1];
        const inst = (b[o] & 240) | (b[o + 2] >> 4);
        const effect = b[o + 2] & 15, param = b[o + 3];
        if (inst > 0) chanInst[ch] = inst - 1;
        if (period > 0) {
          const si = chanInst[ch];
          const ft = samples[si] ? samples[si].finetune : 0;
          notes.push({ time: rowTime, channel: ch, midi: periodToMidi(period),
            instrument: si, sample: si, volume: null,
            pan: channels === 4 ? (ch === 0 || ch === 3 ? -0.6 : 0.6) : 0,
            rate: (3546895 / period) * Math.pow(2, ft / 96) });
        }
        if (effect === 0xF) { if (param < 32) nextSpeed = Math.max(1, param); else nextBpm = param; }
        else if (effect === 0xB) jumpTo = param;
        else if (effect === 0xD) breakRow = (param >> 4) * 10 + (param & 15);
        else if (effect === 0xC && notes.length) {
          const last = notes[notes.length - 1];
          if (last.channel === ch && last.time === rowTime) last.volume = clamp(param, 0, 64) / 64;
        }
        else if (effect === 0x9 && notes.length) {
          const last = notes[notes.length - 1];
          if (last.channel === ch && last.time === rowTime) last.offset = param * 256;
        }
      }
      time += speed * 2.5 / bpm;
      if (nextSpeed) speed = nextSpeed;
      if (nextBpm) bpm = nextBpm;
      if (breakRow >= 0 && row >= breakRow) break;
      if (jumpTo >= 0) break;
    }
    if (jumpTo >= 0) { if (jumpTo <= orderIdx && guard > 8) break; orderIdx = jumpTo; }
    else orderIdx++;
    if (time > 900) break;
  }
  return classify({ format: "MOD", title, channels, bpm, notes, samples, instruments,
    orders: orders.length, patterns: nPatterns });
}

// ---------- S3M ----------
export function parseS3M(b) {
  if (b.length < 96 || text(b, 44, 4) !== "SCRM") throw new Error("to nie S3M (brak SCRM)");
  const title = text(b, 0, 28) || "(bez tytulu)";
  const ordNum = u16le(b, 32), insNum = u16le(b, 34), patNum = u16le(b, 36);
  let speed = b[49] || 6, bpm = b[50] || 125;
  const chanSettings = b.slice(64, 96);
  const channels = chanSettings.filter(c => c < 16).length || 4;
  const chanMap = []; // ustawienie kanalu -> indeks logiczny
  chanSettings.forEach((c, i) => { if (c < 16) chanMap[i] = chanMap.filter(x => x != null).length; });
  let p = 96;
  const orders = Array.from(b.slice(p, p + ordNum)); p += ordNum;
  const insPtr = []; for (let i = 0; i < insNum; i++) { insPtr.push(u16le(b, p) * 16); p += 2; }
  const patPtr = []; for (let i = 0; i < patNum; i++) { patPtr.push(u16le(b, p) * 16); p += 2; }
  const samples = [], instruments = [];
  for (let i = 0; i < insNum; i++) {
    const o = insPtr[i];
    if (!o || o + 80 > b.length || b[o] !== 1) {
      samples.push({ name: "", data: new Float32Array(0), loopStart: -1, loopEnd: -1, volume: 0 });
      instruments.push({ name: "" }); continue;
    }
    const memSeg = (b[o + 13] << 16) | u16le(b, o + 14);
    const dataOff = memSeg * 16;
    const length = u32le(b, o + 16);
    const loopBeg = u32le(b, o + 20), loopEnd = u32le(b, o + 24);
    const volume = clamp(b[o + 28], 0, 64) / 64;
    const flags = b[o + 31];
    const c2spd = u32le(b, o + 32) || 8363;
    const name = text(b, o + 48, 28);
    const is16 = !!(flags & 4), stereo = !!(flags & 2);
    const frames = stereo ? Math.floor(length / 2) : length;
    const data = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      if (is16) {
        const off = dataOff + (stereo ? f * 4 : f * 2);
        let v = u16le(b, off); if (v > 32767) v -= 65536;
        data[f] = v / 32768;
      } else {
        data[f] = ((b[dataOff + f] || 128) - 128) / 128;
      }
    }
    samples.push({ name, data, volume, c2spd,
      loopStart: (flags & 1) && loopEnd > loopBeg ? loopBeg : -1,
      loopEnd: (flags & 1) && loopEnd > loopBeg ? loopEnd : -1 });
    instruments.push({ name });
  }
  const notes = [];
  let time = 0, orderIdx = 0, guard = 0;
  const chanInst = new Array(32).fill(0);
  const cleanOrders = orders.filter(o => o < 254);
  while (orderIdx < cleanOrders.length && guard++ < 1024) {
    const pat = cleanOrders[orderIdx];
    const base = patPtr[pat];
    if (!base) { orderIdx++; continue; }
    let q = base + 2;
    const end = base + u16le(b, base);
    let jumpTo = -1, breakRow = -1, row = 0;
    while (row < 64 && q < end && q < b.length) {
      const what = b[q++];
      if (what === 0) {
        time += speed * 2.5 / bpm; row++;
        if (breakRow >= 0 && row > breakRow) break;
        if (jumpTo >= 0) break;
        continue;
      }
      const chRaw = what & 31;
      const ch = chanMap[chRaw] != null ? chanMap[chRaw] : chRaw;
      let noteByte = 255, inst = 0, vol = null, cmd = 0, info = 0;
      if (what & 32) { noteByte = b[q++]; inst = b[q++]; }
      if (what & 64) vol = b[q++];
      if (what & 128) { cmd = b[q++]; info = b[q++]; }
      if (inst > 0) chanInst[chRaw] = inst - 1;
      if (noteByte === 254) {
        notes.push({ time, channel: ch, midi: null, instrument: chanInst[chRaw],
          sample: chanInst[chRaw], off: true, volume: 0, pan: 0, rate: 0 });
      } else if (noteByte !== 255) {
        const midi = (noteByte >> 4) * 12 + (noteByte & 15) + 12;
        const si = chanInst[chRaw];
        const c2 = (samples[si] && samples[si].c2spd) || 8363;
        notes.push({ time, channel: ch, midi, instrument: si, sample: si,
          volume: vol != null && vol <= 64 ? vol / 64 : null,
          pan: (chanSettings[chRaw] & 8) ? 0.6 : -0.6,
          rate: c2 * Math.pow(2, (midi - 60) / 12) });
      } else if (vol != null && vol <= 64) {
        notes.push({ time, channel: ch, midi: null, instrument: chanInst[chRaw],
          sample: chanInst[chRaw], volOnly: vol / 64, volume: vol / 64, pan: 0, rate: 0 });
      }
      if (cmd === 1) speed = Math.max(1, info);            // A speed
      else if (cmd === 20) bpm = Math.max(32, info);       // T tempo
      else if (cmd === 2) jumpTo = info;                   // B jump
      else if (cmd === 3) breakRow = (info >> 4) * 10 + (info & 15); // C break
      else if (cmd === 24) {                               // X panning
        const last = notes[notes.length - 1];
        if (last && last.time === time && last.channel === ch)
          last.pan = clamp(info / 128 - 1, -1, 1);
      }
    }
    // dopelnij czas jesli pattern urwany
    while (row < 64 && jumpTo < 0 && breakRow < 0) { time += speed * 2.5 / bpm; row++; }
    if (jumpTo >= 0) { if (jumpTo <= orderIdx && guard > 8) break; orderIdx = jumpTo; }
    else orderIdx++;
    if (time > 900) break;
  }
  return classify({ format: "S3M", title, channels, bpm, notes, samples, instruments,
    orders: cleanOrders.length, patterns: patNum });
}

// ---------- XM ----------
export function parseXM(b) {
  if (b.length < 336 || text(b, 0, 17) !== "Extended Module:") throw new Error("to nie XM");
  const title = text(b, 17, 20) || "(bez tytulu)";
  const headerSize = u32le(b, 60);
  const songLen = u16le(b, 64), channels = u16le(b, 68);
  const nPatterns = u16le(b, 70), nInst = u16le(b, 72);
  let speed = u16le(b, 76) || 6, bpm = u16le(b, 78) || 125;
  const orders = Array.from(b.slice(80, 80 + Math.min(songLen, 256)));
  let p = 60 + headerSize;
  const patterns = [];
  for (let i = 0; i < nPatterns; i++) {
    const hLen = u32le(b, p);
    const rows = u16le(b, p + 5);
    const packed = u16le(b, p + 7);
    const dataStart = p + hLen;
    const cells = [];
    let q = dataStart;
    const qEnd = dataStart + packed;
    for (let row = 0; row < rows; row++) {
      const rowCells = [];
      for (let ch = 0; ch < channels; ch++) {
        const cell = { note: 0, inst: 0, vol: 0, effect: 0, param: 0 };
        if (q < qEnd) {
          const first = b[q++];
          if (first & 128) {
            if (first & 1) cell.note = b[q++];
            if (first & 2) cell.inst = b[q++];
            if (first & 4) cell.vol = b[q++];
            if (first & 8) cell.effect = b[q++];
            if (first & 16) cell.param = b[q++];
          } else {
            cell.note = first;
            cell.inst = b[q++]; cell.vol = b[q++];
            cell.effect = b[q++]; cell.param = b[q++];
          }
        }
        rowCells.push(cell);
      }
      cells.push(rowCells);
    }
    patterns.push({ rows, cells });
    p = dataStart + packed;
  }
  const samples = [], instruments = [];
  for (let i = 0; i < nInst; i++) {
    const instStart = p;
    const instSize = u32le(b, p);
    const name = text(b, p + 4, 22);
    const numSamples = u16le(b, p + 27);
    const sampleForNote = new Array(96).fill(0);
    let firstSample = samples.length;
    if (numSamples > 0) {
      const sampleHeaderSize = u32le(b, p + 29) || 40;
      for (let n = 0; n < 96; n++) sampleForNote[n] = b[p + 33 + n] || 0;
      const headers = [];
      let hp = instStart + instSize;
      for (let s = 0; s < numSamples; s++) {
        headers.push({
          length: u32le(b, hp), loopStart: u32le(b, hp + 4),
          loopLength: u32le(b, hp + 8), volume: clamp(b[hp + 12], 0, 64) / 64,
          finetune: i8(b, hp + 13), type: b[hp + 14],
          pan: clamp((b[hp + 15] || 128) / 128 - 1, -1, 1),
          relative: i8(b, hp + 16), name: text(b, hp + 18, 22),
        });
        hp += sampleHeaderSize;
      }
      let dp = hp;
      for (const h of headers) {
        const is16 = !!(h.type & 16);
        const frames = is16 ? Math.floor(h.length / 2) : h.length;
        const data = new Float32Array(frames);
        let acc = 0;
        for (let f = 0; f < frames; f++) {
          if (is16) { let d = u16le(b, dp + f * 2); if (d > 32767) d -= 65536; acc += d; data[f] = acc / 32768; }
          else { acc += i8(b, dp + f); data[f] = acc / 128; }
        }
        const loopType = h.type & 3;
        samples.push({ name: h.name || name, data, volume: h.volume,
          finetune: h.finetune, relative: h.relative, pan: h.pan,
          pingpong: loopType === 2,
          loopStart: loopType && h.loopLength > 0 ? (is16 ? h.loopStart / 2 : h.loopStart) : -1,
          loopEnd: loopType && h.loopLength > 0
            ? (is16 ? (h.loopStart + h.loopLength) / 2 : h.loopStart + h.loopLength) : -1 });
        dp += h.length;
      }
      p = dp;
    } else {
      p = instStart + instSize;
    }
    instruments.push({ name, firstSample, numSamples, sampleForNote });
  }
  const notes = [];
  let time = 0, orderIdx = 0, guard = 0;
  const chanInst = new Array(channels).fill(0);
  while (orderIdx < orders.length && guard++ < 1024) {
    const pat = patterns[orders[orderIdx]];
    if (!pat) { orderIdx++; continue; }
    let jumpTo = -1, breakRow = -1;
    for (let row = 0; row < pat.rows; row++) {
      if (breakRow >= 0 && row < breakRow) continue;
      let nextSpeed = null, nextBpm = null;
      for (let ch = 0; ch < channels; ch++) {
        const cell = pat.cells[row][ch];
        if (cell.inst > 0) chanInst[ch] = cell.inst - 1;
        const ii = chanInst[ch];
        const inst = instruments[ii] || { firstSample: 0, sampleForNote: [] };
        if (cell.note === 97) {
          notes.push({ time, channel: ch, midi: null, instrument: ii,
            sample: inst.firstSample, off: true, volume: 0, pan: 0, rate: 0 });
        } else if (cell.note >= 1 && cell.note <= 96) {
          const midi = cell.note + 11;
          const sIdx = inst.firstSample + (inst.sampleForNote[cell.note - 1] || 0);
          const smp = samples[sIdx] || {};
          const rel = smp.relative || 0, ft = smp.finetune || 0;
          notes.push({ time, channel: ch, midi, instrument: ii, sample: sIdx,
            volume: cell.vol >= 16 && cell.vol <= 80 ? (cell.vol - 16) / 64 : null,
            pan: smp.pan != null ? smp.pan : 0,
            rate: 8363 * Math.pow(2, (midi - 60 + rel) / 12 + ft / 1536) });
        }
        if (cell.effect === 0xF) { if (cell.param < 32) nextSpeed = Math.max(1, cell.param); else nextBpm = cell.param; }
        else if (cell.effect === 0xB) jumpTo = cell.param;
        else if (cell.effect === 0xD) breakRow = (cell.param >> 4) * 10 + (cell.param & 15);
        else if (cell.effect === 0xC && notes.length) {
          const last = notes[notes.length - 1];
          if (last.channel === ch && last.time === time) last.volume = clamp(cell.param, 0, 64) / 64;
        }
      }
      time += speed * 2.5 / bpm;
      if (nextSpeed) speed = nextSpeed;
      if (nextBpm) bpm = nextBpm;
      if (breakRow >= 0 && row >= breakRow) break;
      if (jumpTo >= 0) break;
    }
    if (jumpTo >= 0) { if (jumpTo <= orderIdx && guard > 8) break; orderIdx = jumpTo; }
    else orderIdx++;
    if (time > 900) break;
  }
  return classify({ format: "XM", title, channels, bpm, notes, samples, instruments,
    orders: orders.length, patterns: nPatterns });
}

export function parseTracker(bytes, filename = "") {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length > 32 * 1024 * 1024) throw new Error("plik za duzy (max 32 MB)");
  const ext = (filename.split(".").pop() || "").toLowerCase();
  if (text(b, 0, 17) === "Extended Module:" || ext === "xm") return parseXM(b);
  if (text(b, 44, 4) === "SCRM" || ext === "s3m") return parseS3M(b);
  return parseMOD(b);
}

// ---------- demo syntetyczne (wlasne, 120 bpm, 4/4) ----------
function synthSample(kind, seconds = 0.6) {
  const sr = 22050, n = Math.floor(sr * seconds), d = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr, env = Math.exp(-t * (kind === "hat" ? 40 : kind === "kick" ? 14 : 5));
    if (kind === "pluck") d[i] = (Math.sin(2 * Math.PI * 261.63 * t) * 0.7 +
      Math.sin(2 * Math.PI * 523.25 * t) * 0.3) * env;
    else if (kind === "bass") d[i] = Math.sin(2 * Math.PI * 130.81 * t) * env;
    else if (kind === "kick") d[i] = Math.sin(2 * Math.PI * (120 - 70 * t) * t) * env;
    else if (kind === "hat") d[i] = (Math.random() * 2 - 1) * env * 0.5;
    else if (kind === "snare") d[i] = ((Math.random() * 2 - 1) * 0.6 +
      Math.sin(2 * Math.PI * 190 * t) * 0.4) * Math.exp(-t * 18);
  }
  return d;
}
export function demoSong() {
  const bpm = 120, beat = 60 / bpm;
  const samples = [
    { name: "chmura pluck", data: synthSample("pluck", 0.9), loopStart: -1, loopEnd: -1, volume: 0.9 },
    { name: "sata bass", data: synthSample("bass", 0.7), loopStart: -1, loopEnd: -1, volume: 0.9 },
    { name: "kick drum", data: synthSample("kick", 0.3), loopStart: -1, loopEnd: -1, volume: 1 },
    { name: "hat drum", data: synthSample("hat", 0.15), loopStart: -1, loopEnd: -1, volume: 0.7 },
    { name: "snare drum", data: synthSample("snare", 0.25), loopStart: -1, loopEnd: -1, volume: 0.9 },
  ];
  const instruments = samples.map(s => ({ name: s.name }));
  const notes = [];
  // progresja C Am F G, melodia pentatoniczna, 16 taktow
  const roots = [48, 45, 41, 43];
  const melody = [72, 76, 79, 76, 74, 72, 69, 72, 77, 76, 74, 72, 74, 79, 76, 74,
                  72, 76, 79, 81, 79, 76, 74, 72, 69, 72, 74, 76, 74, 72, 72, 0];
  const rate = midi => 8363 * Math.pow(2, (midi - 60) / 12) * (261.63 / 261.63);
  // sample pluck nastrojony na C4 (midi 60) przy rate 8363/2? trzymamy prosto:
  const rateFor = (midi, baseMidi) => 22050 * Math.pow(2, (midi - baseMidi) / 12);
  void rate;
  for (let bar = 0; bar < 16; bar++) {
    const root = roots[bar % 4], t0 = bar * 4 * beat;
    for (let q = 0; q < 4; q++) {
      const t = t0 + q * beat;
      const m = melody[(bar * 2 + (q >> 1)) % melody.length];
      if (q % 2 === 0 && m) notes.push({ time: t, channel: 0, midi: m, instrument: 0,
        sample: 0, volume: 0.9, pan: -0.2, rate: rateFor(m, 60) });
      if (q === 1 || q === 3) { // harmonia tercja nizej, cichsza
        const hm = (m || 72) - 4;
        notes.push({ time: t, channel: 1, midi: hm, instrument: 0, sample: 0,
          volume: 0.45, pan: 0.3, rate: rateFor(hm, 60) });
      }
      notes.push({ time: t, channel: 2, midi: root, instrument: 1, sample: 1,
        volume: 0.85, pan: 0, rate: rateFor(root, 48) });
      notes.push({ time: t, channel: 3, midi: 36, instrument: q % 2 ? 4 : 2,
        sample: q % 2 ? 4 : 2, volume: 0.9, pan: 0, rate: 22050 });
      notes.push({ time: t + beat / 2, channel: 4, midi: 42, instrument: 3, sample: 3,
        volume: 0.55, pan: 0.2, rate: 22050 });
    }
  }
  notes.sort((a, b) => a.time - b.time);
  return classify({ format: "DEMO", title: "chmura nad sata (demo osaki, syntetyczne)",
    channels: 5, bpm, notes, samples, instruments, orders: 16, patterns: 16 });
}

// ---------- chart ----------
export function buildChart(song, { lanes = 4, difficulty = "chmura" } = {}) {
  const diff = DIFFICULTIES[difficulty] || DIFFICULTIES.chmura;
  const beat = 60 / (song.bpm || 125);
  const gridSec = beat * diff.grid;
  // nastepna nuta tego samego kanalu -> dlugosc (do holdow)
  const byChan = new Map();
  for (const n of song.notes) {
    if (n.off || n.volOnly != null) continue;
    if (!byChan.has(n.channel)) byChan.set(n.channel, []);
    byChan.get(n.channel).push(n);
  }
  for (const arr of byChan.values()) {
    arr.sort((a, b) => a.time - b.time);
    arr.forEach((n, i) => { n._gap = (arr[i + 1] ? arr[i + 1].time : n.time + beat * 2) - n.time; });
  }
  let pool = song.notes.filter(n => !n.off && n.volOnly == null && n.midi != null);
  if (lanes === 4) pool = pool.filter(n => n.kind === "melody");       // 4 = melodia glowna
  else pool = pool.filter(n => n.kind === "melody" || n.kind === "perc"); // 7 = melodia+perkusja
  // bas tylko tlo wizualne (song.bassNotes), nigdy w charcie
  if (!pool.length) pool = song.notes.filter(n => !n.off && n.midi != null);
  const midis = pool.filter(n => n.kind === "melody").map(n => n.midi);
  const lo = midis.length ? Math.min(...midis) : 48;
  const hi = midis.length ? Math.max(...midis) : 84;
  const laneFor = n => {
    if (n.kind === "perc") return lanes === 7 ? (n.midi % 2 ? 0 : lanes - 1) : 0;
    if (hi === lo) return Math.floor(lanes / 2);
    return clamp(Math.floor((n.midi - lo) / (hi - lo + 1) * lanes), 0, lanes - 1);
  };
  // kwantyzacja do siatki; w sen/chmura siatka = beat (zero poza beatem)
  const slots = new Map();
  for (const n of pool) {
    const slot = Math.round(n.time / gridSec);
    const t = slot * gridSec;
    if (Math.abs(t - n.time) > gridSec * 0.45) continue;
    if (!slots.has(slot)) slots.set(slot, []);
    slots.get(slot).push({ ...n, time: t, lane: laneFor(n) });
  }
  const chart = [];
  const laneBusyUntil = new Array(lanes).fill(-1);
  let lastTime = -1e9;
  for (const slot of [...slots.keys()].sort((a, b) => a - b)) {
    const t = slot * gridSec;
    if (t - lastTime < diff.minGapBeats * beat - 1e-6 && chart.length) continue;
    // sufit gestosci: zadnych scian niemozliwych nut
    const recent = chart.filter(n => n.time > t - 1).length;
    if (recent >= diff.maxPerSec) continue;
    const cands = slots.get(slot)
      .sort((a, b) => (a.kind === "melody" ? 0 : 1) - (b.kind === "melody" ? 0 : 1) ||
        (b.volume || 0.7) - (a.volume || 0.7));
    let placed = 0;
    const usedLanes = new Set();
    for (const c of cands) {
      if (placed >= diff.maxChord) break;
      let lane = c.lane;
      if (usedLanes.has(lane) || laneBusyUntil[lane] > t + 1e-6) {
        const alt = [...Array(lanes).keys()].find(l => !usedLanes.has(l) && laneBusyUntil[l] <= t + 1e-6);
        if (alt == null) continue;
        lane = alt;
      }
      const isLong = (c._gap || 0) >= beat * 2;
      const hold = diff.holds && isLong && c.kind === "melody"
        ? Math.min(c._gap - gridSec * 0.5, beat * (diff.maxHoldBeats || 4)) : 0;
      chart.push({ time: t, lane, midi: c.midi, kind: c.kind,
        hold: hold > beat * 0.9 ? hold : 0, hit: false, judged: null, holdDone: false });
      usedLanes.add(lane);
      laneBusyUntil[lane] = t + (hold > beat * 0.9 ? hold : gridSec * 0.9);
      placed++;
    }
    if (placed) lastTime = t;
  }
  chart.sort((a, b) => a.time - b.time || a.lane - b.lane);
  return chart;
}

// ---------- audio player ----------
export class TrackerPlayer {
  constructor(song, ctx, destination) {
    this.song = song; this.ctx = ctx; this.dest = destination;
    this.buffers = song.samples.map(s => {
      if (!s.data || !s.data.length) return null;
      const buf = ctx.createBuffer(1, s.data.length, ctx.sampleRate);
      buf.copyToChannel(s.data, 0);
      return buf;
    });
    this.events = song.notes.filter(n => n.off || n.volOnly != null || n.sample != null)
      .slice().sort((a, b) => a.time - b.time);
    this.idx = 0; this.startAt = 0; this.timer = null;
    this.channels = new Map(); // channel -> {src, gain}
    this.playing = false;
  }
  start(atCtxTime) {
    this.startAt = atCtxTime; this.idx = 0; this.playing = true;
    const tick = () => {
      if (!this.playing) return;
      const horizon = this.ctx.currentTime + 0.18;
      while (this.idx < this.events.length &&
             this.startAt + this.events[this.idx].time < horizon) {
        this.schedule(this.events[this.idx++]);
      }
      if (this.idx >= this.events.length &&
          this.ctx.currentTime > this.startAt + this.song.duration) this.stop();
    };
    tick();
    this.timer = setInterval(tick, 40);
  }
  schedule(n) {
    const when = Math.max(this.ctx.currentTime, this.startAt + n.time);
    const prev = this.channels.get(n.channel);
    if (n.off) { this.fadeOut(prev, when, 0.06); this.channels.delete(n.channel); return; }
    if (n.volOnly != null) {
      if (prev) prev.gain.gain.setTargetAtTime(n.volOnly * 0.8, when, 0.01);
      return;
    }
    const buf = this.buffers[n.sample];
    if (!buf) return;
    this.fadeOut(prev, when, 0.008);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = clamp((n.rate || 8363) / this.ctx.sampleRate, 0.05, 8);
    const smp = this.song.samples[n.sample] || {};
    if (smp.loopStart >= 0 && smp.loopEnd > smp.loopStart) {
      src.loop = true;
      src.loopStart = smp.loopStart / this.ctx.sampleRate;
      src.loopEnd = Math.min(smp.loopEnd, buf.length) / this.ctx.sampleRate;
    }
    const gain = this.ctx.createGain();
    const vol = (n.volume != null ? n.volume : 1) * (smp.volume != null ? smp.volume : 1);
    gain.gain.setValueAtTime(Math.max(0.0001, vol * 0.8), when);
    let node = gain;
    if (this.ctx.createStereoPanner && n.pan) {
      const pan = this.ctx.createStereoPanner();
      pan.pan.value = clamp(n.pan, -1, 1);
      gain.connect(pan); node = pan;
    }
    src.connect(gain); node.connect(this.dest);
    const offset = n.offset ? n.offset / this.ctx.sampleRate : 0;
    try { src.start(when, Math.min(offset, buf.duration - 0.01)); } catch { return; }
    this.channels.set(n.channel, { src, gain });
  }
  fadeOut(entry, when, dur) {
    if (!entry) return;
    try {
      entry.gain.gain.cancelScheduledValues(when);
      entry.gain.gain.setTargetAtTime(0.0001, when, dur / 3);
      entry.src.stop(when + dur + 0.05);
    } catch { /* juz zatrzymane */ }
  }
  stop() {
    this.playing = false;
    if (this.timer) clearInterval(this.timer);
    for (const e of this.channels.values()) this.fadeOut(e, this.ctx.currentTime, 0.03);
    this.channels.clear();
  }
}
