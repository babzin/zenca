import { supabase } from './supabase';
import { buildConsentInviteUrl } from './trustedContactConsent';

export const createTrustedContactConsentInvite = async (trustedContactId, channel) => {
  if (!trustedContactId || !['sms', 'whatsapp'].includes(channel)) {
    throw new Error('A trusted contact and supported message channel are required.');
  }

  const configuredAppUrl = import.meta.env.VITE_PUBLIC_APP_URL;
  const currentOrigin = window.location.origin;
  // Validate the public link host before creating a database invitation so a
  // missing Android VITE_PUBLIC_APP_URL cannot leave an unusable pending token.
  buildConsentInviteUrl('a'.repeat(64), configuredAppUrl, currentOrigin);

  const { data, error } = await supabase.rpc('create_trusted_contact_consent_invite', {
    p_trusted_contact_id: trustedContactId,
    p_channel: channel,
  });

  if (error) throw error;
  if (!data?.token || !data?.expires_at) {
    throw new Error('The consent invitation could not be created.');
  }

  const url = buildConsentInviteUrl(data.token, configuredAppUrl, currentOrigin);

  return { ...data, url };
};

export const submitTrustedContactConsentDecision = async (token, action) => {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/i.test(token)
    || !['preview', 'accept', 'decline', 'withdraw'].includes(action)) {
    throw new Error('Invalid consent request.');
  }

  const { data, error } = await supabase.functions.invoke('trusted-contact-consent', {
    body: { token, action },
  });

  if (error) {
    throw new Error(data?.error || 'Consent confirmation is temporarily unavailable.');
  }
  if (data?.success !== true) {
    throw new Error(data?.error || 'The consent decision could not be saved.');
  }

  return data;
};

export const submitTrustedContactChannelVerification = async (token, action, code) => {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/i.test(token)
    || !['start', 'check'].includes(action)
    || (action === 'check' && (typeof code !== 'string' || !/^\d{4,10}$/.test(code)))) {
    throw new Error('Invalid phone verification request.');
  }

  const body = { token, action };
  if (action === 'check') body.code = code;

  const { data, error } = await supabase.functions.invoke('trusted-contact-channel-verification', { body });
  if (error) throw new Error(data?.error || 'Phone verification is temporarily unavailable.');
  if (data?.success !== true) throw new Error(data?.error || 'Phone verification could not be completed.');
  return data;
};
