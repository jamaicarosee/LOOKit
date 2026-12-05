import React, { useState, useLayoutEffect, useRef } from 'react';
import GpsNavigationView from '../directions/GpsNavigationView';
import { CALIBRATED_12G2_PREVIEW, CURRENT_LOCATION_ENABLED } from './services/dataService';
import SearchMobileView from '../search/SearchMobileView';
import DirectionsMobileView from '../directions/DirectionsMobileView';
import useRouteInputs, { saveRecent } from '../search/hooks/useRouteInputs';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../login/context/AuthContext';
import { resolveLocation } from './services/locationService';
import {
  storeValidatedRecentRoute
} from '../search/hooks/useRecentSearches';

export default function NavigationFlow({
  onBackToMap,
  onNavSelect = () => {},
  onProfileClick,
  initialFrom = null,
  initialTo = null,
  isAuthenticated = false,
  requireLogin = () => false,
  lokiNavigation,
}) {
  const inputs = useRouteInputs({ initialFrom, initialTo });
  const { user } = useAuth();
  const startLock = useRef(false);
  const [screen, setScreen] = useState('search');
  const [request, setRequest] = useState(null);

  const saveToRecentSearchesDatabase = async (destination) => {
    if (!destination) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      
      const isString = typeof destination === 'string';
      const loc_name = isString 
        ? destination 
        : (destination.name || destination.fullName || 'Selected Location');
      const loc_id = isString 
        ? null 
        : (destination.id || destination.locationid || null);

      await apiClient.post('/api/navigation/recent-searches', {
        location_id: loc_id,
        location_name: loc_name
      });
    } catch (error) {
      console.warn("Background task: Failed to save recent search to database", error);
    }
  };

  const run = (from, to) => {
    setRequest({
      from,
      to,
      options: {
        emergency: inputs.emergency,
        pwd: inputs.pwd,
      },
    });
    setScreen('directions');
  };

  const start = async (guard = null) => {
    if (startLock.current) return false;
    startLock.current = true;

    try {
      return await startValidated(guard);
    } finally {
      startLock.current = false;
    }
  };

  const startValidated = async (guard = null) => {
    if (typeof guard !== "function") guard = null;
    if (guard && !guard()) return false;
    if (!inputs.canNavigate) return;

    if (!isAuthenticated) {
      requireLogin();
      return;
    }

    const resolved = await inputs.resolvePending();

    if ((guard && !guard()) || !resolved || (!inputs.emergency && resolved.from.id === resolved.to.id)) {
      return;
    }

    if (!inputs.emergency) {
      saveRecent(resolved.from, resolved.to);

      storeValidatedRecentRoute(
        user?.id,
        resolved.from,
        resolved.to
      );

      saveToRecentSearchesDatabase(resolved.to);
    }

    run(resolved.from, resolved.to);
    return true;
  };

  const pickDestination = async (room) => {
    if (CALIBRATED_12G2_PREVIEW) {
      room = await resolveLocation(room).catch(() => null);
      if (!room) return;
    }

    inputs.selectTo(room);

    if (inputs.emergency) {
      inputs.setEmergency(false);
    }

    if (inputs.from && inputs.from.id !== room.id) {
      if (!isAuthenticated) {
        requireLogin();
        return;
      }

      const origin = CALIBRATED_12G2_PREVIEW
        ? await resolveLocation(inputs.from).catch(() => null)
        : inputs.from;

      if (!origin || origin.id === room.id) return;

      saveToRecentSearchesDatabase(room);

      setRequest({
        from: origin,
        to: room,
        options: {
          emergency: false,
          pwd: inputs.pwd,
        },
      });
    }
  };

  useLayoutEffect(()=>{
    if(!lokiNavigation)return;
    const api={emergency:inputs.emergency,setInput:(loc,origin)=>{
      if(!isAuthenticated||inputs.emergency||screen!=='search')return {ok:false,message:'Use the route setup screen outside emergency mode.'};
      (origin?inputs.selectFrom:inputs.selectTo)(loc);return {ok:true,message:`${origin?'Starting point':'Destination'} set to ${loc.name}.`};
    },start:async current=>{
      if(!isAuthenticated||inputs.emergency||screen!=='search'||!inputs.from||!inputs.to||inputs.from.id===inputs.to.id)return {ok:false,message:'Select distinct starting point and destination in normal route setup first.'};
      const ok=await start(()=>current()&&lokiNavigation.current===api);return {ok:!!ok,message:ok?'Opened directions. Check the route on the map.':'Navigation could not be started.'};
    }};
    lokiNavigation.current=api;return ()=>{if(lokiNavigation.current===api)lokiNavigation.current=null;};
  });

  const openGps = CURRENT_LOCATION_ENABLED ? () => {
    if (!isAuthenticated) { requireLogin(); return; }
    if (inputs.emergency) return;
    setRequest(null);
    setScreen('gps');
  } : undefined;

  if (screen === 'gps' && CURRENT_LOCATION_ENABLED && isAuthenticated) {
    return <GpsNavigationView initialDestination={inputs.to} initialPwd={inputs.pwd}
      onBack={() => setScreen('search')} onNavSelect={onNavSelect} onProfileClick={onProfileClick} />;
  }

  if (screen === 'directions') {
    return (
      <DirectionsMobileView
        inputs={inputs}
        request={request}
        onBack={() => setScreen('search')}
        onStart={start}
        onGps={openGps}
        onPickDestination={pickDestination}
        onNavSelect={onNavSelect}
        onProfileClick={onProfileClick}
        isAuthenticated={isAuthenticated}
        requireLogin={requireLogin}
      />
    );
  }

  return (
    <SearchMobileView
      inputs={inputs}
      onBack={onBackToMap}
      onGps={openGps}
      onStart={start}
      onNavSelect={onNavSelect}
      onProfileClick={onProfileClick}
    />
  );
}