import {clamp,clamp01,DelayLine,OnePole,Biquad,seededRandom,midiToFreq,centsToRatio} from "./dsp.mjs";
export class LipOscillator{constructor({frequency=220,sampleRate=44100,tension=0.5,mass=1,damping=0.02}={}){Object.assign(this,{frequency,sampleRate,tension,mass,damping,displacement:0.001,velocity:0,phase:0});}
setFrequency(f){this.frequency=f;return this;}
setTension(t){this.tension=clamp01(t);return this;}
resonanceFrequency(){return this.frequency*(0.82+0.36*this.tension);}
step(mouthPressure=0.6,borePressure=0){const omega=2*Math.PI*this.resonanceFrequency()/this.sampleRate;const stiffness=omega*omega/this.mass;const aperture=Math.max(0,0.35+this.displacement);const accel=-stiffness*this.displacement-this.damping*this.velocity+(mouthPressure-borePressure)*0.018+aperture*Math.max(0,mouthPressure-borePressure)*0.011;this.velocity+=accel;this.displacement=clamp(this.displacement+this.velocity,-1.2,1.2);this.phase=(this.phase+this.frequency/this.sampleRate)%1;return this.displacement;}
aperture(){return Math.max(0,0.35+this.displacement);}
flow(mouthPressure,borePressure){const d=mouthPressure-borePressure;return this.aperture()*Math.sign(d)*Math.sqrt(Math.abs(d));}
reset(){this.displacement=0.001;this.velocity=0;this.phase=0;}}
export const speedOfSound=(t=20)=>331.3+0.606*t;
export const boreLengthMeters=(frequency,t=20)=>speedOfSound(t)/(2*frequency);
export const bellCutoffFrequency=d=>0.55*speedOfSound()/(Math.PI*d);
export function bellRadiationGain(frequency,d){const ka=2*Math.PI*frequency*(d/2)/speedOfSound();return ka*ka/(1+ka*ka);}
export function factorial(n){let r=1;for(let i=2;i<=n;i++)r*=i;return r;}
export function besselApprox(x){let sum=0;for(let k=0;k<12;k++)sum+=Math.pow(-1,k)*Math.pow(x/2,2*k+1)/(factorial(k)*factorial(k+1));return sum;}
export function bellDirectivity(frequency,d,angleDegrees=0){const ka=2*Math.PI*frequency*(d/2)/speedOfSound();const x=ka*Math.sin(angleDegrees*Math.PI/180);return Math.abs(x)<1e-6?1:Math.abs(2*besselApprox(x)/x);}
export function mouthpieceCupResonance(depthMm,diameterMm){const volume=Math.PI*Math.pow(diameterMm/2000,2)*(depthMm/1000);return speedOfSound()/(2*Math.PI)*Math.sqrt(Math.PI*Math.pow(0.0035,2)/(volume*0.025));}
export function leadpipeReflection(frequency,boreMm){return -0.92/(1+Math.pow(frequency/(18000/(boreMm*1.4)),2));}
export class WaveguideBore{constructor({frequency=220,sampleRate=44100,bellDiameter=0.12,boreMm=11.7}={}){this.sampleRate=sampleRate;this.bellDiameter=bellDiameter;this.boreMm=boreMm;this.delay=new DelayLine(sampleRate/30);this.loss=new OnePole(0.35);this.setFrequency(frequency);}
setFrequency(f){this.frequency=f;this.delaySamples=Math.max(2,this.sampleRate/(2*f));this.loss.setCutoff(Math.min(12000,900+bellCutoffFrequency(this.bellDiameter)*0.8),this.sampleRate);return this;}
step(input){const filtered=this.loss.process(this.delay.read(this.delaySamples));const borePressure=filtered*Math.abs(leadpipeReflection(this.frequency,this.boreMm));const radiated=filtered*bellRadiationGain(this.frequency*3,this.bellDiameter);this.delay.push(input+borePressure*0.86);return{radiated,borePressure,reflected:filtered};}
reset(){this.delay.clear();this.loss.y=0;}}
export class BrassPhysicalVoice{constructor(opts={}){this.sampleRate=opts.sampleRate||44100;this.lip=new LipOscillator({frequency:opts.frequency||220,sampleRate:this.sampleRate,tension:opts.tension??0.55});this.bore=new WaveguideBore({frequency:opts.frequency||220,sampleRate:this.sampleRate,bellDiameter:opts.bellDiameter||0.12,boreMm:opts.boreMm||11.7});this.rng=seededRandom(opts.seed||1234);this.breathFilter=new Biquad().bandpass(2400,this.sampleRate,0.7);}
setFrequency(f){this.lip.setFrequency(f);this.bore.setFrequency(f);return this;}
step(mouthPressure,borePressurePrev=0){const lipDisp=this.lip.step(mouthPressure,borePressurePrev);const out=this.bore.step(this.lip.flow(mouthPressure,borePressurePrev)*0.9+lipDisp*0.08);const breath=this.breathFilter.process((this.rng()*2-1)*0.012*mouthPressure);return{sample:out.radiated*1.8+breath,borePressure:out.borePressure,lip:lipDisp};}
render({duration=1,velocity=0.8,frequency=null,attack=0.04,release=0.12}={}){if(frequency)this.setFrequency(frequency);const total=Math.ceil((duration+release)*this.sampleRate);const out=new Float32Array(total);let borePressure=0;for(let i=0;i<total;i++){const t=i/this.sampleRate;let pressure;if(t<attack){const x=t/attack;pressure=velocity*x*x*(3-2*x);}else if(t<duration)pressure=velocity*(0.92+0.08*Math.exp(-(t-attack)*6));else pressure=velocity*Math.exp(-4*(t-duration)/Math.max(1e-6,release));const s=this.step(pressure,borePressure);borePressure=s.borePressure;out[i]=s.sample;}return out;}}
export function lipSlurFrequencies(fromMidi,toMidi,duration,sr,curve="exponential"){const n=Math.ceil(duration*sr);const out=new Float64Array(n);const f0=midiToFreq(fromMidi);const f1=midiToFreq(toMidi);for(let i=0;i<n;i++){let x=n<=1?1:i/(n-1);if(curve==="smooth")x=x*x*(3-2*x);if(curve==="late")x=Math.pow(x,2.2);if(curve==="early")x=1-Math.pow(1-x,2.2);out[i]=f0*Math.pow(f1/f0,x);}return out;}
export const growlModulation=(t,rate=28,depth=0.35)=>1-depth*0.5*(1+Math.sin(2*Math.PI*rate*t));
export const flutterTongue=(t,rate=22,depth=0.55)=>1-depth*Math.pow(Math.max(0,Math.sin(2*Math.PI*rate*t)),1.5);
export const halfValveFactor=amount=>clamp01(amount);
export const pitchBendFactor=cents=>centsToRatio(clamp(cents,-1200,1200));
export function embouchureStability(frequency,tension,velocity){const ideal=clamp01(Math.log2(frequency/110)/4);return clamp01(1-Math.abs(tension-ideal)*1.4-Math.max(0,velocity-0.92)*1.5);}
export const optimalTension=frequency=>clamp01(0.18+Math.log2(Math.max(30,frequency)/55)/5);
export function airColumnModes(fundamental,count=12,inharmonicity=0.0002){const modes=[];for(let n=1;n<=count;n++)modes.push({mode:n,frequency:fundamental*n*Math.sqrt(1+inharmonicity*n*n),q:18+42/n,amplitude:1/Math.pow(n,0.72)});return modes;}
export const pedalToneFrequency=f=>f/2;
export const falseToneGain=(f,d)=>0.25*bellRadiationGain(f,d);
export const temperaturePitchCorrectionCents=(t,ref=20)=>1200*Math.log2(speedOfSound(t)/speedOfSound(ref));
export const altitudePitchCorrectionCents=m=>-m*0.0018;
export const humidityPitchCorrectionCents=rh=>(clamp01(rh)-0.5)*6;
export const EMBOUCHURE_REGISTERS={
  pedal:{tension:0.12,pressure:0.35,stability:0.9},
  low:{tension:0.28,pressure:0.45,stability:0.95},
  middle:{tension:0.5,pressure:0.6,stability:1},
  upperMiddle:{tension:0.68,pressure:0.75,stability:0.98},
  high:{tension:0.84,pressure:0.88,stability:0.9},
  altissimo:{tension:0.96,pressure:1,stability:0.72},
  screamer:{tension:1,pressure:1,stability:0.55},
};
export function registerForMidi(midi,low,high){const x=(midi-low)/Math.max(1,high-low);if(x<0.08)return 'pedal';if(x<0.3)return 'low';if(x<0.58)return 'middle';if(x<0.8)return 'upperMiddle';if(x<0.94)return 'high';return 'altissimo';}
