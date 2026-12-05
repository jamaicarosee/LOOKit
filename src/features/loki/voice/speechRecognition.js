import {spectrumBars,speechLanguage} from './voicePolicy.js';
import {mobileBrowser} from './audio/capture.js';
import {recognize} from './recognition/controller.js';
const messages={recognition_unavailable:'Speech recognition is unavailable. Type your command instead.',recognition_start_failed:'Could not start listening. Type your command instead.',command_too_long:'Command too long. Please try a shorter command.',empty_transcript:'No speech detected. Try again.','no-speech':'No speech detected by browser recognition. Try again or type.','not-allowed':'Microphone or speech recognition permission denied.','audio-capture':'Browser could not capture microphone audio.',network:'Browser speech recognition network error.'};
export function listen({language='taglish',onBars=()=>{},onTranscript=()=>{},onError=()=>{},onEnd=()=>{},onEvent=()=>{},onActivity=()=>{}},env=globalThis){
 let closed=false,stream,context,frame,cancel=()=>{};
 const mobile=mobileBrowser(env);
 const release=()=>{if(closed)return;closed=true;if(frame!=null)env.cancelAnimationFrame?.(frame);stream?.getTracks().forEach(t=>t.stop());try{context?.close()?.catch(()=>{})}catch{};onActivity(false)};
 cancel=recognize({locale:speechLanguage(language),onEvent(name,detail){onEvent(name,detail);if(mobile){if(['soundstart','speechstart'].includes(name))onActivity(true);if(['speechend','soundend','audioend'].includes(name))onActivity(false)}},onFinal(text,confidence){release();onTranscript(text,confidence)},onFailure(error){release();if(error==='recognition_timeout')onEnd();else onError(messages[error]||'Microphone or speech recognition unavailable. Try again or type.')},onEnd(){release();onEnd()}},env);
 // Preserve desktop spectrum analysis. Mobile native speech owns its microphone exclusively.
 if(!closed&&!mobile&&env.navigator?.mediaDevices?.getUserMedia){
  try{Promise.resolve(env.navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false})).then(async s=>{
   if(closed){s.getTracks().forEach(t=>t.stop());return;}stream=s;
   const AC=env.AudioContext||env.webkitAudioContext;if(!AC)return;
   context=new AC();const analyser=context.createAnalyser();analyser.fftSize=256;context.createMediaStreamSource(s).connect(analyser);await context.resume?.();if(closed)return;
   const data=new Uint8Array(analyser.frequencyBinCount);const tick=()=>{if(closed)return;try{analyser.getByteFrequencyData(data);onBars(spectrumBars(data.subarray(0,64)));frame=env.requestAnimationFrame(tick)}catch{onEvent('analyzer_failed')}};tick();
  }).catch(()=>{if(!closed)onEvent('analyzer_failed')})}catch{onEvent('analyzer_failed')}
 }
 return ()=>{cancel();release()};
}
