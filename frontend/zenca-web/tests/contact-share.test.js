import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeE164Phone,
  createSmsComposeUrl,
  createWhatsAppComposeUrl,
  generateTrustedContactMessage,
} from '../src/services/share.js';

test('accepts only already-normalized E.164 numbers for contact-specific compose', () => {
  assert.equal(normalizeE164Phone('+2348012345678'), '+2348012345678');
  assert.equal(normalizeE164Phone('+14155552671'), '+14155552671');
  assert.equal(normalizeE164Phone('08012345678'), null);
  assert.equal(normalizeE164Phone('+234 801 234 5678'), null);
  assert.equal(normalizeE164Phone('+0123456789'), null);
  assert.equal(normalizeE164Phone('+1234567890123456'), null);
});

test('creates an SMS compose URI with an encoded message and no send operation', () => {
  const url = createSmsComposeUrl('+2348012345678', 'Zenca SOS\nHelp requested');
  assert.match(url, /^sms:\+2348012345678\?body=/);
  assert.equal(decodeURIComponent(url.split('body=')[1]), 'Zenca SOS\nHelp requested');
});

test('creates a WhatsApp compose link using digits-only E.164 destination', () => {
  const url = createWhatsAppComposeUrl('+2348012345678', 'Zenca SOS');
  assert.match(url, /^https:\/\/wa\.me\/2348012345678\?text=/);
  assert.equal(decodeURIComponent(url.split('text=')[1]), 'Zenca SOS');
});

test('contact message includes captured map link and accuracy when present', () => {
  const message = generateTrustedContactMessage({
    id: 'alert-123',
    category: 'medical',
    text: 'Please help',
    created_at: '2026-12-28T12:00:00.000Z',
    latitude: 6.5244,
    longitude: 3.3792,
    accuracy: 32,
  });
  assert.match(message, /ZENCA SOS ALERT/);
  assert.match(message, /google\.com\/maps\/search/);
  assert.match(message, /6\.5244,3\.3792/);
  assert.match(message, /approximately 32 metres/);
  assert.match(message, /Alert reference: alert-123/);
});

test('missing coordinates are disclosed rather than replaced with a fake map point', () => {
  const message = generateTrustedContactMessage({
    category: 'other',
    text: 'Need assistance',
    created_at: '2026-12-28T12:00:00.000Z',
    latitude: null,
    longitude: null,
  });
  assert.match(message, /Location: unavailable/);
  assert.doesNotMatch(message, /0,0|NaN/);
});
