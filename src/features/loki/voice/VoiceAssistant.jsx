import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {apiClient} from '../../../services/apiClient';
import {useAuth} from '../../login/context/AuthContext';
import {authScope} from '../../aiSearch/state/searchController';
import {dispatchAction} from '../actions/actionDispatcher';
import {listen} from './speechRecognition';
import {mobileBrowser} from './audio/capture';
import {createVoiceTrace} from './recognition/trace';
import {createPlaybackManager,playbackErrorCode} from './audio/playbackManager';
import {browserSpeak} from './speechPlayback';
import {premiumPhrase,spectrumBars} from './voicePolicy';
import {voiceDecision} from './autoSubmission';
import VoiceOverlay from './VoiceOverlay';
import {createNoticeController,voiceNoticeText} from './voiceNotice';
import './voice.css';
const emptyBars=()=>Array(13).fill(0);
export default function VoiceAssistant({handlers,screen,enabled}){
 const auth=useAuth(),scope=authScope(auth),[open,setOpen]=useState(false),[phase,setPhase]=useState('idle'),[bars,setBars]=useState(emptyBars),[notification,setNotification]=useState(''),[consent,setConsent]=useState(false);
 const [recovery,setRecovery]=useState(null);
 const mobilePlayer=useRef(null);
 const [activity,setActivity]=useState(false),[report,setReport]=useState(null),[traceEnabled]=useState(()=>new URLSearchParams(window.location.search).get('lokiVoiceTrace')==='1');
 const trace=useRef(null);if(!trace.current)trace.current=createVoiceTrace(r=>{if(traceEnabled)setReport(r)});
 const record=(name,metadata)=>{if(traceEnabled)trace.current.add(name,metadata)};
 const notices=useRef(null);if(!notices.current)notices.current=createNoticeController(setNotification);
 const latest=useRef({scope,screen,handlers,enabled,auth}),epoch=useRef(0),active=useRef(false),cleanup=useRef(()=>{}),request=useRef(null),audio=useRef(()=>{}),timer=useRef(null),disclosed=useRef(false);
 useLayoutEffect(()=>{latest.current={scope,screen,handlers,enabled,auth};});
 const stop=()=>{epoch.current++;active.current=false;clearTimeout(timer.current);cleanup.current();cleanup.current=()=>{};request.current?.abort();audio.current();audio.current=()=>{};mobilePlayer.current?.dispose();mobilePlayer.current=null;};
 const close=()=>{stop();setConsent(false);setRecovery(null);setOpen(false);setPhase('idle');setBars(emptyBars());setActivity(false);};
 useLayoutEffect(()=>{close();notices.current.clear();if(traceEnabled)trace.current.reset();},[scope,enabled]);
 useEffect(()=>()=>{stop();notices.current.dispose();},[]);
 useLayoutEffect(()=>{if(consent)close();},[screen]);
 const finish=id=>{if(id===epoch.current)close();};
 const notice=(text,id)=>{if(id!==epoch.current)return;close();notices.current.show(text);};
 const speak=async(text,phrase,id,token)=>{
  if(id!==epoch.current)return;setPhase('speaking');setBars(emptyBars());record('speech_feedback');
  // A watchdog releases the overlay even when a browser voice never emits onend.
  timer.current=setTimeout(()=>finish(id),25000);
  const done=()=>finish(id);
  const recover=()=>{if(id!==epoch.current)return;audio.current();audio.current=()=>{};record('playback_recovery_available');clearTimeout(timer.current);setPhase('idle');setOpen(false);setRecovery({id,text});timer.current=setTimeout(()=>notice(text,id),30000);};
  const local=(failed=()=>notice(text,id))=>{if(id!==epoch.current)return;let ended=false;record('browser_voice_requested');const dispose=browserSpeak(text,'en',ok=>{ended=true;if(id!==epoch.current)return;record(ok===false?'browser_voice_failed':'browser_voice_completed');if(ok===false)failed();else done();});if(ended)dispose();else audio.current=dispose;};
  if(!phrase||!token){record('browser_voice_selected');local();return;}
  try{record('tts_requested');const controller=new AbortController();request.current=controller;const res=await apiClient.post('/api/loki-ai/speech',{phrase},{signal:controller.signal,skipSessionAuth:true,headers:{Authorization:`Bearer ${token}`},responseType:'blob',timeout:12000});if(id!==epoch.current)return;record('tts_received',{httpStatus:res.status,bytes:res.data?.size,mediaType:res.data?.type});
   if(mobileBrowser(window)){
    if(!mobilePlayer.current)mobilePlayer.current=createPlaybackManager({onBars:v=>{if(id===epoch.current)setBars(v)},record:(name,metadata)=>{if(id===epoch.current)record(name,metadata)}});
    mobilePlayer.current.play(res.data,{onEnd:done,onFailure:()=>{if(id!==epoch.current)return;clearTimeout(timer.current);timer.current=setTimeout(recover,8000);local(recover);}});return;
   }
   const url=URL.createObjectURL(res.data),player=new Audio(url);let context,frame,disposed=false;
   const dispose=()=>{if(disposed)return;disposed=true;player.pause();player.onended=player.onerror=null;cancelAnimationFrame(frame);context?.close()?.catch(()=>{});URL.revokeObjectURL(url);};audio.current=dispose;
   try{const AC=window.AudioContext||window.webkitAudioContext;if(AC&&!mobileBrowser(window)){context=new AC();const analyser=context.createAnalyser();analyser.fftSize=256;context.createMediaElementSource(player).connect(analyser);analyser.connect(context.destination);await context.resume();const values=new Uint8Array(analyser.frequencyBinCount);const tick=()=>{if(disposed||id!==epoch.current)return;analyser.getByteFrequencyData(values);setBars(spectrumBars(values.subarray(0,64)));frame=requestAnimationFrame(tick);};tick();}}catch{dispose();local();return;}
   if(id!==epoch.current){dispose();return;}player.onended=()=>{record('playback_completed');dispose();done();};player.onerror=()=>{record('playback_error');dispose();local();};try{await player.play();if(id===epoch.current)record('playback_started');}catch(error){if(id===epoch.current)record('playback_rejected',{code:playbackErrorCode(error)});dispose();local();}
  }catch(error){if(id===epoch.current)record('tts_failed',{httpStatus:error?.response?.status});local();}
 };
 const submit=async(query,confidence,id,initial)=>{
  const current=()=>id===epoch.current&&latest.current.scope===initial.scope&&latest.current.screen===initial.screen&&latest.current.enabled;
  if(!current()){if(id===epoch.current)record('stale_transcript');finish(id);return;}setPhase('processing');setBars(emptyBars());setActivity(false);record('command_requested',{length:query.length,confidence});
  const token=initial.scope.startsWith('user:')?initial.auth.session?.access_token:null;
  try{if(initial.scope.startsWith('user:')&&!token)throw Error('auth');const controller=new AbortController();request.current=controller;
   const {data}=await apiClient.post('/api/loki-ai/command',{query,input_mode:'voice',preferred_language:'taglish'},{signal:controller.signal,skipSessionAuth:true,headers:token?{Authorization:`Bearer ${token}`}:{},timeout:28000});
   if(!current()){if(id===epoch.current)record('stale_response');finish(id);return;}const decision=voiceDecision(data,confidence);record('command_received',{code:decision});let result=null;
   if(decision==='repeat'){notice('Please repeat your command clearly. No action was taken.',id);return;}
   if(decision==='auto'){
    if(!current()){finish(id);return;}
    record('dispatch_started');result=await dispatchAction(data,{authenticated:initial.scope.startsWith('user:'),handlers:latest.current.handlers,current,inputMode:'voice'});if(id===epoch.current)record(result?.ok?'dispatch_completed':'dispatch_rejected');
   }
   if(id!==epoch.current)return;const text=result?.message||data.message||'No response available.';
   // Preserve essential clarification/list/error information without blocking the map.
   if((!result&&data.status!=='conversation')||result?.ok===false){notice(voiceNoticeText(text,data.matches||[]),id);return;}
   await speak(text,premiumPhrase(data,result),id,token);
  }catch(error){if(id===epoch.current)record('command_failed',{httpStatus:error?.response?.status});notice('Voice command unavailable. Try regular search.',id);}
 };
 const start=()=>{const initial=latest.current;if(!initial.enabled||initial.scope==='pending')return;if(!disclosed.current){setConsent(true);active.current=true;return;}notices.current.clear();stop();active.current=true;setOpen(true);setPhase('listening');setBars(emptyBars());setActivity(false);if(traceEnabled)trace.current.reset();record('activation');const id=epoch.current;
  if(mobileBrowser(window)){mobilePlayer.current=createPlaybackManager({onBars:v=>{if(id===epoch.current)setBars(v)},record:(name,metadata)=>{if(id===epoch.current)record(name,metadata)}});mobilePlayer.current.prepare();record('listening_waveform_activity_only',{code:'native_recognition_exclusive'});}
  // Deferral lets the listener return its cleanup function before a synchronous error is handled.
  const dispose=listen({language:'taglish',onBars:v=>{if(id===epoch.current)setBars(v);},onActivity:v=>{if(id===epoch.current)setActivity(v);},onEvent:(name,code)=>{if(id===epoch.current)record(name,{code});},onTranscript:(t,c)=>{if(id===epoch.current)queueMicrotask(()=>{if(id===epoch.current)void submit(t,c,id,initial);});},onError:m=>queueMicrotask(()=>notice(m,id)),onEnd:()=>queueMicrotask(()=>notice('No speech detected. Tap the microphone to try again.',id))});
  if(id===epoch.current)cleanup.current=dispose;else dispose();
 };
 useEffect(()=>{const toggle=()=>{if(active.current)close();else start();};const key=e=>{if(e.key==='Escape'){if(active.current)close();notices.current.clear();}};window.addEventListener('lookit:loki-voice',toggle);window.addEventListener('keydown',key);return()=>{window.removeEventListener('lookit:loki-voice',toggle);window.removeEventListener('keydown',key);};},[enabled,scope,screen]);
 const retryPlayback=()=>{if(!recovery||recovery.id!==epoch.current)return;const {id,text}=recovery;setRecovery(null);setOpen(true);setPhase('speaking');clearTimeout(timer.current);timer.current=setTimeout(()=>notice(text,id),25000);record('playback_retry');mobilePlayer.current?.retry({onEnd:()=>finish(id),onFailure:()=>{if(id!==epoch.current)return;let ended=false;const dispose=browserSpeak(text,'en',ok=>{ended=true;if(id!==epoch.current)return;record(ok===false?'browser_voice_failed':'browser_voice_completed');if(ok===false)notice(text,id);else finish(id);});if(ended)dispose();else audio.current=dispose;}});};
 return enabled?<>{consent&&<section className="loki-voice-consent" aria-label="Microphone privacy"><p>Speech recognition may send audio to your browser provider. LOOKIT does not store microphone audio.</p><div><button type="button" onClick={close}>Cancel</button><button type="button" onClick={()=>{disclosed.current=true;setConsent(false);start();}}>Continue</button></div></section>}{recovery&&<section className="loki-voice-consent" aria-label="Voice playback recovery"><p>{recovery.text}</p><div><button type="button" onClick={close}>Dismiss</button><button type="button" onClick={retryPlayback}>Play voice</button></div></section>}{open&&<VoiceOverlay phase={phase} bars={bars} activity={activity}/>}<div className="loki-voice-notice" role="status" aria-live="polite" aria-atomic="true">{notification&&<div className="loki-voice-notice-content">{notification}</div>}</div>{traceEnabled&&<details style={{position:'fixed',top:90,right:8,zIndex:149,maxWidth:'min(360px,90vw)',background:'#fff',color:'#0b2545',padding:8,border:'1px solid #c9d9e8'}}><summary>Voice trace 6.5.4</summary><textarea aria-label="Copyable voice trace" readOnly value={JSON.stringify(report,null,2)} style={{width:'100%',height:180,fontSize:12}}/></details>}</>:null;
}
