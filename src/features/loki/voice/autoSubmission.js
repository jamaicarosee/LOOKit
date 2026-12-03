// Recognition confidence is advisory, never authorization.
export function voiceDecision(data, confidence) {
 if(data?.provider!=='loki'||data.status!=='interpreted')return 'none';
 const type=data.action?.type;
 if(['NO_ACTION','SHOW_SEARCH_RESULTS','REQUEST_CLARIFICATION'].includes(type))return 'none';
 if(!['SHOW_LOCATION','OPEN_STAFF_PROFILE','SHOW_FLOOR','RETURN_TO_MAP','OPEN_STAFF_DIRECTORY','SET_ORIGIN','SET_DESTINATION','START_NAVIGATION'].includes(type))return 'none';
 return ['SHOW_LOCATION','SHOW_FLOOR'].includes(type)&&Number.isFinite(confidence)&&confidence>=.85&&data.requires_confirmation===false?'auto':'confirm';
}
