import { supabase } from './supabase';

export async function fetchSafetyBulletins(latitude, longitude) {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error('A valid location is required to load local safety updates.');
  }
  const { data, error } = await supabase.rpc('list_safety_bulletins', {
    p_lat: latitude,
    p_lng: longitude,
    p_limit: 30,
  });
  if (error) throw new Error(error.message || 'Could not load safety updates.');
  return data || [];
}

export async function checkSafetyBulletinPublisher() {
  const { data, error } = await supabase.functions.invoke('safety-bulletins', {
    body: { action: 'can_publish' },
  });
  if (error) throw new Error(error.message || 'Could not verify publication access.');
  return data?.can_publish === true;
}

export async function createAndPublishSafetyBulletin(bulletin) {
  const { data: draft, error: draftError } = await supabase.functions.invoke('safety-bulletins', {
    body: { action: 'create', bulletin },
  });
  if (draftError) throw new Error(draftError.message || 'Could not create bulletin draft.');
  if (!draft?.success || !draft.bulletin?.id) {
    throw new Error(draft?.error || 'Could not create bulletin draft.');
  }

  const { data: published, error: publishError } = await supabase.functions.invoke('safety-bulletins', {
    body: { action: 'publish', bulletin_id: draft.bulletin.id },
  });
  if (publishError || !published?.success) {
    throw new Error(published?.error || publishError?.message || 'Draft saved, but publication did not complete.');
  }
  return published;
}

export async function withdrawSafetyBulletin(bulletinId, reason = '') {
  const { data, error } = await supabase.functions.invoke('safety-bulletins', {
    body: { action: 'withdraw', bulletin_id: bulletinId, reason },
  });
  if (error || !data?.success) throw new Error(data?.error || error?.message || 'Could not withdraw bulletin.');
  return data;
}

/**
 * Fetch privacy-preserving 30-day aggregates. The database function independently
 * verifies active platform-admin status and never returns locations or recipient IDs.
 */
export async function fetchSafetyBulletinAnalytics() {
  const { data, error } = await supabase.rpc('get_safety_bulletin_analytics');
  if (error) throw new Error(error.message || 'Could not load safety bulletin analytics.');
  return data || {
    total: 0,
    status_counts: {},
    category_counts: {},
    severity_counts: {},
    daily_counts: [],
    notification_counts: {},
  };
}
