import React,{useEffect,useRef,useState} from 'react';
import VoiceOverlay from '../VoiceOverlay';
import {captureAudio} from './capture.js';
export default function AudioDiagnostic(){
 const [state,setState]=useState('idle'),[bars,setBars]=useState(Array(13).fill(0)),[report,setReport]=useState(null),[url,setUrl]=useState('');
 const cancel=useRef(()=>{}),objectUrl=useRef('');
 const clear=()=>{cancel.current();if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);objectUrl.current='';setUrl('');setReport(null);setBars(Array(13).fill(0));};
 useEffect(()=>{const hidden=()=>{if(document.hidden){cancel.current();setState('stopped');}};document.addEventListener('visibilitychange',hidden);return()=>{document.removeEventListener('visibilitychange',hidden);cancel.current();if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);};},[]);
 const start=()=>{clear();cancel.current=captureAudio({onState:setState,onBars:setBars,onError:setState,onComplete:({blob,report:r})=>{setReport(r);setState('complete');if(blob.size){objectUrl.current=URL.createObjectURL(blob);setUrl(objectUrl.current);}}});};
 const busy=state==='listening'||state==='requesting_microphone';
 return <main style={{maxWidth:520,margin:'32px auto',padding:20,color:'#0b2545'}}><h1>Loki microphone diagnostics</h1><p>Local test only. Your microphone recording stays in this tab, is not uploaded, and cannot execute commands. Speak a short phrase after tapping Start.</p><button type="button" disabled={busy} onClick={start}>Start microphone test</button>{' '}<button type="button" onClick={()=>{clear();setState('stopped');}}>Stop / clear</button><p role="status">{state}</p>{busy&&<VoiceOverlay phase="listening" bars={bars}/>} {report&&<><pre>{JSON.stringify(report,null,2)}</pre>{url&&<audio controls src={url}/>}<p>Play the recording to check whether your words are audible. Share only the report above, not the recording.</p></>}<p><a href="/">Return to LOOKIT</a></p></main>;
}
