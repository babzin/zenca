import test from 'node:test';
import assert from 'node:assert/strict';
import { isFreshAlertLocation, validateNativeSosRequest } from '../src/services/nativeSos.js';

const now = Date.parse('2026-12-28T12:00:00.000Z');
const requestId = 'b6b9e9c0-7f6d-4f8c-9c45-7b1e8c0d1a23';

test('accepts a fresh, bounded browser location with accuracy metadata', () => {
  assert.equal(isFreshAlertLocation({
    lat: 6.5244, lng: 3.3792, accuracy: 35, timestamp: now - 1000,
  }, now), true);
});

test('rejects missing, stale, future-dated, inaccurate and out-of-range locations', () => {
  assert.equal(isFreshAlertLocation(null, now), false);
  assert.equal(isFreshAlertLocation({ lat: 6.5, lng: 3.4, accuracy: 10, timestamp: now - 121000 }, now), false);
  assert.equal(isFreshAlertLocation({ lat: 6.5, lng: 3.4, accuracy: 10, timestamp: now + 61000 }, now), false);
  assert.equal(isFreshAlertLocation({ lat: 6.5, lng: 3.4, accuracy: 10001, timestamp: now }, now), false);
  assert.equal(isFreshAlertLocation({ lat: 91, lng: 3.4, accuracy: 10, timestamp: now }, now), false);
});

test('validates native SOS payload and preserves its idempotency request ID', () => {
  const result = validateNativeSosRequest({
    latitude: 6.5244,
    longitude: 3.3792,
    accuracyM: 24,
    capturedAt: new Date(now - 5000).toISOString(),
    requestId,
  }, now);
  assert.deepEqual(result, {
    latitude: 6.5244,
    longitude: 3.3792,
    accuracyM: 24,
    capturedAt: new Date(now - 5000).toISOString(),
    requestId,
  });
});

test('rejects native SOS payloads with invalid request IDs or location metadata', () => {
  const valid = {
    latitude: 6.5244,
    longitude: 3.3792,
    accuracyM: 24,
    capturedAt: new Date(now).toISOString(),
    requestId,
  };
  assert.equal(validateNativeSosRequest({ ...valid, requestId: 'not-a-uuid' }, now), null);
  assert.equal(validateNativeSosRequest({ ...valid, capturedAt: 'not-a-date' }, now), null);
  assert.equal(validateNativeSosRequest({ ...valid, accuracyM: -1 }, now), null);
});
