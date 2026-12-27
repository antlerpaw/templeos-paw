export const ORGAN_PRESETS = [
  {
    id: "cathedral-full",
    name: "Cathedral Full",
    description: "full organ tutti",
    stops: {
      great: [
        "principal-16",
        "principal-8",
        "principal-4",
        "principal-2",
        "mixture-iv",
        "trumpet-8",
      ],
      swell: [
        "principal-8",
        "principal-4",
        "mixture-iii",
        "oboe-8",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "principal-16",
        "subbass-16",
        "trombone-16",
      ],
    },
    couplers: [
      "swell-to-great",
      "great-to-pedal",
      "swell-to-pedal",
    ],
    swell: 1.0,
    tremulant: {
      enabled: false,
      rateHz: 5.5,
      depth: 0.3,
    },
    drawbars: null,
    percussion: null,
    hall: "cathedral",
    reverbWet: 0.38,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "baroque-plenum",
    name: "Baroque Plenum",
    description: "Bach plenum",
    stops: {
      great: [
        "principal-8",
        "principal-4",
        "principal-2",
        "mixture-iv",
      ],
      swell: [
        "principal-8",
        "principal-4",
        "mixture-iii",
      ],
      choir: [
        "principal-8",
        "principal-4",
        "cromorne-8",
      ],
      pedal: [
        "principal-16",
        "principal-8",
        "trumpet-8",
      ],
    },
    couplers: [
      "swell-to-great",
      "great-to-pedal",
    ],
    swell: 0.9,
    tremulant: {
      enabled: false,
      rateHz: 5.0,
      depth: 0.2,
    },
    drawbars: null,
    percussion: null,
    hall: "chapel",
    reverbWet: 0.25,
    temperament: "werckmeister3",
    masterGain: 0.85,
  },
  {
    id: "flute-choir",
    name: "Flute Choir",
    description: "soft flutes",
    stops: {
      great: [
        "flute-8",
        "flute-4",
      ],
      swell: [
        "gedackt-8",
        "rohrflote-4",
        "flute-2",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "subbass-16",
        "flute-8",
      ],
    },
    couplers: [
    ],
    swell: 0.65,
    tremulant: {
      enabled: true,
      rateHz: 4.8,
      depth: 0.35,
    },
    drawbars: null,
    percussion: null,
    hall: "concertHall",
    reverbWet: 0.3,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "strings-celeste",
    name: "Strings and Celeste",
    description: "warm strings",
    stops: {
      great: [
        "gamba-8",
      ],
      swell: [
        "string-8",
        "celeste-8",
        "aeoline-8",
        "gedackt-8",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "subbass-16",
        "violone-16",
      ],
    },
    couplers: [
      "swell-to-great",
    ],
    swell: 0.8,
    tremulant: {
      enabled: true,
      rateHz: 5.2,
      depth: 0.4,
    },
    drawbars: null,
    percussion: null,
    hall: "concertHall",
    reverbWet: 0.34,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "french-symphonic",
    name: "French Symphonic",
    description: "romantic reeds",
    stops: {
      great: [
        "diapason-16",
        "diapason-8",
        "principal-4",
        "trumpet-8",
        "harmonic-flute-8",
      ],
      swell: [
        "principal-8",
        "string-8",
        "celeste-8",
        "trumpet-8",
        "oboe-8",
        "vox-humana-8",
      ],
      choir: [
        "clarinet-8",
        "cromorne-8",
        "flute-8",
      ],
      pedal: [
        "principal-32",
        "subbass-16",
        "trombone-16",
      ],
    },
    couplers: [
      "swell-to-great",
      "swell-to-pedal",
      "great-to-pedal",
    ],
    swell: 1.0,
    tremulant: {
      enabled: true,
      rateHz: 5.8,
      depth: 0.3,
    },
    drawbars: null,
    percussion: null,
    hall: "cathedral",
    reverbWet: 0.4,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "cornet-solo",
    name: "Cornet Solo",
    description: "solo cornet",
    stops: {
      great: [
        "flute-8",
      ],
      swell: [
        "gedackt-8",
      ],
      choir: [
        "cornet-v",
        "flute-8",
      ],
      pedal: [
        "subbass-16",
      ],
    },
    couplers: [
    ],
    swell: 0.7,
    tremulant: {
      enabled: true,
      rateHz: 5.0,
      depth: 0.25,
    },
    drawbars: null,
    percussion: null,
    hall: "chapel",
    reverbWet: 0.22,
    temperament: "meantone-quarter",
    masterGain: 0.85,
  },
  {
    id: "reed-chorus",
    name: "Reed Chorus",
    description: "all reeds",
    stops: {
      great: [
        "trumpet-16",
        "trumpet-8",
        "trumpet-4",
      ],
      swell: [
        "bassoon-16",
        "oboe-8",
        "english-horn-8",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "trombone-32",
        "trombone-16",
        "trumpet-8",
      ],
    },
    couplers: [
      "swell-to-great",
      "great-to-pedal",
    ],
    swell: 1.0,
    tremulant: {
      enabled: false,
      rateHz: 5.5,
      depth: 0.2,
    },
    drawbars: null,
    percussion: null,
    hall: "cathedral",
    reverbWet: 0.36,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "hammond-jazz",
    name: "Hammond Jazz",
    description: "drawbar jazz",
    stops: {
      great: [
        "flute-8",
      ],
      swell: [
        "gedackt-8",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "subbass-16",
      ],
    },
    couplers: [
    ],
    swell: 0.85,
    tremulant: {
      enabled: true,
      rateHz: 6.5,
      depth: 0.45,
    },
    drawbars: [
      8,
      8,
      8,
      0,
      0,
      0,
      0,
      0,
      0,
    ],
    percussion: {
      harmonic: "second",
      decay: "fast",
      volume: "soft",
    },
    hall: "chamber",
    reverbWet: 0.15,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "hammond-gospel",
    name: "Hammond Gospel",
    description: "drawbar gospel",
    stops: {
      great: [
        "flute-8",
      ],
      swell: [
        "gedackt-8",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "subbass-16",
      ],
    },
    couplers: [
    ],
    swell: 0.9,
    tremulant: {
      enabled: true,
      rateHz: 6.0,
      depth: 0.5,
    },
    drawbars: [
      8,
      8,
      8,
      8,
      0,
      0,
      0,
      0,
      0,
    ],
    percussion: {
      harmonic: "second",
      decay: "fast",
      volume: "soft",
    },
    hall: "concertHall",
    reverbWet: 0.22,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "hammond-rock",
    name: "Hammond Rock",
    description: "drawbar rock",
    stops: {
      great: [
        "principal-8",
      ],
      swell: [
        "principal-8",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "principal-16",
      ],
    },
    couplers: [
    ],
    swell: 1.0,
    tremulant: {
      enabled: false,
      rateHz: 6.8,
      depth: 0.3,
    },
    drawbars: [
      8,
      8,
      8,
      8,
      8,
      8,
      8,
      8,
      8,
    ],
    percussion: {
      harmonic: "second",
      decay: "fast",
      volume: "soft",
    },
    hall: "chamber",
    reverbWet: 0.12,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "quiet-prayer",
    name: "Quiet Prayer",
    description: "very soft",
    stops: {
      great: [
        "flute-8",
      ],
      swell: [
        "aeoline-8",
        "gedackt-8",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "flute-32",
      ],
    },
    couplers: [
    ],
    swell: 0.35,
    tremulant: {
      enabled: true,
      rateHz: 4.5,
      depth: 0.3,
    },
    drawbars: null,
    percussion: null,
    hall: "chapel",
    reverbWet: 0.28,
    temperament: "vallotti",
    masterGain: 0.85,
  },
  {
    id: "mutation-colors",
    name: "Mutation Colors",
    description: "nazard tierce",
    stops: {
      great: [
        "flute-8",
        "nazard-2-23",
        "tierce-1-35",
        "principal-2",
      ],
      swell: [
        "gedackt-8",
        "nazard-2-23",
        "larigot-1-13",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "subbass-16",
        "quinte-5-13",
      ],
    },
    couplers: [
    ],
    swell: 0.75,
    tremulant: {
      enabled: false,
      rateHz: 5.0,
      depth: 0.2,
    },
    drawbars: null,
    percussion: null,
    hall: "chapel",
    reverbWet: 0.24,
    temperament: "meantone-quarter",
    masterGain: 0.85,
  },
  {
    id: "pedal-thunder",
    name: "Pedal Thunder",
    description: "deep pedal",
    stops: {
      great: [
        "principal-16",
        "principal-8",
      ],
      swell: [
        "principal-8",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "principal-32",
        "flute-32",
        "trombone-32",
        "subbass-16",
        "principal-16",
      ],
    },
    couplers: [
      "great-to-pedal",
    ],
    swell: 0.9,
    tremulant: {
      enabled: false,
      rateHz: 5.5,
      depth: 0.15,
    },
    drawbars: null,
    percussion: null,
    hall: "crypt",
    reverbWet: 0.42,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "celestial-choir",
    name: "Celestial Choir",
    description: "choir division",
    stops: {
      great: [
        "harmonic-flute-8",
      ],
      swell: [
        "string-8",
        "celeste-8",
      ],
      choir: [
        "clarinet-8",
        "flute-8",
        "flute-4",
        "nazard-2-23",
      ],
      pedal: [
        "subbass-16",
      ],
    },
    couplers: [
    ],
    swell: 0.7,
    tremulant: {
      enabled: true,
      rateHz: 5.4,
      depth: 0.45,
    },
    drawbars: null,
    percussion: null,
    hall: "cathedral",
    reverbWet: 0.44,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "bright-mixture",
    name: "Bright Mixture",
    description: "sparkling",
    stops: {
      great: [
        "principal-8",
        "principal-4",
        "principal-2",
        "principal-1",
        "scharf-iii",
        "cymbal-iii",
      ],
      swell: [
        "principal-8",
        "principal-4",
        "cymbal-iii",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "principal-16",
        "principal-8",
      ],
    },
    couplers: [
      "swell-to-great",
    ],
    swell: 1.0,
    tremulant: {
      enabled: false,
      rateHz: 5.5,
      depth: 0.15,
    },
    drawbars: null,
    percussion: null,
    hall: "concertHall",
    reverbWet: 0.3,
    temperament: "kirnberger3",
    masterGain: 0.85,
  },
  {
    id: "sata-andagi-cloud",
    name: "Sata Andagi Cloud",
    description: "cute cloud clock",
    stops: {
      great: [
        "flute-8",
        "flute-4",
        "flute-2",
      ],
      swell: [
        "gedackt-8",
        "string-8",
        "celeste-8",
        "flute-2",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "subbass-16",
        "flute-8",
      ],
    },
    couplers: [
      "swell-to-great",
    ],
    swell: 0.82,
    tremulant: {
      enabled: true,
      rateHz: 5.1,
      depth: 0.38,
    },
    drawbars: null,
    percussion: null,
    hall: "concertHall",
    reverbWet: 0.36,
    temperament: "vallotti",
    masterGain: 0.85,
  },
  {
    id: "vox-humana-night",
    name: "Vox Humana Night",
    description: "night reed",
    stops: {
      great: [
        "flute-8",
      ],
      swell: [
        "vox-humana-8",
        "gedackt-8",
        "string-8",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "subbass-16",
      ],
    },
    couplers: [
    ],
    swell: 0.55,
    tremulant: {
      enabled: true,
      rateHz: 6.2,
      depth: 0.55,
    },
    drawbars: null,
    percussion: null,
    hall: "chapel",
    reverbWet: 0.32,
    temperament: "equal",
    masterGain: 0.85,
  },
  {
    id: "festival-fanfare",
    name: "Festival Fanfare",
    description: "fanfare",
    stops: {
      great: [
        "festival-trumpet-8",
        "trumpet-8",
        "principal-8",
        "principal-4",
      ],
      swell: [
        "trumpet-8",
        "principal-8",
      ],
      choir: [
        "flute-8",
      ],
      pedal: [
        "trombone-16",
        "principal-16",
      ],
    },
    couplers: [
      "swell-to-great",
      "great-to-pedal",
    ],
    swell: 1.0,
    tremulant: {
      enabled: false,
      rateHz: 5.5,
      depth: 0.1,
    },
    drawbars: null,
    percussion: null,
    hall: "cathedral",
    reverbWet: 0.34,
    temperament: "equal",
    masterGain: 0.85,
  },
];

const PRESET_INDEX = new Map();
for (const preset of ORGAN_PRESETS) {
  PRESET_INDEX.set(preset.id, preset);
}
export function getPreset(id) {
  const preset = PRESET_INDEX.get(id);
  if (!preset) {
    throw new Error("unknown organ preset: " + id);
  }
  return preset;
}
export function listPresets() {
  return ORGAN_PRESETS.map((preset) => {
    return {
      id: preset.id,
      name: preset.name,
      description: preset.description,
      hall: preset.hall,
      temperament: preset.temperament,
    };
  });
}
export function presetStopCount(preset) {
  const resolved = typeof preset === "string" ? getPreset(preset) : preset;
  let total = 0;
  for (const division of Object.keys(resolved.stops)) {
    total += resolved.stops[division].length;
  }
  return total;
}
export function findPresetsByHall(hall) {
  return ORGAN_PRESETS.filter((preset) => preset.hall === hall);
}
export function findPresetsByTemperament(temperament) {
  return ORGAN_PRESETS.filter((preset) => preset.temperament === temperament);
}

