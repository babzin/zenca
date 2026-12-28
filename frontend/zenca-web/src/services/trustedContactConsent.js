import { supabase } from './supabase';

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
    && (!isE164PhoneNumber(contact.phone) || record.phone_e164_snapshot !== contact.phone)) {
    return { status: 'reconsent_required', label: 'Re-consent required' };
  }

  return {
    status: record.consent_status,
    label: STATUS_LABELS[record.consent_status] || 'Unknown',
  };
}

export async function getTrustedContactChannelEligibility(contactIds) {
  if (!Array.isArray(contactIds) || contactIds.length === 0) return {};
  if (contactIds.length > 100 || contactIds.some((id) => typeof id !== 'string')) {
    throw new Error('Too many trusted contacts to verify at once.');
  }

  const eligibility = {};
  for (let index = 0; index < contactIds.length; index += 20) {
    const batch = contactIds.slice(index, index + 20);
    const { data, error } = await supabase.functions.invoke('trusted-contact-consent-eligibility', {
      body: { contact_ids: batch },
    });
    if (error) throw new Error(error.message || 'Could not verify contact messaging consent.');
    if (data?.success !== true || !data.eligibility || typeof data.eligibility !== 'object') {
      throw new Error(data?.error || 'Could not verify contact messaging consent.');
    }
    Object.assign(eligibility, data.eligibility);
  }
  return eligibility;
}
