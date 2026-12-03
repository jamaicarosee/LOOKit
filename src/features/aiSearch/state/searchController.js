// In-memory, per-mounted-search state. No result cache: identical text may mean different things.
export const IDLE = Object.freeze({status:'idle',open:false,query:'',matches:[],notice:null,error:null,
  fallbackUsed:false,provider:null,answerStatus:null,message:null,warnings:[],language:null,
  hasContext:false,awaitingClarification:false,canRetry:false});
const clean = value => String(value ?? '').replace(/\s+/g,' ').trim();
const sessionPattern = /^[A-Za-z0-9_-]{43}$/;
const warningMessages = {
  departments_unavailable:'Department information is temporarily unavailable.',
  location_links_unavailable:'Some assigned office links cannot be verified right now.',
  staff_unavailable:'Staff information is temporarily unavailable.',
};
// Explicit credentials prevent a shared Axios interceptor from switching accounts mid-request.
export function searchRequest(query,{signal,limit=5,sessionId=null,preferredLanguage='en',accessToken=null}={}) {
  return {body:{query,limit,session_id:sessionId,preferred_language:preferredLanguage},
    config:{signal,timeout:28000,skipSessionAuth:true,headers:accessToken?{Authorization:`Bearer ${accessToken}`}:{}}};
}
export function authScope({user,session,profile,authLoading,isAuthenticated}) {
  if (authLoading || (session?.user?.id && session.user.id !== user?.id) || (profile?.id && profile.id !== user?.id)) return 'pending';
  return isAuthenticated && user?.id && session && profile?.is_active !== false
    ? `user:${user.id}` : 'guest';
}
export function contextReply(query) {
  return /^(?:yes(?: please)?|no|nope|oo|opo|hindi|ayaw|(?:the |option |number )?(?:[1-5]|first|second|third|fourth|fifth|una|pangalawa|pangatlo)(?: one)?|what floor|which floor|anong floor|anong palapag|where is (?:their|his|her) office|nasaan ang opisina niya)[?!.]?$/i.test(clean(query));
}
// Keep the original keyword suggestions for plain destination names, but do not let
// them intercept explicit questions or a pending conversation's follow-up.
export function preferSmartSearch(query,state) {
  const q=clean(query);
  return !!state.awaitingClarification || !!state.hasContext&&contextReply(q) ||
    /^(?:hi|hello|hey|thanks|thank you|salamat|kumusta|kamusta)[!?.]*$/i.test(q) ||
    /^(?:where|what|who|which|how|nasaan|naasan|saan|ano|sino|anong|hanapin|pakihanap|find|search for|tell me|show me)\b/i.test(q);
}
export function resultAction(state,index) {
  if(state.status!=='ready'&&state.status!=='rate_limited') return 'none';
  if(!Number.isInteger(index)||index<0||index>=state.matches.length) return 'none';
  if(state.answerStatus==='clarification') return state.awaitingClarification&&index<5?'clarify':'none';
  if(state.provider==='loki'&&!['interpreted','missing_data'].includes(state.answerStatus)) return 'none';
  return 'pick';
}
export function verifiedStaffRoom(item, locations) {
  if (typeof item?.room_code !== 'string' || !item.room_code) return null;
  const matches = locations.filter(loc => loc.type === 'room' && String(loc.id) === item.room_code);
  return matches.length === 1 ? matches[0] : null;
}
export function createSearchController({request,keywordSearch,isCanceled=()=>false,online=()=>true,now=Date.now,scope='guest'}) {
  let state=IDLE, token=null, epoch=0, controller=null, lastQuery='', lastSubmit=-Infinity, cooldown=0;
  const listeners=new Set();
  const publish=next=>{state=next; listeners.forEach(fn=>fn());};
  const cancel=()=>{epoch++; controller?.abort(); controller=null;};
  const clearContext=()=>{token=null;};
  const reset=()=>{cancel();clearContext();lastQuery='';lastSubmit=-Infinity;publish(IDLE);};
  const close=()=>{
    // In-flight cancellation can still have advanced server state; abandon that token.
    if(state.status==='loading') clearContext();
    cancel();publish({...state,open:false,status:state.status==='loading'?'idle':state.status,
      hasContext:!!token,awaitingClarification:!!token&&state.answerStatus==='clarification'});
  };
  const submit=async(raw,{selection=false,force=false}={})=>{
    const query=clean(raw);
    if(scope==='pending'||state.status==='loading') return;
    if(!selection&&!force&&now()-lastSubmit<800) return;
    if(selection&&(!token||!state.awaitingClarification||!state.open)) return;
    lastQuery=query;
    if(query.length>200||query.length<2&&!(token&&state.awaitingClarification&&/^[1-5]$/.test(query))) {
      cancel();publish({...IDLE,open:true,status:'error',query,error:'Enter 2–200 characters, or select a displayed clarification option.',hasContext:!!token,awaitingClarification:!!token&&state.awaitingClarification});return;
    }
    if(!online()) {cancel();publish({...IDLE,open:true,status:'error',query,error:'AI Smart Search requires an internet connection.',canRetry:!token&&!contextReply(query)});clearContext();return;}
    const contextual=selection||contextReply(query)||!!token&&state.awaitingClarification;
    cancel();const id=epoch;const ctrl=new AbortController();controller=ctrl;lastSubmit=now();
    const active=()=>id===epoch;
    const fallback=async(wait)=>{
      // Never turn a contextual reply into a keyword destination.
      const matches=contextual?[]:await keywordSearch(query).catch(()=>[]);
      if(!active()) return;
      clearContext();publish({...IDLE,open:true,status:'rate_limited',query,matches,fallbackUsed:!contextual,
        notice:contextual?`Too many searches. Repeat the original question in ${wait}s.`:`Too many searches. Showing keyword matches; try Smart search again in ${wait}s.`});
    };
    publish({...IDLE,open:true,status:'loading',query,provider:state.provider});
    const wait=Math.ceil((cooldown-now())/1000);
    if(wait>0){await fallback(wait);return;}
    try {
      const data=await request(query,{signal:ctrl.signal,sessionId:token});
      if(!active()) return;
      const provider=data.provider==='loki'?'loki':data.provider==='gemini'?'gemini':null;
      token=provider==='loki'&&sessionPattern.test(data.session_id||'')?data.session_id:null;
      const matches=Array.isArray(data.matches)?data.matches:[];
      // Never drop/reorder an option: the backend interprets the displayed ordinal.
      if(matches.some(m=>!m||!['location','staff'].includes(m.category)||!m.item||m.id==null)) {
        clearContext();publish({...IDLE,open:true,status:'error',query,error:'Search returned an invalid result. Please repeat the question.'});return;
      }
      // A guest must never display staff results, even if an unexpected server response includes them.
      const safeMatches=scope==='guest'?matches.filter(m=>m.category!=='staff'):matches;
      if(safeMatches.length!==matches.length){clearContext();publish({...IDLE,open:true,status:'error',query,error:'Search access changed. Please try again.'});return;}
      const message=typeof data.message==='string'?data.message:null;
      publish({...IDLE,open:true,status:'ready',query,matches:safeMatches,provider,
        answerStatus:data.status||null,language:data.language||null,message,
        fallbackUsed:!!data.fallback_used,notice:data.fallback_used&&provider!=='loki'?(message||'Smart search is unavailable, so keyword matching was used.'):null,
        warnings:(Array.isArray(data.catalog_warnings)?data.catalog_warnings:[]).map(w=>warningMessages[w]).filter(Boolean),
        hasContext:!!token,awaitingClarification:!!token&&data.status==='clarification'});
    } catch(err) {
      if(!active()||isCanceled(err)) return;
      if(err.kind==='rate_limited'){const seconds=Number(err.retryAfter)||30;cooldown=now()+seconds*1000;await fallback(seconds);return;}
      // A failed transport may have advanced the server-side conversation.
      clearContext();publish({...IDLE,open:true,status:'error',query,canRetry:!contextual,error:contextual?'The previous selection could not be completed. Repeat the original question.':err.message||'Smart search failed.'});
    }
  };
  const select=index=>{
    if(!Number.isInteger(index)||index<0||index>=Math.min(5,state.matches.length)||!state.awaitingClarification||!state.open) return;
    return submit(String(index+1),{selection:true});
  };
  const selectionGuard=()=>{const id=epoch;return ()=>id===epoch;};
  return {getSnapshot:()=>state,subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},submit,select,close,reset,
    retry:()=>state.canRetry?submit(lastQuery,{force:true}):undefined,showNotice:notice=>publish({...state,notice}),selectionGuard};
}
