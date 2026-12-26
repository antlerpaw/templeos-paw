import { PatchGraph } from "./graph.mjs";
import {
  Clock,
  ClockDivider,
  Lfo,
  Noise,
  Quantizer,
  RingModulator,
  SampleHold,
  SubOscillator,
  TrackHold,
  Vco,
} from "./oscillators.mjs";
import {
  Attenuverter,
  BiquadFilter,
  Comparator,
  Crossfader,
  GateDelay,
  LadderFilter,
  Logic,
  MasterOutput,
  Mixer,
  Multiple,
  Offset,
  Panner,
  SlewLimiter,
  StateVariableFilter,
  Vca,
  Wavefolder,
} from "./filters.mjs";
import {
  AdEnvelope,
  AdsrEnvelope,
  ArEnvelope,
  DadsrEnvelope,
  EnvelopeFollower,
  PulseGenerator,
  SegmentEnvelope,
} from "./envelopes.mjs";
import { Arpeggiator, ChordGenerator, EuclideanSequencer, StepSequencer } from "./sequencer.mjs";
import {
  BitCrusher,
  Chorus,
  Compressor,
  Delay,
  Distortion,
  Eq3,
  Flanger,
  Phaser,
  Reverb,
  Tremolo,
  Waveshaper,
} from "./effects.mjs";
import { MidiRouter, MonoSynthVoice, PolySynth } from "./midi.mjs";
export const MODULE_CLASSES = Object.freeze({
  vco: Vco,
  lfo: Lfo,
  noise: Noise,
  sampleHold: SampleHold,
  trackHold: TrackHold,
  quantizer: Quantizer,
  clock: Clock,
  clockDivider: ClockDivider,
  subOscillator: SubOscillator,
  ringModulator: RingModulator,
  ladderFilter: LadderFilter,
  stateVariableFilter: StateVariableFilter,
  biquadFilter: BiquadFilter,
  vca: Vca,
  mixer: Mixer,
  masterOutput: MasterOutput,
  attenuverter: Attenuverter,
  offset: Offset,
  slewLimiter: SlewLimiter,
  comparator: Comparator,
  logic: Logic,
  multiple: Multiple,
  crossfader: Crossfader,
  panner: Panner,
  wavefolder: Wavefolder,
  gateDelay: GateDelay,
  adsr: AdsrEnvelope,
  ad: AdEnvelope,
  dadsr: DadsrEnvelope,
  arEnvelope: ArEnvelope,
  envelopeFollower: EnvelopeFollower,
  pulseGenerator: PulseGenerator,
  segmentEnvelope: SegmentEnvelope,
  stepSequencer: StepSequencer,
  arpeggiator: Arpeggiator,
  euclideanSequencer: EuclideanSequencer,
  chordGenerator: ChordGenerator,
  delay: Delay,
  reverb: Reverb,
  chorus: Chorus,
  flanger: Flanger,
  phaser: Phaser,
  waveshaper: Waveshaper,
  distortion: Distortion,
  bitCrusher: BitCrusher,
  compressor: Compressor,
  eq3: Eq3,
  tremolo: Tremolo,
  midiRouter: MidiRouter,
  polySynth: PolySynth,
  monoSynthVoice: MonoSynthVoice,
});
export function moduleTypes() {
  return Object.keys(MODULE_CLASSES);
}
export function createModule(type, id, params = {}) {
  const Klass = MODULE_CLASSES[type];
  if (!Klass) throw new RangeError(`unknown module type: ${type}`);
  return new Klass(id ?? type, params);
}
export function deserializePatch(data) {
  return PatchGraph.deserialize(data, createModule);
}
export function serializePatch(graph) {
  return graph.serialize();
}
export function patchToJson(graph) {
  return JSON.stringify(graph.serialize());
}
export function patchFromJson(json) {
  return deserializePatch(JSON.parse(json));
}
export function describeModuleTypes() {
  return moduleTypes().map((type) => {
    const instance = createModule(type, `probe-${type}`);
    return instance.describe();
  });
}
export class PatchBuilder {
  constructor(name = "patch", sampleRate = 44100) {
    this.graph = new PatchGraph(name, sampleRate);
  }
  add(type, id, params = {}) {
    const module = createModule(type, id, params);
    this.graph.addModule(module);
    return module;
  }
  connect(fromId, fromPort, toId, toPort, gain = 1) {
    this.graph.connect(fromId, fromPort, toId, toPort, gain);
    return this;
  }
  chain(pairs) {
    for (const [fromId, fromPort, toId, toPort, gain] of pairs) {
      this.connect(fromId, fromPort, toId, toPort, gain ?? 1);
    }
    return this;
  }
  output(id, port = "out") {
    this.graph.setOutput(id, port);
    return this;
  }
  stereoOutput(id, left = "outL", right = "outR") {
    this.graph.setStereoOutput(id, left, right);
    return this;
  }
  build() {
    const validation = this.graph.validate();
    if (!validation.ok) throw new Error(`invalid patch: ${validation.problems.join(", ")}`);
    return this.graph;
  }
}
export function buildPatch(name, sampleRate, configure) {
  const builder = new PatchBuilder(name, sampleRate);
  configure(builder);
  return builder.build();
}
