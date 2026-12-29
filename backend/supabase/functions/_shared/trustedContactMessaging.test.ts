import {
  isTwilioMessageSid,
  normalizeTwilioMessageStatus,
  isTrustedContactMessage,
  trustedContactContentVariables,
  trustedContactMessageBody,
  twilioFailure,
  twilioSender,
  type TrustedContactMessage,
} from './trustedContactMessaging.ts';

Deno.test('validates a claimed contact message without accepting arbitrary destinations', () => {
  const item: TrustedContactMessage = {
    delivery_id: '00000000-0000-4000-8000-000000000001',
    alert_id: '00000000-0000-4000-8000-000000000002',
    channel: 'sms',
    phone_e164: '+2348012345678',
    owner_display_name: 'Zenca User',
    alert_category: 'accident',
    alert_created_at: '2026-12-29T12:00:00.000Z',
    map_url: 'https://maps.google.com/?q=6.5,3.4',
    attempt_count: 1,
  };
  if (!isTrustedContactMessage(item)) throw new Error('valid message rejected');
  if (isTrustedContactMessage({ ...item, phone_e164: '08012345678' })) throw new Error('local phone accepted');
  if (isTrustedContactMessage({ ...item, map_url: 'javascript:alert(1)' })) throw new Error('unsafe map URL accepted');
});

Deno.test('builds a concise emergency message without including the private incident description', () => {
  const item: TrustedContactMessage = {
    delivery_id: '00000000-0000-4000-8000-000000000001',
    alert_id: '00000000-0000-4000-8000-000000000002',
    channel: 'whatsapp',
    phone_e164: '+2348012345678',
    owner_display_name: 'A User',
    alert_category: 'kidnapping',
    alert_created_at: '2026-12-29T12:00:00.000Z',
    map_url: 'https://maps.google.com/?q=6.5,3.4',
    attempt_count: 1,
  };
  const body = trustedContactMessageBody(item);
  const variables = JSON.parse(trustedContactContentVariables(item));
  if (variables['1'] !== 'A User' || variables['2'] !== 'Kidnapping' || variables['3'] !== item.map_url || variables['4'] !== '2026-12-29T12:00:00.000Z') throw new Error('WhatsApp template variables mismatch');
  if (!body.includes('Kidnapping') || !body.includes(item.map_url) || body.includes('private incident description')) {
    throw new Error('message content policy mismatch');
  }
});

Deno.test('uses channel-specific Twilio sender formats', () => {
  if (twilioSender('sms', '+14155550123', 'whatsapp:+14155550124') !== '+14155550123') throw new Error('SMS sender mismatch');
  if (twilioSender('whatsapp', '+14155550123', 'whatsapp:+14155550124') !== 'whatsapp:+14155550124') throw new Error('WhatsApp sender mismatch');
  let rejected = false;
  try { twilioSender('whatsapp', '+14155550123', '+14155550124'); } catch { rejected = true; }
  if (!rejected) throw new Error('invalid WhatsApp sender accepted');
});

Deno.test('recognizes provider message SIDs and classifies only definite responses for retry', () => {
  if (!isTwilioMessageSid('SM' + 'a'.repeat(32))) throw new Error('valid SID rejected');
  if (isTwilioMessageSid('VE' + 'a'.repeat(32))) throw new Error('verification SID accepted as message SID');
  if (twilioFailure(30003, 400).permanent !== true) throw new Error('permanent provider rejection misclassified');
  if (twilioFailure(20429, 429).permanent !== false) throw new Error('rate limit should retry');
  if (twilioFailure(null, 503).permanent !== false) throw new Error('provider outage should retry');
});

Deno.test('normalizes WhatsApp read receipts to the existing delivered state', () => {
  if (normalizeTwilioMessageStatus('read') !== 'delivered') {
    throw new Error('WhatsApp read receipt must confirm delivery');
  }
  for (const status of ['queued', 'sending', 'sent', 'delivered', 'failed', 'undelivered']) {
    if (normalizeTwilioMessageStatus(status) !== status) {
      throw new Error(`valid provider status was changed: ${status}`);
    }
  }
  for (const status of ['accepted', 'received', 'unknown', '', null, 42]) {
    if (normalizeTwilioMessageStatus(status) !== null) {
      throw new Error(`unsupported provider status accepted: ${String(status)}`);
    }
  }
});
