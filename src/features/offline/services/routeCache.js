const STORAGE_KEY = 'lookit_offline_routes_v2';
const MAX_CACHED_ROUTES = 15;
const V7_STORAGE_KEY = 'lookit_offline_routes_v7_413f06472103d2a13cf515b30ed98deafaee8adad82c7fd67e64032d854c411d';

function calibratedKey(from, to, options) {
  const endpoint = loc => {
    if (typeof loc?.id !== 'string' || !loc.id ||
        loc.id.toLowerCase().startsWith('gps:')) return null;
    return [loc.id, String(loc.floor || 1)];
  };
  const start = endpoint(from);
  const end = options.emergency ? 'emergency-exit' : endpoint(to);
  if (!start || !end) return null;
  return JSON.stringify([
    start, end, !!options.pwd,
    !!options.emergency, !!options.accessibleOnly
  ]);
}

export class OfflineRouteError extends Error {
  constructor(message = 'You are offline. Connect to the internet to search for a new route.') {
    super(message);
    this.name = 'OfflineRouteError';
    this.code = 'OFFLINE_ROUTE_UNAVAILABLE';
  }
}

function normalizeEndpoint(loc) {
  if (!loc) return 'none';
  const id = loc.id ?? loc.code ?? loc.name ?? 'unknown';
  return `${String(id).toLowerCase()}:f${loc.floor || 1}`;
}

export function buildRouteCacheKey(from, to, options = {}) {
  const fromKey = normalizeEndpoint(from);
  const toKey = options.emergency ? 'emergency-exit' : normalizeEndpoint(to);
  const pwdKey = options.pwd ? 'pwd' : 'std';
  const emgKey = options.emergency ? 'emg' : 'norm';
  return `${fromKey}__${toKey}__${pwdKey}__${emgKey}`;
}

function readStore(storageKey = STORAGE_KEY) {
  try {
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    // Ignore routes cached back when "Current Location" existed (their keys start with "gps:")
    return Array.isArray(parsed) ? parsed.filter((item) => !String(item?.key || '').startsWith('gps:')) : [];
  } catch {
    return [];
  }
}

function writeStore(entries, storageKey = STORAGE_KEY) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(entries.slice(0, MAX_CACHED_ROUTES)));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getCachedRoute(from, to, options = {}, calibrated = false) {
  const storageKey = calibrated ? V7_STORAGE_KEY : STORAGE_KEY;
  const key = calibrated ? calibratedKey(from, to, options) : buildRouteCacheKey(from, to, options);
  if (!key) return null;
  const entries = readStore(storageKey);
  const hit = entries.find((item) => item.key === key);
  return hit ? { ...hit.route, fromOfflineCache: true } : null;
}

export function saveCachedRoute(from, to, options = {}, route, calibrated = false) {
  if (!route) return;
  const storageKey = calibrated ? V7_STORAGE_KEY : STORAGE_KEY;
  const key = calibrated ? calibratedKey(from, to, options) : buildRouteCacheKey(from, to, options);
  if (!key) return;
  const entries = readStore(storageKey).filter((item) => item.key !== key);
  entries.unshift({
    key,
    savedAt: Date.now(),
    route,
  });
  writeStore(entries, storageKey);
}

export function clearRouteCache() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(V7_STORAGE_KEY);
  } catch {
    // No-op
  }
}