import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {apiClient} from '../../../services/apiClient';
import {useAuth} from '../../login/context/AuthContext';
import {authScope} from '../../aiSearch/state/searchController';
import {dispatchAction} from '../actions/actionDispatcher';
import {listen} from './speechRecognition';
import {browserSpeak} from './speechPlayback';
import {premiumPhrase,spectrumBars} from './voicePolicy';
import {voiceDecision} from './autoSubmission';
import VoiceOverlay from './VoiceOverlay';
import {createNoticeController,voiceNoticeText} from './voiceNotice';
import './voice.css';
const emptyBars=()=>Array(13).fill(0);
export default function VoiceAssistant({handlers,screen,enabled}){
 const auth=useAuth(),scope=authScope(auth),[open,setOpen]=useState(false),[phase,setPhase]=useState('idle'),[bars,setBars]=useState(emptyBars),[notification,setNotification]=useState(''),[consent,setConsent]=useState(false);
 const notices=useRef(null);if(!notices.current)notices.current=createNoticeController(setNotification);
 const latest=useRef({scope,screen,handlers,enabled,auth}),epoch=useRef(0),active=useRef(false),cleanup=useRef(()=>{}),request=useRef(null),audio=useRef(()=>{}),timer=useRef(null),disclosed=useRef(false);
 useLayoutEffect(()=>{latest.current={scope,screen,handlers,enabled,auth};});
 const stop=()=>{epoch.current++;active.current=false;clearTimeout(timer.current);cleanup.current();cleanup.current=()=>{};request.current?.abort();audio.current();audio.current=()=>{};};
 const close=()=>{stop();setConsent(false);setOpen(false);setPhase('idle');setBars(emptyBars());};
 useLayoutEffect(()=>{close();notices.current.clear();},[scope,enabled]);
 useEffect(()=>()=>{stop();notices.current.dispose();},[]);
 useLayoutEffect(()=>{if(consent)close();},[screen]);
 const finish=id=>{if(id===epoch.current)close();};
 const notice=(text,id)=>{if(id!==epoch.current)return;close();notices.current.show(text);};
 const speak=async(text,phrase,id,token)=>{
  if(id!==epoch.current)return;setPhase('speaking');setBars(emptyBars());
  // A watchdog releases the overlay even when a browser voice never emits onend.
  timer.current=setTimeout(()=>finish(id),25000);
  const done=()=>finish(id);
  const local=()=>{if(id!==epoch.current)return;let ended=false;const dispose=browserSpeak(text,'en',ok=>{ended=true;if(ok===false)notice(text,id);else done();});if(ended)dispose();else audio.current=dispose;};
  if(!phrase||!token){local();return;}
  try{const controller=new AbortController();request.current=controller;const res=await apiClient.post('/api/loki-ai/speech',{phrase},{signal:controller.signal,skipSessionAuth:true,headers:{Authorization:`Bearer ${token}`},responseType:'blob',timeout:12000});if(id!==epoch.current)return;
   const url=URL.createObjectURL(res.data),player=new Audio(url);let context,frame,disposed=false;
   const dispose=()=>{if(disposed)return;disposed=true;player.pause();player.onended=player.onerror=null;cancelAnimationFrame(frame);context?.close()?.catch(()=>{});URL.revokeObjectURL(url);};audio.current=dispose;
   try{const AC=window.AudioContext||window.webkitAudioContext;if(AC){context=new AC();const analyser=context.createAnalyser();analyser.fftSize=256;context.createMediaElementSource(player).connect(analyser);analyser.connect(context.destination);await context.resume();const values=new Uint8Array(analyser.frequencyBinCount);const tick=()=>{if(disposed||id!==epoch.current)return;analyser.getByteFrequencyData(values);setBars(spectrumBars(values.subarray(0,64)));frame=requestAnimationFrame(tick);};tick();}}catch{dispose();local();return;}
   if(id!==epoch.current){dispose();return;}player.onended=()=>{dispose();done();};player.onerror=()=>{dispose();local();};try{await player.play();}catch{dispose();local();}
  }catch{local();}
 };
 const submit=async(query,confidence,id,initial)=>{
  const current=()=>id===epoch.current&&latest.current.scope===initial.scope&&latest.current.screen===initial.screen&&latest.current.enabled;
  if(!current()){finish(id);return;}setPhase('processing');setBars(emptyBars());
  const token=initial.scope.startsWith('user:')?initial.auth.session?.access_token:null;
  try{if(initial.scope.startsWith('user:')&&!token)throw Error('auth');const controller=new AbortController();request.current=controller;
   const {data}=await apiClient.post('/api/loki-ai/command',{query,input_mode:'voice',preferred_language:'taglish'},{signal:controller.signal,skipSessionAuth:true,headers:token?{Authorization:`Bearer ${token}`}:{},timeout:28000});
   if(!current()){finish(id);return;}const decision=voiceDecision(data,confidence);let result=null;
   if(decision==='repeat'){notice('Please repeat your command clearly. No action was taken.',id);return;}
   if(decision==='auto'){
    if(!current()){finish(id);return;}
    result=await dispatchAction(data,{authenticated:initial.scope.startsWith('user:'),handlers:latest.current.handlers,current,inputMode:'voice'});
   }
   if(id!==epoch.current)return;const text=result?.message||data.message||'No response available.';
   // Preserve essential clarification/list/error information without blocking the map.
   if((!result&&data.status!=='conversation')||result?.ok===false){notice(voiceNoticeText(text,data.matches||[]),id);return;}
   await speak(text,premiumPhrase(data,result),id,token);
  }catch{notice('Voice command unavailable. Try regular search.',id);}
 };
 const start=()=>{const initial=latest.current;if(!initial.enabled||initial.scope==='pending')return;if(!disclosed.current){setConsent(true);active.current=true;return;}notices.current.clear();stop();active.current=true;setOpen(true);setPhase('listening');setBars(emptyBars());const id=epoch.current;
  // Deferral lets the listener return its cleanup function before a synchronous error is handled.
  cleanup.current=listen({language:'taglish',onBars:v=>{if(id===epoch.current)setBars(v);},onTranscript:(t,c)=>{if(id===epoch.current)void submit(t,c,id,initial);},onError:m=>queueMicrotask(()=>notice(m,id)),onEnd:()=>notice('No speech detected. Tap the microphone to try again.',id)});
 };
 useEffect(()=>{const toggle=()=>{if(active.current)close();else start();};const key=e=>{if(e.key==='Escape'){if(active.current)close();notices.current.clear();}};window.addEventListener('lookit:loki-voice',toggle);window.addEventListener('keydown',key);return()=>{window.removeEventListener('lookit:loki-voice',toggle);window.removeEventListener('keydown',key);};},[enabled,scope,screen]);
 return enabled?<>{consent&&<section className="loki-voice-consent" aria-label="Microphone privacy"><p>Speech recognition may send audio to your browser provider. LOOKIT does not store microphone audio.</p><div><button type="button" onClick={close}>Cancel</button><button type="button" onClick={()=>{disclosed.current=true;setConsent(false);start();}}>Continue</button></div></section>}{open&&<VoiceOverlay phase={phase} bars={bars}/>}<div className="loki-voice-notice" role="status" aria-live="polite" aria-atomic="true">{notification&&<div className="loki-voice-notice-content">{notification}</div>}</div></>:null;
}
