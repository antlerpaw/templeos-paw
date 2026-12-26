import { SampleZone } from "./zones.mjs";
import { parseNoteName } from "./util.mjs";
export const SFZ_OPCODES = {
  sample: "string", lokey: "note", hikey: "note", pitch_keycenter: "note", key: "note",
  lovel: "int", hivel: "int", transpose: "int", tune: "int", volume: "float", pan: "float",
  offset: "int", end: "int", loop_mode: "string", loop_start: "int", loop_end: "int",
  loop_crossfade: "float", ampeg_attack: "float", ampeg_hold: "float", ampeg_decay: "float",
  ampeg_sustain: "float", ampeg_release: "float", fil_type: "string", cutoff: "float",
  resonance: "float", trigger: "string", group: "int", off_by: "int", seq_length: "int",
  seq_position: "int", lorand: "float", hirand: "float", amp_veltrack: "float",
  pitch_veltrack: "int", fil_veltrack: "int", delay: "float", width: "float",
  position: "float", bend_up: "int", bend_down: "int", xfin_lokey: "note", xfin_hikey: "note",
  xfout_lokey: "note", xfout_hikey: "note", xfin_lovel: "int", xfin_hivel: "int",
  xfout_lovel: "int", xfout_hivel: "int", default_path: "string", octave_offset: "int",
  note_offset: "int", polyphony: "int", note_polyphony: "int", one_shot: "int",
};
function parseNoteValue(value) {
  const trimmed = String(value).trim();
  if (/^-?\d+$/.test(trimmed)) return parseInt(trimmed, 10);
  return parseNoteName(trimmed);
}
function coerceOpcode(name, rawValue) {
  const type = SFZ_OPCODES[name] ?? "string";
  const value = String(rawValue).trim();
  if (type === "note") return parseNoteValue(value);
  if (type === "int") return parseInt(value, 10);
  if (type === "float") return parseFloat(value);
  return value;
}
export function parseSfz(text) {
  const withoutComments = String(text)
    .split("\n")
    .map((line) => {
      const idx = line.indexOf("//");
      return idx >= 0 ? line.slice(0, idx) : line;
    })
    .join("\n");
  const headerRegex = /<(global|master|group|region|control|curve|effect)>/gi;
  const sections = [];
  let match;
  const headers = [];
  while ((match = headerRegex.exec(withoutComments)) !== null) {
    headers.push({ name: match[1].toLowerCase(), start: match.index, contentStart: match.index + match[0].length });
  }
  for (let i = 0; i < headers.length; i++) {
    const end = i + 1 < headers.length ? headers[i + 1].start : withoutComments.length;
    const body = withoutComments.slice(headers[i].contentStart, end);
    sections.push({ header: headers[i].name, opcodes: parseOpcodes(body) });
  }
  const control = {};
  const global = {};
  let master = {};
  let group = {};
  const regions = [];
  for (const section of sections) {
    if (section.header === "control") Object.assign(control, section.opcodes);
    else if (section.header === "global") Object.assign(global, section.opcodes);
    else if (section.header === "master") {
      master = { ...section.opcodes };
      group = {};
    } else if (section.header === "group") group = { ...section.opcodes };
    else if (section.header === "region") {
      regions.push({ ...global, ...master, ...group, ...section.opcodes });
    }
  }
  return { control, global, regions, sections: sections.map((s) => s.header) };
}
export function parseOpcodes(body) {
  const opcodes = {};
  const regex = /([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([^=\s]+(?:\s+(?![a-zA-Z_][a-zA-Z0-9_]*\s*=)[^=\s]+)*)/g;
  let match;
  while ((match = regex.exec(body)) !== null) {
    const name = match[1].toLowerCase();
    let value = match[2].trim();
    if (name !== "sample" && name !== "default_path") value = value.split(/\s+/)[0];
    try {
      opcodes[name] = coerceOpcode(name, value);
    } catch {
      opcodes[name] = value;
    }
  }
  return opcodes;
}
export function sfzRegionToZone(region, sampleResolver = null) {
  const samplePath = region.sample ?? "";
  let channels = [new Float32Array(0)];
  let sampleRate = 48000;
  if (sampleResolver) {
    const resolved = sampleResolver(samplePath, region);
    if (resolved) {
      channels = resolved.channels ?? [resolved.data ?? new Float32Array(0)];
      sampleRate = resolved.sampleRate ?? sampleRate;
    }
  }
  const keyCenter = region.pitch_keycenter ?? region.key ?? 60;
  const loopModeMap = {
    no_loop: "off", one_shot: "off", loop_continuous: "forward",
    loop_sustain: "release", loop_release: "release",
  };
  const zone = new SampleZone({
    name: samplePath.split(/[\\/]/).pop() || "sfz-region",
    sampleName: samplePath,
    channels,
    sampleRate,
    rootNote: keyCenter - (region.transpose ?? 0),
    keyLow: region.lokey ?? region.key ?? 0,
    keyHigh: region.hikey ?? region.key ?? 127,
    velLow: region.lovel ?? 1,
    velHigh: region.hivel ?? 127,
    tuneCents: region.tune ?? 0,
    gainDb: region.volume ?? 0,
    pan: (region.pan ?? 0) / 100,
    startOffset: region.offset ?? 0,
    endOffset: region.end !== undefined && region.end >= 0 ? region.end : null,
    loopMode: loopModeMap[region.loop_mode] ?? "off",
    loopStart: region.loop_start ?? 0,
    loopEnd: region.loop_end ?? null,
    loopCrossfade: Math.round((region.loop_crossfade ?? 0) * sampleRate),
    trigger: region.trigger === "release" ? "release" : "attack",
    group: region.group ?? 0,
    offGroup: region.off_by ?? null,
    oneShot: region.loop_mode === "one_shot" || region.one_shot === 1,
    amplitudeVelocityTrack: (region.amp_veltrack ?? 100) / 100,
    roundRobinGroup: region.seq_length ? `sfz-seq-${region.group ?? 0}-${region.lokey ?? 0}` : null,
    roundRobinIndex: (region.seq_position ?? 1) - 1,
  });
  if (region.xfin_hikey !== undefined && region.xfin_lokey !== undefined) {
    zone.keyCrossfade = Math.max(0, region.xfin_hikey - region.xfin_lokey);
  }
  if (region.xfin_hivel !== undefined && region.xfin_lovel !== undefined) {
    zone.velCrossfade = Math.max(0, region.xfin_hivel - region.xfin_lovel);
  }
  zone.sfz = { ...region };
  zone.envelope = {
    attack: region.ampeg_attack ?? 0.001,
    hold: region.ampeg_hold ?? 0,
    decay: region.ampeg_decay ?? 0.2,
    sustain: (region.ampeg_sustain ?? 100) / 100,
    release: region.ampeg_release ?? 0.2,
  };
  zone.filter = {
    type: mapSfzFilterType(region.fil_type),
    cutoff: region.cutoff ?? 16000,
    resonance: (region.resonance ?? 0) / 40,
  };
  return zone;
}
export function mapSfzFilterType(filType) {
  const map = {
    lpf_1p: "lowpass", lpf_2p: "lowpass", lpf_4p: "ladder24",
    hpf_1p: "highpass", hpf_2p: "highpass", bpf_2p: "bandpass",
    brf_2p: "notch", pkf_2p: "peaking",
  };
  return map[filType] ?? "lowpass";
}
export function sfzToZones(text, sampleResolver = null) {
  const parsed = parseSfz(text);
  const defaultPath = parsed.control.default_path ?? "";
  return parsed.regions.map((region) => {
    const withPath = { ...region };
    if (defaultPath && withPath.sample && !withPath.sample.startsWith(defaultPath)) {
      withPath.sample = defaultPath + withPath.sample;
    }
    return sfzRegionToZone(withPath, sampleResolver);
  });
}
export function zoneToSfzRegion(zone) {
  const loopModeReverse = { off: "no_loop", forward: "loop_continuous", pingpong: "loop_continuous", release: "loop_sustain", reverse: "loop_continuous" };
  const lines = [];
  lines.push("<region>");
  lines.push(`sample=${zone.sampleName}`);
  lines.push(`lokey=${zone.keyLow} hikey=${zone.keyHigh} pitch_keycenter=${zone.rootNote}`);
  lines.push(`lovel=${zone.velLow} hivel=${zone.velHigh}`);
  if (zone.tuneCents) lines.push(`tune=${Math.round(zone.tuneCents)}`);
  if (zone.gainDb) lines.push(`volume=${zone.gainDb.toFixed(2)}`);
  if (zone.pan) lines.push(`pan=${Math.round(zone.pan * 100)}`);
  if (zone.startOffset) lines.push(`offset=${zone.startOffset}`);
  if (zone.endOffset !== null) lines.push(`end=${zone.endOffset}`);
  lines.push(`loop_mode=${zone.oneShot ? "one_shot" : loopModeReverse[zone.loopMode]}`);
  if (zone.loopMode !== "off") {
    lines.push(`loop_start=${zone.loopStart} loop_end=${zone.effectiveLoopEnd()}`);
    if (zone.loopCrossfade) lines.push(`loop_crossfade=${(zone.loopCrossfade / zone.sampleRate).toFixed(4)}`);
  }
  if (zone.trigger === "release") lines.push("trigger=release");
  if (zone.group) lines.push(`group=${zone.group}`);
  if (zone.offGroup !== null && zone.offGroup !== undefined) lines.push(`off_by=${zone.offGroup}`);
  if (zone.roundRobinGroup) lines.push(`seq_length=2 seq_position=${zone.roundRobinIndex + 1}`);
  if (zone.envelope) {
    const e = zone.envelope;
    lines.push(`ampeg_attack=${e.attack} ampeg_decay=${e.decay} ampeg_sustain=${Math.round(e.sustain * 100)} ampeg_release=${e.release}`);
  }
  if (zone.filter) {
    lines.push(`cutoff=${Math.round(zone.filter.cutoff)} resonance=${(zone.filter.resonance * 40).toFixed(1)}`);
  }
  return lines.join("\n");
}
export function zonesToSfz(zones, opts = {}) {
  const parts = [];
  parts.push("// TempleOS-paw DAW3 sampler export");
  if (opts.defaultPath) parts.push(`<control>\ndefault_path=${opts.defaultPath}`);
  parts.push("<global>");
  parts.push(`ampeg_attack=${opts.attack ?? 0.002} ampeg_release=${opts.release ?? 0.25}`);
  if (opts.polyphony) parts.push(`polyphony=${opts.polyphony}`);
  for (const zone of zones) parts.push(zoneToSfzRegion(zone));
  return parts.join("\n\n") + "\n";
}
export function validateSfz(text) {
  const parsed = parseSfz(text);
  const errors = [];
  const warnings = [];
  if (!parsed.regions.length) errors.push("no regions found");
  parsed.regions.forEach((region, i) => {
    if (!region.sample) errors.push(`region ${i}: missing sample`);
    if (region.lokey !== undefined && region.hikey !== undefined && region.lokey > region.hikey) {
      errors.push(`region ${i}: lokey > hikey`);
    }
    if (region.lovel !== undefined && region.hivel !== undefined && region.lovel > region.hivel) {
      errors.push(`region ${i}: lovel > hivel`);
    }
    if (region.loop_mode && !["no_loop", "one_shot", "loop_continuous", "loop_sustain"].includes(region.loop_mode)) {
      warnings.push(`region ${i}: unknown loop_mode ${region.loop_mode}`);
    }
    for (const key of Object.keys(region)) {
      if (!(key in SFZ_OPCODES)) warnings.push(`region ${i}: unknown opcode ${key}`);
    }
  });
  return { valid: errors.length === 0, errors, warnings, regionCount: parsed.regions.length };
}
export function buildSfzInstrument(name, zoneSpecs) {
  const lines = [`// ${name}`, "<global>", "ampeg_attack=0.002 ampeg_release=0.3"];
  for (const spec of zoneSpecs) {
    lines.push("<region>");
    lines.push(`sample=${spec.sample}`);
    lines.push(`lokey=${spec.keyLow ?? 0} hikey=${spec.keyHigh ?? 127} pitch_keycenter=${spec.rootNote ?? 60}`);
    lines.push(`lovel=${spec.velLow ?? 1} hivel=${spec.velHigh ?? 127}`);
    if (spec.loopMode === "forward") lines.push(`loop_mode=loop_continuous loop_start=${spec.loopStart ?? 0} loop_end=${spec.loopEnd ?? 0}`);
    if (spec.volumeDb) lines.push(`volume=${spec.volumeDb}`);
  }
  return lines.join("\n") + "\n";
}
