import React, { useState } from 'react';
import ScreenShell from '../navigation/ScreenShell';
import { useViewport } from '../dashboard/hooks/useViewport';
import RouteMapPanel from './components/RouteMapPanel';
import BackTitleRow from '../search/components/BackTitleRow';

// Explicit local GPS mode. Never submits a virtual origin to the normal route API.
export default function GpsNavigationView({ initialDestination, initialPwd, onBack, onNavSelect, onProfileClick }) {
  const { isDesktop } = useViewport(1024);
  const [activeFloor,setActiveFloor] = useState(1);
  return <ScreenShell isDesktop={isDesktop} onNavSelect={onNavSelect} onProfileClick={onProfileClick}>
    <main className="flex-1 min-h-0 overflow-y-auto px-4 py-4">
      <div className="max-w-4xl mx-auto space-y-3">
        <BackTitleRow onBack={onBack} />
        <h2 className="text-lg font-black text-[#0B2545]">Current location navigation</h2>
        <p className="text-xs text-[#607289]">{import.meta.env.DEV && import.meta.env.VITE_LOOKIT_GPS_DIAGNOSTICS === '1' ? 'Development GPS diagnostics. Confirm your floor, start GPS or simulate a fix.' : 'Confirm your current floor and choose your destination.'}</p>
        <RouteMapPanel gpsMode gpsInitialDestination={initialDestination} gpsInitialPwd={initialPwd}
          route={null} status="idle" activeFloor={activeFloor} onFloorChange={setActiveFloor} hasRequest={false}
          mapClassName="h-[55dvh] min-h-[260px]" />
      </div>
    </main>
  </ScreenShell>;
}
