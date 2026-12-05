// Opt-in in-memory diagnostic. Never store transcript, tokens, staff details or audio.
export function createVoiceTrace(publish,now=()=>performance.now()){
 let origin=now(),events=[];
 const emit=()=>publish({version:'6.5.4',events:events.map(e=>({...e}))});
 return {reset(){origin=now();events=[];emit()},add(name,metadata={}){
  if(events.length>=80)return;
  const event={ms:Math.round(now()-origin),name};
  for(const key of ['length','confidence','httpStatus','bytes','frames'])if(Number.isFinite(metadata[key]))event[key]=metadata[key];
  if(typeof metadata.code==='string'&&/^[a-zA-Z0-9_-]{1,50}$/.test(metadata.code))event.code=metadata.code;
  if(typeof metadata.active==='boolean')event.active=metadata.active;
  if(['audio/mpeg','audio/mp3','audio/wav','audio/mp4','application/octet-stream'].includes(metadata.mediaType))event.mediaType=metadata.mediaType;
  events.push(event);emit();
 }};
}
