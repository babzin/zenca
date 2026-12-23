import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { sendFcmDataMessage, warmFcmAccessToken } from '../_shared/fcm.ts';

type Delivery = {
  delivery_id: string;
  alert_id: string | null;
  recipient_user_id: string | null;
  device_token_id: string | null;
  fcm_token: string;
  event_type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  attempt_count: number;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('APP_ORIGIN') ?? '*',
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

// Supabase's gateway verifies the JWT signature before invoking this function.
// Only a service_role JWT is permitted to operate the notification queue.
function tokenRole(authorization: string): string | null {
  try {
    const token = authorization.slice('Bearer '.length);
    const payloadPart = token.split('.')[1];
    if (!payloadPart) return null;
    const base64 = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const payload = JSON.parse(atob(padded));
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

function toStringData(value: Record<string, unknown>, delivery: Delivery): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value ?? {})) {
    if (item === null || item === undefined) continue;
    result[key] = typeof item === 'string' ? item : JSON.stringify(item);
  }
  result.notification_id = delivery.delivery_id;
  result.title = delivery.title;
  result.body = delivery.body;
  result.event_type = delivery.event_type;
  if (delivery.alert_id) result.alert_id = delivery.alert_id;
  if (!result.url && delivery.alert_id) result.url = `/alert/${delivery.alert_id}`;
  return result;
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ') || tokenRole(authorization) !== 'service_role') {
    return json({ error: 'Service role required' }, 403);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    console.error('Notification worker Supabase environment is incomplete');
    return json({ error: 'Notification worker is not configured' }, 503);
  }
  if (!Deno.env.get('FCM_PROJECT_ID') || !Deno.env.get('FCM_SERVICE_ACCOUNT_JSON')) {
    return json({ error: 'FCM delivery is not configured' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 1024) return json({ error: 'Request too large' }, 413);
    const body = rawBody ? JSON.parse(rawBody) : {};
    const limit = Number.isInteger(body.limit) ? body.limit : 50;
    if (limit < 1 || limit > 100) return json({ error: 'limit must be between 1 and 100' }, 400);

    // Verify provider credentials before claiming rows so a missing/invalid FCM
    // configuration does not consume delivery attempts.
    await warmFcmAccessToken();

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const workerId = crypto.randomUUID();
    const { data: deliveries, error: claimError } = await admin.rpc('claim_notification_deliveries', {
      p_worker_id: workerId,
      p_limit: limit,
    });
    if (claimError) {
      console.error('Notification queue claim failed:', claimError.code);
      return json({ error: 'Could not claim notification deliveries' }, 500);
    }

    const claimed = (Array.isArray(deliveries) ? deliveries : []) as Delivery[];
    const summary = { claimed: claimed.length, accepted: 0, retried: 0, dead: 0, cancelled: 0, updateFailures: 0 };

    const processOne = async (delivery: Delivery) => {
      const { data: currentToken } = await admin
        .from('device_tokens')
        .select('is_active')
        .eq('id', delivery.device_token_id)
        .maybeSingle();
      if (!currentToken?.is_active) {
        await admin.rpc('fail_notification_delivery', {
          p_delivery_id: delivery.delivery_id,
          p_worker_id: workerId,
          p_error_code: 'TOKEN_DISABLED',
          p_error_message: 'Recipient disabled push notifications before dispatch.',
          p_permanent: true,
          p_invalid_token: true,
        });
        summary.cancelled += 1;
        return;
      }

      const data = toStringData(delivery.data ?? {}, delivery);
      const result = await sendFcmDataMessage(delivery.fcm_token, data);

      if (result.ok) {
        const { data: completed, error } = await admin.rpc('complete_notification_delivery', {
          p_delivery_id: delivery.delivery_id,
          p_worker_id: workerId,
          p_provider_message_id: result.providerMessageId ?? null,
        });
        if (error || completed !== true) {
          summary.updateFailures += 1;
          console.error('Notification completion update failed:', error?.code ?? 'LOCK_NOT_OWNED');
        } else {
          summary.accepted += 1;
        }
        return;
      }

      const { data: failureStatus, error } = await admin.rpc('fail_notification_delivery', {
        p_delivery_id: delivery.delivery_id,
        p_worker_id: workerId,
        p_error_code: result.errorCode ?? 'FCM_ERROR',
        p_error_message: result.errorMessage ?? 'Provider rejected the notification.',
        p_permanent: result.permanent === true,
        p_invalid_token: result.invalidToken === true,
      });
      if (error) {
        summary.updateFailures += 1;
        console.error('Notification failure update failed:', error.code);
        return;
      }
      if (failureStatus === 'failed') summary.retried += 1;
      else if (failureStatus === 'dead') summary.dead += 1;
      else if (failureStatus === 'cancelled') summary.cancelled += 1;
    };

    // Bound concurrency to avoid bursts against FCM and the database.
    for (let index = 0; index < claimed.length; index += 8) {
      await Promise.all(claimed.slice(index, index + 8).map(async (delivery) => {
        try {
          await processOne(delivery);
        } catch (error) {
          const { data: failureStatus, error: updateError } = await admin.rpc('fail_notification_delivery', {
            p_delivery_id: delivery.delivery_id,
            p_worker_id: workerId,
            p_error_code: 'WORKER_EXCEPTION',
            p_error_message: error instanceof Error ? error.message : 'Unexpected worker error.',
            p_permanent: false,
            p_invalid_token: false,
          });
          if (updateError) {
            summary.updateFailures += 1;
            console.error('Worker exception could not be recorded:', updateError.code);
          } else if (failureStatus === 'failed') {
            summary.retried += 1;
          } else if (failureStatus === 'dead') {
            summary.dead += 1;
          }
        }
      }));
    }

    return json({ success: true, ...summary });
  } catch (error) {
    console.error('Notification worker failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Notification worker failed' }, 500);
  }
});
