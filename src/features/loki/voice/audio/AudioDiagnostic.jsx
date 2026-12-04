import React,{useEffect,useRef,useState} from 'react';
import {captureAudio} from './capture.js';
import {testRecognition} from './recognitionDiagnostic.js';
const zero=()=>Array(13).fill(0);
export default function AudioDiagnostic(){
 const [state,setState]=useState('idle'),[bars,setBars]=useState(zero),[report,setReport]=useState(null),[url,setUrl]=useState(''),[copy,setCopy]=useState(''),[playback,setPlayback]=useState('not tested');
 const cancel=useRef(()=>{}),objectUrl=useRef(''),epoch=useRef(0);
 const releaseUrl=()=>{if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);objectUrl.current='';};
 useEffect(()=>{const hidden=()=>{if(document.hidden)cancel.current();};document.addEventListener('visibilitychange',hidden);return()=>{document.removeEventListener('visibilitychange',hidden);epoch.current++;cancel.current();releaseUrl();};},[]);
 const start=mode=>{const id=++epoch.current;cancel.current();releaseUrl();setUrl('');setBars(zero());setCopy('');setPlayback('not tested');setState('initializing');setReport({mode,status:'initializing'});
 const update=r=>{if(id===epoch.current){setReport(r);setState(r.status);}};
 cancel.current=mode==='recognition'?testRecognition(update):captureAudio({mode,onReport:update,onBars:b=>{if(id===epoch.current)setBars(b)},onComplete:({blob,report:r})=>{if(id!==epoch.current)return;update(r);if(blob.size){objectUrl.current=URL.createObjectURL(blob);setUrl(objectUrl.current);}}});};
 const busy=['initializing','requesting_microphone','initializing_audio','listening','recording_only'].includes(state);
 const copyReport=async()=>{try{await navigator.clipboard.writeText(JSON.stringify({...report,playback},null,2));setCopy('Copied');}catch{setCopy('Copy unavailable; select the report text manually.');}};
 const style={border:'1px solid #b5c8da',borderRadius:8,padding:'10px 12px',margin:'4px',background:'#eef5fc',color:'#0b2545'};
 return <main style={{maxWidth:640,margin:'24px auto',padding:20,color:'#0b2545',overflowWrap:'anywhere'}}><h1 style={{fontSize:24,fontWeight:700}}>Loki audio diagnostics v2</h1><p>Run each test separately. Recording and analysis stay in this tab. Native recognition may use your browser provider; its transcript is not retained or submitted to LOOKIT. No commands are executed.</p><p>Speak a short phrase when listening starts. Recorder-only runs for 10 seconds, even without a working analyzer.</p>
 <div>{[['combined','Combined test'],['recording','Recorder only'],['analyzer','Analyzer only'],['recognition','Native recognition only']].map(([m,label])=><button key={m} style={style} disabled={busy} onClick={()=>start(m)}>{label}</button>)}<button style={style} disabled={!busy} onClick={()=>cancel.current()}>Stop test</button></div>
 <p role="status" style={{fontWeight:600}}>Status: {state}</p><div aria-hidden="true" style={{display:'flex',alignItems:'center',justifyContent:'center',height:64,gap:5}}>{bars.map((v,i)=><i key={i} style={{width:4,height:4+v*48,background:'#2588D7',borderRadius:3}}/>)}</div>
 <p>Peak RMS: {report?.peakRms??'—'} · Samples: {report?.frames??'—'}</p>{url&&<><audio controls src={url} onPlaying={()=>setPlayback('playing')} onEnded={()=>setPlayback('completed')} onError={()=>setPlayback('failed')}/><p>Listen to the recording. Is your speech audible? Report that separately.</p></>}
 {report&&<><button style={style} onClick={copyReport}>Copy report</button><span role="status">{copy}</span><pre style={{whiteSpace:'pre-wrap',background:'#f0f4f8',padding:12,userSelect:'text'}}>{JSON.stringify({...report,playback},null,2)}</pre></>}<p><a href="/">Return to LOOKIT</a></p></main>;
}
