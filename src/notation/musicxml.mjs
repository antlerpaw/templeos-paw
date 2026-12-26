// MusicXML export/import subset (score-partwise).
import { Score, makeNote, makeRest, CLEFS } from './score.mjs';
import { makeFraction, durationType, parseTimeSignature } from './rhythm.mjs';
import { fifthsForKey, keyForFifths, keySignatureFor } from './pitch.mjs';
export const MUSICXML_DIVISIONS = 480;
export function escapeXml(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
export function unescapeXml(text) {
  return String(text ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
}
function indent(level) { return '  '.repeat(level); }
function durationDivisions(duration, divisions = MUSICXML_DIVISIONS) {
  return Math.max(1, Math.round((duration.numerator / duration.denominator) * 4 * divisions));
}
function accidentalName(alter) {
  return { '-2': 'flat-flat', '-1': 'flat', 0: 'natural', 1: 'sharp', 2: 'double-sharp' }[alter] ?? null;
}
function alterFromAccidental(name) {
  return { 'flat-flat': -2, flat: -1, natural: 0, sharp: 1, 'double-sharp': 2 }[name] ?? 0;
}
export function exportMusicXML(score, options = {}) {
  const divisions = options.divisions ?? MUSICXML_DIVISIONS;
  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  lines.push('<score-partwise version="4.0">');
  lines.push(`${indent(1)}<work><work-title>${escapeXml(score.title)}</work-title></work>`);
  if (score.composer) lines.push(`${indent(1)}<identification><creator type="composer">${escapeXml(score.composer)}</creator><encoding><software>templeos-paw notation</software></encoding></identification>`);
  lines.push(`${indent(1)}<part-list>`);
  score.staves.forEach((staff, i) => {
    lines.push(`${indent(2)}<score-part id="P${i + 1}"><part-name>${escapeXml(staff.name)}</part-name>`);
    lines.push(`${indent(3)}<score-instrument id="P${i + 1}-I1"><instrument-name>${escapeXml(staff.instrument ?? staff.name)}</instrument-name></score-instrument>`);
    lines.push(`${indent(3)}<midi-device port="1" channel="${(staff.midiChannel ?? i) + 1}"/>`);
    lines.push(`${indent(3)}<midi-instrument id="P${i + 1}-I1"><midi-channel>${(staff.midiChannel ?? i) + 1}</midi-channel><midi-program>${(staff.midiProgram ?? 0) + 1}</midi-program></midi-instrument>`);
    lines.push(`${indent(2)}</score-part>`);
  });
  lines.push(`${indent(1)}</part-list>`);
  score.staves.forEach((staff, staffIndex) => {
    lines.push(`${indent(1)}<part id="P${staffIndex + 1}">`);
    staff.measures.forEach((measure, measureIndex) => {
      lines.push(`${indent(2)}<measure number="${measure.number}">`);
      const ts = measure.timeSignature ?? staff.timeSignature;
      if (measureIndex === 0 || measure.timeSignature) {
        lines.push(`${indent(3)}<attributes>`);
        lines.push(`${indent(4)}<divisions>${divisions}</divisions>`);
        let fifths = 0;
        try { fifths = fifthsForKey(staff.keyName ?? score.keyName ?? 'C'); } catch { fifths = 0; }
        lines.push(`${indent(4)}<key><fifths>${fifths}</fifths><mode>major</mode></key>`);
        lines.push(`${indent(4)}<time><beats>${ts.numerator}</beats><beat-type>${ts.denominator}</beat-type></time>`);
        const clef = CLEFS[measure.clef ?? staff.clef] ?? CLEFS.treble;
        if (clef.sign === 'percussion') lines.push(`${indent(4)}<clef><sign>percussion</sign></clef>`);
        else lines.push(`${indent(4)}<clef><sign>${clef.sign}</sign><line>${clef.line}</line></clef>`);
        lines.push(`${indent(3)}</attributes>`);
      }
      if (measureIndex === 0 && staffIndex === 0) {
        lines.push(`${indent(3)}<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${score.tempo}</per-minute></metronome></direction-type><sound tempo="${score.tempo}"/></direction>`);
      }
      if (measure.tempo && measureIndex > 0) {
        lines.push(`${indent(3)}<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${measure.tempo}</per-minute></metronome></direction-type><sound tempo="${measure.tempo}"/></direction>`);
      }
      if (measure.chordSymbol) {
        const m = String(measure.chordSymbol).match(/^([A-G])(#|b)?(.*)$/);
        if (m) {
          const alter = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
          const kind = musicXmlChordKind(m[3] ?? '');
          lines.push(`${indent(3)}<harmony><root><root-step>${m[1]}</root-step>${alter ? `<root-alter>${alter}</root-alter>` : ''}</root><kind text="${escapeXml(measure.chordSymbol)}">${kind}</kind></harmony>`);
        }
      }
      for (const dynamic of measure.dynamics ?? []) {
        lines.push(`${indent(3)}<direction placement="below"><direction-type><dynamics><${escapeXml(dynamic)}/></dynamics></direction-type></direction>`);
      }
      const voices = [...measure.voices.keys()].sort((a, b) => a - b);
      voices.forEach((voice, voiceIndex) => {
        if (voiceIndex > 0) {
          const backup = durationDivisions(ts.measure, divisions);
          lines.push(`${indent(3)}<backup><duration>${backup}</duration></backup>`);
        }
        for (const event of measure.events(voice)) {
          if (event.dynamic) lines.push(`${indent(3)}<direction placement="below"><direction-type><dynamics><${escapeXml(event.dynamic)}/></dynamics></direction-type></direction>`);
          const { type, dots } = durationType(event.duration);
          const dur = durationDivisions(event.duration, divisions);
          if (event.type === 'rest') {
            lines.push(`${indent(3)}<note><rest/>${event.wholeMeasure ? '<measure-style/>' : ''}<duration>${dur}</duration><voice>${voice}</voice><type>${type}</type>${'<dot/>'.repeat(dots)}</note>`);
            continue;
          }
          event.pitches.forEach((pitch, pitchIndex) => {
            const parts = [`${indent(3)}<note>`];
            if (event.grace) parts.push('<grace/>');
            if (pitchIndex > 0) parts.push('<chord/>');
            parts.push(`<pitch><step>${pitch.step}</step>${pitch.alter ? `<alter>${pitch.alter}</alter>` : ''}<octave>${pitch.octave}</octave></pitch>`);
            if (!event.grace) parts.push(`<duration>${dur}</duration>`);
            if (event.tieStop) parts.push('<tie type="stop"/>');
            if (event.tieStart) parts.push('<tie type="start"/>');
            parts.push(`<voice>${voice}</voice><type>${type}</type>${'<dot/>'.repeat(dots)}`);
            const acc = accidentalName(pitch.alter);
            const keyAlter = (staff.keySignature ?? {})[pitch.step] ?? 0;
            if (acc && pitch.alter !== keyAlter) parts.push(`<accidental>${acc}</accidental>`);
            if (event.stem) parts.push(`<stem>${event.stem}</stem>`);
            const notations = [];
            if (event.tieStop) notations.push('<tied type="stop"/>');
            if (event.tieStart) notations.push('<tied type="start"/>');
            if (event.articulations?.length) notations.push(`<articulations>${event.articulations.map((a) => `<${a}/>`).join('')}</articulations>`);
            if (event.tuplet) notations.push(`<tuplet type="${event.tuplet.type ?? 'start'}" number="1"/>`);
            if (notations.length) parts.push(`<notations>${notations.join('')}</notations>`);
            if (event.lyric && pitchIndex === 0) parts.push(`<lyric><syllabic>single</syllabic><text>${escapeXml(event.lyric)}</text></lyric>`);
            parts.push('</note>');
            lines.push(parts.join(''));
          });
        }
      });
      if (measure.repeatStart || measure.repeatEnd || measure.barline !== 'regular') {
        const location = measure.repeatStart ? 'left' : 'right';
        const style = measure.barline === 'final' ? 'light-heavy' : measure.barline;
        lines.push(`${indent(3)}<barline location="${location}"><bar-style>${escapeXml(style)}</bar-style>${measure.repeatStart ? '<repeat direction="forward"/>' : ''}${measure.repeatEnd ? '<repeat direction="backward"/>' : ''}</barline>`);
      }
      lines.push(`${indent(2)}</measure>`);
    });
    lines.push(`${indent(1)}</part>`);
  });
  lines.push('</score-partwise>');
  return lines.join('\n') + '\n';
}
export function musicXmlChordKind(quality) {
  const map = { '': 'major', m: 'minor', dim: 'diminished', aug: 'augmented', '7': 'dominant', maj7: 'major-seventh', m7: 'minor-seventh', dim7: 'diminished-seventh', m7b5: 'half-diminished', sus4: 'suspended-fourth', sus2: 'suspended-second', '6': 'major-sixth', m6: 'minor-sixth', '9': 'dominant-ninth', m9: 'minor-ninth', maj9: 'major-ninth' };
  return map[quality] ?? 'major';
}
export function qualityFromMusicXmlKind(kind) {
  const map = { major: '', minor: 'm', diminished: 'dim', augmented: 'aug', dominant: '7', 'major-seventh': 'maj7', 'minor-seventh': 'm7', 'diminished-seventh': 'dim7', 'half-diminished': 'm7b5', 'suspended-fourth': 'sus4', 'suspended-second': 'sus2', 'major-sixth': '6', 'minor-sixth': 'm6', 'dominant-ninth': '9', 'minor-ninth': 'm9', 'major-ninth': 'maj9' };
  return map[kind] ?? '';
}
function tagText(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`));
  return m ? unescapeXml(m[1].trim()) : null;
}
function allBlocks(xml, tag) {
  const out = [];
  const re = new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g');
  let m;
  while ((m = re.exec(xml)) !== null) out.push({ attrs: m[1] ?? '', body: m[2], full: m[0] });
  return out;
}
function attrValue(attrs, name) {
  const m = String(attrs).match(new RegExp(`${name}="([^"]*)"`));
  return m ? m[1] : null;
}
function clefFromSign(sign, line) {
  if (sign === 'G') return 'treble';
  if (sign === 'percussion') return 'percussion';
  if (sign === 'F') return Number(line) === 3 ? 'baritone' : 'bass';
  if (sign === 'C') return { 1: 'soprano', 2: 'mezzo', 3: 'alto', 4: 'tenor' }[line] ?? 'alto';
  return 'treble';
}
export function importMusicXML(xml) {
  const text = String(xml);
  if (!text.includes('<score-partwise')) throw new SyntaxError('not a score-partwise MusicXML document');
  const title = tagText(text, 'work-title') ?? tagText(text, 'movement-title') ?? 'Imported';
  const composer = (() => {
    const m = text.match(/<creator[^>]*type="composer"[^>]*>([\s\S]*?)<\/creator>/);
    return m ? unescapeXml(m[1].trim()) : '';
  })();
  const partNames = new Map();
  for (const block of allBlocks(text, 'score-part')) {
    const id = attrValue(block.attrs, 'id');
    if (id) partNames.set(id, tagText(block.body, 'part-name') ?? id);
  }
  const score = new Score({ title, composer });
  // Split parts at top level: <part id=...> ... </part> (non-nested in partwise).
  const partRe = /<part\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/part>/g;
  let partMatch; let foundParts = 0;
  while ((partMatch = partRe.exec(text)) !== null) {
    foundParts++;
    const partId = partMatch[1];
    const partBody = partMatch[2];
    const staff = score.addStaff({ name: partNames.get(partId) ?? partId });
    let divisions = MUSICXML_DIVISIONS;
    let currentTs = parseTimeSignature('4/4');
    let firstMeasure = true;
    for (const measureBlock of allBlocks(partBody, 'measure')) {
      const body = measureBlock.body;
      const attributes = allBlocks(body, 'attributes')[0]?.body ?? '';
      if (attributes) {
        const div = tagText(attributes, 'divisions');
        if (div) divisions = Number(div);
        const fifths = tagText(attributes, 'fifths');
        if (fifths !== null) {
          const mode = tagText(attributes, 'mode') ?? 'major';
          try {
            staff.keyName = keyForFifths(Number(fifths), mode === 'minor' ? 'minor' : 'major');
            staff.keySignature = mode === 'minor' ? keySignatureFor(keyForFifths(Number(fifths), 'major')) : keySignatureFor(staff.keyName);
          } catch { /* keep defaults */ }
          if (firstMeasure && foundParts === 1) { score.keyName = staff.keyName; score.keySignature = staff.keySignature; }
        }
        const beats = tagText(attributes, 'beats');
        const beatType = tagText(attributes, 'beat-type');
        if (beats && beatType) { currentTs = parseTimeSignature(`${beats}/${beatType}`); staff.timeSignature = currentTs; if (firstMeasure && foundParts === 1) score.timeSignature = currentTs; }
        const clefBody = allBlocks(attributes, 'clef')[0]?.body;
        if (clefBody) staff.clef = clefFromSign(tagText(clefBody, 'sign'), tagText(clefBody, 'line'));
      }
      const tempoMatch = body.match(/<per-minute>([\d.]+)<\/per-minute>/) ?? body.match(/<sound[^>]*tempo="([\d.]+)"/);
      const measure = staff.addMeasure({ timeSignature: currentTs, tempo: tempoMatch ? Number(tempoMatch[1]) : null });
      if (firstMeasure && tempoMatch && foundParts === 1) score.tempo = Number(tempoMatch[1]);
      const harmony = allBlocks(body, 'harmony')[0];
      if (harmony) {
        const rootStep = tagText(harmony.body, 'root-step');
        const rootAlter = Number(tagText(harmony.body, 'root-alter') ?? 0);
        const kind = tagText(harmony.body, 'kind');
        if (rootStep) measure.chordSymbol = `${rootStep}${rootAlter === 1 ? '#' : rootAlter === -1 ? 'b' : ''}${qualityFromMusicXmlKind(kind)}`;
      }
      for (const dyn of allBlocks(body, 'dynamics')) {
        const name = dyn.body.match(/<([a-z]+)\s*\/>/)?.[1];
        if (name) measure.dynamics.push(name);
      }
      const barline = allBlocks(body, 'barline')[0];
      if (barline) {
        if (barline.body.includes('direction="forward"')) measure.repeatStart = true;
        if (barline.body.includes('direction="backward"')) measure.repeatEnd = true;
        const style = tagText(barline.body, 'bar-style');
        if (style === 'light-heavy') measure.barline = 'final';
        else if (style) measure.barline = style;
      }
      // Sequential scan for note/backup/forward to keep voice order.
      const tokenRe = /<note(?:\s[^>]*)?>([\s\S]*?)<\/note>|<backup>([\s\S]*?)<\/backup>|<forward>([\s\S]*?)<\/forward>/g;
      let token; let pendingChord = null;
      const flushChord = () => { if (pendingChord) { measure.add(pendingChord.event, pendingChord.voice); pendingChord = null; } };
      while ((token = tokenRe.exec(body)) !== null) {
        if (token[2] !== undefined || token[3] !== undefined) { flushChord(); continue; }
        const noteBody = token[1];
        const isChordTone = /<chord\s*\/>/.test(noteBody);
        const isRest = /<rest\s*\/?>/.test(noteBody);
        const isGrace = /<grace\s*\/?>/.test(noteBody);
        const durDivs = Number(tagText(noteBody, 'duration') ?? divisions);
        const duration = makeFraction(durDivs, divisions * 4);
        const voice = Number(tagText(noteBody, 'voice') ?? 1);
        const tieStart = /<tie type="start"\s*\/>/.test(noteBody);
        const tieStop = /<tie type="stop"\s*\/>/.test(noteBody);
        const lyric = tagText(noteBody, 'text');
        const articulations = [];
        const artBody = allBlocks(noteBody, 'articulations')[0]?.body ?? '';
        for (const m of artBody.matchAll(/<([a-z-]+)\s*\/>/g)) articulations.push(m[1]);
        if (isRest) {
          flushChord();
          measure.add(makeRest(duration, { voice }), voice);
          continue;
        }
        const step = tagText(noteBody, 'step');
        const alterText = tagText(noteBody, 'alter');
        const octave = Number(tagText(noteBody, 'octave') ?? 4);
        if (!step) continue;
        let alter = alterText !== null ? Number(alterText) : null;
        if (alter === null) {
          const acc = tagText(noteBody, 'accidental');
          alter = acc ? alterFromAccidental(acc) : (staff.keySignature[step] ?? 0);
        }
        const pitchName = `${step}${alter === 1 ? '#' : alter === -1 ? 'b' : alter === 2 ? 'x' : alter === -2 ? 'bb' : ''}${octave}`;
        if (isChordTone && pendingChord) {
          pendingChord.event.pitches.push(makeNote(pitchName, duration).pitches[0]);
          pendingChord.event.type = 'chord';
          continue;
        }
        flushChord();
        const event = makeNote(pitchName, duration, { voice, tieStart, tieStop, lyric, articulations, grace: isGrace });
        pendingChord = { event, voice };
      }
      flushChord();
      firstMeasure = false;
    }
  }
  if (!foundParts) throw new SyntaxError('MusicXML contains no parts');
  return score;
}
export function musicXmlRoundTrip(score) { return importMusicXML(exportMusicXML(score)); }
export function validateMusicXML(xml) {
  const problems = [];
  const text = String(xml);
  if (!text.includes('<score-partwise')) problems.push('missing score-partwise root');
  if (!text.includes('<part-list>')) problems.push('missing part-list');
  const openParts = (text.match(/<part\s/g) ?? []).length;
  const closeParts = (text.match(/<\/part>/g) ?? []).length;
  if (openParts !== closeParts) problems.push(`unbalanced part tags ${openParts}/${closeParts}`);
  const openMeasures = (text.match(/<measure\s/g) ?? []).length;
  const closeMeasures = (text.match(/<\/measure>/g) ?? []).length;
  if (openMeasures !== closeMeasures) problems.push(`unbalanced measure tags ${openMeasures}/${closeMeasures}`);
  try { importMusicXML(text); } catch (error) { problems.push(`import failed: ${error.message}`); }
  return { ok: problems.length === 0, problems };
}
