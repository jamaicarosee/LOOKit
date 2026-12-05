import React, {useEffect,useRef,useState,useMemo} from 'react';
import { CALIBRATED_12G2_PREVIEW } from '../../navigation/services/dataService';
import CampusLocationAssistant from './CampusLocationAssistant';
import {getAll} from '../../navigation/services/locationService';
import RouteMapPanel from '../../directions/components/RouteMapPanel';
import {automaticBuilding,nearby,radiusFor,radiusGeometry} from './landmarkData.mjs';
function LegacyLocationAssistant({onPick,onClose,pwd}) {
 const [fix,setFix]=useState(null),[floor,setFloor]=useState(0),[available,setAvailable]=useState(null),[message,setMessage]=useState('Locating you…'),[now,setNow]=useState(Date.now),[retry,setRetry]=useState(0);
 const panel=useRef(null);
 const diagnose=import.meta.env.DEV&&import.meta.env.VITE_LOOKIT_GPS_DIAGNOSTICS==='1';
 const [simulation,setSimulation]=useState(false),[accuracy,setAccuracy]=useState(1),[point,setPoint]=useState(null);
 const simulationRef=useRef(false);
 const effectiveFix=simulation&&diagnose?(point?{point,accuracy,timestamp:now}:null):fix;
 useEffect(()=>{panel.current?.scrollIntoView({block:'nearest',behavior:'smooth'});const t=setInterval(()=>setNow(Date.now()),1000);let cancelled=false;getAll().then(list=>{if(!cancelled)setAvailable(list);}).catch(()=>{if(!cancelled)setAvailable([]);});return()=>{cancelled=true;clearInterval(t);};},[]);
 useEffect(()=>{let cancelled=false;if(simulation)return;setFix(null);setFloor(0);setMessage('Locating you…');if(!navigator.geolocation){setMessage('Location unavailable. Use manual search.');return;}navigator.geolocation.getCurrentPosition(p=>{if(cancelled||simulationRef.current)return;setFix({point:[p.coords.longitude,p.coords.latitude],accuracy:p.coords.accuracy,timestamp:p.timestamp});setNow(Date.now());setMessage('');},()=>{if(!cancelled&&!simulationRef.current)setMessage('Location unavailable. Try again or use manual search.');},{enableHighAccuracy:true,maximumAge:0,timeout:12000});return()=>{cancelled=true;};},[retry,simulation]);
 const building=automaticBuilding(effectiveFix,now);const validFloor=building&&floor>0&&floor<=building.floors&&(!pwd||floor===1)?floor:0;
 const rooms=useMemo(()=>building&&validFloor?nearby(building.id,validFloor,effectiveFix,now):[],[building?.id,validFloor,effectiveFix,now]);
 const results=rooms.map(r=>({r,loc:available?.find(l=>String(l.id)===r.id&&l.type==='room'&&Number(l.floor)===r.floor&&l.building===r.building)})).filter(x=>x.loc);
 const overlay=useMemo(()=>building?{coordinate:effectiveFix.point,radius:validFloor?radiusGeometry(effectiveFix.point,radiusFor(effectiveFix)):null,rooms:rooms.map(r=>r.geometry),building:building.geometry,confirmed:!!validFloor,accuracy:effectiveFix.accuracy,simulated:simulation}:simulation&&point?{coordinate:point,radius:null,rooms:[],building:null,confirmed:false,accuracy,simulated:true}:null,[building?.id,effectiveFix,validFloor,rooms,simulation,point,accuracy]);
 function startSimulation(){if(!diagnose)return;simulationRef.current=true;setSimulation(true);setPoint(null);setFix(null);setFloor(0);setNow(Date.now());setMessage('');}
 function stopSimulation(){simulationRef.current=false;setSimulation(false);setPoint(null);setFloor(0);setRetry(x=>x+1);}
 function placePoint(p){if(!diagnose||!simulationRef.current||!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))return;const t=Date.now();const next=automaticBuilding({point:p,accuracy,timestamp:t},t);if(!building||next?.id!==building.id)setFloor(0);setPoint(p);setNow(t);}
 function changeAccuracy(v){const t=Date.now();const next=point&&automaticBuilding({point,accuracy:v,timestamp:t},t);if(!building||next?.id!==building.id)setFloor(0);setAccuracy(v);setNow(t);}
 return <section ref={panel} className="mt-2 text-[#0B2545]" aria-label="Find current location">
 <p role="status" className="px-1 pb-2 text-xs">{simulation?(building?`SIMULATION · Near ${building.name}${validFloor?'':' · Select your floor'}`:'SIMULATION · '+(point?'Location uncertain':'Choose a map position')):building?`${message?message+' · ':''}Near ${building.name}${validFloor?'':' · Select your floor'}`:message||'Location uncertain or expired. Use manual search or reopen location.'}</p>
 {diagnose&&<div className="mb-2 rounded-lg border border-purple-200 bg-purple-50 p-2 text-xs"><div className="flex items-center justify-between gap-2"><strong>Development simulator</strong>{simulation?<button type="button" className="underline" onClick={stopSimulation}>Use real GPS</button>:<button type="button" className="underline" onClick={startSimulation}>Simulate anywhere</button>}</div>{simulation&&<><p className="my-2">SIMULATION — click the map or drag the purple pin. Confirm your floor after choosing a position.</p><label className="block">GPS accuracy: {accuracy} m<input aria-label="Simulated GPS accuracy" className="block w-full" type="range" min="0.5" max="50" step="0.5" value={accuracy} onChange={e=>changeAccuracy(Number(e.target.value))}/></label><button type="button" className="underline" onClick={()=>{setPoint(null);setFloor(0);}}>Reset position</button></>}</div>}
 {(building||simulation)&&<><RouteMapPanel route={null} status="idle" activeFloor={validFloor||1} onFloorChange={setFloor} hasRequest={false} locationAssist={overlay} locationAssistFloors={building?Array.from({length:building.floors},(_,i)=>i+1).filter(f=>!pwd||f===1):[]} locationAssistSimulate={simulation&&diagnose?placePoint:null} locationAssistConfirmedFloor={validFloor} mapClassName="h-[42dvh] min-h-[220px]"/>
 {!building?<p className="p-2 text-sm">{point?'Location uncertain or outside mapped buildings. Choose another point or adjust accuracy.':'Click a position on the campus map.'}</p>:!validFloor?<p className="p-2 text-sm font-semibold">Tap your actual floor above the map.</p>:<div className="p-2"><h3 className="font-semibold text-sm">Nearby rooms · {validFloor}F</h3><p className="text-xs mb-2">Estimated by room boundaries; choose the room you are actually near.</p>{!available?<p>Loading locations…</p>:results.length?results.map(({r,loc})=><button type="button" key={r.id} className="block w-full text-left bg-white rounded-lg p-2 mb-1" onClick={()=>{if(automaticBuilding(effectiveFix,Date.now())&&nearby(building.id,validFloor,effectiveFix,Date.now()).some(x=>x.id===r.id))onPick(loc);}}>{r.name}</button>):<p className="text-sm">No matching rooms within this radius. Try again or use manual search.</p>}</div>}</>}

 </section>;
}

// Calibrated preview only; default behavior remains unchanged.
export default function LocationAssistant(props) {
 return CALIBRATED_12G2_PREVIEW ? <CampusLocationAssistant {...props}/> : <LegacyLocationAssistant {...props}/>;
}
