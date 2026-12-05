// Opt-in in-memory diagnostic. Never store transcript, tokens, staff details or audio.
export function createVoiceTrace(publish,now=()=>performance.now()){
 let origin=now(),events=[];
 const emit=()=>publish({version:'6.5.2',events:events.map(e=>({...e}))});
 return {reset(){origin=now();events=[];emit()},add(name,metadata={}){
  if(events.length>=80)return;
  const event={ms:Math.round(now()-origin),name};
  for(const key of ['length','confidence','httpStatus'])if(Number.isFinite(metadata[key]))event[key]=metadata[key];
  if(typeof metadata.code==='string'&&/^[a-zA-Z0-9_-]{1,50}$/.test(metadata.code))event.code=metadata.code;
  events.push(event);emit();
 }};
}
