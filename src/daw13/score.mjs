import {clamp,addInto,stereoPan,peakOf} from "./dsp.mjs";
import {getInstrument,soundingMidi,inRange} from "./instruments.mjs";
import {renderSection} from "./section.mjs";
export const DYNAMICS={pppp:0.08,ppp:0.14,pp:0.24,p:0.36,mp:0.48,mf:0.62,f:0.76,ff:0.88,fff:0.96,ffff:1};
export const NOTE_VALUES={w:4,h:2,q:1,e:0.5,s:0.25,t:0.125,"h.":3,"q.":1.5,"e.":0.75,"w.":6};
export const PITCH_CLASSES={C:0,"C#":1,Db:1,D:2,"D#":3,Eb:3,E:4,F:5,"F#":6,Gb:6,G:7,"G#":8,Ab:8,A:9,"A#":10,Bb:10,B:11};
export function noteNameToMidi(name){const m=/^([A-G](?:#|b)?)(-?\d+)$/.exec(name.trim());if(!m)throw new RangeError("invalid note name "+name);return PITCH_CLASSES[m[1]]+(Number(m[2])+1)*12;}
export function midiToNoteName(midi,preferFlat=false){const sharp=["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];const flat=["C","Db","D","Eb","E","F","Gb","G","Ab","A","Bb","B"];const names=preferFlat?flat:sharp;return names[((midi%12)+12)%12]+(Math.floor(midi/12)-1);}
export function parseNotation(text,{instrument="trumpetBb",dynamic="mf",articulation="normal",mute="open"}={}){const inst=getInstrument(instrument);const events=[];let beat=0;let currentDynamic=dynamic;let currentArticulation=articulation;let currentMute=mute;const tokens=text.trim().split(/\s+/).filter(Boolean);
for(const token of tokens){if(token.startsWith("dyn:")){currentDynamic=token.slice(4);if(!(currentDynamic in DYNAMICS))throw new RangeError("unknown dynamic "+currentDynamic);continue;}if(token.startsWith("art:")){currentArticulation=token.slice(4);continue;}if(token.startsWith("mute:")){currentMute=token.slice(5);continue;}if(token.startsWith("bar"))continue;const parts=token.split(":");const pitchPart=parts[0];const valuePart=parts[1]||"q";const beats=NOTE_VALUES[valuePart];if(beats===undefined)throw new RangeError("unknown note value "+valuePart);if(pitchPart==="R"||pitchPart==="r"){beat+=beats;continue;}const chord=pitchPart.split("+");for(const pitch of chord){const written=/^\d+$/.test(pitch)?Number(pitch):noteNameToMidi(pitch);events.push({instrument:inst.id,writtenMidi:written,midi:soundingMidi(inst,written),startBeat:beat,durationBeats:beats,velocity:DYNAMICS[currentDynamic],dynamic:currentDynamic,articulation:currentArticulation,mute:currentMute});}beat+=beats;}
return{events,totalBeats:beat,instrument:inst.id};}
export class TempoMap{constructor(points=[{beat:0,bpm:120}]){this.points=[...points].sort((a,b)=>a.beat-b.beat);if(!this.points.length||this.points[0].beat!==0)this.points.unshift({beat:0,bpm:120});}
bpmAt(beat){let bpm=this.points[0].bpm;for(const p of this.points)if(beat>=p.beat)bpm=p.bpm;return bpm;}
secondsAt(beat){let seconds=0;for(let i=0;i<this.points.length;i++){const start=this.points[i].beat;const end=i+1<this.points.length?this.points[i+1].beat:beat;const segment=Math.max(0,Math.min(beat,end)-start);seconds+=segment*60/this.points[i].bpm;if(beat<=end)break;}return seconds;}
durationSeconds(startBeat,durationBeats){return this.secondsAt(startBeat+durationBeats)-this.secondsAt(startBeat);}
addPoint(beat,bpm){this.points.push({beat,bpm});this.points.sort((a,b)=>a.beat-b.beat);return this;}}
export function compileScore(score={}){const tempoMap=new TempoMap(score.tempoMap||[{beat:0,bpm:score.bpm||120}]);const tracks=score.tracks||[];const events=[];for(const track of tracks){const inst=getInstrument(track.instrument);let parsed;if(track.notation)parsed=parseNotation(track.notation,{instrument:inst.id,dynamic:track.dynamic||"mf",articulation:track.articulation||"normal",mute:track.mute||"open"}).events;else parsed=(track.notes||[]).map(n=>({instrument:inst.id,writtenMidi:n.writtenMidi??n.midi,midi:n.sounding? n.midi:soundingMidi(inst,n.writtenMidi??n.midi),startBeat:n.startBeat??n.start??0,durationBeats:n.durationBeats??n.duration??1,velocity:n.velocity??DYNAMICS[track.dynamic||"mf"],dynamic:track.dynamic||"mf",articulation:n.articulation||track.articulation||"normal",mute:n.mute||track.mute||"open",glissToMidi:n.glissToMidi}));for(const e of parsed)events.push({...e,startSeconds:tempoMap.secondsAt(e.startBeat),durationSeconds:tempoMap.durationSeconds(e.startBeat,e.durationBeats),players:track.players||1,pan:track.pan??inst.defaultPan,divisi:track.divisi||false});}
events.sort((a,b)=>a.startSeconds-b.startSeconds||a.midi-b.midi);const durationSeconds=events.length?Math.max(...events.map(e=>e.startSeconds+e.durationSeconds)):0;return{title:score.title||"Untitled Brass Score",events,durationSeconds,tempoMap,trackCount:tracks.length};}
export function validateScore(compiled){const problems=[];for(const e of compiled.events){const inst=getInstrument(e.instrument);if(!inRange(inst,e.midi,2))problems.push({type:"range",instrument:e.instrument,midi:e.midi,message:e.instrument+" midi "+e.midi+" outside range"});if(e.durationSeconds<=0)problems.push({type:"duration",instrument:e.instrument,midi:e.midi,message:"non-positive duration"});if(e.velocity<0||e.velocity>1)problems.push({type:"velocity",instrument:e.instrument,midi:e.midi,message:"velocity out of range"});}return{valid:problems.length===0,problems,eventCount:compiled.events.length};}
export function transposeScore(compiled,semitones){return{...compiled,events:compiled.events.map(e=>({...e,midi:e.midi+semitones,writtenMidi:e.writtenMidi+semitones}))};}
export function quantizeEvents(events,gridBeats=0.25){return events.map(e=>({...e,startBeat:Math.round(e.startBeat/gridBeats)*gridBeats,durationBeats:Math.max(gridBeats,Math.round(e.durationBeats/gridBeats)*gridBeats)}));}
export function humanizeEvents(events,amountMs=8,seed=4){let s=seed>>>0||1;const rng=()=>{s^=s<<13;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296;};return events.map(e=>({...e,startSeconds:Math.max(0,e.startSeconds+(rng()*2-1)*amountMs/1000),velocity:clamp(e.velocity+(rng()*2-1)*0.03,0.05,1)}));}
export function scoreStatistics(compiled){const byInstrument={};let minMidi=Infinity;let maxMidi=-Infinity;for(const e of compiled.events){byInstrument[e.instrument]=(byInstrument[e.instrument]||0)+1;minMidi=Math.min(minMidi,e.midi);maxMidi=Math.max(maxMidi,e.midi);}return{eventCount:compiled.events.length,durationSeconds:compiled.durationSeconds,byInstrument,minMidi:compiled.events.length?minMidi:null,maxMidi:compiled.events.length?maxMidi:null,averageVelocity:compiled.events.length?compiled.events.reduce((s,e)=>s+e.velocity,0)/compiled.events.length:0};}
export function renderScore(score={},{sampleRate=44100,seed=21}={}){const compiled=score.events&&score.durationSeconds!==undefined?score:compileScore(score);const total=Math.ceil((compiled.durationSeconds+0.8)*sampleRate);const left=new Float32Array(total);const right=new Float32Array(total);const groups=new Map();for(const e of compiled.events){const key=e.instrument+"|"+(e.players||1)+"|"+(e.divisi?"div":"uni");if(!groups.has(key))groups.set(key,[]);groups.get(key).push(e);}
for(const [key,events] of groups){const [instrument,players,mode]=key.split("|");const rendered=renderSection({instrument,players:Number(players),sampleRate,seed,divisi:mode==="div",notes:events.map(e=>({midi:e.midi,start:e.startSeconds,duration:e.durationSeconds,velocity:e.velocity,articulation:e.articulation,mute:e.mute,glissToMidi:e.glissToMidi}))});addInto(left,rendered.left,0,0.85);addInto(right,rendered.right,0,0.85);}
const peak=Math.max(peakOf(left),peakOf(right));if(peak>0.98){const g=0.94/peak;for(let i=0;i<left.length;i++){left[i]*=g;right[i]*=g;}}return{left,right,sampleRate,durationSeconds:left.length/sampleRate,compiled};}
export const SCALES={
  major:[0,2,4,5,7,9,11],
  naturalMinor:[0,2,3,5,7,8,10],
  harmonicMinor:[0,2,3,5,7,8,11],
  melodicMinor:[0,2,3,5,7,9,11],
  dorian:[0,2,3,5,7,9,10],
  phrygian:[0,1,3,5,7,8,10],
  lydian:[0,2,4,6,7,9,11],
  mixolydian:[0,2,4,5,7,9,10],
  wholeTone:[0,2,4,6,8,10],
  blues:[0,3,5,6,7,10],
  pentatonicMajor:[0,2,4,7,9],
  pentatonicMinor:[0,3,5,7,10],
  octatonic:[0,2,3,5,6,8,9,11],
  chromatic:[0,1,2,3,4,5,6,7,8,9,10,11],
};
export const CHORDS={
  majorTriad:[0,4,7],
  minorTriad:[0,3,7],
  diminished:[0,3,6],
  augmented:[0,4,8],
  major7:[0,4,7,11],
  minor7:[0,3,7,10],
  dominant7:[0,4,7,10],
  halfDiminished7:[0,3,6,10],
  diminished7:[0,3,6,9],
  sus4:[0,5,7],
  add9:[0,4,7,14],
  major9:[0,4,7,11,14],
  minor9:[0,3,7,10,14],
  dominant13:[0,4,7,10,21],
  quartal:[0,5,10,15],
  cluster:[0,1,2,3],
};
export function scaleNotes(rootMidi,scaleName,octaves=1){const steps=SCALES[scaleName];if(!steps)throw new RangeError('unknown scale '+scaleName);const out=[];for(let o=0;o<octaves;o++)for(const st of steps)out.push(rootMidi+o*12+st);out.push(rootMidi+octaves*12);return out;}
export function chordNotes(rootMidi,chordName,inversion=0){const steps=CHORDS[chordName];if(!steps)throw new RangeError('unknown chord '+chordName);const notes=steps.map(st=>rootMidi+st);for(let i=0;i<inversion;i++)notes[i%notes.length]+=12;return notes.sort((a,b)=>a-b);}
export function voiceLeadChord(previousMidiNotes,nextChordRoot,chordName){const candidates=[];for(let inv=0;inv<4;inv++)for(let oct=-12;oct<=12;oct+=12)candidates.push(chordNotes(nextChordRoot+oct,chordName,inv));let best=candidates[0];let bestCost=Infinity;for(const cand of candidates){let cost=0;const n=Math.min(previousMidiNotes.length,cand.length);for(let i=0;i<n;i++)cost+=Math.abs(cand[i]-previousMidiNotes[i]);if(cost<bestCost){bestCost=cost;best=cand;}}return best;}
