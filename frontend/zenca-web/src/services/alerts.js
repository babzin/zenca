import { supabase } from './supabase';
import { getDeviceUUID } from './device';

export const uploadAlertPhoto = async () => null;

export const sendAlert = async (text, category, lat, lng, requestId = null) => {
  const deviceUuid = await getDeviceUUID();
  const resolvedRequestId = requestId || globalThis.crypto?.randomUUID?.();
  if (typeof resolvedRequestId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(resolvedRequestId)) {
    throw new Error('This device cannot securely create an alert request identifier.');
  }

  const { data, error } = await supabase.functions.invoke('alert-workflow', {
    body: {
      action: 'create',
      device_uuid: deviceUuid,
      request_id: resolvedRequestId,
      text: text || null,
      category,
      latitude: lat,
      longitude: lng,
      severity: 'high',
    },
  });

  if (error) throw new Error(error.message || 'Alert request failed.');
  if (!data?.success || !data.alert_id) {
    throw new Error(data?.error || 'The alert could not be created.');
  }

  return {
    id: data.alert_id,
    status: data.duplicate ? 'duplicate' : 'created',
    duplicate: data.duplicate === true,
    guardianMatching: data.guardian_matching ?? { status: 'unknown', total_active_assignments: 0 },
  };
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

export const cancelAlert = async (id, reason = null) => {
  const { data, error } = await supabase.functions.invoke('alert-workflow', {
    body: { action: 'cancel', alert_id: id, reason },
  });
  if (error) throw new Error(error.message || 'Could not cancel the alert.');
  if (!data?.success) throw new Error(data?.error || 'Could not cancel the alert.');
  return data;
};

export const resolveAlert = async (id, reason = null) => {
  const { data, error } = await supabase.functions.invoke('alert-workflow', {
    body: { action: 'resolve', alert_id: id, reason },
  });
  if (error) throw new Error(error.message || 'Could not resolve the alert.');
  if (!data?.success) throw new Error(data?.error || 'Could not resolve the alert.');
  return data;
};

export const deleteAlert = cancelAlert;
