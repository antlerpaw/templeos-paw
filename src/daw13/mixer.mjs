import {clamp,clamp01,Biquad,dbToGain,gainToDb,peakOf,rmsOf,addInto} from "./dsp.mjs";
export function panLawGains(pan,law="constantPower"){const p=clamp(pan,-1,1);if(law==="linear")return{left:(1-p)/2*1.414,right:(1+p)/2*1.414};if(law==="minus3dB"){const angle=(p+1)*Math.PI/4;return{left:Math.cos(angle),right:Math.sin(angle)};}if(law==="minus6dB")return{left:p<=0?1:1-p,right:p>=0?1:1+p};const angle=(p+1)*Math.PI/4;return{left:Math.cos(angle),right:Math.sin(angle)};}
export class Compressor{constructor({thresholdDb=-18,ratio=4,attackMs=8,releaseMs=160,kneeDb=6,makeupDb=0}={}){Object.assign(this,{thresholdDb,ratio,attackMs,releaseMs,kneeDb,makeupDb,envelope:0,gainReductionDb:0});}
processBuffer(buf,sampleRate){const out=new Float32Array(buf.length);const attackCoeff=Math.exp(-1/(sampleRate*this.attackMs/1000));const releaseCoeff=Math.exp(-1/(sampleRate*this.releaseMs/1000));for(let i=0;i<buf.length;i++){const level=Math.abs(buf[i]);const coeff=level>this.envelope?attackCoeff:releaseCoeff;this.envelope=coeff*this.envelope+(1-coeff)*level;const envDb=gainToDb(Math.max(1e-9,this.envelope));let over=envDb-this.thresholdDb;let reduction=0;if(over>this.kneeDb/2)reduction=over*(1-1/this.ratio);else if(over>-this.kneeDb/2)reduction=Math.pow(over+this.kneeDb/2,2)/(2*this.kneeDb)*(1-1/this.ratio);this.gainReductionDb=-reduction;out[i]=buf[i]*dbToGain(-reduction+this.makeupDb);}return out;}
reset(){this.envelope=0;this.gainReductionDb=0;}}
export class Limiter{constructor({ceilingDb=-0.3,releaseMs=80}={}){this.ceiling=dbToGain(ceilingDb);this.releaseMs=releaseMs;this.gain=1;}
processBuffer(buf,sampleRate){const out=new Float32Array(buf.length);const releaseCoeff=Math.exp(-1/(sampleRate*this.releaseMs/1000));for(let i=0;i<buf.length;i++){const peak=Math.abs(buf[i]);const target=peak>this.ceiling?this.ceiling/peak:1;if(target<this.gain)this.gain=target;else this.gain=releaseCoeff*this.gain+(1-releaseCoeff)*1;out[i]=clamp(buf[i]*this.gain,-this.ceiling,this.ceiling);}return out;}}
export class Gate{constructor({thresholdDb=-42,attackMs=2,releaseMs=120,rangeDb=-24}={}){Object.assign(this,{thresholdDb,attackMs,releaseMs,rangeDb,gain:dbToGain(rangeDb)});}
processBuffer(buf,sampleRate){const out=new Float32Array(buf.length);const attack=Math.exp(-1/(sampleRate*this.attackMs/1000));const release=Math.exp(-1/(sampleRate*this.releaseMs/1000));for(let i=0;i<buf.length;i++){const open=gainToDb(Math.max(1e-9,Math.abs(buf[i])))>this.thresholdDb;const target=open?1:dbToGain(this.rangeDb);const coeff=target>this.gain?attack:release;this.gain=coeff*this.gain+(1-coeff)*target;out[i]=buf[i]*this.gain;}return out;}}
export class ThreeBandEq{constructor(sampleRate,{lowDb=0,midDb=0,highDb=0,lowFreq=220,midFreq=1200,highFreq=5200}={}){this.low=new Biquad().lowshelf(lowFreq,sampleRate,0.707,lowDb);this.mid=new Biquad().peaking(midFreq,sampleRate,0.9,midDb);this.high=new Biquad().highshelf(highFreq,sampleRate,0.707,highDb);}
processBuffer(buf){const out=new Float32Array(buf.length);for(let i=0;i<buf.length;i++)out[i]=this.high.process(this.mid.process(this.low.process(buf[i])));return out;}}
export class MixerChannel{constructor({name="channel",gainDb=0,pan=0,muted=false,solo=false,eq=null,sendDb=-Infinity}={}){Object.assign(this,{name,gainDb,pan,muted,solo,eq,sendDb});}
render(mono,sampleRate){let buf=this.eq?new ThreeBandEq(sampleRate,this.eq).processBuffer(mono):new Float32Array(mono);const gain=this.muted?0:dbToGain(this.gainDb);const gains=panLawGains(this.pan);const left=new Float32Array(buf.length);const right=new Float32Array(buf.length);const sendLeft=new Float32Array(buf.length);const sendRight=new Float32Array(buf.length);const sendGain=this.sendDb===-Infinity?0:dbToGain(this.sendDb);for(let i=0;i<buf.length;i++){left[i]=buf[i]*gain*gains.left;right[i]=buf[i]*gain*gains.right;sendLeft[i]=buf[i]*sendGain*gains.left;sendRight[i]=buf[i]*sendGain*gains.right;}return{left,right,sendLeft,sendRight};}}
export class Mixer{constructor({sampleRate=44100,masterGainDb=0,compressor=null,limiter=true}={}){this.sampleRate=sampleRate;this.masterGainDb=masterGainDb;this.compressor=compressor?new Compressor(compressor):null;this.limiter=limiter?new Limiter():null;this.channels=[];}
addChannel(channelOpts,audio){const channel=channelOpts instanceof MixerChannel?channelOpts:new MixerChannel(channelOpts);this.channels.push({channel,audio});return channel;}
render(){const anySolo=this.channels.some(c=>c.channel.solo);let len=0;for(const c of this.channels)len=Math.max(len,c.audio.length);let left=new Float32Array(len);let right=new Float32Array(len);let sendLeft=new Float32Array(len);let sendRight=new Float32Array(len);
for(const{channel,audio}of this.channels){if(anySolo&&!channel.solo)continue;const rendered=channel.render(audio,this.sampleRate);addInto(left,rendered.left);addInto(right,rendered.right);addInto(sendLeft,rendered.sendLeft);addInto(sendRight,rendered.sendRight);}
const master=dbToGain(this.masterGainDb);for(let i=0;i<len;i++){left[i]*=master;right[i]*=master;}
if(this.compressor){const comp=new Compressor({thresholdDb:this.compressor.thresholdDb,ratio:this.compressor.ratio,attackMs:this.compressor.attackMs,releaseMs:this.compressor.releaseMs,kneeDb:this.compressor.kneeDb,makeupDb:this.compressor.makeupDb});left=comp.processBuffer(left,this.sampleRate);right=comp.processBuffer(right,this.sampleRate);}
if(this.limiter){left=new Limiter().processBuffer(left,this.sampleRate);right=new Limiter().processBuffer(right,this.sampleRate);}
return{left,right,sendLeft,sendRight,peak:Math.max(peakOf(left),peakOf(right)),rms:Math.sqrt((rmsOf(left)**2+rmsOf(right)**2)/2)};}}
export function meterLevels(left,right){return{peakDb:gainToDb(Math.max(peakOf(left),peakOf(right))),rmsDb:gainToDb(Math.sqrt((rmsOf(left)**2+rmsOf(right)**2)/2)),leftPeakDb:gainToDb(peakOf(left)),rightPeakDb:gainToDb(peakOf(right)),correlation:stereoCorrelation(left,right)};}
export function stereoCorrelation(left,right){let num=0;let dl=0;let dr=0;const n=Math.min(left.length,right.length);for(let i=0;i<n;i++){num+=left[i]*right[i];dl+=left[i]*left[i];dr+=right[i]*right[i];}return dl&&dr?num/Math.sqrt(dl*dr):0;}
export function monoFoldDown(left,right){const out=new Float32Array(left.length);for(let i=0;i<left.length;i++)out[i]=(left[i]+right[i])*0.5;return out;}
export function widthControl(left,right,width=1){const outL=new Float32Array(left.length);const outR=new Float32Array(right.length);for(let i=0;i<left.length;i++){const mid=(left[i]+right[i])*0.5;const side=(left[i]-right[i])*0.5*width;outL[i]=mid+side;outR[i]=mid-side;}return{left:outL,right:outR};}
export function sidechainDuck(main,side,amount=0.5,sampleRate=44100){const out=new Float32Array(main.length);let env=0;const coeff=Math.exp(-1/(sampleRate*0.05));for(let i=0;i<main.length;i++){const level=Math.abs(side[i]||0);env=coeff*env+(1-coeff)*level;out[i]=main[i]*(1-clamp01(amount)*clamp01(env*2));}return out;}
export function automationGainAt(points,time){if(!points.length)return 1;if(time<=points[0].time)return dbToGain(points[0].gainDb);for(let i=1;i<points.length;i++){if(time<=points[i].time){const a=points[i-1];const b=points[i];const t=(time-a.time)/Math.max(1e-9,b.time-a.time);return dbToGain(a.gainDb+(b.gainDb-a.gainDb)*t);}}return dbToGain(points[points.length-1].gainDb);}
export function applyAutomation(buf,points,sampleRate){const out=new Float32Array(buf.length);for(let i=0;i<buf.length;i++)out[i]=buf[i]*automationGainAt(points,i/sampleRate);return out;}
export const CHANNEL_STRIPS={
  leadTrumpet:{
    gainDb:-2,
    pan:0.22,
    eq:{lowDb:1,midDb:2,highDb:3},
  },
  sectionTrumpets:{
    gainDb:-5,
    pan:0.3,
    eq:{lowDb:0,midDb:1,highDb:2},
  },
  hornsWarm:{
    gainDb:-4,
    pan:-0.28,
    eq:{lowDb:3,midDb:0,highDb:-2},
  },
  trombonesBold:{
    gainDb:-4,
    pan:-0.05,
    eq:{lowDb:2,midDb:2,highDb:1},
  },
  tubaFoundation:{
    gainDb:-3,
    pan:0.05,
    eq:{lowDb:4,midDb:-1,highDb:-4},
  },
  euphoniumSolo:{
    gainDb:-3,
    pan:0.14,
    eq:{lowDb:2,midDb:1,highDb:0},
  },
  flugelhornSoft:{
    gainDb:-4,
    pan:0.3,
    eq:{lowDb:2,midDb:-1,highDb:-3},
  },
  piccoloBright:{
    gainDb:-6,
    pan:0.18,
    eq:{lowDb:-2,midDb:2,highDb:5},
  },
  mutedHarmon:{
    gainDb:-5,
    pan:0.25,
    eq:{lowDb:-1,midDb:4,highDb:2},
  },
  lowBrassWall:{
    gainDb:-5,
    pan:0,
    eq:{lowDb:4,midDb:1,highDb:-2},
  },
  fanfareFront:{
    gainDb:-3,
    pan:0,
    eq:{lowDb:1,midDb:2,highDb:3},
  },
  choraleBlend:{
    gainDb:-6,
    pan:0,
    eq:{lowDb:2,midDb:0,highDb:-1},
  },
};
