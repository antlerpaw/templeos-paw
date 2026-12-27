import {clamp,Biquad,seededRandom,peakOf,normalizePeak,addInto} from "./dsp.mjs";
import {convolveFFT,partitionedConvolve} from "./fft.mjs";
export function generateHallIR({duration=2.4,sampleRate=44100,decay=3.2,seed=17,stereo=true,preDelayMs=18,dampingHz=6500,earlyReflections=14}={}){const len=Math.ceil(duration*sampleRate);const make=(channelSeed)=>{const rng=seededRandom(channelSeed);const ir=new Float32Array(len);const lp=new Biquad().lowpass(dampingHz,sampleRate,0.707);const pre=Math.round(preDelayMs/1000*sampleRate);for(let i=pre;i<len;i++){const t=(i-pre)/sampleRate;const env=Math.exp(-decay*t)*(1-Math.exp(-t*90));ir[i]=lp.process((rng()*2-1)*env);}for(let r=0;r<earlyReflections;r++){const delayMs=12+rng()*95;const idx=Math.round(delayMs/1000*sampleRate);if(idx<len)ir[idx]+=(rng()*2-1)*0.55*Math.exp(-delayMs/55);}const peak=peakOf(ir);if(peak>0)for(let i=0;i<len;i++)ir[i]*=0.72/peak;return ir;};const left=make(seed);const right=stereo?make(seed+7919):new Float32Array(left);return{left,right,sampleRate,durationSeconds:duration};}
export function earlyReflectionPattern(room={width:18,depth:28,height:11},source={x:0,y:2,z:1.5},listener={x:0,y:16,z:1.6}){const speed=343;const reflections=[];const walls=[{name:"left",distance:Math.abs(source.x+room.width/2)+Math.abs(listener.x+room.width/2)},{name:"right",distance:Math.abs(room.width/2-source.x)+Math.abs(room.width/2-listener.x)},{name:"ceiling",distance:(room.height-source.z)+(room.height-listener.z)},{name:"floor",distance:source.z+listener.z},{name:"back",distance:Math.abs(room.depth-source.y)+Math.abs(room.depth-listener.y)},{name:"front",distance:source.y+listener.y}];for(const wall of walls){const direct=Math.hypot(listener.x-source.x,listener.y-source.y,listener.z-source.z);const extra=Math.max(0,wall.distance-direct);reflections.push({wall:wall.name,delayMs:extra/speed*1000,gain:clamp(2.2/Math.max(2,wall.distance),0.05,0.8)});}return reflections.sort((a,b)=>a.delayMs-b.delayMs);}
export function applyEarlyReflections(buf,sampleRate,pattern){const maxDelay=Math.max(...pattern.map(p=>p.delayMs),0);const out=new Float32Array(buf.length+Math.ceil(maxDelay/1000*sampleRate));addInto(out,buf,0,1);for(const ref of pattern)addInto(out,buf,Math.round(ref.delayMs/1000*sampleRate),ref.gain*0.55);return out;}
export function convolveReverb(dry,ir,{wet=0.32,dryGain=1}={}){const wetSignal=partitionedConvolve(dry,ir,2048);const len=Math.max(dry.length,wetSignal.length);const out=new Float32Array(len);for(let i=0;i<len;i++)out[i]=(dry[i]||0)*dryGain+(wetSignal[i]||0)*wet;return out;}
export function stereoHallReverb(left,right,ir,{wet=0.3}={}){const wetL=partitionedConvolve(left,ir.left,2048);const wetR=partitionedConvolve(right,ir.right,2048);const len=Math.max(left.length,wetL.length,wetR.length);const outL=new Float32Array(len);const outR=new Float32Array(len);for(let i=0;i<len;i++){outL[i]=(left[i]||0)+(wetL[i]||0)*wet+(wetR[i]||0)*wet*0.18;outR[i]=(right[i]||0)+(wetR[i]||0)*wet+(wetL[i]||0)*wet*0.18;}const peak=Math.max(peakOf(outL),peakOf(outR));if(peak>0.98){const g=0.94/peak;for(let i=0;i<len;i++){outL[i]*=g;outR[i]*=g;}}return{left:outL,right:outR};}
export function rt60Estimate(ir,sampleRate){let energy=0;for(let i=0;i<ir.length;i++)energy+=ir[i]*ir[i];let acc=0;for(let i=0;i<ir.length;i++){acc+=ir[i]*ir[i];if(acc>=energy*0.999)return i/sampleRate*1.02;}return ir.length/sampleRate;}
export function schroederReverb(buf,sampleRate,{roomSize=0.82,damping=0.35,wet=0.28}={}){const combDelays=[1116,1188,1277,1356,1422,1491,1557,1617].map(d=>Math.round(d*roomSize*sampleRate/44100));const allpassDelays=[556,441,341,225].map(d=>Math.round(d*sampleRate/44100));let wetSignal=new Float32Array(buf.length);for(const delay of combDelays){const line=new Float32Array(delay);let idx=0;let lp=0;for(let i=0;i<buf.length;i++){const delayed=line[idx];lp=delayed*(1-damping)+lp*damping;line[idx]=buf[i]+lp*0.84;wetSignal[i]+=delayed/8;idx=(idx+1)%delay;}}
for(const delay of allpassDelays){const line=new Float32Array(delay);let idx=0;const next=new Float32Array(buf.length);for(let i=0;i<buf.length;i++){const delayed=line[idx];const y=-0.5*wetSignal[i]+delayed;line[idx]=wetSignal[i]+0.5*y;next[i]=y;idx=(idx+1)%delay;}wetSignal=next;}
const out=new Float32Array(buf.length);for(let i=0;i<buf.length;i++)out[i]=buf[i]*(1-wet)+wetSignal[i]*wet*1.6;return out;}
export function plateReverb(buf,sampleRate,wet=0.24){return schroederReverb(buf,sampleRate,{roomSize:0.55,damping:0.18,wet});}
export function springReverb(buf,sampleRate,wet=0.2){const out=new Float32Array(buf.length);const delays=[Math.round(sampleRate*0.031),Math.round(sampleRate*0.047),Math.round(sampleRate*0.059)];const lines=delays.map(d=>new Float32Array(d));const idx=[0,0,0];for(let i=0;i<buf.length;i++){let wetSignal=0;delays.forEach((delay,k)=>{const delayed=lines[k][idx[k]];lines[k][idx[k]]=buf[i]*0.5+delayed*0.62;wetSignal+=delayed/3;idx[k]=(idx[k]+1)%delay;});out[i]=buf[i]*(1-wet)+wetSignal*wet;}return out;}
export const HALL_PRESETS={
  cathedral:{
    duration:4.8,
    decay:1.7,
    dampingHz:4200,
    preDelayMs:26,
    earlyReflections:42,
  },
  concertHall:{
    duration:2.6,
    decay:2.9,
    dampingHz:6800,
    preDelayMs:18,
    earlyReflections:16,
  },
  chamberHall:{
    duration:1.7,
    decay:3.8,
    dampingHz:7600,
    preDelayMs:12,
    earlyReflections:12,
  },
  recitalRoom:{
    duration:1.1,
    decay:5.2,
    dampingHz:8200,
    preDelayMs:8,
    earlyReflections:9,
  },
  churchStone:{
    duration:3.9,
    decay:2.0,
    dampingHz:4800,
    preDelayMs:22,
    earlyReflections:24,
  },
  woodenHall:{
    duration:2.1,
    decay:3.4,
    dampingHz:6200,
    preDelayMs:14,
    earlyReflections:14,
  },
  arena:{
    duration:3.4,
    decay:2.4,
    dampingHz:5400,
    preDelayMs:30,
    earlyReflections:20,
  },
  studioLive:{
    duration:0.9,
    decay:6.0,
    dampingHz:8800,
    preDelayMs:6,
    earlyReflections:8,
  },
  plateBright:{
    duration:1.9,
    decay:3.1,
    dampingHz:9200,
    preDelayMs:4,
    earlyReflections:6,
  },
  gothicChapel:{
    duration:3.2,
    decay:2.2,
    dampingHz:4400,
    preDelayMs:20,
    earlyReflections:22,
  },
  operaHouse:{
    duration:2.9,
    decay:2.7,
    dampingHz:6400,
    preDelayMs:20,
    earlyReflections:18,
  },
  bandShell:{
    duration:1.4,
    decay:4.4,
    dampingHz:7800,
    preDelayMs:10,
    earlyReflections:11,
  },
  outdoorShell:{
    duration:1.0,
    decay:5.8,
    dampingHz:9000,
    preDelayMs:16,
    earlyReflections:7,
  },
  marbleHall:{
    duration:3.0,
    decay:2.5,
    dampingHz:5000,
    preDelayMs:18,
    earlyReflections:20,
  },
  smallClub:{
    duration:0.7,
    decay:7.0,
    dampingHz:7000,
    preDelayMs:5,
    earlyReflections:6,
  },
  grandStaircase:{
    duration:2.4,
    decay:3.0,
    dampingHz:5800,
    preDelayMs:24,
    earlyReflections:17,
  },
};
export function hallPresetIR(name,sampleRate=44100,seed=17){const p=HALL_PRESETS[name];if(!p)throw new RangeError('unknown hall preset '+name);return generateHallIR({...p,sampleRate,seed});}
