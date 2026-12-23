import { supabase } from './supabase';
import { getDeviceUUID } from './device';

async function getCurrentUserId() {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user?.id) throw new Error('Authentication required.');
  return data.user.id;
}

export const getTrustedContacts = async () => {
  try {
    const userId = await getCurrentUserId();
    const { data, error } = await supabase
      .from('trusted_contacts')
      .select('*')
      .eq('user_id', userId)
      .order('is_primary', { ascending: false });
    if (error) throw error;
    return data || [];
  } catch (err) {
    console.error('Failed to fetch trusted contacts:', err);
    return [];
  }
};

export const addTrustedContact = async (name, phone, relationship, isPrimary = false) => {
  try {
    const device_uuid = await getDeviceUUID();
    const { data, error } = await supabase
      .from('trusted_contacts')
      .insert({
        device_uuid,
        name: name.trim(),
        phone: phone.trim(),
        relationship,
        is_primary: isPrimary,
      })
      .select()
      .single();
    if (error) throw error;
    return data;
  } catch (err) {
    console.error('Failed to add trusted contact:', err);
    throw new Error(err.message || 'Could not add contact.');
  }
};

export const updateTrustedContact = async (id, name, phone, relationship, isPrimary) => {
  try {
    const userId = await getCurrentUserId();
    const { data, error } = await supabase
      .from('trusted_contacts')
      .update({ name: name.trim(), phone: phone.trim(), relationship, is_primary: isPrimary })
      .eq('id', id)
      .eq('user_id', userId)
      .select()
      .single();
    if (error) throw error;
    return data;
  } catch (err) {
    console.error('Failed to update trusted contact:', err);
    throw new Error(err.message || 'Could not update contact.');
  }
};

export const deleteTrustedContact = async (id) => {
  try {
    const userId = await getCurrentUserId();
    const { error } = await supabase
      .from('trusted_contacts')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);
    if (error) throw error;
    return true;
  } catch (err) {
    console.error('Failed to delete trusted contact:', err);
    throw new Error(err.message || 'Could not delete contact.');
  }
};
