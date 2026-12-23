import { supabase } from './supabase';
import { getDeviceUUID } from './device';

async function getCurrentUser() {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user) throw new Error('Authentication required.');
  return data.user;
}

/** Submit a guardian application after a server-validated invitation. */
export const applyGuardianWithInvite = async (formData, inviteToken) => {
  const user = await getCurrentUser();
  if (user.is_anonymous === true) {
    throw new Error('Secure your guest account before applying to become a guardian.');
  }

  const device_uuid = await getDeviceUUID(user.id);
  const { data: validation, error: validationError } = await supabase.functions.invoke(
    'validate-invite',
    { body: { token: inviteToken } }
  );
  if (validationError) throw validationError;
  if (!validation?.valid) throw new Error(validation?.error || 'Invalid or expired invite token.');

  const { data, error } = await supabase.from('guardian_applications').insert({
    device_uuid,
    full_name: formData.fullName,
    phone: formData.phone,
    email: formData.email || user.email,
    certification: formData.certification || 'other',
    certification_id: formData.certificationId || null,
    insurance_provider: formData.insuranceProvider || null,
    insurance_policy: formData.insurancePolicy || null,
    ref1_name: formData.ref1Name || null,
    ref1_phone: formData.ref1Phone || null,
    ref2_name: formData.ref2Name || null,
    ref2_phone: formData.ref2Phone || null,
    status: 'pending',
  }).select().single();
  if (error) throw error;

  const { error: markError } = await supabase.functions.invoke('mark-invite-used', {
    body: { token: inviteToken, application_id: data.id },
  });
  if (markError) {
    console.error('Guardian application was saved but invitation consumption failed:', markError.message);
    throw new Error('Application saved, but the invitation could not be finalized. Contact support before submitting again.');
  }
  return data;
};

/** Read only the guardian profile bound to the authenticated user. */
export const getGuardianProfile = async () => {
  const user = await getCurrentUser();
  const { data, error } = await supabase
    .from('guardians')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) throw error;
  return data || null;
};

export const isVerifiedGuardian = async () => {
  const profile = await getGuardianProfile();
  return profile?.is_verified === true;
};

/** Availability changes are server-authorized; clients cannot update guardian rows. */
export const updateGuardianAvailability = async (isAvailable) => {
  const { data, error } = await supabase.functions.invoke('update-guardian-availability', {
    body: { is_available: Boolean(isAvailable) },
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Could not update availability.');
  return true;
};

export const getGuardianAlerts = async (status = null) => {
  const user = await getCurrentUser();
  let query = supabase
    .from('guardian_alerts')
    .select('*, alerts(*)')
    .eq('guardian_user_id', user.id)
    .order('created_at', { ascending: false });

  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
};

export const acceptGuardianAlert = async (guardianAlertId) => {
  const { data, error } = await supabase.functions.invoke('accept-guardian', {
    body: { guardian_alert_id: guardianAlertId },
  });
  if (error) throw error;
  if (!data?.success && !data?.alert_id) throw new Error(data?.error || 'Failed to accept alert.');
  return data;
};

export const updateGuardianStatus = async (guardianAlertId, status) => {
  const { data, error } = await supabase.functions.invoke('update-guardian-status', {
    body: { guardian_alert_id: guardianAlertId, status },
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Failed to update status.');
  return data;
};

export const getGuardianStats = async () => {
  const user = await getCurrentUser();
  const { data, error } = await supabase
    .from('guardian_alerts')
    .select('status, created_at, accepted_at, arrived_at, completed_at')
    .eq('guardian_user_id', user.id);
  if (error) throw error;

  const total = data.length;
  const accepted = data.filter((a) => ['accepted', 'en_route', 'arrived', 'completed'].includes(a.status)).length;
  const completed = data.filter((a) => a.status === 'completed').length;
  const successRate = total > 0 ? (completed / total) * 100 : 0;

  const acceptedAlerts = data.filter((a) => a.accepted_at);
  const avgResponseTime = acceptedAlerts.length > 0
    ? acceptedAlerts.reduce((sum, a) => sum + (new Date(a.accepted_at) - new Date(a.created_at)), 0) / acceptedAlerts.length / 60000
    : 0;

  const arrivedAlerts = data.filter((a) => a.arrived_at && a.accepted_at);
  const avgArrivalTime = arrivedAlerts.length > 0
    ? arrivedAlerts.reduce((sum, a) => sum + (new Date(a.arrived_at) - new Date(a.accepted_at)), 0) / arrivedAlerts.length / 60000
    : 0;

  return {
    total,
    accepted,
    completed,
    successRate: Math.round(successRate * 10) / 10,
    avgResponseTime: Math.round(avgResponseTime * 10) / 10,
    avgArrivalTime: Math.round(avgArrivalTime * 10) / 10,
  };
};
