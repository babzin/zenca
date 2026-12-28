import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { invokeNotificationWorker } from '../_shared/notificationWorker.ts';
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

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeadersFor(req) });
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json(req, { error: 'Authentication required' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Private notification environment is incomplete');
    return json(req, { error: 'Private notifications are temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 2048) return json(req, { error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (!validUuid(body?.message_id)) return json(req, { error: 'A valid chat message identifier is required' }, 400);

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return json(req, { error: 'Invalid or expired session' }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: message, error: messageError } = await admin
      .from('chat_messages')
      .select('id, sender_user_id')
      .eq('id', body.message_id)
      .maybeSingle();
    if (messageError) {
      console.error('Private notification message lookup failed:', messageError.code);
      return json(req, { error: 'Could not verify the message' }, 500);
    }
    if (!message || message.sender_user_id !== authData.user.id) {
      return json(req, { error: 'Only the message sender can request its notification' }, 403);
    }
    const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: authData.user.id, p_action: 'private_notification', p_limit: 30, p_window_seconds: 60,
    });
    if (rateLimitError) return json(req, { error: 'Private notifications are temporarily unavailable' }, 503);
    if (rateLimit?.allowed !== true) {
      return json(req, { error: 'Too many private notification requests. Try again later.', retry_after: rateLimit.retry_after }, 429);
    }

    const { data: queued, error: queueError } = await admin.rpc('enqueue_chat_message_notifications', {
      p_message_id: message.id,
    });
    if (queueError) {
      console.error('Private notification enqueue failed:', queueError.code);
      return json(req, { error: 'Could not queue private notifications' }, 500);
    }

    const workerResult = await invokeNotificationWorker(supabaseUrl, 50);
    return json(req, {
      success: true,
      queued: Number(queued?.queued ?? 0),
      dispatch: workerResult.ok ? 'worker_invoked' : 'pending_worker',
      accepted: Number(workerResult.data?.accepted ?? 0),
    });
  } catch (error) {
    console.error('Private notification request failed:', error instanceof Error ? error.message : 'unknown');
    return json(req, { error: 'Invalid private notification request' }, 400);
  }
});
