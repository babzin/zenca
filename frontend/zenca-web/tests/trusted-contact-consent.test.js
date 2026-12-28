import test from 'node:test';
import assert from 'node:assert/strict';
import { getTrustedContactChannelConsent, isE164PhoneNumber } from '../src/services/trustedContactConsent.js';

test('recognizes E.164 international phone numbers without accepting local formats', () => {
  assert.equal(isE164PhoneNumber('+2348012345678'), true);
  assert.equal(isE164PhoneNumber('+14155552671'), true);
  assert.equal(isE164PhoneNumber('08012345678'), false);
  assert.equal(isE164PhoneNumber('+0123456789'), false);
  assert.equal(isE164PhoneNumber('+123'), false);
  assert.equal(isE164PhoneNumber('+1234567890123456'), false);
});

test('defaults absent channel records to not requested', () => {
  assert.deepEqual(getTrustedContactChannelConsent({ phone: '+2348012345678' }, 'sms'), {
    status: 'not_requested',
    label: 'Not requested',
  });
});

test('shows re-consent required if the saved phone no longer matches the consent snapshot', () => {
  const contact = {
    phone: '+2348012345679',
    trusted_contact_channel_consents: [{
      channel: 'whatsapp',
      consent_status: 'consented',
      phone_e164_snapshot: '+2348012345678',
    }],
  };
  assert.deepEqual(getTrustedContactChannelConsent(contact, 'whatsapp'), {
    status: 'reconsent_required',
    label: 'Re-consent required',
  });
});

test('displays the actual per-channel consent status independently', () => {
  const contact = {
    phone: '+2348012345678',
    trusted_contact_channel_consents: [
      { channel: 'sms', consent_status: 'pending', phone_e164_snapshot: '+2348012345678' },
      { channel: 'whatsapp', consent_status: 'withdrawn', phone_e164_snapshot: '+2348012345678' },
    ],
  };
  assert.equal(getTrustedContactChannelConsent(contact, 'sms').label, 'Awaiting contact confirmation');
  assert.equal(getTrustedContactChannelConsent(contact, 'whatsapp').label, 'Withdrawn');
});
