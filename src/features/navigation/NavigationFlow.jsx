import React, { useState, useLayoutEffect } from 'react';
import SearchMobileView from '../search/SearchMobileView';
import DirectionsMobileView from '../directions/DirectionsMobileView';
import useRouteInputs, { saveRecent } from '../search/hooks/useRouteInputs';
import { apiClient } from '../../services/apiClient'; // 1. Import apiClient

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
  const [screen, setScreen] = useState('search');
  const [request, setRequest] = useState(null);

  const saveToRecentSearchesDatabase = async (destination) => {
    if (!destination) return;
    if (typeof navigator !== 'undefined' && !navigator.online) return;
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
      saveRecent(resolved.from, resolved.to); // Keeps existing local storage logic if needed
      saveToRecentSearchesDatabase(resolved.to); // 3. Wire into the start button flow
    }

    run(resolved.from, resolved.to);
    return true;
  };

  const pickDestination = (room) => {
    inputs.selectTo(room);

    if (inputs.emergency) {
      inputs.setEmergency(false);
    }

    if (inputs.from && inputs.from.id !== room.id) {
      if (!isAuthenticated) {
        requireLogin();
        return;
      }

      saveToRecentSearchesDatabase(room); // 4. Wire into the quick-pick destination flow

      setRequest({
        from: inputs.from,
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

  if (screen === 'directions') {
    return (
      <DirectionsMobileView
        inputs={inputs}
        request={request}
        onBack={() => setScreen('search')}
        onStart={start}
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
      onStart={start}
      onNavSelect={onNavSelect}
      onProfileClick={onProfileClick}
    />
  );
}