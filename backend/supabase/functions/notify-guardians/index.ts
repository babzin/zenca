import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { FcmSendError, sendFcmNotification } from '../_shared/fcm.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) return json({ error: 'Server configuration unavailable' }, 503);
  if (req.headers.get('Authorization') !== `Bearer ${serviceRoleKey}`) {
    return json({ error: 'Internal service authorization required' }, 401);
  }

  let body: { alert_id?: unknown };
  try {
    const raw = await req.text();
    if (raw.length > 2048) return json({ error: 'Request too large' }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }
  if (!isUuid(body.alert_id)) return json({ error: 'A valid alert_id is required' }, 400);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: alert, error: alertError } = await admin
    .from('alerts')
    .select('id, alert_status, expires_at, deleted, category, severity')
    .eq('id', body.alert_id)
    .maybeSingle();

  if (alertError || !alert) return json({ error: 'Alert not found' }, 404);
  if (alert.deleted || new Date(alert.expires_at).getTime() <= Date.now()
      || !['pending', 'active', 'en_route'].includes(alert.alert_status)) {
    return json({ error: 'Alert is no longer accepting notifications' }, 409);
  }

  const { data: queued, error: queueError } = await admin.rpc('queue_guardian_notification_deliveries', {
    p_alert_id: body.alert_id,
  });
  if (queueError) {
    console.error('notify-guardians: queue failed', queueError.code ?? 'UNKNOWN');
    return json({ error: 'Could not queue guardian notifications' }, 500);
  }

  if (!Deno.env.get('FCM_SERVICE_ACCOUNT_JSON')) {
    return json({
      success: false,
      error: 'Push delivery is not configured',
      queued: Number(queued?.queued ?? 0),
      missing_tokens: Number(queued?.missing_tokens ?? 0),
      accepted_by_provider: 0,
      failed: 0,
    }, 503);
  }

  const { data: claimed, error: claimError } = await admin.rpc('claim_guardian_notification_deliveries', {
    p_alert_id: body.alert_id,
    p_limit: 100,
  });
  if (claimError) {
    console.error('notify-guardians: claim failed', claimError.code ?? 'UNKNOWN');
    return json({ error: 'Could not claim guardian notifications' }, 500);
  }

  let acceptedByProvider = 0;
  let failed = 0;

  await Promise.all((claimed ?? []).map(async (delivery: {
    delivery_id: string;
    device_token_id: string | null;
    recipient_user_id: string;
    fcm_token: string | null;
  }) => {
    if (!delivery.fcm_token) {
      await admin.rpc('complete_guardian_notification_delivery', {
        p_delivery_id: delivery.delivery_id,
        p_success: false,
        p_provider_message_id: null,
        p_error_code: 'NO_ACTIVE_PUSH_TOKEN',
      });
      failed += 1;
      return;
    }

    try {
      const result = await sendFcmNotification(delivery.fcm_token, {
        title: 'Nearby emergency alert',
        body: 'A nearby alert may need your attention. Open Zenca to review.',
        data: {
          type: 'guardian_alert',
          alert_id: body.alert_id as string,
          category: alert.category,
          severity: alert.severity,
        },
      });

      const { error: completeError } = await admin.rpc('complete_guardian_notification_delivery', {
        p_delivery_id: delivery.delivery_id,
        p_success: true,
        p_provider_message_id: result.messageId,
        p_error_code: null,
      });
      if (completeError) {
        console.error('notify-guardians: completion update failed', completeError.code ?? 'UNKNOWN');
        failed += 1;
      } else {
        acceptedByProvider += 1;
      }
    } catch (error) {
      const code = error instanceof FcmSendError
        ? error.code
        : error instanceof Error ? error.message.slice(0, 100) : 'FCM_SEND_FAILED';

      if (code === 'UNREGISTERED' && delivery.device_token_id) {
        await admin.from('device_tokens')
          .update({ is_active: false })
          .eq('id', delivery.device_token_id);
      }

      const { error: completeError } = await admin.rpc('complete_guardian_notification_delivery', {
        p_delivery_id: delivery.delivery_id,
        p_success: false,
        p_provider_message_id: null,
        p_error_code: code,
      });
      if (completeError) console.error('notify-guardians: failed delivery could not be recorded', completeError.code ?? 'UNKNOWN');
      failed += 1;
    }
  }));

  return json({
    success: failed === 0,
    queued: Number(queued?.queued ?? 0),
    missing_tokens: Number(queued?.missing_tokens ?? 0),
    attempted: (claimed ?? []).length,
    accepted_by_provider: acceptedByProvider,
    failed,
    delivery_confirmation: 'FCM acceptance does not confirm that the device displayed the notification.',
  });
});
