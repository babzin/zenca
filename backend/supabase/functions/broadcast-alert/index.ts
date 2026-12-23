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

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'Authentication required' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Alert broadcast environment is incomplete');
    return json({ error: 'Alert notification service is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 2048) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (!validUuid(body?.alert_id)) return json({ error: 'A valid alert identifier is required' }, 400);
    const eventType = body.type ?? 'alert_created';
    if (!['alert_created', 'alert_updated', 'alert_cancelled', 'alert_resolved'].includes(eventType)) {
      return json({ error: 'Unsupported alert event' }, 400);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return json({ error: 'Invalid or expired session' }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: staff, error: staffError } = await admin
      .from('staff_members')
      .select('role, is_active')
      .eq('user_id', authData.user.id)
      .maybeSingle();
    if (staffError) {
      console.error('Broadcast permission lookup failed:', staffError.code);
      return json({ error: 'Could not verify alert permissions' }, 500);
    }
    if (staff?.is_active !== true || staff.role !== 'platform_admin') {
      return json({ error: 'Broadcast dispatch is restricted to platform administrators' }, 403);
    }
    const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: authData.user.id, p_action: 'alert_broadcast', p_limit: 60, p_window_seconds: 60,
    });
    if (rateLimitError) return json({ error: 'Alert notification service is temporarily unavailable' }, 503);
    if (rateLimit?.allowed !== true) {
      return json({ error: 'Too many broadcast requests. Try again later.', retry_after: rateLimit.retry_after }, 429);
    }

    const { data: alert, error: alertError } = await admin
      .from('alerts')
      .select('id, alert_status, deleted')
      .eq('id', body.alert_id)
      .maybeSingle();
    if (alertError) {
      console.error('Broadcast alert lookup failed:', alertError.code);
      return json({ error: 'Could not verify the alert' }, 500);
    }
    if (!alert || alert.deleted) return json({ error: 'Alert not found' }, 404);

    const allowedStatus: Record<string, string[]> = {
      alert_created: ['pending', 'active'],
      alert_updated: ['pending', 'active', 'en_route'],
      alert_cancelled: ['cancelled'],
      alert_resolved: ['resolved'],
    };
    if (!allowedStatus[eventType].includes(alert.alert_status)) {
      return json({ error: 'Alert state does not match the requested notification event' }, 409);
    }

    const { data: queued, error: queueError } = await admin.rpc('enqueue_alert_notifications', {
      p_alert_id: body.alert_id,
      p_event_type: eventType,
      p_actor_user_id: authData.user.id,
    });
    if (queueError) {
      console.error('Broadcast enqueue failed:', queueError.code);
      return json({ error: 'Could not queue alert notifications' }, 500);
    }

    const workerResult = await invokeNotificationWorker(supabaseUrl, 50);
    return json({
      success: true,
      queued: Number(queued?.queued ?? 0),
      dispatch: workerResult.ok ? 'worker_invoked' : 'pending_worker',
      accepted: Number(workerResult.data?.accepted ?? 0),
    });
  } catch (error) {
    console.error('Broadcast alert request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Invalid broadcast request' }, 400);
  }
});
