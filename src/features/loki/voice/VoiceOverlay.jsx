import React from 'react';
import logo from '../../../assets/loki.png';
import './voice.css';
export default function VoiceOverlay({phase,bars,message,activity=false}){
 return <div className="loki-voice-float" role="status" aria-live="polite">
 <span className="sr-only">{phase==='listening'?(activity?'Sound detected':'Listening'):phase==='processing'?'Processing':phase==='speaking'?'Speaking':message}</span>
 <div className="loki-voice-stage" data-phase={phase} data-activity={activity?'sound':'idle'} aria-hidden="true">
 <div className="loki-wave">{bars.map((v,i)=><i key={i} style={{height:`${4+v*36}px`}}/>)}</div>
 <div className="loki-orb"><img src={logo} alt=""/><svg className="loki-morph" viewBox="0 0 100 100"><path className="loki-letter" d="M32 24 C32 40 32 55 32 70 C44 70 56 70 68 70"/><circle className="loki-spinner" cx="50" cy="50" r="27"/></svg></div>
 <div className="loki-wave">{[...bars].reverse().map((v,i)=><i key={i} style={{height:`${4+v*36}px`}}/>)}</div></div>
 </div>;
}
