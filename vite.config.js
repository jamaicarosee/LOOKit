import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { calibratedBuildAssets } from './scripts/calibrated-build-assets.mjs';

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    calibratedBuildAssets(),
    VitePWA({
      registerType: 'prompt',
      manifest: false,
      includeAssets: [
        'favicon.svg',
        'icons.svg',
        'lookit_logo_desktop.png',
        'lookit_logo_mobile.png',
      ],
      workbox: {
        // Mapbox GL bundle & GeoJSON datasets exceed Workbox's default 2MB cap
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,svg,png,ico,geojson,json}'],
        // Exclude the lazy admin screen entry, not shared startup dependencies.
        globIgnores: ['**/AdminScreen-*.js'],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          // 1. Strict Network-Only: Auth, Supabase, Admin, Staff Directory, and AI Smart Search
          {
            urlPattern: ({ url }) =>
              url.hostname.endsWith('.supabase.co') ||
              url.pathname.startsWith('/api/auth') ||
              url.pathname.startsWith('/api/users') ||
              url.pathname.startsWith('/api/audit') ||
              url.pathname.startsWith('/api/staff') ||
              url.pathname.startsWith('/api/ai-search') ||
              url.pathname.startsWith('/api/loki-ai'),
            handler: 'NetworkOnly',
          },
          // 2. Public Read-Only Campus Locations
          {
            urlPattern: ({ url, request }) =>
              request.method === 'GET' &&
              url.pathname.startsWith('/api/navigation/locations'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'lookit-api-read-cache',
              networkTimeoutSeconds: 5,
              expiration: {
                maxEntries: 60,
                maxAgeSeconds: 60 * 60 * 24 * 7, // 7 days
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          // 3. Mapbox Styles, Sprites, Glyphs, and Tiles
          {
            urlPattern: /^https:\/\/api\.mapbox\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'lookit-mapbox-cache',
              expiration: {
                maxEntries: 250,
                maxAgeSeconds: 60 * 60 * 24 * 7, // 7 days
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
});