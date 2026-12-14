import { supabase } from './supabase';
import { getDeviceUUID } from './device';

const EDGE_URL = import.meta.env.VITE_SUPABASE_EDGE_FUNCTION_URL;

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
      alert_status: 'pending',
    })
    .select('id')
    .single();

  if (error) throw error;

  // The alert record exists from this point onward. Return a truthful delivery
  // state instead of treating a failed matching/notification request as success.
  if (!EDGE_URL) return { id: alert.id, status: 'matching_unavailable' };

  let guardians;
  try {
    const findRes = await fetch(`${EDGE_URL}/find-guardians`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat, lng, user_device_uuid: device_uuid }),
    });
    if (!findRes.ok) return { id: alert.id, status: 'matching_failed' };
    const findData = await findRes.json();
    guardians = findData.guardians;
  } catch (error) {
    console.warn('Guardian matching failed:', error);
    return { id: alert.id, status: 'matching_failed' };
  }

  if (!Array.isArray(guardians) || guardians.length === 0) {
    return { id: alert.id, status: 'no_guardians' };
  }

  try {
    const notifyRes = await fetch(`${EDGE_URL}/notify-guardians`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        alert_id: alert.id,
        guardians,
        user_device_uuid: device_uuid,
        text: text || '',
        category,
        photo_url: photoUrl,
        audio_url: audioUrl,
        lat,
        lng,
      }),
    });
    if (!notifyRes.ok) return { id: alert.id, status: 'notification_failed' };
    return { id: alert.id, status: 'notification_requested' };
  } catch (error) {
    console.warn('Guardian notification request failed:', error);
    return { id: alert.id, status: 'notification_failed' };
  }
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
  const device_uuid = await getDeviceUUID();
  const { error } = await supabase
    .from('alerts')
    .update({ text: newText, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('device_uuid', device_uuid);
  if (error) throw error;
};

export const deleteAlert = async (id) => {
  const device_uuid = await getDeviceUUID();
  const { error } = await supabase
    .from('alerts')
    .update({ deleted: true })
    .eq('id', id)
    .eq('device_uuid', device_uuid);
  if (error) throw error;
};