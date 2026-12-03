import {speechLanguage} from './voicePolicy.js';
export function browserSpeak(text,language,onEnd,env=globalThis){
 const synth=env.speechSynthesis,U=env.SpeechSynthesisUtterance;if(!synth||!U){onEnd(false);return ()=>{};}
 const utterance=new U(text);utterance.lang=speechLanguage(language);utterance.rate=.95;
 // Only local voices for private feedback; absence means text-only.
 const voices=synth.getVoices().filter(v=>v.localService);const v=voices.find(v=>v.lang.toLowerCase()===utterance.lang.toLowerCase())||voices.find(v=>v.lang.startsWith(utterance.lang.split('-')[0]));if(!v){onEnd(false);return ()=>{};}
 utterance.voice=v;utterance.onend=()=>onEnd(true);utterance.onerror=()=>onEnd(false);try{synth.speak(utterance);}catch{onEnd(false);}return ()=>{utterance.onend=utterance.onerror=null;synth.cancel();};
}
