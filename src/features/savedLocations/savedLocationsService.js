import { supabase } from '../../services/supabaseClient';

export async function listSaved(userId) {
  const { data, error } = await supabase.from('saved_locations').select('location_id,created_at').eq('user_id', userId).order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}
export async function isSaved(userId, locationId) {
  const { data, error } = await supabase.from('saved_locations').select('id').eq('user_id', userId).eq('location_id', locationId).maybeSingle();
  if (error) throw error;
  return Boolean(data);
}
export async function saveLocation(userId, locationId) {
  const { error } = await supabase.from('saved_locations').insert({ user_id: userId, location_id: locationId });
  if (error && error.code !== '23505') throw error;
}
export async function removeSaved(userId, locationId) {
  const { error } = await supabase.from('saved_locations').delete().eq('user_id', userId).eq('location_id', locationId);
  if (error) throw error;
}
