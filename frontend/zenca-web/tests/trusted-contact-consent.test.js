import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConsentInviteUrl, getTrustedContactChannelConsent, getTrustedContactChannelVerification, isE164PhoneNumber } from '../src/services/trustedContactConsent.js';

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

test('builds a public consent URL with the bearer token in the fragment, not the query', () => {
  const url = new URL(buildConsentInviteUrl(
    'a'.repeat(64),
    'https://zenca.example.test',
    'https://appassets.androidplatform.net',
  ));
  assert.equal(url.origin, 'https://zenca.example.test');
  assert.equal(url.pathname, '/trusted-contact-consent');
  assert.equal(url.search, '');
  assert.equal(new URLSearchParams(url.hash.slice(1)).get('token'), 'a'.repeat(64));
});

test('does not create Android asset-origin links without a configured public website', () => {
  assert.throws(() => buildConsentInviteUrl(
    'a'.repeat(64),
    '',
    'https://appassets.androidplatform.net',
  ), /VITE_PUBLIC_APP_URL/);
});

test('rejects insecure or malformed public origins outside localhost development', () => {
  assert.throws(() => buildConsentInviteUrl('a'.repeat(64), 'http://zenca.example.test', ''), /HTTPS origin/);
  assert.throws(() => buildConsentInviteUrl('a'.repeat(64), 'https://zenca.example.test/path', ''), /HTTPS origin/);
  assert.throws(() => buildConsentInviteUrl('invalid', 'https://zenca.example.test', ''), /Invalid consent/);
});

test('requires re-consent when the stored wording version is no longer current', () => {
  const contact = {
    phone: '+2348012345678',
    trusted_contact_channel_consents: [{
      channel: 'sms',
      consent_status: 'consented',
      phone_e164_snapshot: '+2348012345678',
      consent_version: 'v2',
    }],
  };
  assert.deepEqual(getTrustedContactChannelConsent(contact, 'sms'), {
    status: 'reconsent_required',
    label: 'Re-consent required',
  });
});

test('defaults channel ownership verification to not verified', () => {
  assert.deepEqual(getTrustedContactChannelVerification({ phone: '+2348012345678' }, 'sms'), {
    status: 'not_verified',
    label: 'Not verified',
  });
});

test('shows consent as pending dispatch until channel ownership is verified', () => {
  const contact = {
    phone: '+2348012345678',
    trusted_contact_channel_consents: [{
      channel: 'sms',
      consent_status: 'consented',
      phone_e164_snapshot: '+2348012345678',
      consent_version: 'v1',
    }],
    trusted_contact_channel_verifications: [{
      channel: 'sms',
      status: 'not_verified',
    }],
  };
  assert.deepEqual(getTrustedContactChannelConsent(contact, 'sms'), {
    status: 'consented',
    label: 'Consented · phone verification pending',
  });
});

test('displays verification expiry and number-change statuses accurately', () => {
  const contact = {
    trusted_contact_channel_verifications: [
      { channel: 'sms', status: 'expired' },
      { channel: 'whatsapp', status: 'number_changed' },
    ],
  };
  assert.equal(getTrustedContactChannelVerification(contact, 'sms').label, 'Verification expired');
  assert.equal(getTrustedContactChannelVerification(contact, 'whatsapp').label, 'Phone changed, verify again');
});

test('shows consent as verified only when provider verification is current', () => {
  const contact = {
    phone: '+2348012345678',
    trusted_contact_channel_consents: [{
      channel: 'whatsapp',
      consent_status: 'consented',
      phone_e164_snapshot: '+2348012345678',
      consent_version: 'v1',
    }],
    trusted_contact_channel_verifications: [{
      channel: 'whatsapp',
      status: 'verified',
      phone_e164_snapshot: '+2348012345678',
    }],
  };
  assert.equal(getTrustedContactChannelConsent(contact, 'whatsapp').label, 'Consented · phone verified');
});
