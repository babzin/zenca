import { supabase } from './supabase';
import { getDeviceUUID } from './device';

export const uploadAlertPhoto = async () => null;

export const sendAlert = async (text, category, lat, lng, photoBase64 = null, audioBlob = null) => {
  const device_uuid = await getDeviceUUID();

  // Media upload is not implemented in this MVP yet.
  const photoUrl = null;
  const audioUrl = null;

  const { data: alert, error } = await supabase
    .from('alerts')
    .insert({
      device_uuid,
      text: text || null,
      category,
      location: `POINT(${lng} ${lat})`,
      photo_url: photoUrl,
      audio_url: audioUrl,
      is_guardian_alert: true,
    })
    .select('id')
    .single();

  if (error) throw error;

  // The server loads the canonical alert and derives its location and
  // recipients. The browser supplies only the alert ID, never raw FCM tokens
  // or a caller-selected device identity.
  const { data: findData, error: findError } = await supabase.functions.invoke(
    'find-guardians',
    { body: { alert_id: alert.id } }
  );
  if (findError) {
    console.warn('Guardian matching failed:', findError.message);
    return { id: alert.id, status: 'matching_failed' };
  }

  const guardians = findData?.guardians;
  if (!Array.isArray(guardians) || guardians.length === 0) {
    return { id: alert.id, status: 'no_guardians' };
  }

  const { error: notifyError } = await supabase.functions.invoke(
    'notify-guardians',
    { body: { alert_id: alert.id } }
  );
  if (notifyError) {
    console.warn('Guardian notification request failed:', notifyError.message);
    return { id: alert.id, status: 'notification_failed' };
  }
  return { id: alert.id, status: 'notification_requested' };
};

export const fetchNearbyAlerts = async (lat, lng, radius_km = 5) => {
  const radius_m = radius_km * 1000;
  const { data, error } = await supabase.rpc('nearby_alerts', {
    lat,
    lng,
    radius_m,
    limit_count: 20,
    offset_count: 0,
  });
  if (error) throw error;
  return data || [];
};

export const updateAlert = async (id, newText) => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw userError || new Error('Authentication required.');
  const { error } = await supabase
    .from('alerts')
    .update({ text: newText })
    .eq('id', id)
    .eq('user_id', userData.user.id);
  if (error) throw error;
};

export const deleteAlert = async (id) => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw userError || new Error('Authentication required.');
  const { error } = await supabase
    .from('alerts')
    .update({ deleted: true })
    .eq('id', id)
    .eq('user_id', userData.user.id);
  if (error) throw error;
};
