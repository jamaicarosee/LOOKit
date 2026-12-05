// 12G.4.5B.2 — Strict destination identity resolution.

function identityKey(value) {
  if (typeof value === 'string' && value.trim()) {
    return value;
  }

  if (
    typeof value === 'number' &&
    Number.isSafeInteger(value)
  ) {
    return String(value);
  }

  return null;
}

export function buildLocationIdentityIndex(locations = []) {
  const index = new Map();

  function add(key, location) {
    key = identityKey(key);
    if (key === null) return;

    const existing = index.get(key);

    if (existing && existing.id !== location.id) {
      throw new Error(
        `Conflicting location identity: ${key}`
      );
    }

    index.set(key, location);
  }

  for (const location of locations) {
    if (!location || identityKey(location.id) === null) {
      continue;
    }

    add(location.id, location);

    // Additional aliases must originate from backend metadata.
    if (Array.isArray(location.aliases)) {
      add(location.dbId, location);
      add(location.legacyCode, location);

      for (const alias of location.aliases) {
        add(alias, location);
      }
    }
  }

  return index;
}

export function resolveLocationIdentity(value, index) {
  if (value === null || value === undefined) {
    return null;
  }

  if (Array.isArray(value)) return null;

  if (typeof value !== 'object') {
    const key = identityKey(value);

    return key === null
      ? null
      : index.get(key) || null;
  }

  const values = [
    value.id,
    value.locationid,
    value.location_id,
    value.dbId,
    value.code
  ].filter(v => v !== null && v !== undefined);

  if (!values.length) return null;

  const keys = values.map(identityKey);

  if (keys.some(key => key === null)) {
    return null;
  }

  const hits = keys
    .map(key => index.get(key))
    .filter(Boolean);

  if (!hits.length) return null;

  const location = hits[0];

  if (hits.some(hit => hit.id !== location.id)) {
    return null;
  }

  for (const key of keys) {
    if (!index.has(key) && key !== location.code) {
      return null;
    }
  }

  return location;
}

export function getLocationIdentityKeys(location) {
  if (!location) return [];

  const values = [location.id];

  if (Array.isArray(location.aliases)) {
    values.push(
      location.dbId,
      location.legacyCode,
      ...location.aliases
    );
  }

  return [...new Set(
    values.map(identityKey).filter(key => key !== null)
  )];
}

export function getLocationDatabaseId(location) {
  if (!location) return null;

  const id = location.dbId;

  return Number.isSafeInteger(id) &&
    id > 0 &&
    id <= 2147483647
    ? id
    : null;
}
