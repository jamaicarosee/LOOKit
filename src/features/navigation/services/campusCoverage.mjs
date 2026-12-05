import { projectOnSegment, pointInPolygon } from './geo.js';
import { assignRoomIds } from './graph.js';
const polygon = g => g && ['Polygon','MultiPolygon'].includes(g.type);
const rings = g => !polygon(g) ? [] : g.type==='Polygon' ? g.coordinates : g.coordinates.flat();
function contains(p,g) {
  if (!polygon(g)) return false;
  const polys=g.type==='Polygon'?[g.coordinates]:g.coordinates;
  return polys.some(r=>pointInPolygon(p,{type:'Polygon',coordinates:[r[0]]}) && !r.slice(1).some(h=>pointInPolygon(p,{type:'Polygon',coordinates:[h]})));
}
function boundaryDistance(p,g) {
  let d=Infinity;
  for(const r of rings(g)) for(let i=1;i<r.length;i++)d=Math.min(d,projectOnSegment(p,r[i-1],r[i]).distance);
  return d;
}
const distance=(p,g)=>contains(p,g)?0:boundaryDistance(p,g);
function hull(points) {
  const ps=[...new Map(points.map(p=>[p.join(','),p])).values()].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const half=seq=>{const a=[];for(const p of seq){while(a.length>1&&cross(a.at(-2),a.at(-1),p)<=0)a.pop();a.push(p);}return a;};
  const r=[...half(ps).slice(0,-1),...half([...ps].reverse()).slice(0,-1)];
  if(r.length<3)throw Error('Insufficient mapped campus extent');
  return {type:'Polygon',coordinates:[[...r,r[0]]]};
}
const groupName = s => s==='Canteen'?'Canteen Wing':s==='Shared Facility'?'Shared Facility':s;
const outdoorNames=new Set(['Garden','Basketball Court','Parking 1','Parking 2','Gate 1','Gate 2']);
const roomOutdoor=new Map([['FAC-GARDEN@F1','Garden'],['FAC-BASKETBALL@F1','Basketball Court']]);
export function buildCoverage(raw) {
  if(!raw?.calibratedGraph)throw Error('Calibrated coverage required');
  const byId=new Map(raw.calibratedGraph.locations.map(l=>[l.id,l]));
  const rooms=[];
  for(const [f,id] of assignRoomIds(raw)) {
    const loc=byId.get(id);
    if(!loc||loc.type!=='room'||!polygon(f.geometry))throw Error(`Unverified room ${id}`);
    rooms.push({id,name:loc.name,group:groupName(f.properties.building||loc.building),floor:Number(loc.floor),geometry:f.geometry,loc,outdoor:roomOutdoor.get(id)});
  }
  const areas=[];
  for(const f of [...raw.campus.features,...raw.site.features]) {
    if(!polygon(f.geometry))continue;
    const name=f.properties.name, outdoor=outdoorNames.has(name);
    const id=(name.startsWith('Parking ')?'parking:':name.startsWith('Gate ')?'gate:':'building:')+name;
    const loc=byId.get(id);
    const group=groupName(name);
    const floors=outdoor?[1]:[...new Set([...(Array.from({length:Math.max(1,Number(f.properties.floors)||1)},(_,i)=>i+1)),...rooms.filter(r=>r.group===group).map(r=>r.floor)])].sort((a,b)=>a-b);
    areas.push({id,name,group,floors,geometry:f.geometry,outdoor,loc});
  }
  // This hull is an estimated map extent, NOT a surveyed property boundary.
  const extent=hull([...areas.map(a=>a.geometry),...rooms.filter(r=>r.floor===1).map(r=>r.geometry)].flatMap(g=>rings(g).flat()));
  return {rooms,areas,extent,byId};
}
export function detectCoverage(index,fix,now=Date.now()) {
  if(!index)return {status:'loading',message:'Loading mapped campus coverage…'};
  if(!fix||!Array.isArray(fix.point)||fix.point.length!==2||!fix.point.every(Number.isFinite)||!Number.isFinite(fix.accuracy)||fix.accuracy<0||!Number.isFinite(fix.timestamp))return {status:'invalid',message:'Choose a map position or acquire GPS.'};
  if(now-fix.timestamp>30000||fix.timestamp>now+1000)return {status:'stale',message:'Location expired. Retry GPS.'};
  if(fix.accuracy>20)return {status:'accuracy',message:'GPS accuracy is too low. Improve accuracy or use manual search.'};
  const p=fix.point;
  const roomHits=index.rooms.filter(r=>contains(p,r.geometry));
  const areaHits=index.areas.filter(a=>contains(p,a.geometry));
  const outdoor=areaHits.find(a=>a.outdoor)||index.areas.find(a=>roomHits.some(r=>r.outdoor===a.name));
  const indoorHits=roomHits.filter(r=>!r.outdoor);
  // Detailed rooms take precedence over a broad macro footprint. Outdoor ground
  // facilities can overlap upper-floor rooms; require the user to confirm floor.
  const indoor=indoorHits.find(r=>r.floor===1)||indoorHits[0];
  const macro=areaHits.find(a=>!a.outdoor&&(!indoor||a.group===indoor.group||a.name==='Gymnasium'));
  const selected=indoor?index.areas.find(a=>a.group===indoor.group&&!a.outdoor):macro;
  if(indoor||macro){
    const group=indoor?.group||macro.group;
    const groups=[...new Set([group,...indoorHits.map(r=>r.group),...areaHits.filter(a=>!a.outdoor).map(a=>a.group)])];
    const overlapping=indoorHits;
    const insideMacro=selected&&contains(p,selected.geometry);
    const floors=[...new Set([...(insideMacro||group==='Canteen Wing'?selected?.floors||[]:[]),...areaHits.filter(a=>!a.outdoor).flatMap(a=>a.floors),...overlapping.map(r=>r.floor),...(outdoor?[1]:[])])].sort((a,b)=>a-b);
    return {status:'mapped',id:'indoor:'+group,name:group==='Shared Facility'&&macro?macro.name:group,group,groups,floors,geometry:insideMacro?selected.geometry:indoor?.geometry||macro?.geometry,kind:'indoor',outdoor:outdoor||null};
  }
  if(outdoor)return {status:'mapped',id:outdoor.id,name:outdoor.name,group:outdoor.group,floors:[1],geometry:outdoor.geometry,kind:'outdoor',outdoor};
  if(!contains(p,index.extent))return boundaryDistance(p,index.extent)<=fix.accuracy?{status:'boundary',message:'Location near the edge of the mapped campus; position uncertain.'}:{status:'outside',message:'Outside the mapped campus extent.'};
  if(boundaryDistance(p,index.extent)<fix.accuracy)return {status:'boundary',message:'Location near the edge of the mapped campus; position uncertain.'};
  return {status:'estimated',id:'campus:outdoor',name:'Campus outdoor area',floors:[1],geometry:null,kind:'open'};
}
// A horizontal GPS fix cannot tell whether someone is upstairs. Automatically
// confirm only unambiguous ground-level coverage, including outdoor areas.
export function resolveCoverageFloor(index,coverage,fix,selection){
  const detected=coverage?.status==='mapped'||coverage?.status==='estimated';
  if(!detected||!index||!fix)return {floor:0,automatic:false,key:''};
  const key=`${coverage.id}|${coverage.floors.join(',')}|${(coverage.groups||[]).join(',')}`;
  if(selection?.key===key&&coverage.floors.includes(selection.floor))return {floor:selection.floor,automatic:false,key};
  if(coverage.floors.length!==1||coverage.floors[0]!==1)return {floor:0,automatic:false,key};
  // Do not auto-confirm a floor if the accuracy circle can reach an upper floor
  // footprint or a multi-floor building. This is not a route snapping tolerance.
  const r=Math.max(0,fix.accuracy);
  const upperNearby=index.rooms.some(x=>x.floor>1&&distance(fix.point,x.geometry)<=r)||
    index.areas.some(x=>!x.outdoor&&x.floors.some(f=>f>1)&&distance(fix.point,x.geometry)<=r);
  return {floor:upperNearby?0:1,automatic:!upperNearby,key};
}
export function radiusFor(fix){return Math.min(20,Math.max(3,fix.accuracy));}
export function radiusGeometry(p,r){const k=111195, x=k*Math.cos(p[1]*Math.PI/180);return {type:'Polygon',coordinates:[Array.from({length:49},(_,i)=>{const t=2*Math.PI*i/48;return [p[0]+r*Math.cos(t)/x,p[1]+r*Math.sin(t)/k];})]};}
export function nearbyOrigins(index,coverage,floor,fix,pwd=false){
  if(!coverage?.floors?.includes(floor)||(pwd&&floor!==1))return [];
  const p=fix.point, radius=radiusFor(fix), out=new Map();
  const add=(loc,geometry,d,kind)=>{if(loc&&!out.has(loc.id))out.set(loc.id,{id:loc.id,name:loc.name,loc,geometry,distance:d,kind});};
  if(coverage.kind==='indoor'){
    for(const r of index.rooms){if(r.floor!==floor||!coverage.groups.includes(r.group))continue;const d=distance(p,r.geometry);if(d<=radius)add(r.loc,r.geometry,d,'room');}
    if(floor===1&&coverage.outdoor)add(coverage.outdoor.loc,coverage.outdoor.geometry,0,'landmark');
  }else{
    // Ground-level outdoor suggestions are landmarks, not virtual GPS routes.
    // Include nearby rooms, buildings, parking and entry gates; never Gate 1 Exit
    // as an origin. Distances measure proximity, not walking distance.
    if(coverage.kind==='outdoor'){
      add(coverage.outdoor.loc,coverage.outdoor.geometry,0,'landmark');
      for(const r of index.rooms.filter(r=>r.outdoor===coverage.name&&r.floor===floor))add(r.loc,r.geometry,distance(p,r.geometry),'landmark');
    }
    for(const a of index.areas){
      if(!a.loc||a.name==='Walkway / Overpass'||a.loc.id==='gate:Gate 1 Exit')continue;
      const d=distance(p,a.geometry);if(d<=25)add(a.loc,a.geometry,d,'landmark');
    }
    for(const r of index.rooms){
      if(r.floor!==floor)continue;
      const d=distance(p,r.geometry);if(d<=25)add(r.loc,r.geometry,d,r.outdoor?'landmark':'room');
    }
  }
  return [...out.values()].sort((a,b)=>a.distance-b.distance||Number(b.id===coverage.outdoor?.loc?.id)-Number(a.id===coverage.outdoor?.loc?.id)||a.id.localeCompare(b.id)).slice(0,8);
}
