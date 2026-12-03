import React, { useCallback, useState } from 'react';
import { useDashboardState } from './hooks/useDashboardState';
import DesktopTopNav from './components/desktop/DesktopTopNav';
import DesktopSearchSection from './components/desktop/DesktopSearchSection';
import DesktopFilterRibbon from './components/desktop/DesktopFilterRibbon';
import DesktopCampusHeader from './components/desktop/DesktopCampusHeader';
import CampusFloorExplorer from './components/CampusFloorExplorer';
import useMinLoading from '../loading/hooks/useMinLoading';
import SkeletonFadeOverlay from '../loading/components/SkeletonFadeOverlay';
import {
  DesktopSearchSkeleton,
  DesktopRibbonSkeleton,
  DesktopMapSkeleton,
} from '../loading/components/DashboardSkeletonParts';

export default function DashboardDesktopView({
  onOpenSearch,
  onSelectDestination,
  onLoginClick,
  onMapReady,
}) {
  const {
    searchQuery,
    setSearchQuery,
    activeFilter,
    setActiveFilter,
    activeNav,
    setActiveNav,
  } = useDashboardState();


  // Skeleton for the search bar, filter ribbon and map until the map has painted
  // (at least 600ms, so it never just flashes by when the map is already cached)
  const [mapReady, setMapReady] = useState(false);
  const handleMapReady = useCallback(() => {
    setMapReady(true);
    onMapReady?.();
  }, [onMapReady]);
  const loading = useMinLoading(!mapReady);

  return (
    <div className="w-screen h-[100dvh] bg-[#F8F9F9] flex flex-col overflow-hidden">
      {/* 1. Deep Navy Top Header */}
      <DesktopTopNav
        activeNav={activeNav}
        setActiveNav={setActiveNav}
        onProfileClick={onLoginClick}
      />

      {/* 2. White Wide Search Pill Section */}
      {loading ? (
        <DesktopSearchSkeleton />
      ) : (
        <DesktopSearchSection
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          onOpenSearch={onOpenSearch}
          onSelectDestination={onSelectDestination}
        />
      )}

      {/* 3. Full-Width Building Filter Ribbon */}
      {loading ? (
        <DesktopRibbonSkeleton />
      ) : (
        <DesktopFilterRibbon activeFilter={activeFilter} setActiveFilter={setActiveFilter} />
      )}


      {/* Campus title remains visible above the detailed map. */}
      <div className="relative h-28 shrink-0">
        <DesktopCampusHeader />
      </div>

      {/* 4. Full-Height Map Workspace */}
      <div className="relative flex-1 min-h-0 w-full overflow-hidden flex flex-col">
        <CampusFloorExplorer activeFilter={activeFilter} onMapReady={handleMapReady} />

        <SkeletonFadeOverlay visible={loading} className="z-40">
          <DesktopMapSkeleton />
        </SkeletonFadeOverlay>
      </div>
    </div>
  );
}