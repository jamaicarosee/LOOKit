// Shared native recognition lifecycle: no second microphone, no audio upload by LOOKIT.
export function recognize({locale='en-PH',onEvent=()=>{},onFinal=()=>{},onFailure=()=>{},onEnd=()=>{}},env=globalThis){
 const R=env.SpeechRecognition||env.webkitSpeechRecognition;
 let r,timer,done=false;
 const event=(name,detail)=>onEvent(name,detail);
 const finish=(kind,value)=>{
  if(done)return;done=true;env.clearTimeout?.(timer);
  try{r?.abort()}catch{}
  event(kind,kind==='failed'?value:undefined);
  if(kind==='complete')onFinal(value.text,value.confidence);
  else if(kind==='failed')onFailure(value);
  else if(kind==='ended')onEnd();
 };
 const cancel=()=>finish('cancelled');
 if(!R){finish('failed','recognition_unavailable');return cancel;}
 try{
  r=new R();r.lang=locale;r.continuous=false;r.interimResults=false;r.maxAlternatives=1;
  for(const name of ['start','audiostart','soundstart','speechstart','speechend','soundend','audioend'])r['on'+name]=()=>{if(!done)event(name)};
  r.onresult=e=>{
   if(done)return;
   for(let i=e.resultIndex??0;i<(e.results?.length??0);i++){
    const result=e.results[i];if(!result?.isFinal)continue;
    const text=String(result[0]?.transcript||'').trim();
    if(!text){finish('failed','empty_transcript');return;}
    if(text.length>200){finish('failed','command_too_long');return;}
    const confidence=result[0]?.confidence;
    finish('complete',{text,confidence});return;
   }
  };
  r.onerror=e=>finish('failed',String(e?.error||'recognition_error').replace(/[^a-z-]/gi,'').slice(0,40)||'recognition_error');
  r.onend=()=>finish('ended');
  event('recognition_requested');
  timer=env.setTimeout(()=>finish('failed','recognition_timeout'),15000);
  r.start();
 }catch{finish('failed','recognition_start_failed');}
 return cancel;
}
