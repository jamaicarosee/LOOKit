import {spectrumBars,speechLanguage} from './voicePolicy.js';
import {mobileBrowser} from './audio/capture.js';
// No audio recording or upload by LOOKIT. Recognition may use the browser vendor's service.
export function listen({language='en',onBars,onTranscript,onError,onEnd}, env=globalThis) {
  const Recognition=env.SpeechRecognition||env.webkitSpeechRecognition;
  if(!Recognition) {onError('Speech recognition is unavailable. Type your command instead.');return ()=>{};}
  let closed=false, stream, context, frame, timer, recognition, final=false;
  const release=()=>{env.clearTimeout(timer);if(frame!=null)env.cancelAnimationFrame?.(frame);stream?.getTracks().forEach(t=>t.stop());try{context?.close()?.catch(()=>{});}catch{};};
  const stop=()=>{if(closed)return;closed=true;release();try{recognition?.abort();}catch{}};
  try{
    recognition=new Recognition(); recognition.lang=speechLanguage(language);recognition.continuous=false;recognition.interimResults=false;recognition.maxAlternatives=1;
    recognition.onresult=e=>{if(closed||final)return;const r=e.results[e.resultIndex];if(!r?.isFinal)return;final=true;const text=String(r[0]?.transcript||'').trim();const confidence=r[0]?.confidence;stop();if(text.length>200)onError('Command too long. Please try a shorter command.');else if(text)onTranscript(text,confidence);else onError('No speech detected. Try again.');};
    recognition.onerror=e=>{if(closed)return;stop();const messages={'no-speech':'No speech detected by browser recognition. Try again or type.','not-allowed':'Microphone or speech recognition permission denied.','audio-capture':'Browser could not capture microphone audio.','network':'Browser speech recognition network error.'};onError(messages[e?.error]||'Microphone or speech recognition unavailable. Try again or type.');};
    recognition.onend=()=>{if(closed)return;stop();if(!final)onEnd();};
    recognition.start(); timer=env.setTimeout(()=>{if(closed)return;stop();onEnd();},10000);
    // Independent local audio analyser; late permission resolution must release the stream.
    if(!mobileBrowser(env)&&env.navigator?.mediaDevices?.getUserMedia)env.navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false}).then(s=>{if(closed){s.getTracks().forEach(t=>t.stop());return;}stream=s;const AC=env.AudioContext||env.webkitAudioContext;if(!AC){s.getTracks().forEach(t=>t.stop());return;}context=new AC();const analyser=context.createAnalyser();analyser.fftSize=256;context.createMediaStreamSource(s).connect(analyser);const data=new Uint8Array(analyser.frequencyBinCount);context.resume?.().catch(()=>{});const tick=()=>{if(closed)return;analyser.getByteFrequencyData(data);onBars(spectrumBars(data.subarray(0,64)));frame=env.requestAnimationFrame(tick);};tick();}).catch(()=>{/* Recognition remains available; waveform stays quiet. */});
  }catch{stop();onError('Could not start listening. Type your command instead.');}
  return stop;
}
