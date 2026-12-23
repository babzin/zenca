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

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'Authentication required' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Guardian availability environment is incomplete');
    return json({ error: 'Availability services are temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 2048) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (typeof body?.is_available !== 'boolean') {
      return json({ error: 'is_available must be a boolean' }, 400);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return json({ error: 'Invalid or expired session' }, 401);
    if (authData.user.is_anonymous === true) return json({ error: 'A permanent account is required' }, 403);

    let lat: number | null = null;
    let lng: number | null = null;
    if (body.is_available) {
      if (typeof body.latitude !== 'number' || !Number.isFinite(body.latitude)
        || body.latitude < -90 || body.latitude > 90
        || typeof body.longitude !== 'number' || !Number.isFinite(body.longitude)
        || body.longitude < -180 || body.longitude > 180) {
        return json({ error: 'A current GPS location is required before going available' }, 400);
      }
      lat = body.latitude;
      lng = body.longitude;
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: authData.user.id, p_action: 'guardian_availability', p_limit: 20, p_window_seconds: 60,
    });
    if (rateLimitError) return json({ error: 'Availability services are temporarily unavailable' }, 503);
    if (rateLimit?.allowed !== true) {
      return json({ error: 'Availability changes are arriving too quickly.', retry_after: rateLimit.retry_after }, 429);
    }
    const { data, error } = await admin.rpc('set_guardian_availability', {
      p_user_id: authData.user.id,
      p_is_available: body.is_available,
      p_lat: lat,
      p_lng: lng,
    });
    if (error) {
      const status = error.code === '42501' ? 403 : error.code === '22023' ? 400 : 500;
      console.error('Guardian availability update rejected:', error.code);
      return json({ error: status === 403
        ? 'A verified, active guardian profile is required'
        : status === 400
          ? 'A valid current location is required to go available'
          : 'Could not update guardian availability' }, status);
    }

    return json({ success: true, is_available: data?.is_available === true });
  } catch (error) {
    console.error('Guardian availability request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Invalid availability request' }, 400);
  }
});
