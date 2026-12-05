// Local preview only. Never mutate the cached graph or persist GPS coordinates.
export function navigationUpdate(x, compute) {
  const state=(status,message,route=null)=>({status,message,route});
  const {session,mode,destination,pwd,floor,fix,result,base,now}=x;
  if(!session || mode==='off'||session.mode!==mode||session.destination!==destination||session.pwd!==pwd)return state('Idle','Start navigation with a valid fix.');
  if(!result?.ok||!fix||!base||!Number.isFinite(now)||now-fix.timestamp>30000||fix.timestamp>now+1000)return state('Paused',result?.reason||'Waiting for a fresh valid GPS reading.');
  try {
    const route=compute(base,fix,floor,pwd,destination,now);
    if(!route||!Number.isFinite(route.distanceMeters)||route.distanceMeters<0)throw new Error('Invalid route.');
    const end=route.end?.coordinate;
    const rad=Math.PI/180;
    const distance=Array.isArray(end)&&end.length===2&&end.every(Number.isFinite)?Math.hypot((end[0]-fix.point[0])*Math.cos(fix.point[1]*rad),end[1]-fix.point[1])*rad*6371008.8:Infinity;
    if(route.end?.floor===floor&&fix.accuracy<=5&&route.distanceMeters<=3&&distance<=3)return state('Near destination','Confirm that you have arrived.',route);
    return state('Navigating','Route updated from current position.',route);
  }catch(e){return state('Paused',e.message||'No eligible route.');}
}
