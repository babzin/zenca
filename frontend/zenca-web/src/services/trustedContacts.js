import { supabase } from './supabase';
import { getDeviceUUID } from './device';

async function getCurrentUser() {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user?.id) throw new Error('Authentication required.');
  return data.user;
}

export const getTrustedContacts = async () => {
  const user = await getCurrentUser();
  const { data, error } = await supabase
    .from('trusted_contacts')
    .select('id, name, phone, relationship, is_primary, created_at, updated_at, trusted_contact_channel_consents(channel, consent_status, phone_e164_snapshot, consent_version, consented_at, declined_at, revoked_at)')
    .eq('user_id', user.id)
    .order('is_primary', { ascending: false })
    .order('created_at', { ascending: true });
  if (error) throw error;
  const contacts = data || [];
  return Promise.all(contacts.map(async (contact) => {
    const { data: verification, error: verificationError } = await supabase.rpc(
      'get_trusted_contact_channel_verification_status',
      { p_trusted_contact_id: contact.id },
    );
    if (verificationError) throw verificationError;
    return {
      ...contact,
      trusted_contact_channel_verifications: verification || [],
    };
  }));
};

export const addTrustedContact = async (name, phone, relationship, isPrimary = false) => {
  const user = await getCurrentUser();
  const deviceUuid = await getDeviceUUID(user.id);
  const { data, error } = await supabase.rpc('save_trusted_contact', {
    p_contact_id: null,
    p_device_uuid: deviceUuid,
    p_name: name.trim(),
    p_phone: phone.trim(),
    p_relationship: relationship?.trim() || null,
    p_is_primary: Boolean(isPrimary),
  });
  if (error) throw error;
  return data;
};

export const updateTrustedContact = async (id, name, phone, relationship, isPrimary = false) => {
  const user = await getCurrentUser();
  const deviceUuid = await getDeviceUUID(user.id);
  const { data, error } = await supabase.rpc('save_trusted_contact', {
    p_contact_id: id,
    p_device_uuid: deviceUuid,
    p_name: name.trim(),
    p_phone: phone.trim(),
    p_relationship: relationship?.trim() || null,
    p_is_primary: Boolean(isPrimary),
  });
  if (error) throw error;
  return data;
};

export const deleteTrustedContact = async (id) => {
  const user = await getCurrentUser();
  const { error } = await supabase
    .from('trusted_contacts')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);
  if (error) throw error;
  return true;
};
