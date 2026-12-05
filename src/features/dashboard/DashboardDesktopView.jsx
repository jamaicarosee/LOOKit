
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
  lokiFloor,
}) {
  const {
    searchQuery,
    setSearchQuery,
    activeFilter,
    setActiveFilter,
    activeNav,
    setActiveNav,
  } = useDashboardState();

  const [mapReady, setMapReady] = useState(false);
  const [overviewOpacity, setOverviewOpacity] = useState(1);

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

      {/* 2. Search Section */}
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

      {/* 3. Building Filter Ribbon */}
      {loading ? (
        <DesktopRibbonSkeleton />
      ) : (
        <DesktopFilterRibbon
          activeFilter={activeFilter}
          setActiveFilter={setActiveFilter}
        />
      )}

      {/* 4. Map Workspace with Floating Animated Header */}
      <div className="relative flex-1 min-h-0 w-full overflow-hidden flex flex-col">

        <div
          className="absolute inset-0 z-10 pointer-events-none transition-opacity duration-200 ease-out motion-reduce:transition-none"
          style={{ opacity: activeFilter === 'all' ? overviewOpacity : 0 }}
          aria-hidden={activeFilter !== 'all' || overviewOpacity === 0}
        >
          <DesktopCampusHeader isHidden={false} />
        </div>

        <CampusFloorExplorer
          lokiFloor={lokiFloor}
          activeFilter={activeFilter}
          onMapReady={handleMapReady}
          onOverviewOpacityChange={setOverviewOpacity}
        />

        <SkeletonFadeOverlay visible={loading} className="z-40">
          <DesktopMapSkeleton />
        </SkeletonFadeOverlay>

      </div>
    </div>
  );
}