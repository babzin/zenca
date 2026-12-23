import {
  createNotificationWorkerSignature,
  verifyNotificationWorkerSignature,
} from './notificationWorkerAuth.ts';

const secret = 'test-only-notification-worker-secret-0123456789';
const timestamp = '1798041600';
const body = '{"limit":50}';

Deno.test('worker HMAC accepts a valid timestamp and exact body', async () => {
  const signature = await createNotificationWorkerSignature(secret, timestamp, body);
  const valid = await verifyNotificationWorkerSignature(timestamp, signature, body, secret, 1798041600);
  if (!valid) throw new Error('Expected a valid worker signature to verify.');
});

Deno.test('worker HMAC rejects a modified body', async () => {
  const signature = await createNotificationWorkerSignature(secret, timestamp, body);
  const valid = await verifyNotificationWorkerSignature(timestamp, signature, '{"limit":100}', secret, 1798041600);
  if (valid) throw new Error('Modified body must not verify.');
});

Deno.test('worker HMAC rejects a modified timestamp', async () => {
  const signature = await createNotificationWorkerSignature(secret, timestamp, body);
  const valid = await verifyNotificationWorkerSignature('1798041601', signature, body, secret, 1798041601);
  if (valid) throw new Error('Modified timestamp must not verify.');
});

Deno.test('worker HMAC rejects expired requests', async () => {
  const signature = await createNotificationWorkerSignature(secret, timestamp, body);
  const valid = await verifyNotificationWorkerSignature(timestamp, signature, body, secret, 1798041721);
  if (valid) throw new Error('Expired signature must not verify.');
});

Deno.test('worker HMAC rejects malformed signatures and short secrets', async () => {
  const malformed = await verifyNotificationWorkerSignature(timestamp, 'not-a-signature', body, secret, 1798041600);
  const shortSecret = await verifyNotificationWorkerSignature(timestamp, '0'.repeat(64), body, 'short', 1798041600);
  if (malformed || shortSecret) throw new Error('Malformed signature or short secret must be rejected.');
});
