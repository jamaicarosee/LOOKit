// Simulation only: traverse the already validated route, never synthesize live GPS.
const valid=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
const floorOK=f=>Number.isInteger(f)&&f>=1&&f<=6;
const meters=(a,b)=>Math.hypot((b[0]-a[0])*Math.cos((a[1]+b[1])*Math.PI/360),b[1]-a[1])*Math.PI/180*6371008.8;
export function walkingPlan(route,pwd=false){
 if(!route||!valid(route.start?.coordinate)||!valid(route.end?.coordinate)||!floorOK(route.start.floor)||!floorOK(route.end.floor))throw Error('Invalid simulation route.');
 const legs=route.legs||[], stairs=route.stairMarkers||[], segments=[];
 if(stairs.length%2 || (pwd&&(stairs.length||route.start.floor!==1||route.end.floor!==1)))throw Error('Ineligible stairs.');
 let floor=route.start.floor,point=route.start.coordinate,li=0,time=0;
 const add=(a,b,seconds,toFloor,kind)=>{if(!valid(a)||!valid(b)||!Number.isFinite(seconds)||seconds<0)throw Error('Invalid simulation segment.');if(seconds>0){segments.push({a,b,floor,toFloor,kind,start:time,end:time+seconds});time+=seconds;}point=b;floor=toFloor;};
 const near=(a,b)=>valid(a)&&valid(b)&&meters(a,b)<=1;
 const consume=()=>{if(legs[li]?.floor!==floor)return;const cs=legs[li++].coords;if(!cs?.length||!cs.every(valid)||!near(point,cs[0]))throw Error('Discontinuous walking leg.');for(let i=1;i<cs.length;i++)add(cs[i-1],cs[i],meters(cs[i-1],cs[i])/1.2,floor,'walk');point=cs.at(-1);};
 for(let i=0;i<stairs.length;i+=2){const a=stairs[i],b=stairs[i+1];if(a.floor!==floor||b.floor!==a.toFloor||b.toFloor!==floor||!floorOK(b.floor)||Math.abs(b.floor-floor)!==1)throw Error('Invalid floor transition.');if(!near(point,a.coordinate))consume();else if(legs[li]?.floor===floor&&near(legs[li].coords?.at(-1),a.coordinate))consume();if(!near(point,a.coordinate)||!valid(b.coordinate))throw Error('Unconnected staircase.');add(a.coordinate,b.coordinate,Math.hypot(meters(a.coordinate,b.coordinate),3)/0.6,b.floor,'stairs');}
 if(li<legs.length)consume();if(li!==legs.length||floor!==route.end.floor||!near(point,route.end.coordinate))throw Error('Unconnected destination.');
 return {segments,total:time,end:route.end,start:route.start};
}
export function walkingFrame(plan,elapsed){
 const t=Math.max(0,Math.min(plan.total,elapsed));const s=plan.segments.find(s=>t<s.end);
 if(!s)return {point:plan.end.coordinate,floor:plan.end.floor,kind:'arrived',done:true};
 const k=(t-s.start)/(s.end-s.start);return {point:s.kind==='stairs'?s.a:s.a.map((v,i)=>v+(s.b[i]-v)*k),floor:s.floor,kind:s.kind,toFloor:s.toFloor,done:false};
}
