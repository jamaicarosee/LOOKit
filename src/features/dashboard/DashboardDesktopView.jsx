import React, { useCallback, useState } from 'react';
import { useDashboardState } from './hooks/useDashboardState';
import DesktopTopNav from './components/desktop/DesktopTopNav';
import DesktopSearchSection from './components/desktop/DesktopSearchSection';
import DesktopFilterRibbon from './components/desktop/DesktopFilterRibbon';
import DesktopCampusHeader from './components/desktop/DesktopCampusHeader';
import CampusMapPreview from './components/CampusMapPreview';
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

  const [isMapZoomed, setIsMapZoomed] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(false);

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
        <>
          {!explorerOpen && <DesktopFilterRibbon activeFilter={activeFilter} setActiveFilter={setActiveFilter} />}
          <div className="flex justify-center py-2 px-4">
            <button type="button" aria-pressed={explorerOpen} onClick={() => setExplorerOpen(v => !v)} className="rounded-lg bg-[#0B2545] text-white px-5 py-2 text-sm font-bold shadow-sm hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[#0B2545]">
              {explorerOpen ? '← Campus Overview' : 'Explore Campus Floors →'}
            </button>
          </div>
        </>
      )}

      {/* 4. Full-Height Map Workspace with Floating Animated Header */}
      <div className="relative flex-1 w-full overflow-hidden flex flex-col">
        {explorerOpen ? <CampusFloorExplorer /> : <>
          <DesktopCampusHeader isHidden={isMapZoomed || activeFilter !== 'all'} />
          <CampusMapPreview activeFilter={activeFilter} isDesktop onZoomStateChange={setIsMapZoomed} onMapReady={handleMapReady} />
        </>}

        <SkeletonFadeOverlay visible={loading} className="z-40">
          <DesktopMapSkeleton />
        </SkeletonFadeOverlay>
      </div>
    </div>
  );
}