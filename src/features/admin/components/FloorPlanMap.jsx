import React, { useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import { Plus, Minus, Compass, Route } from 'lucide-react';
import { fetchRendererData } from '../../navigation/services/rendererDataService';
import { MAPBOX_TOKEN, RTU_PASIG_CENTER, COLORS } from '../../navigation/constants';
import { floorFeatures, fitFloorOverview } from '../../directions/components/RouteMapPanel';
import { MapCanvasSkeleton } from './AdminSkeletons';

// Floor-plan view (same look as the Directions route map): rooms, stairs/structures and
// paths of one floor, with the chosen location highlighted and marked by a pin. No route.
const BUFFER = 0.005;
const ROOM_FILL = ['coalesce', ['get', 'color'], '#EAF0F7'];
const ROOM_HIGHLIGHT = '#F3DE8A';
const FONT = ['Open Sans Bold', 'Arial Unicode MS Bold'];

// Outdoor features belong to the ground floor, not upper-floor plans.
function siteFeatures(data, floor) {
  return {
    type: 'FeatureCollection',
    features: Number(floor) === 1 || floor === 'all'
      ? (data?.site?.features || []).filter(f => ['gate', 'parking'].includes(f.properties?.category))
      : [],
  };
}

function pin() {
  const el = document.createElement('div');
  el.style.cssText = 'pointer-events:none;';
  el.innerHTML = `<svg width="26" height="34" viewBox="0 0 24 30"><path d="M12 1C6.5 1 2 5.4 2 10.8 2 18 12 29 12 29s10-11 10-18.2C22 5.4 17.5 1 12 1z" fill="${COLORS.navy}" stroke="#fff" stroke-width="2"/><circle cx="12" cy="11" r="4" fill="#fff"/></svg>`;
  return el;
}

// target: a location from the campus data ({ id, type, floor, code, coordinates }) or null
export default function FloorPlanMap({ target, activeFloor }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const dataRef = useRef(null);
  const pinRef = useRef(null);
  const [is3D, setIs3D] = useState(true);
  const [showPaths, setShowPaths] = useState(false);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [mapError, setMapError] = useState(!MAPBOX_TOKEN);

  // --- Map lifecycle ---
  useEffect(() => {
    if (!MAPBOX_TOKEN || mapRef.current || !containerRef.current) return undefined;
    mapboxgl.accessToken = MAPBOX_TOKEN;
    let map;
    try {
      map = new mapboxgl.Map({
        container: containerRef.current,
        style: {
          version: 8,
          glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
          sources: {},
          layers: [{ id: 'canvas-background', type: 'background', paint: { 'background-color': '#F8F9F9' } }],
        },
        center: RTU_PASIG_CENTER,
        zoom: 17.5,
        pitch: 45, bearing: -15,
        minZoom: 16.5,
        maxBounds: [
          [RTU_PASIG_CENTER[0] - BUFFER, RTU_PASIG_CENTER[1] - BUFFER],
          [RTU_PASIG_CENTER[0] + BUFFER, RTU_PASIG_CENTER[1] + BUFFER],
        ],
        attributionControl: false,
        doubleClickZoom: false,
      });
    } catch {
      setMapError(true);
      return undefined;
    }
    mapRef.current = map;
    let disposed = false;

    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(containerRef.current);

    map.on('load', async () => {
      try {
        const data = await fetchRendererData();
        if (disposed) return;
        dataRef.current = data;
        const f1 = floorFeatures(data, 1);

        map.addSource('admin-site', { type: 'geojson', data: siteFeatures(data, 1) });
        map.addSource('rooms', { type: 'geojson', data: f1.rooms });
        map.addSource('floor-paths', { type: 'geojson', data: f1.paths });
        map.addSource('structures', { type: 'geojson', data: f1.structures });
        map.addSource('detailed-structures', { type: 'geojson', data: f1.detailedStructures });

        map.addLayer({ id: 'admin-site-fill', type: 'fill', source: 'admin-site', paint: { 'fill-color': ['match', ['get', 'category'], 'gate', '#E74C3C', '#C5CBD3'], 'fill-opacity': 0.95 } });
        map.addLayer({ id: 'admin-site-outline', type: 'line', source: 'admin-site', paint: { 'line-color': '#8A939E', 'line-width': 1 } });
        map.addLayer({ id: 'rooms-fill', type: 'fill', source: 'rooms', paint: { 'fill-color': ROOM_FILL, 'fill-opacity': 0.95 } });
        map.addLayer({ id: 'rooms-outline', type: 'line', source: 'rooms', paint: { 'line-color': '#8FA3BA', 'line-width': 0.8 } });
        map.addLayer({
          id: 'structures-fill', type: 'fill', source: 'structures',
          paint: { 'fill-color': ['match', ['get', 'type'], 'ramp', '#A2D9CE', '#C5CBD3'], 'fill-opacity': 0.9 },
        });
        map.addLayer({ id: 'rooms-3d', type: 'fill-extrusion', source: 'rooms', paint: { 'fill-extrusion-color': ROOM_FILL, 'fill-extrusion-height': ['case', ['has', 'flat_height'], ['get', 'flat_height'], ['==', ['get', 'feature_type'], 'roof'], ['coalesce', ['get', 'roof_thickness'], 0.2], 3.5], 'fill-extrusion-opacity': 0.65 } });
        map.addLayer({ id: 'structures-3d', type: 'fill-extrusion', source: 'detailed-structures', paint: { 'fill-extrusion-color': ['coalesce', ['get', 'color'], '#D5D8DC'], 'fill-extrusion-height': ['coalesce', ['get', 'grounded_height'], ['get', 'height'], 0.1], 'fill-extrusion-opacity': 0.95 } });
        map.addLayer({ id: 'floor-paths-line', layout: { visibility: 'none' }, type: 'line', source: 'floor-paths', paint: { 'line-color': '#B8C4D2', 'line-width': 1.2, 'line-dasharray': [2, 2] } });
        map.addLayer({
          id: 'rooms-labels', type: 'symbol', source: 'rooms', minzoom: 18.6,
          layout: { 'text-field': ['get', 'label'], 'text-font': FONT, 'text-size': 9 },
          paint: { 'text-color': '#334155', 'text-halo-color': '#FFFFFF', 'text-halo-width': 1.5 },
        });
        map.addLayer({
          id: 'admin-site-labels', type: 'symbol', source: 'admin-site',
          layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 12, 'text-allow-overlap': true, 'text-ignore-placement': true },
          paint: { 'text-color': ['match', ['get', 'category'], 'gate', '#B42318', '#475569'], 'text-halo-color': '#FFFFFF', 'text-halo-width': 2 },
        });
        setMapLoaded(true);
      } catch {
        setMapError(true);
      }
    });

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      pinRef.current?.remove();
      pinRef.current = null;
      map.remove();
      mapRef.current = null;
      setMapLoaded(false);
    };
  }, []);

  // --- Active floor: swap rooms / structures / paths ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    const f = floorFeatures(dataRef.current, activeFloor);
    map.getSource('admin-site')?.setData(siteFeatures(dataRef.current, activeFloor));
    map.getSource('rooms')?.setData(f.rooms);
    map.getSource('floor-paths')?.setData(f.paths);
    map.getSource('structures')?.setData(f.structures);
    map.getSource('detailed-structures')?.setData(f.detailedStructures);
  }, [activeFloor, mapLoaded]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    for (const id of ['rooms-fill', 'rooms-outline', 'structures-fill']) map.setLayoutProperty(id, 'visibility', is3D ? 'none' : 'visible');
    for (const id of ['rooms-3d', 'structures-3d']) map.setLayoutProperty(id, 'visibility', is3D ? 'visible' : 'none');
    map.easeTo({ pitch: is3D ? 45 : 0, bearing: is3D ? -15 : 0, duration: 400 });
  }, [mapLoaded, is3D]);
  useEffect(() => {
    if (mapLoaded) mapRef.current?.setLayoutProperty('floor-paths-line', 'visibility', showPaths ? 'visible' : 'none');
  }, [mapLoaded, showPaths]);
  // --- Highlight exactly one selected room on its own floor ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;

    let match = null;

    if (
      target?.type === 'room' &&
      Number(target.floor) === Number(activeFloor) &&
      target.code
    ) {
      const rooms = floorFeatures(
        dataRef.current,
        activeFloor
      ).rooms.features;

      const candidates = rooms.filter(
        f => f.properties?.code === target.code
      );

      if (candidates.length === 1) {
        match = ['==', ['get', 'code'], target.code];
      } else if (candidates.length > 1) {
        const exact = candidates.filter(
          f => f.properties?.name === target.name
        );

        if (exact.length === 1) {
          match = [
            'all',
            ['==', ['get', 'code'], target.code],
            ['==', ['get', 'name'], target.name]
          ];
        }
      }
    }

    // Never highlight multiple rooms for an ambiguous target.
    const tint = match
      ? ['case', match, ROOM_HIGHLIGHT, ROOM_FILL]
      : ROOM_FILL;

    map.setPaintProperty(
      'rooms-fill', 'fill-color', tint
    );

    map.setPaintProperty(
      'rooms-3d', 'fill-extrusion-color', tint
    );
  }, [target, mapLoaded, activeFloor]);

  // --- Pin ---
  const pinHere = target?.coordinates && (target.type !== 'room' || target.floor === activeFloor);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded) return;
    pinRef.current?.remove();
    pinRef.current = null;
    if (pinHere) {
      pinRef.current = new mapboxgl.Marker({ element: pin(), anchor: 'bottom' }).setLngLat(target.coordinates).addTo(map);
    }
  }, [pinHere, target, mapLoaded]);

  // --- Camera: zoom to a newly chosen location ---
  const targetId = target?.id;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapLoaded || !target?.coordinates) return;
    map.flyTo({ center: target.coordinates, zoom: target.type === 'room' ? 20 : 18.5, duration: 600, essential: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId, mapLoaded]);

  const zoom = (dir) => () => (dir > 0 ? mapRef.current?.zoomIn({ duration: 250 }) : mapRef.current?.zoomOut({ duration: 250 }));
  const btn = 'w-8 h-8 rounded-md bg-[#E5EEF7] text-[#0B2545] flex items-center justify-center shadow-sm active:scale-95 transition hover:bg-[#D5E2EE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B2545]';

  return (
    <div className="absolute inset-0 bg-[#F8F9F9]">
      {!mapError && <div ref={containerRef} className="absolute inset-0" />}
      {!mapError && <MapCanvasSkeleton visible={!mapLoaded} />}
      {mapError && (
        <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs font-medium text-[#607289]">
          The map is unavailable (missing Mapbox token or WebGL).
        </div>
      )}
      {!mapError && (
        <div className="absolute z-20 top-2 right-2 flex flex-col items-end gap-1.5">
          <button type="button" onClick={zoom(1)} aria-label="Zoom in" className={btn}><Plus className="w-4 h-4 stroke-[2.5]" /></button>
          <button type="button" onClick={zoom(-1)} aria-label="Zoom out" className={btn}><Minus className="w-4 h-4 stroke-[2.5]" /></button>
          <button type="button" className={btn} aria-label="Center map" onClick={() => { const map = mapRef.current; if (mapLoaded && map) { map.stop(); fitFloorOverview(map, dataRef.current, activeFloor, { pitch: map.getPitch(), bearing: map.getBearing() }); } }}><Compass size={17}/></button>
          <button type="button" className={`${btn} text-xs font-bold`} aria-label="Toggle 2D or 3D" onClick={() => setIs3D(v => !v)}>{is3D ? '2D' : '3D'}</button>
          <button type="button" aria-pressed={showPaths} aria-label={showPaths ? 'Hide paths' : 'Show paths'} title={showPaths ? 'Hide paths' : 'Show paths'} className={`${btn} ${showPaths ? 'ring-2 ring-[#C4A12D]' : ''}`} onClick={() => setShowPaths(v => !v)}><Route size={17}/></button>
        </div>
      )}
    </div>
  );
}
