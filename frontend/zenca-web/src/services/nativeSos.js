export const ALERT_LOCATION_MAX_AGE_MS = 2 * 60 * 1000;
export const ALERT_LOCATION_FUTURE_TOLERANCE_MS = 60 * 1000;
export const ALERT_LOCATION_MAX_ACCURACY_M = 10000;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isFreshAlertLocation(location, now = Date.now()) {
  if (!location || typeof location !== 'object') return false;
  const latitude = Number(location.lat ?? location.latitude);
  const longitude = Number(location.lng ?? location.longitude);
  const accuracy = Number(location.accuracy ?? location.accuracyM);
  const timestamp = Number(location.timestamp ?? Date.parse(location.capturedAt));

  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
    || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > ALERT_LOCATION_MAX_ACCURACY_M
    || !Number.isFinite(timestamp)) {
    return false;
  }

  const age = now - timestamp;
  return age <= ALERT_LOCATION_MAX_AGE_MS && age >= -ALERT_LOCATION_FUTURE_TOLERANCE_MS;
}

export function validateNativeSosRequest(payload, now = Date.now()) {
  if (!payload || typeof payload !== 'object' || !UUID_PATTERN.test(payload.requestId || '')) {
    return null;
  }

  const location = {
    latitude: payload.latitude,
    longitude: payload.longitude,
    accuracyM: payload.accuracyM,
    capturedAt: payload.capturedAt,
  };
  if (!isFreshAlertLocation(location, now)) return null;

  return {
    latitude: Number(payload.latitude),
    longitude: Number(payload.longitude),
    accuracyM: Number(payload.accuracyM),
    capturedAt: new Date(payload.capturedAt).toISOString(),
    requestId: payload.requestId,
  };
}
