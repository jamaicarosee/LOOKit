import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useOnlineStatus } from '../../offline/hooks/useOnlineStatus';
import mapboxgl from 'mapbox-gl';
import StartNavigationButton from '../../search/components/StartNavigationButton';
import { extentOf, snapCandidate, simulationFix, SNAP_GRAPH } from '../../navigation/services/gpsSnapService';

import { walkingPlan, walkingFrame } from '../../navigation/services/gpsWalkingService.mjs';
import { navigationUpdate } from '../../navigation/services/gpsContinuousService.mjs';
import { gpsBase, gpsRoute } from '../../navigation/services/gpsRouteService';

// Local GPS route preview; does not change the normal Directions selection.
const GPS_DIAGNOSTICS = import.meta.env.DEV && import.meta.env.VITE_LOOKIT_GPS_DIAGNOSTICS === "1";

export default function GpsPreviewPanel({ map, data, activeFloor, onFloorChange, initialDestination = null, initialPwd = false }) {
  const { isOffline } = useOnlineStatus();
  const lastOnlineRoute = useRef(null);
  const [mode,setMode]=useState('off');
  const [floor,setFloor]=useState(0);
  const [pwd,setPwd]=useState(Boolean(initialPwd));
  const [fix,setFix]=useState(null);
  const [error,setError]=useState('');
  const [now,setNow]=useState(Date.now);
  const [destination,setDestination]=useState(()=>{
    const matches=(data?.calibratedGraph?.locations||[]).filter(l=> (!initialPwd||(l.floor||1)===1) && initialDestination?.id && l.id===initialDestination.id);
    return matches.length===1?matches[0].id:'';
  });
  const [destinationQuery,setDestinationQuery]=useState('');
  const [watchAttempt,setWatchAttempt]=useState(0);
  const [session,setSession]=useState(null);
  const [walk,setWalk]=useState(null);
  const [walkError,setWalkError]=useState('');
  const frame=useMemo(()=>walk?walkingFrame(walk.plan,walk.elapsed):null,[walk]);
  useEffect(()=>{if(!walk || walk.paused || frame?.done)return; const timer=setInterval(()=>setWalk(w=>w&&!w.paused?{...w,elapsed:Math.min(w.plan.total,w.elapsed+0.25)}:w),250);return ()=>clearInterval(timer);},[!!walk,walk?.paused,frame?.done]);
  useEffect(()=>{if(frame){setFloor(frame.floor);onFloorChange(frame.floor);}},[frame?.floor]);
  useEffect(()=>{if(!map||!frame||frame.floor!==activeFloor)return;const el=document.createElement('div');el.style.cssText='width:16px;height:16px;border:2px solid white;border-radius:50%;background:#7c3aed;box-shadow:0 1px 4px #0008';el.title='Simulated walking position';const marker=new mapboxgl.Marker({element:el}).setLngLat(frame.point).addTo(map);return ()=>marker.remove();},[map,frame,activeFloor]);
  const bounds=useMemo(()=>extentOf(data),[data]);
  useEffect(()=>{
    if(mode==='off') return;
    const timer=setInterval(()=>setNow(Date.now()),500);
    return ()=>clearInterval(timer);
  },[mode]);
  useEffect(()=>{
    if(mode!=='live') return;
    let alive=true, id;
    setFix(null);setError('');
    if(!navigator.geolocation || !window.isSecureContext) {setError('GPS requires a secure browser context and location permission.');return;}
    try {
      id=navigator.geolocation.watchPosition(p=>{
        if(!alive)return;
        setFix({point:[p.coords.longitude,p.coords.latitude],accuracy:p.coords.accuracy,timestamp:p.timestamp});setNow(Date.now());setError('');
      },e=>{if(alive){setFix(null);setError(e.code===1?'Location permission denied.':e.code===3?'Location request timed out.':'Location unavailable.');}}, {enableHighAccuracy:true,maximumAge:0,timeout:15000});
    } catch {setError('Unable to start GPS.');}
    return ()=>{alive=false;if(id!==undefined)navigator.geolocation.clearWatch(id);};
  },[mode,watchAttempt,floor]);
  const result=useMemo(()=>mode==='off'?{ok:false,reason:'GPS off.'}:error?{ok:false,reason:error}:snapCandidate(fix,floor,pwd,SNAP_GRAPH,bounds,now),[mode,error,fix,floor,pwd,bounds,now]);
  useEffect(()=>{
    if(walk || !map || !result.ok || floor!==activeFloor || mode==='off')return;
    const marker=(p,color,label)=>{
      const el=document.createElement('div');el.style.cssText=`width:14px;height:14px;border-radius:50%;border:2px solid white;background:${color};box-shadow:0 1px 4px #0008;pointer-events:none;`;el.title=label;el.setAttribute('aria-label',label);
      return new mapboxgl.Marker({element:el}).setLngLat(p).addTo(map);
    };
    const raw=marker(fix.point,mode==='simulation'?'#7c3aed':'#2563eb','Raw '+mode+' position');
    const snapped=marker(result.point,'#16a34a','Snapped diagnostic position');
    return ()=>{raw.remove();snapped.remove();};
  },[map,result,fix,floor,activeFloor,mode,walk]);
  const base=useMemo(()=>data?.calibratedGraph?gpsBase(data):null,[data]);
  const navigation=useMemo(()=>{
    if (isOffline || navigator.onLine === false) {
      const previous = lastOnlineRoute.current;
      const same = session && previous &&
        previous.session === session &&
        previous.mode === mode &&
        previous.destination === destination &&
        previous.pwd === pwd &&
        previous.floor === floor &&
        previous.base === base;

      return {
        status: 'Paused',
        message: 'You are offline. GPS route updates are paused. Reconnect to continue.',
        route: same ? previous.route : null
      };
    }

    return navigationUpdate({
      session,mode,destination,pwd,floor,fix,result,base,now:Date.now()
    },gpsRoute);
  },[session,mode,destination,pwd,floor,fix,result.ok,result.reason,base,isOffline]);

  useEffect(()=>{
    if (!isOffline && navigator.onLine !== false) {
      lastOnlineRoute.current = session && navigation.route
        ? {session,mode,destination,pwd,floor,base,route:navigation.route}
        : null;
    }
  },[session,mode,destination,pwd,floor,base,navigation.route,isOffline]);
  const route=walk?walk.route:navigation.route;
  const startWalk=()=>{try{if(mode!=='simulation'||!navigation.route||!result.ok)throw Error('Start simulated navigation first.');const plan=walkingPlan(navigation.route,pwd);setWalk({plan,route:navigation.route,elapsed:0,paused:false});setSession(null);setFix(null);setWalkError('');}catch(e){setWalkError(e.message);}};
  const cancelWalk=()=>{setWalk(null);setWalkError('');};
  const destinations=useMemo(()=> (data?.calibratedGraph?.locations||[]).filter(l=>!pwd||(l.floor||1)===1),[data,pwd]);
  const plan=()=>{if(!isOffline&&navigator.onLine!==false&&result.ok&&destination&&base){setSession({mode,destination,pwd});onFloorChange(floor);}};
  useEffect(()=>{
    if(!map||!route)return;
    const source='lookit-gps-origin-route', layer=source+'-line';
    const features=route.legs.filter(l=>l.floor===activeFloor&&l.coords.length>=2).map(l=>({type:'Feature',properties:{},geometry:{type:'LineString',coordinates:l.coords}}));
    const markers=[];
    const addMarker=(p,color,label)=>{const el=document.createElement('div');el.style.cssText=`width:15px;height:15px;border:2px solid white;border-radius:50%;background:${color};box-shadow:0 1px 4px #0008`;el.title=label;el.setAttribute('aria-label',label);markers.push(new mapboxgl.Marker({element:el}).setLngLat(p).addTo(map));};
    const render=()=>{if(!map.isStyleLoaded())return;const fc={type:'FeatureCollection',features};if(map.getSource(source))map.getSource(source).setData(fc);else map.addSource(source,{type:'geojson',data:fc});if(!map.getLayer(layer))map.addLayer({id:layer,type:'line',source,layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#0B2545','line-width':5,'line-opacity':0.95}});};
    render();map.on('style.load',render);
    if(route.end.floor===activeFloor)addMarker(route.end.coordinate,'#D4A72C',route.to.name);
    for(const s of route.stairMarkers.filter(s=>s.floor===activeFloor))addMarker(s.coordinate,'#64748b',`Stairs to Floor ${s.toFloor}`);
    return ()=>{map.off('style.load',render);markers.forEach(m=>m.remove());if(map.getLayer(layer))map.removeLayer(layer);if(map.getSource(source))map.removeSource(source);};
  },[map,route,activeFloor]);
  const stop=()=>{cancelWalk();setSession(null);setMode('off');setFix(null);setError('');};
  const simulate=(quality)=>{cancelWalk();
    const t=Date.now(), sample=simulationFix(floor,pwd,bounds,t);
    if(mode!=='simulation')setSession(null);setMode('simulation');setError(sample?'':'No suitable simulation point on the selected floor.');setNow(t);
    setFix(sample?{...sample,accuracy:quality==='poor'?50:5,timestamp:quality==='stale'?t-31000:t}:null);
  };
  const chooseFloor = (value) => {
    cancelWalk(); setFix(null); setError(''); setFloor(value); onFloorChange(value || 1);
    if (!value || (pwd && value !== 1)) { setMode('off'); setSession(null); }
    else { setMode('live'); setWatchAttempt(n=>n+1); }
  };
  const choosePwd = (enabled) => {
    setSession(null); setFix(null); setError(''); setPwd(enabled);
    if (enabled && destinations.find(d=>d.id===destination)?.floor > 1) setDestination('');
    if (enabled && floor!==1) { setFloor(0); setMode('off'); }
    else if (floor) { setMode('live'); setWatchAttempt(n=>n+1); }
  };
  const filteredDestinations = destinations.filter(d=>d.id===destination || `${d.name} ${d.building||''} F${d.floor||1}`.toLowerCase().includes(destinationQuery.trim().toLowerCase()));
  if (!GPS_DIAGNOSTICS) return <div className="rounded-xl bg-white p-4 text-sm text-[#0B2545] space-y-3" aria-label="Current location navigation">
    {isOffline && <p role="alert" className="rounded-lg bg-amber-50 p-2 text-amber-900">
      You are offline. New GPS routes and live route updates are unavailable.
    </p>}
    <div className="rounded-xl bg-[#E5EEF7] px-4 py-3">
      <p className="font-bold">My current location</p>
      <p className="text-xs text-[#607289]" role="status">{!floor?'Confirm your current floor to locate you.':result.ok?`Location acquired · Accuracy ${fix.accuracy.toFixed(1)} m`:mode==='off'?'Location tracking stopped.':error|| (fix?result.reason:'Acquiring location…')}</p>
      {floor>0 && (error || mode==='off') && <button type="button" className="mt-1 underline font-semibold" onClick={()=>{setFix(null);setError('');setMode('live');setWatchAttempt(n=>n+1);}}>Retry location</button>}
    </div>
    <label className="flex items-center justify-between gap-3">Current floor <select className="rounded-lg bg-[#E5EEF7] px-3 py-2" value={floor} onChange={e=>chooseFloor(Number(e.target.value))}><option value={0}>Confirm floor</option>{(pwd?[1]:[1,2,3,4,5,6]).map(n=><option key={n} value={n}>Floor {n}</option>)}</select></label>
    <div className="space-y-1">
      <label htmlFor="gps-destination-search" className="font-semibold">Destination</label>
      <input id="gps-destination-search" className="w-full rounded-xl bg-[#E5EEF7] px-4 py-3" placeholder="Search rooms or buildings" value={destinationQuery} onChange={e=>setDestinationQuery(e.target.value)} />
      <select aria-label="Select destination" className="w-full rounded-xl bg-[#E5EEF7] px-4 py-3" value={destination} onChange={e=>{setSession(null);setDestination(e.target.value);}}><option value="">Select destination</option>{filteredDestinations.map(d=><option key={d.id} value={d.id}>{d.name} {d.building?' — '+d.building:''} (F{d.floor||1})</option>)}</select>
    </div>
    <button type="button" role="switch" aria-checked={pwd} onClick={()=>choosePwd(!pwd)} className="w-full flex items-center gap-3 text-left rounded-lg py-2"><span className="flex-1"><span className="block font-bold">PWD route</span><span className="block text-xs text-[#607289]">Ramps and step-free paths, no stairs</span></span><span className={`relative w-10 h-6 rounded-full ${pwd?'bg-[#0B2545]':'bg-[#C8D3E0]'}`}><span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white ${pwd?'translate-x-4':''}`}/></span></button>
    {session?<button type="button" className="w-full h-12 rounded-xl border border-[#0B2545] font-bold" onClick={stop}>Stop Navigation</button>:<StartNavigationButton disabled={isOffline||!result.ok||!destination||!base} loading={false} onClick={plan}/>}
    {session&&<p role="status" className="font-semibold">{navigation.status}: {navigation.message}</p>}
    {route&&<><p className="font-bold">{route.distanceMeters} m · {Math.max(1,Math.ceil(route.durationSeconds/60))} min</p><ol className="list-decimal pl-5 max-h-40 overflow-y-auto">{route.steps.map(s=><li key={s.id}>F{s.floor}: {s.instruction}</li>)}</ol></>}
  </div>;
  return <div className="mt-2 rounded-lg bg-white p-2 text-xs text-[#0B2545]" aria-label="GPS navigation preview">
    {isOffline && <p role="alert" className="rounded-lg bg-amber-50 p-2 text-amber-900">
      You are offline. New GPS routes and live route updates are unavailable.
    </p>}
    <div className="font-bold">GPS preview — local route</div>
    <p className="text-[11px]">Confirm your physical floor; GPS cannot determine indoor floor. Navigation updates automatically after valid fixes. Confirm floor changes manually.</p>
    <div className="flex flex-wrap items-center gap-2 my-2">
      <label>Actual/test floor <select className="border rounded p-1" value={floor} onChange={e=>{cancelWalk();setFix(null);setError('');setFloor(Number(e.target.value));onFloorChange(Number(e.target.value)||1);}}><option value={0}>Confirm floor</option>{[1,2,3,4,5,6].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
      <label><input type="checkbox" checked={pwd} onChange={e=>{stop();setPwd(e.target.checked);}}/> Strict PWD</label>
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" className="border rounded px-2 py-1" disabled={!floor || (pwd&&floor!==1) || mode==='live'} onClick={()=>{cancelWalk();setSession(null);setFix(null);setError('');setMode('live');}}>Start GPS</button>
      <button type="button" className="border rounded px-2 py-1" disabled={!floor || (pwd&&floor!==1)} onClick={()=>simulate('good')}>Simulate 5 m</button>
      <button type="button" className="border rounded px-2 py-1" disabled={!floor || (pwd&&floor!==1)} onClick={()=>simulate('poor')}>Simulate 50 m</button>
      <button type="button" className="border rounded px-2 py-1" disabled={!floor || (pwd&&floor!==1)} onClick={()=>simulate('stale')}>Simulate stale</button>
      <button type="button" className="border rounded px-2 py-1" onClick={stop}>Stop</button>
    </div>
    <div className="mt-2" role="status" aria-live="polite">{walk?'WALK SIMULATION':mode.toUpperCase()} · {fix?`Accuracy ${fix.accuracy.toFixed(1)} m · `:''}{walk?'Following validated route (not live GPS)':result.ok?`Candidate: ${result.name} · ${result.distance.toFixed(2)} m snap · Floor ${floor}`:result.reason}</div>
    {result.ok&&floor!==activeFloor&&<button type="button" className="underline" onClick={()=>onFloorChange(floor)}>Show Floor {floor}</button>}
    {result.ok&&floor===activeFloor&&<span className="text-[11px]"> Blue/purple: raw fix; green: snapped candidate.</span>}
    <div className="mt-2 border-t pt-2 flex flex-col gap-1">
      <label>Destination <select className="border rounded p-1 w-full" value={destination} onChange={e=>{cancelWalk();setSession(null);setDestination(e.target.value);}}><option value="">Select destination</option>{destinations.map(d=><option key={d.id} value={d.id}>{d.name} {d.building?' — '+d.building:''}{d.floor?' (F'+d.floor+')':''}</option>)}</select></label>
      <div className="flex flex-wrap gap-2"><StartNavigationButton disabled={isOffline||!result.ok||!destination||!base} loading={false} onClick={plan} /><button type="button" className="border rounded px-2 py-1" onClick={()=>{cancelWalk();setSession(null);}}>Stop navigation</button></div>
      <div className="flex flex-wrap gap-2"><button type="button" className="border rounded px-2 py-1" disabled={!!walk||mode!=='simulation'||!navigation.route||!result.ok} onClick={startWalk}>Simulate walking</button>{walk&&<><button type="button" className="border rounded px-2 py-1" disabled={frame.done} onClick={()=>setWalk(w=>({...w,paused:!w.paused}))}>{walk.paused?'Resume walk':'Pause walk'}</button><button type="button" className="border rounded px-2 py-1" onClick={cancelWalk}>Stop walk</button></>}</div>{walkError&&<p role="alert">{walkError}</p>}{frame&&<p role="status">SIMULATION ONLY · {frame.done?'Arrived (simulated)':walk.paused?'Paused':frame.kind==='stairs'?`Stairs F${frame.floor} → F${frame.toFloor}`:`Walking F${frame.floor}`} · {Math.round(walk.elapsed)} / {Math.ceil(walk.plan.total)} s</p>}{session&&<p role="status" className="font-bold">{navigation.status}: {navigation.message}</p>}
      {route&&<><p className="font-bold">{walk?'SIMULATED planned':mode==='simulation'?'SIMULATED':'GPS'} route · {route.distanceMeters} m · {Math.max(1,Math.ceil(route.durationSeconds/60))} min</p><div className="flex flex-wrap gap-1">{route.floors.map(f=><button type="button" key={f} className="border rounded px-1" onClick={()=>onFloorChange(f)}>F{f}</button>)}</div><ol className="list-decimal pl-5 max-h-40 overflow-y-auto">{route.steps.map(s=><li key={s.id}>F{s.floor}: {s.instruction}</li>)}</ol></>}
    </div>
  </div>;
}
