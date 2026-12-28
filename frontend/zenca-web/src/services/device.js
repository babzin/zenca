import { supabase } from './supabase';
import { encryptedStorage } from '../utils/encryptedStorage';
import { getDevicePlatform } from './platform';

const LEGACY_STORAGE_KEY = 'device_uuid';
const DEVICE_STORAGE_PREFIX = 'zenca:device_uuid:';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createDeviceUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();

  if (!globalThis.crypto?.getRandomValues) {
    throw new Error('This browser cannot securely generate a device identifier.');
  }

  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function storageKey(userId) {
  return `${DEVICE_STORAGE_PREFIX}${userId}`;
}

export const setDeviceUUIDForUser = (userId, deviceUuid) => {
  if (!userId || !UUID_PATTERN.test(deviceUuid || '')) {
    throw new Error('A valid user and device identifier are required.');
  }
  localStorage.setItem(storageKey(userId), deviceUuid);
};

export const removeDeviceUUIDForUser = (userId) => {
  if (userId) localStorage.removeItem(storageKey(userId));
};

export const getDeviceUUID = async (userId = null) => {
  let ownerId = userId;
  let currentUser = null;

  if (!ownerId) {
    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    currentUser = data.user;
    ownerId = currentUser?.id;
  }

  if (!ownerId) throw new Error('An authenticated session is required to identify this device.');

  const key = storageKey(ownerId);
  let deviceUuid = localStorage.getItem(key);

  if (deviceUuid && UUID_PATTERN.test(deviceUuid)) return deviceUuid;

  // Migrate the old single-device key only for the active guest identity.
  // Permanent accounts always receive their own installation identifier.
  if (!currentUser || currentUser.id !== ownerId) {
    const { data } = await supabase.auth.getUser();
    currentUser = data.user;
  }

  if (currentUser?.id === ownerId && currentUser.is_anonymous === true) {
    try {
      const legacyUuid = await encryptedStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacyUuid && UUID_PATTERN.test(legacyUuid)) {
        localStorage.setItem(key, legacyUuid);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
        return legacyUuid;
      }
    } catch (error) {
      console.warn('Legacy device identifier could not be migrated:', error);
    }
  }

  deviceUuid = createDeviceUuid();
  localStorage.setItem(key, deviceUuid);
  return deviceUuid;
};

export const registerCurrentDevice = async ({ fcmToken, lat, lng, platform = getDevicePlatform() } = {}) => {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const session = sessionData.session;
  if (!session?.user?.id) throw new Error('Sign in before registering this device.');

  const deviceUuid = await getDeviceUUID(session.user.id);
  const body = { device_uuid: deviceUuid, platform };

  if (typeof fcmToken === 'string' && fcmToken.length > 0) body.fcm_token = fcmToken;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    body.lat = lat;
    body.lng = lng;
  }

  const { data, error } = await supabase.functions.invoke('register-device', { body });
  if (error) throw new Error(error.message || 'Device registration failed.');
  if (!data?.success) throw new Error(data?.error || 'Device registration failed.');
  if (fcmToken && data.token_registered !== true) {
    throw new Error(data.push_error || 'Push token registration could not be confirmed.');
  }
  return data;
};

export const clearDeviceUUID = async () => {
  const { data } = await supabase.auth.getUser();
  removeDeviceUUIDForUser(data.user?.id);
  localStorage.removeItem(LEGACY_STORAGE_KEY);
};


export const updateCurrentDeviceLocation = async (lat, lng, metadata = {}) => {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)
    || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new Error('A valid GPS location is required.');
  }

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user?.id) throw userError || new Error('An authenticated session is required.');
  if (metadata.userId && metadata.userId !== userData.user.id) {
    throw new Error('The active account changed before this location could be shared.');
  }

  const body = {
    device_uuid: await getDeviceUUID(userData.user.id),
    latitude: lat,
    longitude: lng,
  };

  if (metadata.accuracyM !== undefined && metadata.accuracyM !== null) {
    if (!Number.isFinite(metadata.accuracyM) || metadata.accuracyM < 0 || metadata.accuracyM > 10000) {
      throw new Error('Location accuracy must be between 0 and 10000 metres.');
    }
    body.accuracy_m = metadata.accuracyM;
  }

  if (metadata.capturedAt !== undefined) {
    if (typeof metadata.capturedAt !== 'string' || !Number.isFinite(Date.parse(metadata.capturedAt))) {
      throw new Error('Location capture time is invalid.');
    }
    body.captured_at = metadata.capturedAt;
  }

  const { data, error } = await supabase.functions.invoke('update-device-location', { body });
  if (error) throw new Error(error.message || 'Could not update device location.');
  if (!data?.success) throw new Error(data?.error || 'Could not update device location.');
  return data;
};

export const clearCurrentDeviceLocation = async (expectedUserId = null) => {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user?.id) throw userError || new Error('An authenticated session is required.');
  if (expectedUserId && expectedUserId !== userData.user.id) {
    throw new Error('The active account changed before this location could be cleared.');
  }
  const deviceUuid = await getDeviceUUID(userData.user.id);
  const { data, error } = await supabase.functions.invoke('update-device-location', {
    body: { device_uuid: deviceUuid, clear: true },
  });
  if (error) throw new Error(error.message || 'Could not clear device location.');
  if (!data?.success) throw new Error(data?.error || 'Could not clear device location.');
  return data;
};

export const unregisterCurrentDevice = async (action = 'disable_push', userId = null) => {
  if (!['disable_push', 'revoke_device'].includes(action)) {
    throw new Error('Invalid device action.');
  }
  const deviceUuid = await getDeviceUUID(userId);
  const { data, error } = await supabase.functions.invoke('unregister-device', {
    body: { device_uuid: deviceUuid, action },
  });
  if (error) throw new Error(error.message || 'Could not update device registration.');
  if (!data?.success) throw new Error(data?.error || 'Could not update device registration.');
  return data;
};
