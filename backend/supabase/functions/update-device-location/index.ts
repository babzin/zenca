import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';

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
    console.error('Device location environment is incomplete');
    return json({ error: 'Location services are temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 2048) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (!validUuid(body?.device_uuid)
      || typeof body.latitude !== 'number' || !Number.isFinite(body.latitude)
      || body.latitude < -90 || body.latitude > 90
      || typeof body.longitude !== 'number' || !Number.isFinite(body.longitude)
      || body.longitude < -180 || body.longitude > 180) {
      return json({ error: 'A valid device and GPS location are required' }, 400);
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
    const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: authData.user.id, p_action: 'device_location', p_limit: 60, p_window_seconds: 60,
    });
    if (rateLimitError) return json({ error: 'Location services are temporarily unavailable' }, 503);
    if (rateLimit?.allowed !== true) {
      return json({ error: 'Location updates are arriving too quickly.', retry_after: rateLimit.retry_after }, 429);
    }
    const { data, error } = await admin.rpc('update_device_location', {
      p_user_id: authData.user.id,
      p_device_uuid: body.device_uuid,
      p_lat: body.latitude,
      p_lng: body.longitude,
    });
    if (error) {
      const status = error.code === '42501' ? 403 : error.code === '22023' ? 400 : 500;
      console.error('Device location update rejected:', error.code);
      return json({ error: status === 403
        ? 'Enable push notifications on this registered device before sharing location'
        : 'Could not update device location' }, status);
    }

    return json({ success: true, updated_at: data?.updated_at });
  } catch (error) {
    console.error('Device location request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Invalid device location request' }, 400);
  }
});
