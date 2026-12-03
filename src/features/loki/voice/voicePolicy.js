export const speechLanguage = lang => lang==='fil'?'fil-PH':lang==='taglish'?'en-PH':'en-US';
export function spectrumBars(values, count=13) {
  if(!values?.length)return Array(count).fill(0);
  return Array.from({length:count},(_,i)=>{const a=Math.floor(i*values.length/count),b=Math.max(a+1,Math.floor((i+1)*values.length/count));let sum=0;for(let j=a;j<b;j++)sum+=values[j]||0;return Math.min(1,sum/(b-a)/255);});
}
export function premiumPhrase(data,result) {
  if(data?.matches?.some(x=>x.category==='staff')||data?.action?.type==='OPEN_STAFF_PROFILE')return null;
  if(data?.status==='conversation')return 'greeting';
  if(data?.status==='clarification')return 'clarification';
  if(data?.status!=='interpreted')return 'failure';
  if(data.action?.type==='SHOW_SEARCH_RESULTS')return 'results';
  if(!result?.ok)return 'failure';
  return ({SHOW_LOCATION:'location',SET_ORIGIN:'origin',SET_DESTINATION:'destination',START_NAVIGATION:'navigation',SHOW_FLOOR:'floor',OPEN_STAFF_DIRECTORY:'directory',RETURN_TO_MAP:'map'})[data.action?.type]||null;
}
