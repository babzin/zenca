const E164_PATTERN = /^\\+[1-9][0-9]{7,14}$/;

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
    && (!isE164PhoneNumber(contact.phone) || record.phone_e164_snapshot !== contact.phone)) {
    return { status: 'reconsent_required', label: 'Re-consent required' };
  }

  return {
    status: record.consent_status,
    label: STATUS_LABELS[record.consent_status] || 'Unknown',
  };
}
