export const clamp=(x,lo,hi)=>x<lo?lo:x>hi?hi:x;
export const clamp01=x=>clamp(x,0,1);
export const lerp=(a,b,t)=>a+(b-a)*t;
export const dbToGain=db=>Math.pow(10,db/20);
export const gainToDb=g=>g<=0?-Infinity:20*Math.log10(g);
export const midiToFreq=(m,a4=440)=>a4*Math.pow(2,(m-69)/12);
export const freqToMidi=(f,a4=440)=>69+12*Math.log2(f/a4);
export const centsBetween=(f1,f2)=>1200*Math.log2(f2/f1);
export const centsToRatio=c=>Math.pow(2,c/1200);
export const semitonesToRatio=s=>Math.pow(2,s/12);
export function assertFinite(x,name){if(!Number.isFinite(x))throw new TypeError(name+" must be finite");return x;}
export function assertSampleRate(sr){if(!Number.isFinite(sr)||sr<8000||sr>192000)throw new RangeError("sampleRate out of range");return sr;}
export function seededRandom(seed){let s=(seed>>>0)||1;return()=>{s^=s<<13;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296;};}
export function noiseBuffer(length,seed=1){const r=seededRandom(seed);const o=new Float32Array(length);for(let i=0;i<length;i++)o[i]=r()*2-1;return o;}
export function pinkNoiseBuffer(length,seed=1){const r=seededRandom(seed);const o=new Float32Array(length);let b0=0,b1=0,b2=0;for(let i=0;i<length;i++){const w=r()*2-1;b0=0.997*b0+0.029591*w;b1=0.985*b1+0.032534*w;b2=0.95*b2+0.048056*w;o[i]=(b0+b1+b2+w*0.05)*3.5;}return o;}
export function peakOf(buf){let p=0;for(let i=0;i<buf.length;i++)p=Math.max(p,Math.abs(buf[i]));return p;}
export function rmsOf(buf,start=0,end=buf.length){let s=0;const n=Math.max(0,end-start);for(let i=start;i<end;i++)s+=buf[i]*buf[i];return n?Math.sqrt(s/n):0;}
export function meanOf(buf){let s=0;for(let i=0;i<buf.length;i++)s+=buf[i];return buf.length?s/buf.length:0;}
export function normalizePeak(buf,target=0.89){const p=peakOf(buf);const o=new Float32Array(buf);if(p>0){const g=target/p;for(let i=0;i<o.length;i++)o[i]*=g;}return o;}
export function applyGain(buf,gain){const o=new Float32Array(buf.length);for(let i=0;i<buf.length;i++)o[i]=buf[i]*gain;return o;}
export function mixBuffers(buffers,gains=null){let len=0;for(const b of buffers)len=Math.max(len,b.length);const o=new Float32Array(len);buffers.forEach((b,bi)=>{const g=gains?gains[bi]:1;for(let i=0;i<b.length;i++)o[i]+=b[i]*g;});return o;}
export function addInto(dst,src,offset=0,gain=1){for(let i=0;i<src.length;i++){const j=offset+i;if(j>=0&&j<dst.length)dst[j]+=src[i]*gain;}return dst;}
export function softClip(x,drive=1){const y=x*drive;return y/(1+Math.abs(y));}
export function tanhClip(x,drive=1){return Math.tanh(x*drive)/Math.tanh(drive);}
export function hardClip(x,ceiling=0.98){return clamp(x,-ceiling,ceiling);}
export function cubicClip(x){if(x>1)return 1;if(x<-1)return -1;return x*(1.5-0.5*x*x);}
export function foldback(x,threshold=0.8){let y=x;while(y>threshold||y<-threshold){if(y>threshold)y=2*threshold-y;if(y<-threshold)y=-2*threshold-y;}return y;}
export class OnePole{constructor(coeff=0.5){this.a=clamp01(coeff);this.y=0;}setCutoff(freq,sr){this.a=1-Math.exp(-2*Math.PI*freq/sr);return this;}process(x){this.y+=this.a*(x-this.y);return this.y;}reset(){this.y=0;}processBuffer(buf){const o=new Float32Array(buf.length);for(let i=0;i<buf.length;i++)o[i]=this.process(buf[i]);return o;}}
export class DcBlocker{constructor(r=0.995){this.r=r;this.x1=0;this.y1=0;}process(x){const y=x-this.x1+this.r*this.y1;this.x1=x;this.y1=y;return y;}reset(){this.x1=0;this.y1=0;}processBuffer(buf){const o=new Float32Array(buf.length);for(let i=0;i<buf.length;i++)o[i]=this.process(buf[i]);return o;}}
export class Biquad{constructor(){this.b0=1;this.b1=0;this.b2=0;this.a1=0;this.a2=0;this.x1=0;this.x2=0;this.y1=0;this.y2=0;}
setCoeffs(b0,b1,b2,a0,a1,a2){this.b0=b0/a0;this.b1=b1/a0;this.b2=b2/a0;this.a1=a1/a0;this.a2=a2/a0;return this;}
lowpass(freq,sr,q=0.7071){const w=2*Math.PI*freq/sr;const alpha=Math.sin(w)/(2*q);const c=Math.cos(w);return this.setCoeffs((1-c)/2,1-c,(1-c)/2,1+alpha,-2*c,1-alpha);}
highpass(freq,sr,q=0.7071){const w=2*Math.PI*freq/sr;const alpha=Math.sin(w)/(2*q);const c=Math.cos(w);return this.setCoeffs((1+c)/2,-(1+c),(1+c)/2,1+alpha,-2*c,1-alpha);}
bandpass(freq,sr,q=1){const w=2*Math.PI*freq/sr;const alpha=Math.sin(w)/(2*q);const c=Math.cos(w);return this.setCoeffs(alpha,0,-alpha,1+alpha,-2*c,1-alpha);}
notch(freq,sr,q=4){const w=2*Math.PI*freq/sr;const alpha=Math.sin(w)/(2*q);const c=Math.cos(w);return this.setCoeffs(1,-2*c,1,1+alpha,-2*c,1-alpha);}
peaking(freq,sr,q=1,gainDb=0){const A=Math.pow(10,gainDb/40);const w=2*Math.PI*freq/sr;const alpha=Math.sin(w)/(2*q);const c=Math.cos(w);return this.setCoeffs(1+alpha*A,-2*c,1-alpha*A,1+alpha/A,-2*c,1-alpha/A);}
lowshelf(freq,sr,q=0.7071,gainDb=0){const A=Math.pow(10,gainDb/40);const w=2*Math.PI*freq/sr;const c=Math.cos(w);const alpha=Math.sin(w)/(2*q);const t=2*Math.sqrt(A)*alpha;return this.setCoeffs(A*((A+1)-(A-1)*c+t),2*A*((A-1)-(A+1)*c),A*((A+1)-(A-1)*c-t),(A+1)+(A-1)*c+t,-2*((A-1)+(A+1)*c),(A+1)+(A-1)*c-t);}
highshelf(freq,sr,q=0.7071,gainDb=0){const A=Math.pow(10,gainDb/40);const w=2*Math.PI*freq/sr;const c=Math.cos(w);const alpha=Math.sin(w)/(2*q);const t=2*Math.sqrt(A)*alpha;return this.setCoeffs(A*((A+1)+(A-1)*c+t),-2*A*((A-1)+(A+1)*c),A*((A+1)+(A-1)*c-t),(A+1)-(A-1)*c+t,2*((A-1)-(A+1)*c),(A+1)-(A-1)*c-t);}
process(x){const y=this.b0*x+this.b1*this.x1+this.b2*this.x2-this.a1*this.y1-this.a2*this.y2;this.x2=this.x1;this.x1=x;this.y2=this.y1;this.y1=y;return y;}
reset(){this.x1=this.x2=this.y1=this.y2=0;}
processBuffer(buf){const o=new Float32Array(buf.length);for(let i=0;i<buf.length;i++)o[i]=this.process(buf[i]);return o;}
magnitudeAt(freq,sr){const w=2*Math.PI*freq/sr;const nr=this.b0+this.b1*Math.cos(w)+this.b2*Math.cos(2*w);const ni=-(this.b1*Math.sin(w)+this.b2*Math.sin(2*w));const dr=1+this.a1*Math.cos(w)+this.a2*Math.cos(2*w);const di=-(this.a1*Math.sin(w)+this.a2*Math.sin(2*w));return Math.hypot(nr,ni)/Math.max(1e-12,Math.hypot(dr,di));}}
export class DelayLine{constructor(maxSamples){this.buf=new Float32Array(Math.max(1,Math.ceil(maxSamples)));this.write=0;}
push(x){this.buf[this.write]=x;this.write=(this.write+1)%this.buf.length;}
read(delay){const d=clamp(delay,0,this.buf.length-1.001);const pos=(this.write-d+this.buf.length*2)%this.buf.length;const i0=Math.floor(pos);const frac=pos-i0;return lerp(this.buf[i0],this.buf[(i0+1)%this.buf.length],frac);}
tapAndPush(x,delay){const y=this.read(delay);this.push(x);return y;}
clear(){this.buf.fill(0);this.write=0;}}
export class Adsr{constructor({attack=0.01,decay=0.1,sustain=0.8,release=0.15}={}){this.attack=attack;this.decay=decay;this.sustain=sustain;this.release=release;}
valueAt(t,duration){if(t<0||t>duration+this.release)return 0;if(t<this.attack)return this.attack===0?1:t/this.attack;const td=t-this.attack;if(td<this.decay)return lerp(1,this.sustain,this.decay===0?1:td/this.decay);if(t<duration)return this.sustain;return this.sustain*Math.max(0,1-(t-duration)/Math.max(1e-6,this.release));}
render(duration,sr){const n=Math.ceil((duration+this.release)*sr);const o=new Float32Array(n);for(let i=0;i<n;i++)o[i]=this.valueAt(i/sr,duration);return o;}}
export function brassEnvelope(t,duration,attack=0.04,release=0.12){if(t<0)return 0;if(t<attack){const x=t/attack;return x*x*(3-2*x);}if(t<duration)return 1-0.08*Math.exp(-(t-attack)*8);const x=(t-duration)/Math.max(1e-6,release);return x>=1?0:Math.exp(-3*x);}
export function vibratoFactor(t,rate=5.2,depthCents=18,delay=0.25,ramp=0.6){if(t<delay)return 1;const amt=clamp01((t-delay)/Math.max(1e-6,ramp));return centsToRatio(depthCents*amt*Math.sin(2*Math.PI*rate*(t-delay)));}
export function tremoloFactor(t,rate=4.5,depth=0.08,delay=0.3){if(t<delay)return 1;return 1-depth*0.5*(1-Math.cos(2*Math.PI*rate*(t-delay)));}
export function resampleLinear(buf,fromSr,toSr){assertSampleRate(fromSr);assertSampleRate(toSr);const n=Math.max(1,Math.round(buf.length*toSr/fromSr));const o=new Float32Array(n);for(let i=0;i<n;i++){const pos=i*fromSr/toSr;const i0=Math.floor(pos);o[i]=lerp(buf[Math.min(i0,buf.length-1)],buf[Math.min(i0+1,buf.length-1)],pos-i0);}return o;}
export function resampleSinc(buf,fromSr,toSr,taps=16){const ratio=toSr/fromSr;const n=Math.max(1,Math.round(buf.length*ratio));const o=new Float32Array(n);const cutoff=Math.min(1,ratio);for(let i=0;i<n;i++){const center=i/ratio;let sum=0;let norm=0;for(let k=-taps;k<=taps;k++){const idx=Math.floor(center)+k;if(idx<0||idx>=buf.length)continue;const x=center-idx;const sinc=x===0?1:Math.sin(Math.PI*cutoff*x)/(Math.PI*x);const win=0.5+0.5*Math.cos(Math.PI*k/(taps+1));sum+=buf[idx]*sinc*win;norm+=sinc*win;}o[i]=norm?sum/norm:0;}return o;}
export function fadeInOut(buf,sr,fadeIn=0.005,fadeOut=0.02){const o=new Float32Array(buf);const ni=Math.min(o.length,Math.round(fadeIn*sr));const no=Math.min(o.length,Math.round(fadeOut*sr));for(let i=0;i<ni;i++)o[i]*=i/Math.max(1,ni);for(let i=0;i<no;i++)o[o.length-1-i]*=i/Math.max(1,no);return o;}
export function crossfade(a,b,overlap){const o=new Float32Array(Math.max(0,a.length+b.length-overlap));for(let i=0;i<a.length;i++)o[i]+=a[i];for(let i=0;i<b.length;i++){const j=a.length-overlap+i;if(i<overlap){const t=i/overlap;const g=t*t*(3-2*t);o[j]=o[j]*(1-g)+b[i]*g;}else o[j]+=b[i];}return o;}
export function stereoPan(mono,pan){const angle=(clamp(pan,-1,1)+1)*Math.PI/4;const left=new Float32Array(mono.length);const right=new Float32Array(mono.length);for(let i=0;i<mono.length;i++){left[i]=mono[i]*Math.cos(angle);right[i]=mono[i]*Math.sin(angle);}return{left,right};}
export function midSide(left,right){const mid=new Float32Array(left.length);const side=new Float32Array(left.length);for(let i=0;i<left.length;i++){mid[i]=(left[i]+right[i])*0.5;side[i]=(left[i]-right[i])*0.5;}return{mid,side};}
export function fromMidSide(mid,side){const left=new Float32Array(mid.length);const right=new Float32Array(mid.length);for(let i=0;i<mid.length;i++){left[i]=mid[i]+side[i];right[i]=mid[i]-side[i];}return{left,right};}
export function combFilter(buf,delaySamples,feedback=0.5,damp=0.3){const o=new Float32Array(buf.length);const line=new DelayLine(delaySamples+2);let lp=0;for(let i=0;i<buf.length;i++){lp=lerp(line.read(delaySamples),lp,damp);const y=buf[i]+lp*feedback;line.push(y);o[i]=y;}return o;}
export function allpassFilter(buf,delaySamples,gain=0.5){const o=new Float32Array(buf.length);const line=new DelayLine(delaySamples+2);for(let i=0;i<buf.length;i++){const y=-gain*buf[i]+line.read(delaySamples);line.push(buf[i]+gain*y);o[i]=y;}return o;}
export function movingAverage(buf,window){const o=new Float32Array(buf.length);let sum=0;for(let i=0;i<buf.length;i++){sum+=buf[i];if(i>=window)sum-=buf[i-window];o[i]=sum/Math.min(i+1,window);}return o;}
export function differentiator(buf){const o=new Float32Array(buf.length);for(let i=1;i<buf.length;i++)o[i]=buf[i]-buf[i-1];return o;}
export function integrator(buf,leak=0.999){const o=new Float32Array(buf.length);let s=0;for(let i=0;i<buf.length;i++){s=s*leak+buf[i];o[i]=s;}return o;}
export function quantize(buf,bits=16){const levels=Math.pow(2,bits-1);const o=new Float32Array(buf.length);for(let i=0;i<buf.length;i++)o[i]=Math.round(clamp(buf[i],-1,1)*levels)/levels;return o;}
export function dither(buf,bits=16,seed=7){const r=seededRandom(seed);const step=1/Math.pow(2,bits-1);const o=new Float32Array(buf.length);for(let i=0;i<buf.length;i++)o[i]=buf[i]+(r()+r()-1)*step;return o;}
export function bitCrush(buf,bits=8,downsample=4){const q=quantize(buf,bits);const o=new Float32Array(buf.length);let held=0;for(let i=0;i<buf.length;i++){if(i%downsample===0)held=q[i];o[i]=held;}return o;}
export const WINDOW_TYPES=["hann","hamming","blackman","bartlett","rectangular","flattop","kaiser"];
export function besselI0(x){let sum=1;let term=1;for(let k=1;k<30;k++){term*=x*x/(4*k*k);sum+=term;}return sum;}
export function windowValue(type,i,n){const x=n<=1?0:i/(n-1);switch(type){case "hann":return 0.5-0.5*Math.cos(2*Math.PI*x);case "hamming":return 0.54-0.46*Math.cos(2*Math.PI*x);case "blackman":return 0.42-0.5*Math.cos(2*Math.PI*x)+0.08*Math.cos(4*Math.PI*x);case "bartlett":return 1-Math.abs(2*x-1);case "flattop":return 0.21557895-0.41663158*Math.cos(2*Math.PI*x)+0.277263158*Math.cos(4*Math.PI*x)-0.083578947*Math.cos(6*Math.PI*x)+0.006947368*Math.cos(8*Math.PI*x);case "kaiser":return besselI0(8.6*Math.sqrt(Math.max(0,1-Math.pow(2*x-1,2))))/besselI0(8.6);default:return 1;}}
export function applyWindow(buf,type="hann"){const o=new Float32Array(buf.length);for(let i=0;i<buf.length;i++)o[i]=buf[i]*windowValue(type,i,buf.length);return o;}
export function windowCoefficients(type,n){const o=new Float64Array(n);for(let i=0;i<n;i++)o[i]=windowValue(type,i,n);return o;}
export const FILTER_RECIPES={
  warmLowpass:{freq:5200,q:0.7},
  brightLowpass:{freq:9800,q:0.8},
  darkLowpass:{freq:2600,q:0.65},
  presencePeak:{freq:3200,q:1.1},
  airShelf:{freq:8200,q:0.7},
  bodyPeak:{freq:420,q:0.9},
  nasalNotch:{freq:1150,q:5},
  honkPeak:{freq:780,q:1.4},
  breathHighpass:{freq:180,q:0.7},
  rumbleHighpass:{freq:55,q:0.8},
  bellPeak:{freq:2400,q:1},
  mouthPeak:{freq:950,q:1.2},
  valveClickBand:{freq:4200,q:2},
  muteBand:{freq:1600,q:1.6},
  hallLowpass:{freq:6400,q:0.7},
  plateHighpass:{freq:240,q:0.7},
  tubaBody:{freq:180,q:0.9},
  hornWarmth:{freq:620,q:0.8},
  trumpetEdge:{freq:3800,q:1.3},
  tromboneGrowl:{freq:540,q:1.1},
  euphoniumRound:{freq:700,q:0.75},
  flugelhornVelvet:{freq:2100,q:0.7},
  cornetSweet:{freq:2900,q:0.9},
  piccoloSparkle:{freq:6800,q:1},
  sousaphoneBoom:{freq:140,q:0.85},
  mellophoneGlow:{freq:1100,q:0.85},
  cimbassoBark:{freq:360,q:1.15},
  wagnerTubaVeil:{freq:880,q:0.8},
};
export function biquadFromRecipe(name,kind,sr,gainDb=0){const r=FILTER_RECIPES[name];if(!r)throw new RangeError('unknown filter recipe '+name);const b=new Biquad();const kinds={lowpass:()=>b.lowpass(r.freq,sr,r.q),highpass:()=>b.highpass(r.freq,sr,r.q),bandpass:()=>b.bandpass(r.freq,sr,r.q),notch:()=>b.notch(r.freq,sr,r.q),peaking:()=>b.peaking(r.freq,sr,r.q,gainDb),highshelf:()=>b.highshelf(r.freq,sr,r.q,gainDb),lowshelf:()=>b.lowshelf(r.freq,sr,r.q,gainDb)};if(!kinds[kind])throw new RangeError('unknown biquad kind '+kind);return kinds[kind]();}
