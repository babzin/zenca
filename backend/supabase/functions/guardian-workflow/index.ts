// Guardian-facing application and assignment workflows.
// The caller identity is always derived from the verified Supabase JWT.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { invokeNotificationWorker } from '../_shared/notificationWorker.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('APP_ORIGIN') ?? '',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
  'Cache-Control': 'no-store',
};

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function validUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function rpcError(error: { code?: string }) {
  if (error.code === '42501') return { status: 403, message: 'You are not authorized to perform this action.' };
  if (error.code === '22023') return { status: 400, message: 'The request is invalid or the invitation is no longer valid.' };
  if (error.code === '23505') return { status: 409, message: 'A conflicting application or guardian record already exists.' };
  if (error.code === '23514') return { status: 409, message: 'This action is not allowed in the current status.' };
  if (error.code === 'P0002') return { status: 404, message: 'The requested record was not found.' };
  return { status: 500, message: 'The guardian operation could not be completed.' };
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'Authentication required' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Guardian workflow environment is incomplete');
    return json({ error: 'Guardian services are temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 8192) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return json({ error: 'Invalid or expired session' }, 401);

    const user = authData.user;
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const isApplicationSubmission = body?.action === 'submit_application';
    const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: user.id,
      p_action: isApplicationSubmission ? 'guardian_application' : 'guardian_workflow',
      p_limit: isApplicationSubmission ? 3 : 30,
      p_window_seconds: isApplicationSubmission ? 86400 : 60,
    });
    if (rateLimitError) return json({ error: 'Guardian services are temporarily unavailable' }, 503);
    if (rateLimit?.allowed !== true) {
      return json({ error: 'Too many guardian workflow requests. Try again later.', retry_after: rateLimit.retry_after }, 429);
    }

    if (body?.action === 'submit_application') {
      if (user.is_anonymous === true) return json({ error: 'Secure your account before applying' }, 403);
      if (!validUuid(body.device_uuid)) return json({ error: 'Invalid device identifier' }, 400);
      if (typeof body.token !== 'string' || body.token.length < 32 || body.token.length > 256) {
        return json({ error: 'A valid invitation token is required' }, 400);
      }
      const required = ['full_name', 'phone'];
      if (required.some((key) => typeof body[key] !== 'string' || !body[key].trim())) {
        return json({ error: 'Name and phone are required' }, 400);
      }
      const limits: Record<string, number> = {
        full_name: 160, phone: 32, certification_id: 120,
        insurance_provider: 160, insurance_policy: 120,
        ref1_name: 160, ref1_phone: 32, ref2_name: 160, ref2_phone: 32,
      };
      for (const [key, max] of Object.entries(limits)) {
        if (body[key] != null && (typeof body[key] !== 'string' || body[key].length > max)) {
          return json({ error: `${key.replaceAll('_', ' ')} is too long or invalid` }, 400);
        }
      }
      const certifications = new Set(['first_aid', 'off_duty_medic', 'police', 'security', 'other']);
      if (body.certification != null && !certifications.has(body.certification)) {
        return json({ error: 'Select a valid certification type' }, 400);
      }

      const tokenHash = await sha256Hex(body.token.trim());
      const { data, error } = await admin.rpc('submit_guardian_application', {
        p_user_id: user.id,
        p_device_uuid: body.device_uuid,
        p_token_hash: tokenHash,
        p_full_name: body.full_name.trim(),
        p_phone: body.phone.trim(),
        p_certification: body.certification || 'other',
        p_certification_id: body.certification_id || null,
        p_insurance_provider: body.insurance_provider || null,
        p_insurance_policy: body.insurance_policy || null,
        p_ref1_name: body.ref1_name || null,
        p_ref1_phone: body.ref1_phone || null,
        p_ref2_name: body.ref2_name || null,
        p_ref2_phone: body.ref2_phone || null,
      });
      if (error) {
        const mapped = rpcError(error);
        console.error('Guardian application submission failed:', error.code);
        return json({ error: mapped.message }, mapped.status);
      }
      return json(data);
    }

    if (body?.action === 'withdraw_application') {
      if (!validUuid(body.application_id)) return json({ error: 'Invalid application identifier' }, 400);
      const { data, error } = await admin.rpc('withdraw_guardian_application', {
        p_application_id: body.application_id,
        p_user_id: user.id,
      });
      if (error) {
        const mapped = rpcError(error);
        return json({ error: mapped.message }, mapped.status);
      }
      return json(data);
    }

    const transitions: Record<string, string> = {
      accept_alert: 'accepted',
      decline_alert: 'declined',
      update_alert_status: body?.status,
    };
    const newStatus = transitions[body?.action];
    if (!newStatus) return json({ error: 'Unknown guardian workflow action' }, 400);
    if (!validUuid(body.guardian_alert_id)) return json({ error: 'Invalid guardian assignment identifier' }, 400);
    if (!['accepted', 'declined', 'en_route', 'arrived', 'completed'].includes(newStatus)) {
      return json({ error: 'Invalid guardian status' }, 400);
    }

    const { data, error } = await admin.rpc('transition_guardian_alert', {
      p_guardian_alert_id: body.guardian_alert_id,
      p_user_id: user.id,
      p_new_status: newStatus,
    });
    if (error) {
      const mapped = rpcError(error);
      console.error('Guardian alert transition failed:', error.code);
      return json({ error: mapped.message }, mapped.status);
    }

    let notificationQueue: Record<string, unknown> = { status: 'not_attempted', queued: 0 };
    const alertId = data?.alert_id;
    if (validUuid(alertId)) {
      const { data: queued, error: queueError } = await admin.rpc('enqueue_alert_notifications', {
        p_alert_id: alertId,
        p_event_type: 'guardian_status_updated',
        p_actor_user_id: user.id,
      });
      if (queueError) {
        console.error('Guardian status notification enqueue failed:', queueError.code);
        notificationQueue = { status: 'enqueue_failed', queued: 0 };
      } else {
        const workerResult = await invokeNotificationWorker(supabaseUrl, 50);
        notificationQueue = {
          status: 'queued',
          queued: Number(queued?.queued ?? 0),
          dispatch: workerResult.ok ? 'worker_invoked' : 'pending_worker',
          accepted: Number(workerResult.data?.accepted ?? 0),
        };
      }
    }
    return json({ ...data, notification_queue: notificationQueue });
  } catch (error) {
    console.error('Guardian workflow request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Invalid guardian workflow request' }, 400);
  }
});
