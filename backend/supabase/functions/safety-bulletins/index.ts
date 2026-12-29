import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { invokeNotificationWorker } from '../_shared/notificationWorker.ts';
import { corsHeadersFor } from '../_shared/cors.ts';

function json(req: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeadersFor(req),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function validUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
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
    console.error('Safety bulletin environment is incomplete');
    return json(req, { error: 'Safety bulletin service is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 8192) return json(req, { error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json(req, { error: 'Invalid request' }, 400);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return json(req, { error: 'Invalid or expired session' }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: staff, error: staffError } = await admin
      .from('staff_members')
      .select('role, is_active')
      .eq('user_id', authData.user.id)
      .maybeSingle();
    if (staffError) {
      console.error('Safety bulletin permission lookup failed:', staffError.code);
      return json(req, { error: 'Could not verify publication permissions' }, 500);
    }
    const canPublish = staff?.is_active === true && staff.role === 'platform_admin';
    if (body.action === 'can_publish') return json(req, { success: true, can_publish: canPublish });
    if (!canPublish) return json(req, { error: 'Only active platform administrators can manage safety bulletins.' }, 403);

    const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: authData.user.id,
      p_action: 'safety_bulletin_admin',
      p_limit: 20,
      p_window_seconds: 60,
    });
    if (rateLimitError) return json(req, { error: 'Safety bulletin service is temporarily unavailable' }, 503);
    if (rateLimit?.allowed !== true) {
      return json(req, { error: 'Too many bulletin changes. Try again later.', retry_after: rateLimit.retry_after }, 429);
    }

    if (body.action === 'create') {
      const fields = body.bulletin;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
        return json(req, { error: 'Bulletin details are required' }, 400);
      }
      const { data, error } = await admin.rpc('create_safety_bulletin', {
        p_actor_user_id: authData.user.id,
        p_category: fields.category,
        p_severity: fields.severity,
        p_title: fields.title,
        p_summary: fields.summary,
        p_source_name: fields.source_name,
        p_source_url: fields.source_url,
        p_source_published_at: fields.source_published_at,
        p_area_label: fields.area_label,
        p_lat: fields.latitude,
        p_lng: fields.longitude,
        p_radius_m: fields.radius_m,
        p_expires_at: fields.expires_at,
      });
      if (error) {
        console.error('Safety bulletin draft rejected:', error.code);
        return json(req, {
          error: error.code === '22023'
            ? 'The bulletin details or source date are invalid. Check the source, location and expiry.'
            : 'The safety bulletin draft could not be created.',
        }, error.code === '22023' ? 400 : 500);
      }
      return json(req, { success: true, bulletin: data });
    }

    if (body.action === 'publish') {
      if (!validUuid(body.bulletin_id)) return json(req, { error: 'A valid bulletin identifier is required' }, 400);
      const { data, error } = await admin.rpc('publish_safety_bulletin', {
        p_bulletin_id: body.bulletin_id,
        p_actor_user_id: authData.user.id,
      });
      if (error) {
        console.error('Safety bulletin publication rejected:', error.code);
        return json(req, { error: 'The bulletin could not be published. It may no longer be current.' }, 409);
      }
      const { data: queued, error: queueError } = await admin.rpc('enqueue_safety_bulletin_notifications', {
        p_bulletin_id: body.bulletin_id,
      });
      if (queueError) {
        console.error('Safety bulletin notification enqueue failed:', queueError.code);
        return json(req, { success: true, bulletin: data, notifications: 'enqueue_failed' });
      }
      const worker = await invokeNotificationWorker(supabaseUrl, 50);
      return json(req, {
        success: true,
        bulletin: data,
        notifications: worker.ok ? 'worker_invoked' : 'queued_for_worker',
        queued: Number(queued?.queued ?? 0),
      });
    }

    if (body.action === 'withdraw') {
      if (!validUuid(body.bulletin_id)) return json(req, { error: 'A valid bulletin identifier is required' }, 400);
      const reason = body.reason == null ? null : String(body.reason);
      if (reason && reason.length > 500) return json(req, { error: 'Withdrawal reason is too long' }, 400);
      const { data, error } = await admin.rpc('withdraw_safety_bulletin', {
        p_bulletin_id: body.bulletin_id,
        p_actor_user_id: authData.user.id,
        p_reason: reason,
      });
      if (error) return json(req, { error: 'The bulletin could not be withdrawn.' }, 409);
      return json(req, { success: true, bulletin: data });
    }

    return json(req, { error: 'Unknown safety bulletin action' }, 400);
  } catch (error) {
    console.error('Safety bulletin request failed:', error instanceof Error ? error.message : 'unknown');
    return json(req, { error: 'Invalid safety bulletin request' }, 400);
  }
});
