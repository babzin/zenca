const E164_PATTERN = /^\+[1-9][0-9]{7,14}$/;

const STATUS_LABELS = {
  not_requested: 'Not requested',
  pending: 'Awaiting contact confirmation',
  consented: 'Consented',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
};

export function isE164PhoneNumber(phone) {
  return typeof phone === 'string' && E164_PATTERN.test(phone.trim());
}

export function getTrustedContactChannelConsent(contact, channel) {
  const record = contact?.trusted_contact_channel_consents?.find(
    (item) => item.channel === channel
  );

  if (!record) {
    return { status: 'not_requested', label: STATUS_LABELS.not_requested };
  }

  if (record.consent_status === 'consented'
    && (!isE164PhoneNumber(contact.phone)
      || record.phone_e164_snapshot !== contact.phone
      || record.consent_version !== 'v1')) {
    return { status: 'reconsent_required', label: 'Re-consent required' };
  }

  return {
    status: record.consent_status,
    label: STATUS_LABELS[record.consent_status] || 'Unknown',
  };
}

export function buildConsentInviteUrl(token, configuredAppUrl, currentOrigin) {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/i.test(token)) {
    throw new Error('Invalid consent invitation token');
  }

  const configured = typeof configuredAppUrl === 'string' ? configuredAppUrl.trim() : '';
  const fallback = typeof currentOrigin === 'string'
    && !currentOrigin.includes('appassets.androidplatform.net')
    ? currentOrigin
    : '';
  const baseUrl = configured || fallback;
  if (!baseUrl) {
    throw new Error('Set VITE_PUBLIC_APP_URL to the public Zenca website before creating contact consent links.');
  }

  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error('The public Zenca website URL is invalid.');
  }

  const isLocalDevelopment = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if ((parsed.protocol !== 'https:' && !(isLocalDevelopment && parsed.protocol === 'http:'))
    || parsed.username || parsed.password
    || parsed.hostname === 'appassets.androidplatform.net'
    || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('The public Zenca website URL must be an HTTPS origin.');
  }

  const inviteUrl = new URL('/trusted-contact-consent', parsed.origin);
  inviteUrl.hash = 'token=' + token;
  return inviteUrl.toString();
}
