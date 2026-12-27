import {clamp,clamp01,seededRandom,stereoPan,normalizePeak,peakOf,addInto} from "./dsp.mjs";
import {getInstrument} from "./instruments.mjs";
import {renderVoice} from "./voice.mjs";
export function detuneOffsets(players,spreadCents=9,seed=3){const rng=seededRandom(seed);const out=[];for(let i=0;i<players;i++){const centered=players===1?0:(i/(players-1)-0.5)*2;out.push(centered*spreadCents*0.6+(rng()*2-1)*spreadCents*0.4);}return out;}
export function timingOffsetsMs(players,spreadMs=14,seed=5){const rng=seededRandom(seed);return Array.from({length:players},(_,i)=>i===0?0:(rng()*2-1)*spreadMs);}
export function playerPans(players,center=0,width=0.55){if(players===1)return[center];return Array.from({length:players},(_,i)=>clamp(center+(i/(players-1)-0.5)*2*width,-1,1));}
export function divisiAssign(notes,players,mode="roundRobin"){if(players<1)throw new RangeError("players must be positive");const groups=Array.from({length:players},()=>[]);const sorted=[...notes].sort((a,b)=>b.midi-a.midi);sorted.forEach((note,idx)=>{let target;if(mode==="roundRobin")target=idx%players;else if(mode==="topDown")target=Math.min(players-1,idx);else if(mode==="pairs")target=Math.floor(idx/2)%players;else if(mode==="all")target=-1;else throw new RangeError("unknown divisi mode "+mode);if(target===-1)groups.forEach(g=>g.push(note));else groups[target].push(note);});return groups;}
export function unisonGain(players){return players<=0?0:1/Math.sqrt(players);}
export function renderSection(opts={}){const inst=getInstrument(opts.instrument||"trumpetBb");const players=opts.players||4;const sr=opts.sampleRate||44100;const notes=opts.notes||[{midi:opts.midi??69,start:0,duration:opts.duration||1,velocity:opts.velocity??0.8}];const totalDuration=Math.max(...notes.map(n=>(n.start||0)+(n.duration||1)))+0.45;const left=new Float32Array(Math.ceil(totalDuration*sr));const right=new Float32Array(left.length);const detunes=detuneOffsets(players,opts.detuneSpreadCents??9,opts.seed||11);const timings=timingOffsetsMs(players,opts.timingSpreadMs??13,(opts.seed||11)+1);const pans=playerPans(players,opts.pan??inst.defaultPan,opts.width??0.5);const groups=opts.divisi?divisiAssign(notes,players,opts.divisiMode||"roundRobin"):null;
for(let player=0;player<players;player++){const playerNotes=groups?groups[player]:notes;for(const note of playerNotes){const audio=renderVoice({instrument:inst.id,midi:note.midi,duration:note.duration||1,velocity:(note.velocity??opts.velocity??0.8)*(0.92+player*0.02),sampleRate:sr,mute:note.mute||opts.mute||"open",articulation:note.articulation||opts.articulation||"normal",seed:(opts.seed||11)+player*101+note.midi,detuneCents:detunes[player],glissToMidi:note.glissToMidi});const offset=Math.round(((note.start||0)+timings[player]/1000)*sr);const panned=stereoPan(audio,pans[player]);const gain=unisonGain(groups?Math.max(1,Math.ceil(players/Math.max(1,notes.length))):players);addInto(left,panned.left,offset,gain);addInto(right,panned.right,offset,gain);}}
const peak=Math.max(peakOf(left),peakOf(right));if(peak>0.98){const g=0.94/peak;for(let i=0;i<left.length;i++){left[i]*=g;right[i]*=g;}}return{left,right,players,instrument:inst.id,durationSeconds:left.length/sr};}
export function renderUnison(opts={}){return renderSection({...opts,divisi:false});}
export function renderDivisiChord(opts={}){const midis=opts.midis||[60,64,67,72];const notes=midis.map(midi=>({midi,start:0,duration:opts.duration||1.5,velocity:opts.velocity??0.75,articulation:opts.articulation||"legato"}));return renderSection({...opts,notes,divisi:true,players:opts.players||midis.length*2});}
export function sectionBalance(sections){const total=sections.reduce((s,x)=>s+(x.players||1),0);return sections.map(s=>({instrument:s.instrument,players:s.players||1,share:(s.players||1)/total,gain:unisonGain(s.players||1),pan:getInstrument(s.instrument).defaultPan}));}
export function doublingSuggestions(instId){const inst=getInstrument(instId);const map={trumpet:["cornetBb","flugelhornBb","trumpetC"],horn:["wagnerTubaBb","mellophoneF","flugelhornBb"],trombone:["euphoniumBb","baritoneBb","bassTrombone"],tuba:["cimbassoF","bassTrombone","sousaphoneBb"],euphonium:["baritoneBb","tenorTrombone","hornF"],cornet:["trumpetBb","flugelhornBb"],flugelhorn:["cornetBb","hornF"]};return map[inst.family]||["trumpetBb","hornF","tenorTrombone"];}
export const SECTION_TEMPLATES={
  orchestralBrass:[
    {instrument:"hornF",players:4},
    {instrument:"trumpetBb",players:3},
    {instrument:"tenorTrombone",players:2},
    {instrument:"bassTrombone",players:1},
    {instrument:"tubaCC",players:1},
  ],
  bigBand:[
    {instrument:"trumpetBb",players:4},
    {instrument:"tenorTrombone",players:3},
    {instrument:"bassTrombone",players:1},
  ],
  brassQuintet:[
    {instrument:"trumpetBb",players:2},
    {instrument:"hornF",players:1},
    {instrument:"tenorTrombone",players:1},
    {instrument:"tubaCC",players:1},
  ],
  brassChoir:[
    {instrument:"trumpetBb",players:3},
    {instrument:"hornF",players:4},
    {instrument:"tenorTrombone",players:3},
    {instrument:"euphoniumBb",players:2},
    {instrument:"tubaBBb",players:2},
  ],
  fanfare:[
    {instrument:"piccoloTrumpet",players:2},
    {instrument:"trumpetBb",players:4},
    {instrument:"hornF",players:4},
    {instrument:"tenorTrombone",players:3},
    {instrument:"tubaCC",players:2},
  ],
  marchingBand:[
    {instrument:"trumpetBb",players:8},
    {instrument:"mellophoneF",players:6},
    {instrument:"tenorTrombone",players:6},
    {instrument:"baritoneBb",players:4},
    {instrument:"sousaphoneBb",players:6},
  ],
  wagnerian:[
    {instrument:"hornF",players:8},
    {instrument:"wagnerTubaBb",players:4},
    {instrument:"trumpetBb",players:3},
    {instrument:"tenorTrombone",players:3},
    {instrument:"bassTrombone",players:1},
    {instrument:"cimbassoF",players:1},
  ],
  jazzCombo:[
    {instrument:"trumpetBb",players:1},
    {instrument:"tenorTrombone",players:1},
    {instrument:"flugelhornBb",players:1},
  ],
  filmScore:[
    {instrument:"hornF",players:6},
    {instrument:"trumpetBb",players:3},
    {instrument:"tenorTrombone",players:3},
    {instrument:"bassTrombone",players:2},
    {instrument:"tubaCC",players:2},
    {instrument:"cimbassoF",players:1},
  ],
  chamberBrass:[
    {instrument:"trumpetC",players:2},
    {instrument:"hornF",players:2},
    {instrument:"tenorTrombone",players:2},
    {instrument:"euphoniumBb",players:1},
  ],
  cornetBand:[
    {instrument:"cornetBb",players:6},
    {instrument:"flugelhornBb",players:2},
    {instrument:"hornF",players:3},
    {instrument:"euphoniumBb",players:2},
    {instrument:"tubaEb",players:2},
  ],
  lowBrassChoir:[
    {instrument:"tenorTrombone",players:4},
    {instrument:"bassTrombone",players:2},
    {instrument:"euphoniumBb",players:3},
    {instrument:"tubaCC",players:3},
  ],
};
export function getSectionTemplate(name){const t=SECTION_TEMPLATES[name];if(!t)throw new RangeError('unknown section template '+name);return t.map(x=>({...x}));}
export function templatePlayerCount(name){return getSectionTemplate(name).reduce((sum,x)=>sum+x.players,0);}
