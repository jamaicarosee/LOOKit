import { buildGraph } from './graph';
import { calculateLocalRoute } from './routingService';
import { OfflineRouteError } from '../../offline/services/routeCache';
import { buildingAtFactory } from './locationService';
import { haversine, pointInPolygon } from './geo';
import { snapCandidate, SNAP_GRAPH, extentOf } from './gpsSnapService';

// Per-request graph copy; never updates cached routing state or remote records.
export function gpsRoute(base, fix, floor, pwd, destinationId, now = Date.now()) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new OfflineRouteError('Connect to the internet to start or update GPS navigation.');
  }
  const {raw, graph:g}=base;
  if(!g.calibrated12g2) throw new Error('Calibrated graph required.');
  const snap=snapCandidate(fix,floor,pwd,SNAP_GRAPH,extentOf(raw),now);
  if(!snap.ok) throw new Error(snap.reason);
  const to=g.calibratedLocations.get(destinationId);
  if(!to || (pwd && (to.floor||1)!==1)) throw new Error('Destination unavailable in this mode.');
  const e=g.edges[snap.edgeId];
  if(!e || e.oneway || e.floorTo || e.floor!==floor || e.a!==snap.a || e.b!==snap.b || (pwd&&!e.pwdAllowed)) throw new Error('Invalid origin edge.');
  const a=[...e.coords.slice(0,snap.segment+1),snap.point], b=[snap.point,...e.coords.slice(snap.segment+1)];
  const length=cs=>cs.slice(1).reduce((n,p,i)=>n+haversine(cs[i],p),0);
  const la=length(a),lb=length(b),total=la+lb;
  if(!Number.isFinite(total)||total<=0) throw new Error('Invalid origin geometry.');
  const id=g.nodes.length, key='__gps_virtual_origin__';
  const building=e.building || (raw.campus.features||[]).find(f=>f.properties?.category!=='outdoor_structure'&&pointInPolygon(snap.point,f.geometry))?.properties?.name || null;
  const from={id:key,name:'Current location',type:'room',floor,building,coordinates:snap.point};
  const graph={...g,nodes:[...g.nodes,{id,floor,coord:snap.point}],edges:[...g.edges],adj:[...g.adj,[]],tags:new Map(g.tags),calibratedLocations:new Map(g.calibratedLocations)};
  graph.tags.set('room:'+key,id);graph.calibratedLocations.set(key,from);
  // Outgoing-only connectors prevent the virtual origin being used as a shortcut.
  for(const [target,coords,ratio] of [[e.a,[...a].reverse(),la/total],[e.b,b,lb/total]]){
    const edge={...e,id:graph.edges.length,a:id,b:target,coords,len:e.len*ratio,pwdBaseCost:e.pwdBaseCost*ratio,oneway:true,virtual:true};
    graph.edges.push(edge);graph.adj[id].push({edge,to:target,forward:true});
  }
  const route=calculateLocalRoute({...base,graph},from,to,{pwd},false);
  if(!route || (pwd&&(route.floors.some(f=>f!==1)||route.stairMarkers.length))) throw new Error('No eligible route.');
  return route;
}
export function gpsBase(raw){
  const graph=buildGraph(raw);
  graph.buildingGeometry=new Map(raw.campus.features.map(f=>[f.properties.name,f.geometry]));
  return {raw,graph,buildingAt:buildingAtFactory(raw.campus.features)};
}
