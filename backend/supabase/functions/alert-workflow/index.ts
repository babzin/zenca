import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { invokeNotificationWorker } from '../_shared/notificationWorker.ts';
import { invokeTrustedContactMessagingWorker } from '../_shared/trustedContactMessagingWorker.ts';
import { corsHeadersFor } from '../_shared/cors.ts';

function json(req: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function validUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function rpcError(error: { code?: string; details?: string }) {
  if (error.code === '42501') return { status: 403, message: 'You are not authorized to perform this alert action.' };
  if (error.code === '22023') return { status: 400, message: 'The alert request is invalid.' };
  if (error.code === '23514') return { status: 409, message: 'This alert can no longer be changed in its current state.' };
  if (error.code === 'P0002') return { status: 404, message: 'Alert not found.' };
  if (error.code === 'P0001' && error.details === 'ALERT_RATE_LIMITED') {
    return { status: 429, message: 'Too many new alerts were submitted recently. If this is a new emergency, contact local emergency services directly.' };
  }
  return { status: 500, message: 'The alert operation could not be completed.' };
}

async function queueAndDispatchNotifications(
  admin: any,
  supabaseUrl: string,
  alertId: string,
  eventType: string,
  actorUserId: string,
) {
  const { data: queued, error: queueError } = await admin.rpc('enqueue_alert_notifications', {
    p_alert_id: alertId,
    p_event_type: eventType,
    p_actor_user_id: actorUserId,
  });
  if (queueError) {
    console.error('Notification enqueue failed:', queueError.code);
    return { status: 'enqueue_failed', queued: 0, dispatch: 'not_attempted' };
  }

  const workerResult = await invokeNotificationWorker(supabaseUrl, 50);
  if (!workerResult.ok) {
    console.warn('Notification worker was not available; deliveries remain queued:', workerResult.error);
    return {
      status: 'queued',
      queued: Number(queued?.queued ?? 0),
      dispatch: 'pending_worker',
    };
  }
  const workerData = workerResult.data ?? {};
  return {
    status: 'queued',
    queued: Number(queued?.queued ?? 0),
    dispatch: 'worker_invoked',
    processed: Number(workerData.claimed ?? 0),
    accepted: Number(workerData.accepted ?? 0),
    retried: Number(workerData.retried ?? 0),
  };
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeadersFor(req) });
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json(req, { error: 'Authentication required' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Alert workflow environment is incomplete');
    return json(req, { error: 'Emergency alert services are temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 8192) return json(req, { error: 'Request too large' }, 413);

    const body = JSON.parse(rawBody);
    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return json(req, { error: 'Invalid or expired session' }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    if (body?.action !== 'create') {
      const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
        p_user_id: authData.user.id, p_action: 'alert_transition', p_limit: 20, p_window_seconds: 60,
      });
      if (rateLimitError) return json(req, { error: 'Alert services are temporarily unavailable' }, 503);
      if (rateLimit?.allowed !== true) {
        return json(req, { error: 'Too many alert changes. Try again later.', retry_after: rateLimit.retry_after }, 429);
      }
    }

    if (body?.action === 'create') {
      const {
        device_uuid: deviceUuid,
        request_id: requestId,
        text: description,
        category,
        latitude,
        longitude,
        severity = 'high',
      } = body;

      if (!validUuid(deviceUuid) || !validUuid(requestId)) {
        return json(req, { error: 'A valid registered device and request identifier are required.' }, 400);
      }
      if (!['kidnapping', 'banditry', 'terrorism', 'accident', 'other'].includes(category)) {
        return json(req, { error: 'Select a valid alert category.' }, 400);
      }
      if (description != null && (typeof description !== 'string' || description.length > 2000)) {
        return json(req, { error: 'The alert description is too long or invalid.' }, 400);
      }
      if (!['critical', 'high', 'medium', 'low'].includes(severity)) {
        return json(req, { error: 'Select a valid alert severity.' }, 400);
      }
      if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
        || typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return json(req, { error: 'A valid GPS location is required to create an alert.' }, 400);
      }

      const { data, error } = await admin.rpc('create_emergency_alert', {
        p_user_id: authData.user.id,
        p_device_uuid: deviceUuid,
        p_request_id: requestId,
        p_text: description ?? null,
        p_category: category,
        p_lat: latitude,
        p_lng: longitude,
        p_severity: severity,
      });
      if (error) {
        const mapped = rpcError(error);
        console.error('Emergency alert creation rejected:', error.code);
        return json(req, { error: mapped.message }, mapped.status);
      }

      const alertId = data?.alert_id;
      let guardianMatching: Record<string, unknown> = {
        status: 'not_attempted',
        new_assignments: 0,
        total_active_assignments: 0,
      };

      if (validUuid(alertId)) {
        const { data: matchData, error: matchError } = await admin.rpc('assign_nearby_guardians', {
          p_alert_id: alertId,
          p_radius_m: 5000,
          p_limit: 10,
        });
        if (matchError) {
          console.error('Nearby guardian matching failed:', matchError.code);
          guardianMatching = { ...guardianMatching, status: 'failed' };
        } else {
          guardianMatching = {
            status: 'completed',
            new_assignments: Number(matchData?.new_assignments ?? 0),
            total_active_assignments: Number(matchData?.total_active_assignments ?? 0),
          };
        }
      }

      const notificationQueue = validUuid(alertId)
        ? await queueAndDispatchNotifications(admin, supabaseUrl, alertId, 'alert_created', authData.user.id)
        : { status: 'not_attempted', queued: 0, dispatch: 'not_attempted' };

      // Queue and attempt provider delivery separately from registered-device FCM.
      // The worker rechecks eligibility at claim and immediately before completion.
      let trustedContactQueue: Record<string, unknown> = {
        status: 'not_attempted',
        queued: 0,
        dispatch: 'not_attempted',
      };
      if (validUuid(alertId)) {
        const { data: trustedQueued, error: trustedQueueError } = await admin.rpc(
          'enqueue_trusted_contact_alert_deliveries',
          { p_alert_id: alertId },
        );
        if (trustedQueueError) {
          console.error('Trusted-contact dispatch enqueue failed:', trustedQueueError.code);
          trustedContactQueue = { status: 'enqueue_failed', queued: 0, dispatch: 'not_sent' };
        } else {
          const queuedCount = Number(trustedQueued?.queued ?? 0);
          if (queuedCount === 0) {
            trustedContactQueue = { status: trustedQueued?.status ?? 'queued', queued: 0, dispatch: 'no_eligible_contacts' };
          } else {
            const dispatchResult = await invokeTrustedContactMessagingWorker(supabaseUrl, 50);
            trustedContactQueue = dispatchResult.ok
              ? {
                status: 'queued',
                queued: queuedCount,
                dispatch: 'worker_invoked',
                processed: Number(dispatchResult.data?.claimed ?? 0),
                accepted: Number(dispatchResult.data?.accepted ?? 0),
                retried: Number(dispatchResult.data?.retried ?? 0),
                failed: Number(dispatchResult.data?.failed ?? 0),
              }
              : { status: 'queued', queued: queuedCount, dispatch: 'pending_worker' };
          }
        }
      }

      return json(req, {
        success: true,
        alert_id: alertId,
        status: data?.status ?? 'pending',
        duplicate: data?.duplicate === true,
        idempotent_replay: data?.idempotent_replay === true,
        guardian_matching: guardianMatching,
        notification_queue: notificationQueue,
        trusted_contact_queue: trustedContactQueue,
      });
    }

    if (body?.action === 'cancel' || body?.action === 'resolve') {
      if (!validUuid(body.alert_id)) return json(req, { error: 'A valid alert identifier is required.' }, 400);
      if (body.reason != null && (typeof body.reason !== 'string' || body.reason.length > 1000)) {
        return json(req, { error: 'The reason is too long or invalid.' }, 400);
      }

      const { data, error } = await admin.rpc('transition_emergency_alert', {
        p_alert_id: body.alert_id,
        p_actor_user_id: authData.user.id,
        p_action: body.action,
        p_reason: body.reason ?? null,
      });
      if (error) {
        const mapped = rpcError(error);
        console.error('Emergency alert transition rejected:', error.code);
        return json(req, { error: mapped.message }, mapped.status);
      }
      const notificationEvent = body.action === 'cancel' ? 'alert_cancelled' : 'alert_resolved';
      const notificationQueue = await queueAndDispatchNotifications(
        admin,
        supabaseUrl,
        body.alert_id,
        notificationEvent,
        authData.user.id,
      );
      return json(req, { success: true, ...data, notification_queue: notificationQueue });
    }

    return json(req, { error: 'Unknown alert action.' }, 400);
  } catch (error) {
    console.error('Alert workflow request failed:', error instanceof Error ? error.message : 'unknown');
    return json(req, { error: 'Invalid alert request.' }, 400);
  }
});
