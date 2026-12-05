// 12G.4.5B.2 — Alias-aware bookmark persistence.

import { supabase } from '../../services/supabaseClient';
import { resolveLocation } from '../navigation/services/locationService';
import {
  getLocationIdentityKeys
} from '../navigation/services/locationIdentity.mjs';

async function verifiedIdentity(locationId) {
  const location = await resolveLocation(locationId);

  if (!location) {
    throw new Error('Location currently unavailable.');
  }

  const keys = getLocationIdentityKeys(location);

  if (!keys.length) {
    throw new Error('Location identity unavailable.');
  }

  return {
    canonical: String(location.id),
    keys
  };
}

export async function listSaved(userId) {
  const { data, error } = await supabase
    .from('saved_locations')
    .select('location_id,created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data || [];
}

async function findEquivalentBookmarks(userId, keys) {
  const { data, error } = await supabase
    .from('saved_locations')
    .select('location_id')
    .eq('user_id', userId)
    .in('location_id', keys);

  if (error) throw error;

  return data || [];
}

export async function isSaved(userId, locationId) {
  const { keys } = await verifiedIdentity(locationId);

  const rows = await findEquivalentBookmarks(
    userId,
    keys
  );

  return rows.length > 0;
}

export async function saveLocation(userId, locationId) {
  const { canonical, keys } =
    await verifiedIdentity(locationId);

  const existing = await findEquivalentBookmarks(
    userId,
    keys
  );

  if (existing.length) return;

  const { error } = await supabase
    .from('saved_locations')
    .insert({
      user_id: userId,
      location_id: canonical
    });

  if (error && error.code !== '23505') throw error;
}

// Exact removal is retained for the Saved Locations screen,
// including protected or unavailable historical records.
export async function removeSaved(userId, locationId) {
  const { error } = await supabase
    .from('saved_locations')
    .delete()
    .eq('user_id', userId)
    .eq('location_id', String(locationId));

  if (error) throw error;
}

// Location Preview removes all verified equivalent aliases.
export async function removeEquivalentSaved(
  userId,
  locationId
) {
  const { keys } = await verifiedIdentity(locationId);

  const { error } = await supabase
    .from('saved_locations')
    .delete()
    .eq('user_id', userId)
    .in('location_id', keys);

  if (error) throw error;
}
