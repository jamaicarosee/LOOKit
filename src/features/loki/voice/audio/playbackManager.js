import {startPlaybackSpectrum} from './playbackSpectrum.js';
// One reusable media element per voice activation. Never uses a second microphone.
const safeErrors=new Set(['NotAllowedError','NotSupportedError','AbortError','InvalidStateError','SecurityError','NetworkError','EncodingError','TypeError','TimeoutError']);
export const playbackErrorCode=error=>safeErrors.has(error?.name)?error.name:'PlaybackError';
export function silentWave(){
 const count=800,b=new ArrayBuffer(44+count*2),v=new DataView(b);
 const str=(at,s)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
 str(0,'RIFF');v.setUint32(4,b.byteLength-8,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,count*2,true);return b;
}
export function createPlaybackManager({record=()=>{},onBars}={},env=globalThis){
 let player,url,blob,closed=false,sequence=0,stopSpectrum=()=>{};
 const activation=()=>{const a=env.navigator?.userActivation?.isActive;return typeof a==='boolean'?{active:a}:{};};
 const clearSource=()=>{stopSpectrum();stopSpectrum=()=>{};if(player){player.onended=player.onerror=null;try{player.pause();player.removeAttribute('src');player.load();}catch{}}if(url){env.URL.revokeObjectURL(url);url=null;}};
 const source=value=>{clearSource();url=env.URL.createObjectURL(value);player.src=url;};
 const prepare=()=>{
  if(closed||player)return;
  let id=++sequence;record('audio_unlock_requested',activation());
  try{player=new env.Audio();player.preload='auto';player.playsInline=true;source(new env.Blob([silentWave()],{type:'audio/wav'}));
   player.onended=()=>{if(!closed&&id===sequence)clearSource();};
   // Call play synchronously inside the original tap; never await before calling it.
   Promise.resolve(player.play()).then(()=>{if(!closed&&id===sequence)record('audio_unlock_started');},error=>{if(!closed&&id===sequence){record('audio_unlock_failed',{code:playbackErrorCode(error)});clearSource();}});
  }catch(error){record('audio_unlock_failed',{code:playbackErrorCode(error)});clearSource();}
 };
 const play=(value,{onEnd=()=>{},onFailure=()=>{}}={})=>{
  if(closed)return;const id=++sequence;blob=value??blob;let settled=false;
  const current=()=>!closed&&id===sequence&&!settled;
  const fail=error=>{if(!current())return;settled=true;record('playback_rejected',{code:playbackErrorCode(error),...activation()});clearSource();onFailure();};
  try{if(!blob?.size)throw new TypeError('empty audio');if(!player){player=new env.Audio();player.playsInline=true;}source(blob);
   player.onended=()=>{if(!current())return;settled=true;record('playback_completed');clearSource();blob=null;onEnd();};
   player.onerror=()=>fail({name:player.error?.code===4?'NotSupportedError':'PlaybackError'});
   record('playback_requested',activation());Promise.resolve(player.play()).then(()=>{if(current()){record('playback_started');if(onBars){try{stopSpectrum=startPlaybackSpectrum({blob,player,onBars,record},env);}catch{record('playback_waveform_unavailable',{code:'initialization_failed'});}}}},fail);
  }catch(error){fail(error);}
 };
 return {prepare,play,retry:callbacks=>play(null,callbacks),dispose(){if(closed)return;closed=true;sequence++;clearSource();blob=null;player=null;}};
}
