import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getAll } from '../../navigation/services/locationService';
import { fetchCampusData } from '../../navigation/services/dataService';
import RouteMapPanel from '../../directions/components/RouteMapPanel';
import { buildCoverage, detectCoverage, nearbyOrigins, radiusFor, radiusGeometry, resolveCoverageFloor } from '../../navigation/services/campusCoverage.mjs';

// 12G.4.5C.5: coverage detection is independent of routing and never fabricates an origin.
export default function CampusLocationAssistant({ onPick, onClose, pwd }) {
  const diagnose = import.meta.env.DEV && import.meta.env.VITE_LOOKIT_GPS_DIAGNOSTICS === '1';
  const [index, setIndex] = useState(null), [available, setAvailable] = useState(null);
  const [dataError, setDataError] = useState(''), [catalogueError,setCatalogueError]=useState(''), [dataRetry, setDataRetry] = useState(0);
  const [fix, setFix] = useState(null), [message, setMessage] = useState('Locating you…');
  const [now, setNow] = useState(Date.now), [retry, setRetry] = useState(0);
  const [simulation, setSimulation] = useState(false), [point, setPoint] = useState(null), [accuracy, setAccuracy] = useState(1);
  const [selection, setSelection] = useState(null);
  const simulationRef = useRef(false), panel = useRef(null);
  useEffect(() => { panel.current?.scrollIntoView({block:'nearest',behavior:'smooth'}); const t=setInterval(()=>setNow(Date.now()),1000); return ()=>clearInterval(t); }, []);
  useEffect(() => {
    let alive=true; setDataError(''); setCatalogueError(''); setIndex(null); setAvailable(null);
    // Coverage does not depend on the API catalogue being online.
    const map=fetchCampusData().then(buildCoverage);
    map.then(next=>{if(alive)setIndex(next);}).catch(()=>{if(alive)setDataError('Campus map unavailable. Retry loading.');});
    Promise.all([map,getAll()]).then(([next,list])=>{
      if(!alive)return;
      if(!Array.isArray(list)||!list.length)throw Error('Location catalogue unavailable');
      const ids=new Set(list.map(l=>String(l.id)));
      if([...next.byId.keys()].some(id=>!ids.has(id)))throw Error('Preview location catalogue mismatch');
      setAvailable(new Map(list.map(l=>[String(l.id),l])));
    }).catch(()=>{if(alive)setCatalogueError('Mapped starting points unavailable. Retry loading the location catalogue.');});
    return ()=>{alive=false;};
  }, [dataRetry]);
  useEffect(() => {
    let alive=true; if(simulation)return;
    setFix(null); setSelection(null); setMessage('Locating you…');
    if(!navigator.geolocation){setMessage('Location unavailable. Use manual search.');return;}
    navigator.geolocation.getCurrentPosition(p=>{
      if(!alive||simulationRef.current)return;
      setFix({point:[p.coords.longitude,p.coords.latitude],accuracy:p.coords.accuracy,timestamp:p.timestamp});setNow(Date.now());setMessage('');
    },()=>{if(alive&&!simulationRef.current)setMessage('Location unavailable. Retry GPS or use manual search.');},{enableHighAccuracy:true,maximumAge:0,timeout:12000});
    return ()=>{alive=false;};
  }, [retry,simulation]);
  const effectiveFix=simulation&&diagnose?(point?{point,accuracy,timestamp:now}:null):fix;
  const coverage=detectCoverage(index,effectiveFix,now);
  const detected=coverage.status==='mapped'||coverage.status==='estimated';
  const {key:coverageKey,floor,automatic}=resolveCoverageFloor(index,coverage,effectiveFix,selection);
  const validFloor=floor&&(!pwd||floor===1)?floor:0;
  useEffect(()=>{if(selection&&(!detected||selection.key!==coverageKey))setSelection(null);},[coverageKey,detected]);
  const rawPoint=effectiveFix?.point||null, rawAccuracy=effectiveFix?.accuracy;
  // Keep overlay arrays stable across the one-second freshness timer.
  const origins=useMemo(()=>detected&&validFloor&&index?nearbyOrigins(index,coverage,validFloor,effectiveFix,pwd):[],[index,coverageKey,detected,validFloor,rawPoint,rawAccuracy,pwd]);
  const results=origins.map(r=>({r,loc:available?.get(r.id)})).filter(({r,loc})=>loc&&loc.type===r.loc.type&&Number(loc.floor||1)===Number(r.loc.floor||1));
  const overlay=useMemo(()=>rawPoint?{
    coordinate:rawPoint, radius:validFloor?radiusGeometry(rawPoint,radiusFor({accuracy:rawAccuracy})):null,
    rooms:origins.filter(r=>r.kind==='room').map(r=>r.geometry), building:detected?coverage.geometry:null,
    confirmed:!!validFloor,accuracy:rawAccuracy,simulated:simulation,coverageRevision:coverageKey
  }:null,[rawPoint,rawAccuracy,validFloor,origins,detected,coverage.geometry,simulation,coverageKey]);
  const chooseFloor=n=>{if(detected&&coverage.floors.includes(n))setSelection({key:coverageKey,floor:n});};
  const beginSimulation=()=>{if(!diagnose)return;simulationRef.current=true;setSimulation(true);setPoint(null);setFix(null);setSelection(null);setMessage('');setNow(Date.now());};
  const endSimulation=()=>{simulationRef.current=false;setSimulation(false);setPoint(null);setSelection(null);setRetry(n=>n+1);};
  const placePoint=p=>{if(!diagnose||!simulationRef.current||!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))return;setPoint(p);setSelection(null);setNow(Date.now());};
  const pick=r=>{
    const t=Date.now(), f=simulation?{point,accuracy,timestamp:t}:fix;
    const latest=detectCoverage(index,f,t);
    const confirmed=resolveCoverageFloor(index,latest,f,selection);
    if(!validFloor||confirmed.key!==coverageKey||confirmed.floor!==validFloor)return;
    const verified=nearbyOrigins(index,latest,validFloor,f,pwd).find(x=>x.id===r.id);
    const loc=available?.get(r.id);
    if(verified&&loc&&loc.type===verified.loc.type&&Number(loc.floor||1)===Number(verified.loc.floor||1))onPick(loc);
  };
  return <section ref={panel} className="mt-2 text-[#0B2545]" aria-label="Find current location">
    <p role="status" className="px-1 pb-2 text-xs">{simulation?'SIMULATION · ':''}{detected?`${coverage.name} · ${coverage.status==='estimated'?'Estimated mapped campus area':'Mapped location detected'}${floor?' · '+floor+'F'+(automatic?' (automatic)':''):' · Confirm floor'}`:message||coverage.message}</p>
    {dataError&&<p role="alert" className="p-2 text-sm">{dataError} <button type="button" className="underline" onClick={()=>setDataRetry(n=>n+1)}>Retry</button></p>}
    {diagnose&&<div className="mb-2 rounded-lg border border-purple-200 bg-purple-50 p-2 text-xs"><div className="flex items-center justify-between gap-2"><strong>Development simulator</strong>{simulation?<button type="button" className="underline" onClick={endSimulation}>Use real GPS</button>:<button type="button" className="underline" onClick={beginSimulation}>Simulate anywhere</button>}</div>{simulation&&<><p className="my-2">SIMULATION — click the map or drag the purple pin. Ground level is selected automatically when unambiguous. Confirm your floor when asked.</p><label className="block">GPS accuracy: {accuracy} m<input aria-label="Simulated GPS accuracy" className="block w-full" type="range" min="0.5" max="50" step="0.5" value={accuracy} onChange={e=>{setAccuracy(Number(e.target.value));setSelection(null);}}/></label><button type="button" className="underline" onClick={()=>{setPoint(null);setSelection(null);}}>Reset position</button></>}</div>}
    {!simulation&&!detected&&<button type="button" className="px-2 py-1 text-xs underline" onClick={()=>setRetry(n=>n+1)}>Retry GPS</button>}
    {(rawPoint||simulation)&&<><RouteMapPanel route={null} status="idle" activeFloor={floor||1} onFloorChange={chooseFloor} hasRequest={false} locationAssist={overlay} locationAssistFloors={detected?coverage.floors:[]} locationAssistSimulate={simulation&&diagnose?placePoint:null} locationAssistConfirmedFloor={floor} mapClassName="h-[42dvh] min-h-[220px]"/>
      {!detected?<p className="p-2 text-sm">{simulation&&!point?'Click a position on the campus map.':dataError||coverage.message}</p>:<div className="p-2">
        <p className="text-sm font-semibold">{coverage.name}</p>
        {coverage.status==='estimated'&&<p className="text-xs mb-1">Within the estimated campus map extent. The property boundary is not surveyed; confirm a mapped starting point.</p>}
        {automatic&&<p className="text-xs mb-1">Ground level (1F) automatically selected.</p>}
        {!floor?<p className="text-sm">{coverage.floors.length===1?'Confirm ground level above. GPS cannot rule out a nearby upper floor.':'Tap your actual floor above the map.'}</p>:pwd&&floor!==1?<p role="status" className="text-sm">Step-free routing is not available from this floor. Confirm your actual floor; do not select a different floor to bypass this restriction.</p>:<>
          <h3 className="font-semibold text-sm mt-2">{coverage.kind==='indoor'?'Nearby mapped rooms':'Nearby mapped locations'} · {floor}F</h3>
          <p className="text-xs mb-2">Choose a nearby room, building or landmark only if it is your actual starting point. A route begins at that mapped location, not at the purple GPS pin.</p>
          {catalogueError?<p role="alert" className="text-sm">{catalogueError} <button type="button" className="underline" onClick={()=>setDataRetry(n=>n+1)}>Retry</button></p>:!available?<p>Loading locations…</p>:results.length?results.map(({r,loc})=><button type="button" key={r.id} className="block w-full text-left bg-white rounded-lg p-2 mb-1" onClick={()=>pick(r)}>{loc.fullName||loc.name}{r.distance>0&&<span className="block text-xs text-[#607289]">Approximately {Math.round(r.distance)} m from mapped area (not walking distance)</span>}</button>):<p className="text-sm">Location detected, but no matching starting point on this floor within the search area. Use manual search or move to a known mapped walkway or landmark.</p>}
        </>}
      </div>}</>}
  </section>;
}
