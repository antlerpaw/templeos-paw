import {clamp,applyWindow,rmsOf} from "./dsp.mjs";
export function nextPow2(n){let p=1;while(p<n)p*=2;return p;}
export function isPow2(n){return n>0&&(n&(n-1))===0;}
export function fft(re,im,inverse=false){const n=re.length;if(!isPow2(n))throw new RangeError("fft size must be power of two");if(im.length!==n)throw new RangeError("fft length mismatch");
for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]];}}
for(let len=2;len<=n;len*=2){const ang=(inverse?2:-2)*Math.PI/len;const wr=Math.cos(ang);const wi=Math.sin(ang);for(let i=0;i<n;i+=len){let cwr=1;let cwi=0;for(let j=0;j<len/2;j++){const ur=re[i+j];const ui=im[i+j];const vr=re[i+j+len/2]*cwr-im[i+j+len/2]*cwi;const vi=re[i+j+len/2]*cwi+im[i+j+len/2]*cwr;re[i+j]=ur+vr;im[i+j]=ui+vi;re[i+j+len/2]=ur-vr;im[i+j+len/2]=ui-vi;const nwr=cwr*wr-cwi*wi;cwi=cwr*wi+cwi*wr;cwr=nwr;}}}
if(inverse){for(let i=0;i<n;i++){re[i]/=n;im[i]/=n;}}return{re,im};}
export function fftReal(buf,size=nextPow2(buf.length)){const re=new Float64Array(size);const im=new Float64Array(size);for(let i=0;i<Math.min(buf.length,size);i++)re[i]=buf[i];fft(re,im,false);return{re,im,size};}
export function ifftReal(re,im){const r=new Float64Array(re);const i=new Float64Array(im);fft(r,i,true);return r;}
export function magnitudeSpectrum(buf,{size=nextPow2(buf.length),window="hann"}={}){const w=window?applyWindow(buf,window):buf;const{re,im}=fftReal(w,size);const mag=new Float64Array(size/2);for(let k=0;k<size/2;k++)mag[k]=Math.hypot(re[k],im[k])*2/size;return mag;}
export function powerSpectrum(buf,opts={}){const mag=magnitudeSpectrum(buf,opts);const p=new Float64Array(mag.length);for(let i=0;i<mag.length;i++)p[i]=mag[i]*mag[i];return p;}
export function phaseSpectrum(buf,size=nextPow2(buf.length)){const{re,im}=fftReal(buf,size);const ph=new Float64Array(size/2);for(let k=0;k<size/2;k++)ph[k]=Math.atan2(im[k],re[k]);return ph;}
export const binFrequency=(bin,size,sr)=>bin*sr/size;
export const frequencyBin=(freq,size,sr)=>Math.round(freq*size/sr);
export function spectralCentroid(buf,sr,opts={}){const mag=magnitudeSpectrum(buf,opts);let num=0;let den=0;for(let k=0;k<mag.length;k++){num+=binFrequency(k,mag.length*2,sr)*mag[k];den+=mag[k];}return den?num/den:0;}
export function spectralRolloff(buf,sr,ratio=0.85,opts={}){const mag=magnitudeSpectrum(buf,opts);let total=0;for(const m of mag)total+=m;let acc=0;for(let k=0;k<mag.length;k++){acc+=mag[k];if(acc>=total*ratio)return binFrequency(k,mag.length*2,sr);}return sr/2;}
export function spectralFlatness(buf,opts={}){const mag=magnitudeSpectrum(buf,opts);let logSum=0;let sum=0;let count=0;for(const m of mag)if(m>1e-12){logSum+=Math.log(m);sum+=m;count++;}return count&&sum?Math.exp(logSum/count)/(sum/count):0;}
export function spectralBandwidth(buf,sr,opts={}){const mag=magnitudeSpectrum(buf,opts);const c=spectralCentroid(buf,sr,opts);let num=0;let den=0;for(let k=0;k<mag.length;k++){num+=Math.pow(binFrequency(k,mag.length*2,sr)-c,2)*mag[k];den+=mag[k];}return den?Math.sqrt(num/den):0;}
export function harmonicAmplitudes(buf,fundamental,sr,harmonics=16){const size=nextPow2(Math.max(4096,buf.length));const mag=magnitudeSpectrum(buf,{size});const out=[];for(let h=1;h<=harmonics;h++){const f=fundamental*h;if(f>=sr/2){out.push(0);continue;}const bin=frequencyBin(f,size,sr);let best=0;for(let k=Math.max(0,bin-2);k<=Math.min(mag.length-1,bin+2);k++)best=Math.max(best,mag[k]);out.push(best);}return out;}
export function totalHarmonicDistortion(buf,fundamental,sr,harmonics=16){const a=harmonicAmplitudes(buf,fundamental,sr,harmonics);if(!a[0])return 0;let s=0;for(let i=1;i<a.length;i++)s+=a[i]*a[i];return Math.sqrt(s)/a[0];}
export function thdPlusNoise(buf,fundamental,sr){const size=nextPow2(Math.max(4096,buf.length));const mag=magnitudeSpectrum(buf,{size});const bin=frequencyBin(fundamental,size,sr);let fund=0;let rest=0;for(let k=0;k<mag.length;k++){if(Math.abs(k-bin)<=2)fund+=mag[k]*mag[k];else rest+=mag[k]*mag[k];}return fund?Math.sqrt(rest/fund):0;}
export function convolveDirect(a,b){const o=new Float32Array(a.length+b.length-1);for(let i=0;i<a.length;i++)if(a[i]!==0)for(let j=0;j<b.length;j++)o[i+j]+=a[i]*b[j];return o;}
export function convolveFFT(a,b){const size=nextPow2(a.length+b.length-1);const ar=new Float64Array(size);const ai=new Float64Array(size);const br=new Float64Array(size);const bi=new Float64Array(size);ar.set(a);br.set(b);fft(ar,ai);fft(br,bi);for(let i=0;i<size;i++){const r=ar[i]*br[i]-ai[i]*bi[i];ai[i]=ar[i]*bi[i]+ai[i]*br[i];ar[i]=r;}fft(ar,ai,true);const o=new Float32Array(a.length+b.length-1);for(let i=0;i<o.length;i++)o[i]=ar[i];return o;}
export function convolve(a,b){return a.length*b.length<65536?convolveDirect(a,b):convolveFFT(a,b);}
export function partitionedConvolve(signal,ir,blockSize=1024){const out=new Float32Array(signal.length+ir.length-1);for(let start=0;start<signal.length;start+=blockSize){const conv=convolveFFT(signal.subarray(start,Math.min(signal.length,start+blockSize)),ir);for(let i=0;i<conv.length;i++)out[start+i]+=conv[i];}return out;}
export const overlapAdd=(signal,ir,blockSize=512)=>partitionedConvolve(signal,ir,blockSize);
export function frequencyResponse(taps,size=2048){const re=new Float64Array(size);const im=new Float64Array(size);for(let i=0;i<Math.min(taps.length,size);i++)re[i]=taps[i];fft(re,im);const mag=new Float64Array(size/2);for(let k=0;k<size/2;k++)mag[k]=Math.hypot(re[k],im[k]);return mag;}
export function designFirLowpass(cutoff,sr,taps=63){const o=new Float32Array(taps);const fc=cutoff/sr;const mid=(taps-1)/2;let sum=0;for(let i=0;i<taps;i++){const x=i-mid;const sinc=x===0?2*fc:Math.sin(2*Math.PI*fc*x)/(Math.PI*x);o[i]=sinc*(0.54-0.46*Math.cos(2*Math.PI*i/(taps-1)));sum+=o[i];}for(let i=0;i<taps;i++)o[i]/=sum;return o;}
export function designFirHighpass(cutoff,sr,taps=63){const lp=designFirLowpass(cutoff,sr,taps);const mid=(taps-1)/2;for(let i=0;i<taps;i++)lp[i]=(i===mid?1:0)-lp[i];return lp;}
export function designFirBandpass(low,high,sr,taps=127){const lo=designFirLowpass(low,sr,taps);const hi=designFirLowpass(high,sr,taps);const o=new Float32Array(taps);for(let i=0;i<taps;i++)o[i]=hi[i]-lo[i];return o;}
export function applyFir(buf,taps){return convolve(buf,taps).subarray(0,buf.length);}
export function stft(buf,frameSize=1024,hop=512,window="hann"){const frames=[];for(let s=0;s+frameSize<=buf.length;s+=hop)frames.push(magnitudeSpectrum(buf.subarray(s,s+frameSize),{size:frameSize,window}));return frames;}
export function spectrogramStats(buf,sr,frameSize=1024,hop=512){return stft(buf,frameSize,hop).map((mag,idx)=>{let peak=0;for(let k=0;k<mag.length;k++)if(mag[k]>mag[peak])peak=k;return{time:idx*hop/sr,peakFrequency:binFrequency(peak,frameSize,sr),peakMagnitude:mag[peak]};});}
export function estimatePitchAutocorrelation(buf,sr,minFreq=40,maxFreq=1200){const minLag=Math.floor(sr/maxFreq);const maxLag=Math.min(buf.length-1,Math.ceil(sr/minFreq));let bestLag=0;let best=0;if(rmsOf(buf)<1e-6)return{frequency:0,confidence:0,lag:0};for(let lag=minLag;lag<=maxLag;lag++){let sum=0;let norm=0;for(let i=0;i<buf.length-lag;i++){sum+=buf[i]*buf[i+lag];norm+=buf[i]*buf[i];}const corr=norm?sum/norm:0;if(corr>best){best=corr;bestLag=lag;}}return bestLag?{frequency:sr/parabolicPeak(buf,bestLag),confidence:clamp(best,0,1),lag:bestLag}:{frequency:0,confidence:0,lag:0};}
export function parabolicPeak(buf,lag){const corrAt=l=>{let s=0;let n=0;for(let i=0;i<buf.length-l;i++){s+=buf[i]*buf[i+l];n+=buf[i]*buf[i];}return n?s/n:0;};const a=corrAt(Math.max(1,lag-1));const b=corrAt(lag);const c=corrAt(lag+1);const d=a-2*b+c;return lag+clamp(d?0.5*(a-c)/d:0,-1,1);}
export function zeroCrossingRate(buf){let c=0;for(let i=1;i<buf.length;i++)if((buf[i-1]<0&&buf[i]>=0)||(buf[i-1]>=0&&buf[i]<0))c++;return buf.length?c/buf.length:0;}
export function dominantFrequency(buf,sr){const size=nextPow2(Math.max(4096,buf.length));const mag=magnitudeSpectrum(buf,{size});let peak=1;for(let k=1;k<mag.length;k++)if(mag[k]>mag[peak])peak=k;return{frequency:binFrequency(peak,size,sr),magnitude:mag[peak],bin:peak};}
export const OCTAVE_BANDS=[
  {name:"sub",center:31.5,low:22.27,high:44.55},
  {name:"lowBass",center:63,low:44.55,high:89.1},
  {name:"bass",center:125,low:88.39,high:176.78},
  {name:"lowMid",center:250,low:176.78,high:353.55},
  {name:"mid",center:500,low:353.55,high:707.11},
  {name:"upperMid",center:1000,low:707.11,high:1414.21},
  {name:"presence",center:2000,low:1414.21,high:2828.43},
  {name:"brilliance",center:4000,low:2828.43,high:5656.85},
  {name:"air",center:8000,low:5656.85,high:11313.71},
  {name:"ultraAir",center:16000,low:11313.71,high:22627.42},
];
export function octaveBandEnergies(buf,sr){const size=nextPow2(Math.max(4096,buf.length));const mag=magnitudeSpectrum(buf,{size});return OCTAVE_BANDS.map(band=>{let e=0;let count=0;for(let k=0;k<mag.length;k++){const f=binFrequency(k,size,sr);if(f>=band.low&&f<band.high){e+=mag[k]*mag[k];count++;}}return{name:band.name,center:band.center,energy:e,rms:count?Math.sqrt(e/count):0};});}
export function bandEnergyRatio(buf,sr,low,high){const size=nextPow2(Math.max(4096,buf.length));const mag=magnitudeSpectrum(buf,{size});let inBand=0;let total=0;for(let k=0;k<mag.length;k++){const f=binFrequency(k,size,sr);total+=mag[k]*mag[k];if(f>=low&&f<high)inBand+=mag[k]*mag[k];}return total?inBand/total:0;}
