// Visualize decoded response samples without touching the audible media graph.
// 512-point Hann-windowed FFT, 13 bands from ~94 Hz to 6 kHz at 24 kHz.
const N=512, RATE=24000, MAX_BYTES=512*1024, MAX_SECONDS=30;
const zero=()=>Array(13).fill(0);
const window=Float64Array.from({length:N},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(N-1)));
const reverse=Uint16Array.from({length:N},(_,i)=>{let r=0;for(let j=0;j<9;j++){r=(r<<1)|(i&1);i>>=1;}return r;});
export function sampleSpectrum(buffer,time){
 if(!buffer||!Number.isFinite(time)||time<0||time>=buffer.duration)return zero();
 const rate=buffer.sampleRate, channels=Array.from({length:Math.min(2,buffer.numberOfChannels)},(_,i)=>buffer.getChannelData(i));
 if(!channels.length)return zero();
 const re=new Float64Array(N),im=new Float64Array(N),offset=Math.floor(time*rate);
 for(let i=0;i<N;i++){let value=0;for(const ch of channels)value+=ch[offset+i-Math.floor(N/2)]||0;re[reverse[i]]=value/channels.length*window[i];}
 for(let size=2;size<=N;size*=2){const half=size/2;for(let base=0;base<N;base+=size){for(let j=0;j<half;j++){const a=-2*Math.PI*j/size, c=Math.cos(a),s=Math.sin(a),p=base+j,q=p+half,tr=re[q]*c-im[q]*s,ti=re[q]*s+im[q]*c;re[q]=re[p]-tr;im[q]=im[p]-ti;re[p]+=tr;im[p]+=ti;}}}
 // Peak per logarithmic band; dB mapping produces visible but truthful levels.
 return Array.from({length:13},(_,i)=>{const lo=Math.max(1,Math.floor(90* Math.pow(6000/90,i/13)*N/rate)),hi=Math.min(N/2,Math.max(lo+1,Math.ceil(90*Math.pow(6000/90,(i+1)/13)*N/rate)));let peak=0;for(let k=lo;k<hi;k++)peak=Math.max(peak,4*Math.hypot(re[k],im[k])/N);return Math.max(0,Math.min(1,(20*Math.log10(Math.max(peak,1e-12))+75)/65));});
}
export function startPlaybackSpectrum({blob,player,onBars=()=>{},record=()=>{}},env=globalThis){
 let closed=false,frame=null,buffer=null,last=-Infinity,frames=0,reported=false;
 const safeRecord=(name,meta)=>{try{record(name,meta)}catch{}};
 const safeBars=bars=>{try{onBars(bars)}catch{}};
 const stop=()=>{if(closed)return;closed=true;if(frame!==null)try{env.cancelAnimationFrame?.(frame)}catch{};buffer=null;safeBars(zero());if(reported)safeRecord('playback_waveform_stopped',{frames});};
 const unavailable=code=>{if(closed)return;safeRecord('playback_waveform_unavailable',{code});stop();};
 const Offline=env.OfflineAudioContext||env.webkitOfflineAudioContext;
 if(!Offline||!env.requestAnimationFrame||!blob?.arrayBuffer||!blob.size||blob.size>MAX_BYTES){unavailable('unsupported_or_oversize');return stop;}
 safeRecord('playback_waveform_decode');
 // No await on the audible playback path, and no hardware AudioContext.
 (async()=>{try{
  const bytes=await blob.arrayBuffer();if(closed)return;
  const ctx=new Offline(1,1,RATE);
  const decoded=await ctx.decodeAudioData(bytes);if(closed)return;
  if(!Number.isFinite(decoded.duration)||decoded.duration<=0||decoded.duration>MAX_SECONDS||!decoded.numberOfChannels){unavailable('invalid_duration');return;}
  buffer=decoded;reported=true;safeRecord('playback_waveform_ready');
  const tick=timestamp=>{if(closed)return;try{
   if(timestamp-last>=33){last=timestamp;const time=player.currentTime;const playing=!player.paused&&!player.ended&&player.readyState>=2&&Number.isFinite(time);safeBars(playing?sampleSpectrum(buffer,time):zero());if(playing){frames++;if(frames===1)safeRecord('playback_waveform_samples');}}
   frame=env.requestAnimationFrame(tick);
  }catch{unavailable('sampling_failed');}};
  frame=env.requestAnimationFrame(tick);
 }catch{unavailable('decode_failed');}})();
 return stop;
}
