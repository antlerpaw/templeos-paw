// Engraving layout: spacing, stems, beams, ledger lines, system breaking.
import { staffPosition, ledgerLinesNeeded } from './pitch.mjs';
import { fractionValue, groupBeams, isBeamable } from './rhythm.mjs';
export const DEFAULT_LAYOUT = Object.freeze({
  staffLineGap: 10, staffWidth: 760, leftMargin: 70, rightMargin: 30,
  systemGap: 90, topMargin: 60, noteheadWidth: 11, minNoteSpacing: 22,
  measurePadding: 14, clefWidth: 34, keySignatureWidthPerAccidental: 11,
  timeSignatureWidth: 26, stemLength: 35,
});
export function staffHeight(options = {}) { return 4 * (options.staffLineGap ?? DEFAULT_LAYOUT.staffLineGap); }
export function staffLineYs(topY, options = {}) {
  const gap = options.staffLineGap ?? DEFAULT_LAYOUT.staffLineGap;
  return [0, 1, 2, 3, 4].map((i) => topY + i * gap);
}
export function pitchToY(pitch, clef, topY, options = {}) {
  const gap = options.staffLineGap ?? DEFAULT_LAYOUT.staffLineGap;
  const pos = staffPosition(pitch, clef); // 0 bottom line, 8 top line
  const bottomY = topY + 4 * gap;
  return bottomY - pos * (gap / 2);
}
export function ledgerLineYs(pitch, clef, topY, options = {}) {
  const gap = options.staffLineGap ?? DEFAULT_LAYOUT.staffLineGap;
  const pos = staffPosition(pitch, clef);
  const bottomY = topY + 4 * gap;
  const ys = [];
  if (pos < 0) for (let p = -2; p >= pos - (pos % 2 === 0 ? 0 : 1); p -= 2) ys.push(bottomY - p * (gap / 2));
  if (pos > 8) for (let p = 10; p <= pos + (pos % 2 === 0 ? 0 : 1); p += 2) ys.push(bottomY - p * (gap / 2));
  return ys;
}
export function stemDirection(pitches, clef = 'treble') {
  if (!pitches.length) return 'up';
  const positions = pitches.map((p) => staffPosition(p, clef));
  const farthest = positions.reduce((a, b) => (Math.abs(b - 4) > Math.abs(a - 4) ? b : a), positions[0]);
  return farthest >= 4 ? 'down' : 'up';
}
export function stemGeometry(pitches, clef, x, topY, options = {}) {
  const direction = options.direction ?? stemDirection(pitches, clef);
  const noteheadWidth = options.noteheadWidth ?? DEFAULT_LAYOUT.noteheadWidth;
  const stemLength = options.stemLength ?? DEFAULT_LAYOUT.stemLength;
  const ys = pitches.map((p) => pitchToY(p, clef, topY, options));
  const stemX = direction === 'up' ? x + noteheadWidth / 2 - 1 : x - noteheadWidth / 2 + 1;
  const startY = direction === 'up' ? Math.min(...ys) : Math.max(...ys);
  const endY = direction === 'up' ? Math.min(...ys) - stemLength : Math.max(...ys) + stemLength;
  return { direction, x: stemX, y1: startY, y2: endY, length: Math.abs(endY - startY) };
}
export function accidentalGlyph(alter) {
  return { '-2': '𝄫', '-1': '♭', 0: '♮', 1: '♯', 2: '𝄪' }[alter] ?? '';
}
export function accidentalPlacements(pitches, clef, topY, keySignature = {}, options = {}) {
  // Place accidentals right-to-left, avoiding vertical collisions within a chord.
  const needed = pitches.filter((p) => p.alter !== (keySignature[p.step] ?? 0))
    .map((p) => ({ pitch: p, y: pitchToY(p, clef, topY, options), glyph: accidentalGlyph(p.alter) }))
    .sort((a, b) => a.y - b.y);
  const columns = [];
  for (const item of needed) {
    let column = 0;
    while (columns[column]?.some((other) => Math.abs(other.y - item.y) < (options.staffLineGap ?? 10) * 1.6)) column++;
    if (!columns[column]) columns[column] = [];
    columns[column].push(item);
    item.column = column;
    item.xOffset = -(16 + column * 12);
  }
  return needed;
}
export function noteSpacing(duration, options = {}) {
  // Logarithmic spacing: each halving of duration removes a fixed amount.
  const min = options.minNoteSpacing ?? DEFAULT_LAYOUT.minNoteSpacing;
  const value = Math.max(fractionValue(duration), 1 / 128);
  const spacing = 26 + 18 * Math.log2(value * 8 + 1);
  return Math.max(min, spacing);
}
export function measureWidth(measure, options = {}) {
  const events = measure.events(1);
  const voices = [...measure.voices.values()];
  const widest = Math.max(0, ...voices.map((voiceEvents) => voiceEvents.reduce((sum, e) => sum + (e.grace ? 14 : noteSpacing(e.duration, options)), 0)));
  const accidentalExtra = events.reduce((sum, e) => sum + (e.pitches?.some((p) => p.alter !== 0) ? 10 : 0), 0);
  return Math.max(70, widest + accidentalExtra + (options.measurePadding ?? DEFAULT_LAYOUT.measurePadding) * 2);
}
export function breakIntoSystems(measures, options = {}) {
  const opts = { ...DEFAULT_LAYOUT, ...options };
  const available = opts.staffWidth - opts.leftMargin - opts.rightMargin;
  const systems = [];
  let current = [];
  let currentWidth = opts.clefWidth;
  measures.forEach((measure, index) => {
    const width = measureWidth(measure, opts);
    if (current.length && currentWidth + width > available) {
      systems.push(current);
      current = [];
      currentWidth = opts.clefWidth;
    }
    current.push({ measure, measureIndex: index, width });
    currentWidth += width;
  });
  if (current.length) systems.push(current);
  return systems;
}
export function layoutMeasure(measure, staff, x, topY, width, options = {}) {
  const opts = { ...DEFAULT_LAYOUT, ...options };
  const clef = measure.clef ?? staff.clef;
  const elements = [];
  const voices = [...measure.voices.keys()].sort((a, b) => a - b);
  for (const voice of voices) {
    const events = measure.events(voice);
    const totalSpacing = events.reduce((sum, e) => sum + noteSpacing(e.duration, opts), 0) || 1;
    const usable = width - opts.measurePadding * 2;
    let cursor = x + opts.measurePadding;
    events.forEach((event, eventIndex) => {
      const slot = usable * (noteSpacing(event.duration, opts) / totalSpacing);
      const noteX = cursor + slot / 2;
      if (event.type === 'rest') {
        elements.push({ kind: 'rest', event, voice, x: noteX, y: topY + 2 * opts.staffLineGap, duration: event.duration });
      } else {
        const noteheads = event.pitches.map((pitch) => ({
          pitch, x: noteX, y: pitchToY(pitch, clef, topY, opts),
          ledgerLines: ledgerLineYs(pitch, clef, topY, opts),
          ledgerCount: ledgerLinesNeeded(pitch, clef),
        }));
        // Offset noteheads a second apart to opposite sides of stem.
        const sorted = [...noteheads].sort((a, b) => a.pitch.midi - b.pitch.midi);
        for (let i = 1; i < sorted.length; i++) {
          if (sorted[i].pitch.midi - sorted[i - 1].pitch.midi <= 2 && Math.abs(sorted[i].y - sorted[i - 1].y) <= opts.staffLineGap) {
            sorted[i].x += opts.noteheadWidth * 0.9;
            sorted[i].displaced = true;
          }
        }
        const stem = fractionValue(event.duration) < 1 ? stemGeometry(event.pitches, clef, noteX, topY, opts) : null;
        const accidentals = accidentalPlacements(event.pitches, clef, topY, staff.keySignature, opts)
          .map((a) => ({ ...a, x: noteX + a.xOffset }));
        elements.push({
          kind: event.type, event, voice, eventIndex, x: noteX, noteheads, stem, accidentals,
          dots: dotPositions(event, noteheads, opts), lyric: event.lyric ?? null,
          articulations: (event.articulations ?? []).map((name, i) => ({ name, x: noteX, y: (stem?.direction === 'down' ? topY - 14 : topY + staffHeight(opts) + 16) + i * 12 })),
        });
      }
      cursor += slot;
    });
    // Beams for this voice.
    const beamGroups = groupBeams(events, measure.timeSignature ?? staff.timeSignature)
      .filter((group) => group.length > 1 && group.every((i) => isBeamable(events[i].duration) && events[i].type !== 'rest'));
    for (const group of beamGroups) {
      const members = elements.filter((e) => e.voice === voice && group.includes(e.eventIndex));
      if (members.length < 2) continue;
      const direction = members[0].stem?.direction ?? 'up';
      const beamY = direction === 'up'
        ? Math.min(...members.map((m) => m.stem?.y2 ?? topY)) - 2
        : Math.max(...members.map((m) => m.stem?.y2 ?? topY)) + 2;
      for (const member of members) if (member.stem) member.stem.y2 = beamY;
      elements.push({
        kind: 'beam', voice, x1: members[0].stem.x, x2: members[members.length - 1].stem.x, y: beamY,
        thickness: 4, members: group,
      });
    }
  }
  return { measure, x, width, topY, elements, barlineX: x + width };
}
function dotPositions(event, noteheads, opts) {
  const value = fractionValue(event.duration);
  const isDotted = [0.75, 0.375, 0.1875, 1.5, 0.09375].some((v) => Math.abs(v - value) < 1e-9);
  if (!isDotted || !noteheads.length) return [];
  return noteheads.map((head) => ({
    x: head.x + opts.noteheadWidth,
    y: Math.round(head.y / opts.staffLineGap) * opts.staffLineGap === head.y ? head.y - opts.staffLineGap / 2 : head.y,
  }));
}
export function layoutScore(score, options = {}) {
  const opts = { ...DEFAULT_LAYOUT, ...options };
  const staffCount = score.staves.length;
  const firstStaff = score.staves[0];
  const measureCount = score.measureCount();
  const referenceMeasures = firstStaff?.measures ?? [];
  const systemsRaw = breakIntoSystems(referenceMeasures, opts);
  const systems = [];
  let systemY = opts.topMargin;
  systemsRaw.forEach((systemMeasures, systemIndex) => {
    const available = opts.staffWidth - opts.leftMargin - opts.rightMargin - opts.clefWidth;
    const naturalWidth = systemMeasures.reduce((sum, m) => sum + m.width, 0);
    const stretch = systemIndex === systemsRaw.length - 1 && naturalWidth < available * 0.6 ? 1 : available / Math.max(naturalWidth, 1);
    const staves = score.staves.map((staff, staffIndex) => {
      const topY = systemY + staffIndex * (staffHeight(opts) + 46);
      const elements = [];
      let x = opts.leftMargin + opts.clefWidth;
      const keyWidth = Object.keys(staff.keySignature ?? {}).length * opts.keySignatureWidthPerAccidental;
      if (systemIndex === 0) x += keyWidth + opts.timeSignatureWidth;
      const laidMeasures = systemMeasures.map(({ measureIndex, width }) => {
        const measure = staff.measures[measureIndex];
        const laidWidth = width * stretch;
        const laid = measure ? layoutMeasure(measure, staff, x, topY, laidWidth, opts) : { measure: null, x, width: laidWidth, elements: [], barlineX: x + laidWidth };
        elements.push(...laid.elements);
        x += laidWidth;
        return laid;
      });
      return {
        staff, staffIndex, topY, clef: staff.clef,
        lineYs: staffLineYs(topY, opts), x1: opts.leftMargin, x2: opts.staffWidth - opts.rightMargin,
        measures: laidMeasures, elements,
        clefX: opts.leftMargin + 6,
      };
    });
    const systemHeight = staffCount * (staffHeight(opts) + 46);
    systems.push({ index: systemIndex, y: systemY, height: systemHeight, staves, measureIndices: systemMeasures.map((m) => m.measureIndex) });
    systemY += systemHeight + opts.systemGap;
  });
  return {
    title: score.title, composer: score.composer, width: opts.staffWidth,
    height: systemY, systems, measureCount, options: opts,
  };
}
export function layoutToSVG(layout, options = {}) {
  const opts = layout.options;
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${Math.ceil(layout.height)}" viewBox="0 0 ${layout.width} ${Math.ceil(layout.height)}">`);
  parts.push(`<rect width="100%" height="100%" fill="${options.background ?? 'white'}"/>`);
  parts.push(`<text x="${layout.width / 2}" y="30" text-anchor="middle" font-family="serif" font-size="22">${escapeText(layout.title)}</text>`);
  if (layout.composer) parts.push(`<text x="${layout.width - opts.rightMargin}" y="50" text-anchor="end" font-family="serif" font-size="13">${escapeText(layout.composer)}</text>`);
  for (const system of layout.systems) {
    for (const staffLayout of system.staves) {
      for (const y of staffLayout.lineYs) parts.push(`<line x1="${staffLayout.x1}" y1="${y}" x2="${staffLayout.x2}" y2="${y}" stroke="black" stroke-width="1"/>`);
      parts.push(`<text x="${staffLayout.clefX}" y="${staffLayout.topY + staffHeight(opts) - 4}" font-size="34">${clefGlyph(staffLayout.clef)}</text>`);
      for (const laid of staffLayout.measures) {
        parts.push(`<line x1="${laid.barlineX}" y1="${staffLayout.topY}" x2="${laid.barlineX}" y2="${staffLayout.topY + staffHeight(opts)}" stroke="black"/>`);
        if (laid.measure) parts.push(`<text x="${laid.x + 3}" y="${staffLayout.topY - 6}" font-size="9" fill="#666">${laid.measure.number}</text>`);
      }
      for (const element of staffLayout.elements) {
        if (element.kind === 'rest') {
          parts.push(`<text x="${element.x - 5}" y="${element.y + 5}" font-size="20">𝄾</text>`);
        } else if (element.kind === 'beam') {
          parts.push(`<rect x="${Math.min(element.x1, element.x2)}" y="${element.y}" width="${Math.abs(element.x2 - element.x1) + 1}" height="${element.thickness}" fill="black"/>`);
        } else if (element.noteheads) {
          for (const acc of element.accidentals) parts.push(`<text x="${acc.x - 5}" y="${acc.y + 5}" font-size="16">${acc.glyph}</text>`);
          for (const head of element.noteheads) {
            for (const ly of head.ledgerLines) parts.push(`<line x1="${head.x - 9}" y1="${ly}" x2="${head.x + 9}" y2="${ly}" stroke="black"/>`);
            const filled = fractionValue(element.event.duration) < 0.5;
            parts.push(`<ellipse cx="${head.x}" cy="${head.y}" rx="6" ry="4.2" fill="${filled ? 'black' : 'white'}" stroke="black" transform="rotate(-18 ${head.x} ${head.y})"/>`);
          }
          if (element.stem) parts.push(`<line x1="${element.stem.x}" y1="${element.stem.y1}" x2="${element.stem.x}" y2="${element.stem.y2}" stroke="black"/>`);
          for (const dot of element.dots) parts.push(`<circle cx="${dot.x}" cy="${dot.y}" r="1.8" fill="black"/>`);
          if (element.lyric) parts.push(`<text x="${element.x}" y="${staffLayout.topY + staffHeight(opts) + 30}" text-anchor="middle" font-size="12">${escapeText(element.lyric)}</text>`);
        }
      }
    }
  }
  parts.push('</svg>');
  return parts.join('\n');
}
function escapeText(text) { return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
export function clefGlyph(clef) { return { treble: '𝄞', bass: '𝄢', alto: '𝄡', tenor: '𝄡', percussion: '𝄥' }[clef] ?? '𝄞'; }
export function renderScoreSVG(score, options = {}) { return layoutToSVG(layoutScore(score, options), options); }
export function estimatePages(score, options = {}) {
  const layout = layoutScore(score, options);
  const pageHeight = options.pageHeight ?? 1050;
  return Math.max(1, Math.ceil(layout.height / pageHeight));
}
export function collisionReport(layout) {
  const collisions = [];
  for (const system of layout.systems) for (const staffLayout of system.staves) {
    const heads = staffLayout.elements.flatMap((e) => e.noteheads ?? []);
    for (let i = 0; i < heads.length; i++) for (let j = i + 1; j < heads.length; j++) {
      if (Math.abs(heads[i].x - heads[j].x) < 8 && Math.abs(heads[i].y - heads[j].y) < 6 && heads[i] !== heads[j]) {
        collisions.push({ a: heads[i].pitch.name, b: heads[j].pitch.name, x: heads[i].x, y: heads[i].y });
      }
    }
  }
  return collisions;
}
