import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { invokeNotificationWorker } from '../_shared/notificationWorker.ts';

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

function validUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function mapError(code?: string, details?: string) {
  if (code === '42501') return { status: 403, message: 'You are not an active participant in this alert.' };
  if (code === '22023') return { status: 400, message: 'The message is invalid.' };
  if (code === '23514') return { status: 409, message: 'Chat is closed for this alert.' };
  if (code === 'P0002') return { status: 404, message: 'Alert or message not found.' };
  if (code === 'P0001' && details === 'CHAT_RATE_LIMITED') return { status: 429, message: 'You are sending messages too quickly. Please wait before trying again.' };
  return { status: 500, message: 'The chat operation could not be completed.' };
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
    console.error('Chat service environment is incomplete');
    return json({ error: 'Chat is temporarily unavailable' }, 503);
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

    if (!validUuid(body?.alert_id)) return json({ error: 'A valid alert identifier is required' }, 400);

    if (body?.action === 'get') {
      const { data: messages, error } = await authClient
        .from('chat_messages')
        .select('id, alert_id, sender_user_id, sender_type, message, created_at')
        .eq('alert_id', body.alert_id)
        .order('created_at', { ascending: true })
        .limit(200);
      if (error) {
        console.error('Chat history read failed:', error.code);
        return json({ error: error.code === '42501' ? 'You cannot view this alert conversation.' : 'Could not load messages.' }, error.code === '42501' ? 403 : 500);
      }
      return json({ success: true, messages: messages ?? [] });
    }

    if (body?.action !== 'send') return json({ error: 'Unknown chat action' }, 400);
    if (typeof body.message !== 'string' || body.message.trim().length < 1 || body.message.length > 4000) {
      return json({ error: 'Messages must contain between 1 and 4000 characters.' }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: message, error: messageError } = await admin.rpc('create_chat_message', {
      p_alert_id: body.alert_id,
      p_sender_user_id: authData.user.id,
      p_message: body.message,
    });
    if (messageError) {
      const mapped = mapError(messageError.code, messageError.details);
      console.error('Chat message creation rejected:', messageError.code);
      return json({ error: mapped.message }, mapped.status);
    }

    const { data: queued, error: queueError } = await admin.rpc('enqueue_chat_message_notifications', {
      p_message_id: message.id,
    });
    let notificationQueue: Record<string, unknown> = { status: 'enqueue_failed', queued: 0 };
    if (queueError) {
      console.error('Chat notification enqueue failed:', queueError.code);
    } else {
      const workerResult = await invokeNotificationWorker(supabaseUrl, 50);
      notificationQueue = {
        status: 'queued',
        queued: Number(queued?.queued ?? 0),
        dispatch: workerResult.ok ? 'worker_invoked' : 'pending_worker',
        accepted: Number(workerResult.data?.accepted ?? 0),
      };
    }

    return json({ success: true, message, notification_queue: notificationQueue });
  } catch (error) {
    console.error('Chat request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Invalid chat request' }, 400);
  }
});
