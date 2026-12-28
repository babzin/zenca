import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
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
    console.error('Device location environment is incomplete');
    return json(req, { error: 'Location services are temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 2048) return json(req, { error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    const clearLocation = body?.clear === true;

    if (!validUuid(body?.device_uuid)) {
      return json(req, { error: 'A valid registered device is required' }, 400);
    }

    if (!clearLocation && (
      typeof body.latitude !== 'number' || !Number.isFinite(body.latitude)
      || body.latitude < -90 || body.latitude > 90
      || typeof body.longitude !== 'number' || !Number.isFinite(body.longitude)
      || body.longitude < -180 || body.longitude > 180
    )) {
      return json(req, { error: 'A valid GPS location is required' }, 400);
    }

    let accuracyM: number | null = null;
    let capturedAtIso = new Date().toISOString();
    if (!clearLocation) {
      if (body.accuracy_m !== undefined && body.accuracy_m !== null) {
        if (typeof body.accuracy_m !== 'number' || !Number.isFinite(body.accuracy_m)
          || body.accuracy_m < 0 || body.accuracy_m > 10000) {
          return json(req, { error: 'Location accuracy must be between 0 and 10000 metres' }, 400);
        }
        accuracyM = body.accuracy_m;
      }

      if (body.captured_at !== undefined) {
        if (typeof body.captured_at !== 'string') {
          return json(req, { error: 'Location capture time is invalid' }, 400);
        }
        const capturedAtMs = Date.parse(body.captured_at);
        const now = Date.now();
        if (!Number.isFinite(capturedAtMs)
          || capturedAtMs < now - 15 * 60 * 1000
          || capturedAtMs > now + 5 * 60 * 1000) {
          return json(req, { error: 'Location fix is stale or has an invalid capture time' }, 400);
        }
        capturedAtIso = new Date(capturedAtMs).toISOString();
      }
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
    const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: authData.user.id, p_action: 'device_location', p_limit: 60, p_window_seconds: 60,
    });
    if (rateLimitError) return json(req, { error: 'Location services are temporarily unavailable' }, 503);
    if (rateLimit?.allowed !== true) {
      return json(req, { error: 'Location updates are arriving too quickly.', retry_after: rateLimit.retry_after }, 429);
    }

    if (clearLocation) {
      const { data, error } = await admin.rpc('clear_device_location', {
        p_user_id: authData.user.id,
        p_device_uuid: body.device_uuid,
      });
      if (error) {
        const status = error.code === '42501' ? 403 : error.code === '22023' ? 400 : 500;
        console.error('Device location clear rejected:', error.code);
        return json(req, { error: 'Could not clear device location' }, status);
      }
      return json(req, { success: true, cleared: data?.cleared === true, cleared_at: data?.cleared_at });
    }

    const { data, error } = await admin.rpc('update_device_location_with_metadata', {
      p_user_id: authData.user.id,
      p_device_uuid: body.device_uuid,
      p_lat: body.latitude,
      p_lng: body.longitude,
      p_accuracy_m: accuracyM,
      p_captured_at: capturedAtIso,
    });
    if (error) {
      const status = error.code === '42501' ? 403 : error.code === '22023' ? 400 : 500;
      console.error('Device location update rejected:', error.code);
      return json(req, { error: status === 403
        ? 'Enable push notifications on this registered device before sharing location'
        : 'Could not update device location' }, status);
    }

    return json(req, {
      success: true,
      updated_at: data?.updated_at,
      accuracy_m: data?.accuracy_m ?? null,
    });
  } catch (error) {
    console.error('Device location request failed:', error instanceof Error ? error.message : 'unknown');
    return json(req, { error: 'Invalid device location request' }, 400);
  }
});
