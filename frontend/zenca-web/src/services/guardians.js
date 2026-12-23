import { supabase } from './supabase';
import { getDeviceUUID } from './device';

async function getCurrentUser() {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user) throw new Error('Authentication required.');
  return data.user;
}

export const applyGuardianWithInvite = async (formData, inviteToken) => {
  const user = await getCurrentUser();
  if (user.is_anonymous === true) {
    throw new Error('Secure your guest account before applying to become a guardian.');
  }

  const device_uuid = await getDeviceUUID(user.id);
  const { data, error } = await supabase.functions.invoke('guardian-workflow', {
    body: {
      action: 'submit_application',
      device_uuid,
      token: inviteToken,
      full_name: formData.fullName,
      phone: formData.phone,
      certification: formData.certification || 'other',
      certification_id: formData.certificationId || null,
      insurance_provider: formData.insuranceProvider || null,
      insurance_policy: formData.insurancePolicy || null,
      ref1_name: formData.ref1Name || null,
      ref1_phone: formData.ref1Phone || null,
      ref2_name: formData.ref2Name || null,
      ref2_phone: formData.ref2Phone || null,
    },
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Could not submit the application.');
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
  return profile?.is_verified === true && !profile?.revoked_at;
};

export const getMyGuardianApplication = async () => {
  const user = await getCurrentUser();
  const [{ data: application, error: applicationError }, { data: guardian, error: guardianError }] = await Promise.all([
    supabase
      .from('guardian_applications')
      .select('id, status, created_at, reviewed_at, review_notes')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('guardians')
      .select('is_verified, revoked_at, revocation_reason')
      .eq('user_id', user.id)
      .maybeSingle(),
  ]);
  if (applicationError) throw applicationError;
  if (guardianError) throw guardianError;
  return application ? { ...application, guardian_profile: guardian || null } : null;
};

/** Availability changes are server-authorized; clients cannot update guardian rows. */
export const updateGuardianAvailability = async (isAvailable, location = null) => {
  const body = { is_available: Boolean(isAvailable) };
  if (isAvailable) {
    if (!Number.isFinite(location?.latitude) || !Number.isFinite(location?.longitude)) {
      throw new Error('A current GPS location is required to go available.');
    }
    body.latitude = location.latitude;
    body.longitude = location.longitude;
  }

  const { data, error } = await supabase.functions.invoke('update-guardian-availability', { body });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Could not update availability.');
  return true;
};

export const updateGuardianLocation = async (latitude, longitude) => {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error('A valid GPS location is required.');
  }
  const { data, error } = await supabase.functions.invoke('update-guardian-location', {
    body: { latitude, longitude },
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Could not update guardian location.');
  return data;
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

async function runGuardianWorkflow(action, guardianAlertId, status = null) {
  if (!guardianAlertId) throw new Error('Guardian assignment is required.');
  const { data, error } = await supabase.functions.invoke('guardian-workflow', {
    body: {
      action,
      guardian_alert_id: guardianAlertId,
      ...(status ? { status } : {}),
    },
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Guardian action failed.');
  return data;
}

export const acceptGuardianAlert = (guardianAlertId) =>
  runGuardianWorkflow('accept_alert', guardianAlertId);

export const declineGuardianAlert = (guardianAlertId) =>
  runGuardianWorkflow('decline_alert', guardianAlertId);

export const updateGuardianStatus = (guardianAlertId, status) =>
  runGuardianWorkflow('update_alert_status', guardianAlertId, status);

export const withdrawGuardianApplication = async (applicationId) => {
  const { data, error } = await supabase.functions.invoke('guardian-workflow', {
    body: { action: 'withdraw_application', application_id: applicationId },
  });
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error || 'Could not withdraw application.');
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
  const declined = data.filter((a) => a.status === 'declined').length;
  const successRate = accepted > 0 ? (completed / accepted) * 100 : 0;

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
    declined,
    successRate: Math.round(successRate * 10) / 10,
    avgResponseTime: Math.round(avgResponseTime * 10) / 10,
    avgArrivalTime: Math.round(avgArrivalTime * 10) / 10,
  };
};
