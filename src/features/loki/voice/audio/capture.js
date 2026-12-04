import {createActivityDetector,rmsOf} from './voiceActivityDetector.js';
import {spectrumBars} from '../voicePolicy.js';
export function chooseMime(Recorder){return ['audio/mp4','audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'].find(x=>Recorder.isTypeSupported?.(x))||'';}
export function mobileBrowser(env=globalThis){const n=env.navigator;return /Android|iPhone|iPad|iPod/i.test(n?.userAgent||'')||(n?.platform==='MacIntel'&&n.maxTouchPoints>1);}
// Local-only capture. No recognition, upload, persistence or command execution.
export function captureAudio({onBars=()=>{},onState=()=>{},onComplete=()=>{},onError=()=>{}},env=globalThis){
 let closed=false,finishing=false,stream,ctx,source,recorder,frame,timer,stopTimer,permissionTimer,chunks=[],bytes=0,peak=0,frames=0,started=0,activity=false;
 const now=()=>env.performance.now(); const vad=createActivityDetector();
 const cleanup=()=>{env.clearTimeout(timer);env.clearTimeout(stopTimer);env.clearTimeout(permissionTimer);if(frame!=null)env.cancelAnimationFrame(frame);try{source?.disconnect();}catch{};stream?.getTracks().forEach(t=>t.stop());try{ctx?.close()?.catch(()=>{});}catch{}};
 const cancel=()=>{if(closed)return;closed=true;if(recorder){recorder.onstop=recorder.ondataavailable=recorder.onerror=null;try{if(recorder.state!=='inactive')recorder.stop();}catch{}}chunks=[];cleanup();};
 const fail=code=>{if(closed)return;cancel();onError(code);};
 const finish=()=>{if(closed||finishing)return;finishing=true;env.clearTimeout(timer);if(frame!=null)env.cancelAnimationFrame(frame);try{stopTimer=env.setTimeout(()=>fail('recorder_stop_timeout'),2000);recorder.stop();}catch{fail('recorder_stop_failed');}};
 const AC=env.AudioContext||env.webkitAudioContext,Recorder=env.MediaRecorder;
 if(!env.navigator?.mediaDevices?.getUserMedia||!AC||!Recorder){queueMicrotask(()=>fail('audio_api_unavailable'));return cancel;}
 // Construct/resume synchronously from the user's tap, before awaiting permission.
 try{ctx=new AC();const resume=ctx.resume();Promise.resolve(resume).catch(()=>{});}catch{queueMicrotask(()=>fail('audio_context_failed'));return cancel;}
 onState('requesting_microphone');permissionTimer=env.setTimeout(()=>fail('microphone_permission_timeout'),20000);
 (async()=>{try{
  const s=await env.navigator.mediaDevices.getUserMedia({audio:true,video:false});if(closed){s.getTracks().forEach(t=>t.stop());return;}stream=s;env.clearTimeout(permissionTimer);
  if(ctx.state!=='running'){fail('audio_context_suspended');return;}
  const analyser=ctx.createAnalyser();analyser.fftSize=512;source=ctx.createMediaStreamSource(s);source.connect(analyser);
  const freq=new Uint8Array(analyser.frequencyBinCount),wave=new Uint8Array(analyser.fftSize);
  const mime=chooseMime(Recorder);recorder=mime?new Recorder(s,{mimeType:mime}):new Recorder(s);
  recorder.ondataavailable=e=>{if(closed||!e.data?.size)return;bytes+=e.data.size;if(bytes>2*1024*1024){fail('recording_too_large');return;}chunks.push(e.data);};
  recorder.onerror=()=>fail('recorder_failed');
  recorder.onstop=()=>{if(closed)return;const blob=new env.Blob(chunks,{type:recorder.mimeType||chunks[0]?.type||''});const report={mime:blob.type,bytes:blob.size,peakRms:Number(peak.toFixed(4)),frames,activity,durationMs:Math.round(now()-started)};closed=true;chunks=[];cleanup();onComplete({blob,report});};
  recorder.start(250);started=now();onState('listening');timer=env.setTimeout(finish,10000);
  const tick=()=>{if(closed||finishing)return;if(ctx.state!=='running'){fail('audio_context_interrupted');return;}analyser.getByteTimeDomainData(wave);analyser.getByteFrequencyData(freq);const rms=rmsOf(wave);peak=Math.max(peak,rms);frames++;onBars(spectrumBars(freq.subarray(0,128)));const v=vad.sample(rms,now());activity=v.detected;if(v.ended){finish();return;}frame=env.requestAnimationFrame(tick);};tick();
 }catch(e){fail(e?.name==='NotAllowedError'?'microphone_permission_denied':e?.name==='NotReadableError'?'microphone_unreadable':'capture_failed');}})();
 return cancel;
}
