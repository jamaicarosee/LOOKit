// Recognition confidence is advisory, never authorization.
const executable = new Set(['SHOW_LOCATION','OPEN_STAFF_PROFILE','SHOW_FLOOR','RETURN_TO_MAP','OPEN_STAFF_DIRECTORY','SET_ORIGIN','SET_DESTINATION','START_NAVIGATION']);
export function voiceDecision(data, confidence) {
 if(data?.provider!=='loki'||data.status!=='interpreted'||!executable.has(data.action?.type))return 'none';
 // Never silently bypass a server requirement (including a stale backend).
 if(data.requires_confirmation!==false)return 'repeat';
 return Number.isFinite(confidence)&&confidence>=.85&&confidence<=1?'auto':'repeat';
}
