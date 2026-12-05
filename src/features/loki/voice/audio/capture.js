import {createActivityDetector,rmsOf} from './voiceActivityDetector.js';
import {spectrumBars} from '../voicePolicy.js';
const MIME_TYPES=['audio/mp4','audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'];
export function chooseMime(Recorder){return MIME_TYPES.find(x=>Recorder.isTypeSupported?.(x))||'';}
export function mobileBrowser(env=globalThis){const n=env.navigator;return /Android|iPhone|iPad|iPod/i.test(n?.userAgent||'')||(n?.platform==='MacIntel'&&n.maxTouchPoints>1);}
// Independent diagnostic modes; no uploads, persistence or command execution.
export function captureAudio({mode='combined',onBars=()=>{},onState=()=>{},onReport=()=>{},onComplete=()=>{},onError=()=>{}},env=globalThis){
 const analyze=mode!=='recording',record=mode!=='analyzer';
 const AC=env.AudioContext||env.webkitAudioContext,Recorder=env.MediaRecorder;
 const now=()=>env.performance.now(), origin=now();
 let closed=false,finishing=false,stream,ctx,source,recorder,frame,timer,stopTimer,permissionTimer,resumeTimer,settleResume,started=null,lastReport=0,chunks=[],bytes=0,peak=0,frames=0,activity=false,resumeAttempt;
 const vad=createActivityDetector();
 const report={mode,status:'initializing',secureContext:env.isSecureContext??null,capabilities:{microphone:!!env.navigator?.mediaDevices?.getUserMedia,audioContext:!!AC,mediaRecorder:!!Recorder,speechRecognition:!!(env.SpeechRecognition||env.webkitSpeechRecognition)},microphone:'pending',audioContext:analyze?'pending':'not_requested',recorder:record?'pending':'not_requested',track:null,errors:[],events:[]};
 const snapshot=()=>({...report,errors:[...report.errors],events:report.events.map(e=>({...e})),track:report.track?{...report.track}:null,mime:recorder?.mimeType||'',bytes,peakRms:Number(peak.toFixed(4)),frames,activity,durationMs:started!==null?Math.round(now()-started):0});
 const emit=()=>onReport(snapshot());
 const event=(name,detail)=>{if(report.events.length<80)report.events.push({ms:Math.round(now()-origin),name,...(detail?{detail}: {})});emit();};
 const issue=(code)=>{if(!report.errors.includes(code))report.errors.push(code);event('error',code);};
 const state=s=>{report.status=s;onState(s);event(s);};
 const stopTracks=s=>{try{s?.getTracks().forEach(t=>{try{t.stop()}catch{}})}catch{}};
 const cleanup=()=>{for(const t of [timer,stopTimer,permissionTimer,resumeTimer])env.clearTimeout(t);settleResume?.(false);settleResume=null;if(frame!=null)env.cancelAnimationFrame(frame);try{source?.disconnect()}catch{};stopTracks(stream);try{if(ctx){ctx.onstatechange=null;Promise.resolve(ctx.close()).catch(()=>{})}}catch{};event('resources_released');};
 const terminate=(status,code)=>{if(closed)return;closed=true;if(code)issue(code);if(recorder){recorder.onstop=recorder.ondataavailable=recorder.onerror=null;try{if(recorder.state!=='inactive')recorder.stop()}catch{}}chunks=[];state(status);cleanup();if(code)onError(code,snapshot());};
 const fail=code=>terminate('failed',code);
 const cancel=()=>terminate('cancelled');
 const complete=()=>{if(closed)return;const blob=new env.Blob(chunks,{type:recorder?.mimeType||chunks[0]?.type||''});if(record&&!blob.size)issue('empty_recording');closed=true;chunks=[];state(report.errors.length?'complete_with_errors':'complete');cleanup();onComplete({blob,report:{...snapshot(),mime:blob.type,bytes:blob.size}});};
 const finish=()=>{if(closed||finishing)return;finishing=true;env.clearTimeout(timer);if(frame!=null)env.cancelAnimationFrame(frame);if(!recorder||recorder.state==='inactive'){complete();return;}try{stopTimer=env.setTimeout(()=>fail('recorder_stop_timeout'),2000);recorder.stop()}catch{fail('recorder_stop_failed')}};
 // Call resume inside the original user gesture. A delayed promise is not an error.
 if(analyze&&AC){try{ctx=new AC();report.audioContext=ctx.state;ctx.onstatechange=()=>{if(!closed){report.audioContext=ctx.state;event('audio_context_state',ctx.state)}};resumeAttempt=Promise.resolve(ctx.resume()).then(()=>true,()=>false);}catch{issue('audio_context_failed');report.audioContext='failed';}}
 else if(analyze){issue('audio_context_unavailable');report.audioContext='unavailable';}
 if(!report.capabilities.microphone){queueMicrotask(()=>fail('microphone_api_unavailable'));return cancel;}
 if(env.isSecureContext===false){queueMicrotask(()=>fail('insecure_context'));return cancel;}
 state('requesting_microphone');permissionTimer=env.setTimeout(()=>fail('microphone_permission_timeout'),20000);
 function startRecorder(s){
  if(!record)return;
  if(!Recorder){report.recorder='unavailable';issue('recorder_unavailable');return;}
  // Try supported containers and then the browser default. A constructor or start failure need not kill analysis.
  const candidates=[...MIME_TYPES.filter(x=>Recorder.isTypeSupported?.(x)),''];
  for(const mime of candidates){let r;try{
   r=mime?new Recorder(s,{mimeType:mime}):new Recorder(s);
   r.ondataavailable=e=>{if(closed||r!==recorder||!e.data?.size)return;bytes+=e.data.size;if(bytes>2*1024*1024){fail('recording_too_large');return;}chunks.push(e.data);};
   r.onerror=()=>{if(!closed&&r===recorder){report.recorder='failed';issue('recorder_failed');if(!analyze)fail('recorder_failed');}};
   r.onstop=()=>{if(!closed&&r===recorder){report.recorder='stopped';if(!finishing)issue('recorder_stopped_early');complete();}};
   recorder=r;r.start(250);report.recorder='recording';event('recorder_started',r.mimeType||mime||'browser_default');return;
  }catch{if(r){r.onstop=r.ondataavailable=r.onerror=null;try{if(r.state!=='inactive')r.stop()}catch{}}recorder=null;event('recorder_format_rejected',mime||'browser_default');}}
  report.recorder='failed';issue('recorder_start_failed');
 }
 async function startAnalyzer(s){
  if(!analyze||!ctx)return false;
  if(ctx.state!=='running'){
   state('initializing_audio');
   // Bound the initial gesture resume, then allow one recovery attempt after permission.
   const bounded=promise=>new Promise(resolve=>{let done=false;const settle=v=>{if(done)return;done=true;env.clearTimeout(localTimer);if(settleResume===settle)settleResume=null;resolve(v);};const localTimer=env.setTimeout(()=>settle(false),1500);resumeTimer=localTimer;settleResume=settle;Promise.resolve(promise).then(settle,()=>settle(false));});
   await bounded(resumeAttempt);if(closed||finishing)return false;
   if(ctx.state!=='running'){event('audio_context_retry');try{await bounded(ctx.resume())}catch{}}
  }
  if(closed||finishing)return false;
  report.audioContext=ctx.state;
  if(ctx.state!=='running'){issue('audio_context_suspended');return false;}
  try{
   const analyser=ctx.createAnalyser();analyser.fftSize=512;source=ctx.createMediaStreamSource(s);source.connect(analyser);
   const freq=new Uint8Array(analyser.frequencyBinCount),wave=new Uint8Array(analyser.fftSize);
   state('listening');
   const tick=()=>{if(closed||finishing)return;try{
    if(ctx.state!=='running'){report.audioContext=ctx.state;issue('audio_context_interrupted');if(!recorder)fail('audio_context_interrupted');return;}
    analyser.getByteTimeDomainData(wave);analyser.getByteFrequencyData(freq);const rms=rmsOf(wave);peak=Math.max(peak,rms);frames++;onBars(spectrumBars(freq.subarray(0,128)));const v=vad.sample(rms,now());activity=v.detected;
    if(now()-lastReport>=250||frames===1){lastReport=now();emit();}if(v.ended){finish();return;}frame=env.requestAnimationFrame(tick);
   }catch{issue('audio_samples_failed');if(!recorder)fail('audio_samples_failed');}};tick();return true;
  }catch{issue('analyzer_failed');return false;}
 }
 (async()=>{try{
  const s=await env.navigator.mediaDevices.getUserMedia({audio:true,video:false});if(closed){stopTracks(s);return;}stream=s;env.clearTimeout(permissionTimer);
  const track=s.getAudioTracks?.()[0]||s.getTracks()[0];if(!track){fail('microphone_track_missing');return;}
  report.microphone='granted';report.track={readyState:track.readyState||'unknown',enabled:track.enabled??null,muted:track.muted??null};event('microphone_acquired');
  if(track.readyState==='ended'||track.enabled===false){fail('microphone_track_inactive');return;}
  started=now();startRecorder(s);timer=env.setTimeout(finish,10000);
  if(record&&!recorder&&!analyze){fail('recorder_start_failed');return;}
  // Fast path keeps existing running-context behavior; recorder-only remains usable if analysis fails.
  const ok=await startAnalyzer(s);if(closed||finishing)return;
  if(!ok){if(recorder){state('recording_only');}else{fail(analyze?'audio_analysis_unavailable':'recorder_start_failed');}}
 }catch(e){report.microphone='failed';fail(e?.name==='NotAllowedError'?'microphone_permission_denied':e?.name==='NotReadableError'?'microphone_unreadable':e?.name==='NotFoundError'?'microphone_not_found':'capture_failed');}})();
 return cancel;
}
