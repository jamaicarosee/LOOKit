// Explicitly separate native recognition test; never opens a second microphone stream.
// Transcript is deliberately not retained or sent to LOOKIT's command API.
export function testRecognition(onReport,env=globalThis){
 const R=env.SpeechRecognition||env.webkitSpeechRecognition;
 const origin=env.performance.now();let done=false,r,timer;
 const report={mode:'recognition',status:'initializing',supported:!!R,events:[],transcriptLength:0,confidence:null};
 const event=(name,detail)=>{if(report.events.length<40)report.events.push({ms:Math.round(env.performance.now()-origin),name,...(detail?{detail}:{})});onReport({...report,events:report.events.map(e=>({...e}))});};
 const end=(status,error)=>{if(done)return;done=true;env.clearTimeout(timer);report.status=status;if(error)report.error=error;try{r?.abort()}catch{};event(status,error);};
 if(!R){end('failed','recognition_unavailable');return ()=>{};}
 try{r=new R();r.lang='en-PH';r.continuous=false;r.interimResults=false;r.maxAlternatives=1;
 for(const name of ['start','audiostart','soundstart','speechstart','speechend','soundend','audioend'])r['on'+name]=()=>{if(!done)event(name)};
 r.onresult=e=>{if(done)return;const x=e.results[e.resultIndex];if(!x?.isFinal)return;report.transcriptLength=String(x[0]?.transcript||'').trim().length;report.confidence=Number.isFinite(x[0]?.confidence)?x[0].confidence:null;end(report.transcriptLength?'complete':'failed',report.transcriptLength?undefined:'empty_transcript');};
 r.onerror=e=>end('failed',String(e.error||'recognition_error').replace(/[^a-z-]/gi,'').slice(0,40));r.onend=()=>end('failed','ended_without_result');
 report.status='listening';event('recognition_requested');timer=env.setTimeout(()=>end('failed','recognition_timeout'),15000);r.start();
 }catch{end('failed','recognition_start_failed');}
 return ()=>end('cancelled');
}
