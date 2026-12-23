import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const allowedCategories = new Set(['kidnapping', 'banditry', 'terrorism', 'accident', 'other']);

function corsHeaders(origin: string | null) {
  const allowedOrigin = Deno.env.get('APP_ORIGIN');
  const allow = allowedOrigin && origin === allowedOrigin ? allowedOrigin : (allowedOrigin ? allowedOrigin : '*');
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
}

function json(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function callInternalFunction(
  supabaseUrl: string,
  serviceRoleKey: string,
  functionName: string,
  alertId: string,
) {
  const response = await fetch(`${supabaseUrl}/functions/v1/${functionName}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${serviceRoleKey}`,
      apikey: serviceRoleKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ alert_id: alertId }),
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, origin);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const authorization = req.headers.get('Authorization');

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ error: 'Server configuration unavailable' }, 503, origin);
  }
  if (!authorization?.startsWith('Bearer ')) {
    return json({ error: 'Authentication required' }, 401, origin);
  }

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 4096) return json({ error: 'Request too large' }, 413, origin);
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid JSON body' }, 400, origin);
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser();
  if (authError || !authData.user) return json({ error: 'Invalid session' }, 401, origin);

  const deviceUuid = body.device_uuid;
  const idempotencyKey = body.idempotency_key;
  const category = body.category;
  const description = typeof body.text === 'string' ? body.text.trim() : '';
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  const accuracy = Number(body.accuracy);
  const capturedAt = typeof body.location_captured_at === 'string'
    ? new Date(body.location_captured_at)
    : new Date(Number(body.location_captured_at));

  if (!isUuid(deviceUuid) || !isUuid(idempotencyKey)) {
    return json({ error: 'A valid device and idempotency key are required' }, 400, origin);
  }
  if (typeof category !== 'string' || !allowedCategories.has(category)) {
    return json({ error: 'Invalid alert category' }, 400, origin);
  }
  if (description.length > 140) return json({ error: 'Description must be 140 characters or fewer' }, 400, origin);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return json({ error: 'A valid location is required' }, 400, origin);
  }
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 5000 || Number.isNaN(capturedAt.getTime())) {
    return json({ error: 'Location accuracy or timestamp is invalid' }, 400, origin);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { error: expiryError } = await admin.rpc('expire_stale_alerts');
  if (expiryError) {
    console.error('create-alert: expiry sweep failed', expiryError.code ?? 'UNKNOWN');
    return json({ error: 'Alert service is temporarily unavailable' }, 503, origin);
  }

  const { data: created, error: createError } = await admin.rpc('create_alert_with_dedupe', {
    p_user_id: authData.user.id,
    p_device_uuid: deviceUuid,
    p_idempotency_key: idempotencyKey,
    p_text: description || null,
    p_category: category,
    p_lat: lat,
    p_lng: lng,
    p_accuracy: accuracy,
    p_location_captured_at: capturedAt.toISOString(),
  });

  if (createError || !created?.alert_id) {
    const status = createError?.code === 'P0001' ? 429
      : createError?.code === '42501' ? 403
      : createError?.code === '22023' ? 400
      : 500;
    console.error('create-alert: database creation failed', createError?.code ?? 'UNKNOWN');
    return json({
      error: status === 429 ? 'Too many alerts in a short period. Please wait before trying again.'
        : status === 403 ? 'This device is not registered to the current account.'
        : status === 400 ? 'The alert details or location are invalid.'
        : 'Could not create the alert.',
    }, status, origin);
  }

  const alertId = created.alert_id as string;
  const duplicate = created.duplicate === true;
  const currentDispatchStatus = typeof created.dispatch_status === 'string' ? created.dispatch_status : 'pending';

  if (duplicate && currentDispatchStatus === 'no_recipients') {
    return json({
      success: true,
      alert_id: alertId,
      duplicate: true,
      status: 'no_guardians',
      assigned_count: 0,
      notification: null,
    }, 200, origin);
  }

  if (!duplicate || ['pending', 'failed', 'matching'].includes(currentDispatchStatus)) {
    const { error: matchingStateError } = await admin.from('alerts')
      .update({ dispatch_status: 'matching', dispatch_updated_at: new Date().toISOString() })
      .eq('id', alertId);
    if (matchingStateError) console.error('create-alert: dispatch state update failed', matchingStateError.code ?? 'UNKNOWN');

    const matching = await callInternalFunction(supabaseUrl, serviceRoleKey, 'find-guardians', alertId);
    if (!matching.ok) {
      await admin.from('alerts').update({
        dispatch_status: 'failed',
        dispatch_updated_at: new Date().toISOString(),
      }).eq('id', alertId);
      return json({
        success: true,
        alert_id: alertId,
        duplicate,
        status: 'matching_failed',
        assigned_count: 0,
        notification: null,
        message: 'The alert was created, but guardian matching could not be completed.',
      }, 200, origin);
    }

    const assignedCount = Number(matching.data?.new_assignments ?? 0)
      + Number(matching.data?.total_pending ?? 0) * 0;

    if (Number(matching.data?.total_pending ?? 0) === 0) {
      await admin.from('alerts').update({
        dispatch_status: 'no_recipients',
        dispatch_updated_at: new Date().toISOString(),
      }).eq('id', alertId);
      return json({
        success: true,
        alert_id: alertId,
        duplicate,
        status: 'no_guardians',
        assigned_count: 0,
        notification: null,
        message: 'The alert was created, but no eligible nearby guardians were available.',
      }, 200, origin);
    }

    const notification = await callInternalFunction(supabaseUrl, serviceRoleKey, 'notify-guardians', alertId);
    if (!notification.ok) {
      await admin.from('alerts').update({
        dispatch_status: 'failed',
        dispatch_updated_at: new Date().toISOString(),
      }).eq('id', alertId);
      return json({
        success: true,
        alert_id: alertId,
        duplicate,
        status: 'notification_failed',
        assigned_count: Number(matching.data?.total_pending ?? 0),
        notification: notification.data,
        message: 'The alert was created and guardians were selected, but push notification submission failed.',
      }, 200, origin);
    }

    const accepted = Number(notification.data?.accepted_by_provider ?? 0);
    const failed = Number(notification.data?.failed ?? 0);
    const missingTokens = Number(notification.data?.missing_tokens ?? 0);
    const dispatchStatus = failed > 0 || missingTokens > 0
      ? (accepted > 0 ? 'partial' : 'failed')
      : 'submitted';

    await admin.from('alerts').update({
      dispatch_status: dispatchStatus,
      dispatch_updated_at: new Date().toISOString(),
    }).eq('id', alertId);

    return json({
      success: true,
      alert_id: alertId,
      duplicate,
      status: dispatchStatus === 'submitted' ? 'notification_requested'
        : dispatchStatus === 'partial' ? 'notification_partial'
        : 'notification_failed',
      assigned_count: Number(matching.data?.total_pending ?? 0),
      notification: {
        accepted_by_provider: accepted,
        failed,
        missing_tokens: missingTokens,
        delivery_confirmation: 'Provider acceptance does not confirm that a device displayed the notification.',
      },
    }, 200, origin);
  }

  const notification = await callInternalFunction(supabaseUrl, serviceRoleKey, 'notify-guardians', alertId);
  return json({
    success: true,
    alert_id: alertId,
    duplicate: true,
    status: notification.ok ? 'notification_retried' : 'notification_pending',
    notification: notification.data,
  }, 200, origin);
});
