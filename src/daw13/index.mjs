export * from "./dsp.mjs";
export * from "./fft.mjs";
export * from "./lip.mjs";
export * from "./instruments.mjs";
export * from "./valves.mjs";
export * from "./mutes.mjs";
export * from "./voice.mjs";
export * from "./section.mjs";
export * from "./score.mjs";
export * from "./midi.mjs";
export * from "./mixer.mjs";
export * from "./hall.mjs";
export * from "./wav.mjs";
export * from "./analysis.mjs";
export * from "./presets.mjs";
import {compileScore,renderScore,validateScore} from "./score.mjs";
import {encodeSMF} from "./midi.mjs";
import {encodeWav} from "./wav.mjs";
import {hallPresetIR,stereoHallReverb} from "./hall.mjs";
import {Mixer} from "./mixer.mjs";
export const DAW13_VERSION="2.0.0";
export const DAW13_NAME="daw13 brass2 physical orchestra";
export function renderBrassProduction(score,{sampleRate=44100,hall="concertHall",wet=0.28,bpm=120}={}){const compiled=compileScore(score);const validation=validateScore(compiled);const rendered=renderScore(compiled,{sampleRate});const ir=hallPresetIR(hall,sampleRate,23);const reverbed=stereoHallReverb(rendered.left,rendered.right,ir,{wet});const mixer=new Mixer({sampleRate,masterGainDb:-1,compressor:{thresholdDb:-16,ratio:3,makeupDb:1}});mixer.addChannel({name:"brassLeft",pan:-1,gainDb:0},reverbed.left);mixer.addChannel({name:"brassRight",pan:1,gainDb:0},reverbed.right);const mixed=mixer.render();const wav=encodeWav({left:mixed.left,right:mixed.right,sampleRate,bitDepth:16});const midi=encodeSMF(compiled,{bpm});return{compiled,validation,left:mixed.left,right:mixed.right,wav,midi,peak:mixed.peak,rms:mixed.rms,durationSeconds:mixed.left.length/sampleRate};}
export function demoScore(){return{title:"Daw13 Brass2 Demo",bpm:112,tracks:[{instrument:"trumpetBb",players:3,notation:"dyn:f art:marcato D5:q F5:q A5:h dyn:mf art:legato G5:q F5:q E5:h"},{instrument:"hornF",players:4,notation:"dyn:mf art:legato F4:h A4:h C5:h Bb4:h"},{instrument:"tenorTrombone",players:2,notation:"dyn:mf art:normal Bb3:h D4:h F4:h Eb4:h"},{instrument:"tubaCC",players:1,notation:"dyn:f art:tenuto Bb2:h F2:h Bb2:w"}]};}
export * from "./repertoire.mjs";
export * from "./orchestration.mjs";
export * from "./acoustics.mjs";
export * from "./tuning.mjs";
