// Authenticated, minimized operational error intake.
// Raw stack traces, arbitrary metadata and caller-controlled webhooks are intentionally rejected.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { redactSensitiveText, sanitizeErrorMetadata } from '../_shared/privacy.ts';

const corsHeaders = {
  ...(Deno.env.get('APP_ORIGIN') ? { 'Access-Control-Allow-Origin': Deno.env.get('APP_ORIGIN')! } : {}),
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
  'Cache-Control': 'no-store',
};

function json(body: Record<string, unknown>, status = 200, retryAfter?: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
    },
  });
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
    console.error('Error intake environment is incomplete');
    return json({ error: 'Error reporting is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 4096) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'Invalid error report' }, 400);
    }
    if (typeof body.service !== 'string' || !/^[a-z0-9_-]{1,40}$/i.test(body.service)) {
      return json({ error: 'A valid service name is required' }, 400);
    }
    if (typeof body.error_message !== 'string' || body.error_message.trim().length < 1) {
      return json({ error: 'An error message is required' }, 400);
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
    const { data: limit, error: limitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: authData.user.id,
      p_action: 'error_report',
      p_limit: 30,
      p_window_seconds: 60,
    });
    if (limitError) {
      console.error('Error intake rate limit unavailable:', limitError.code);
      return json({ error: 'Error reporting is temporarily unavailable' }, 503);
    }
    if (limit?.allowed !== true) {
      return json({ error: 'Too many error reports. Try again shortly.' }, 429, Number(limit.retry_after) || 60);
    }

    const { error } = await admin.from('error_logs').insert({
      service: body.service,
      error_message: redactSensitiveText(body.error_message.trim()),
      alert_id: null,
      device_uuid: null,
      stack_trace: null,
      metadata: sanitizeErrorMetadata(body.metadata),
    });
    if (error) {
      console.error('Error report insert failed:', error.code);
      return json({ error: 'Could not record the error report' }, 500);
    }

    return json({ success: true });
  } catch {
    return json({ error: 'Invalid error report' }, 400);
  }
});
