// Authenticated, ownership-bound device registration.
// The browser may propose a UUID, but only the verified JWT determines ownership.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';

const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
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
  if (!authorization?.startsWith('Bearer ')) {
    return json({ error: 'Authentication required' }, 401);
  }

  const contentLength = Number(req.headers.get('content-length') ?? 0);
  if (contentLength > 8192) return json({ error: 'Request too large' }, 413);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Device registration environment is incomplete');
    return json({ error: 'Device registration is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 8192) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    const { device_uuid, fcm_token, lat, lng, platform } = body ?? {};

    if (!validUuid(device_uuid)) return json({ error: 'Invalid device identifier' }, 400);
    if (fcm_token !== undefined && fcm_token !== null
      && (typeof fcm_token !== 'string' || fcm_token.length < 20 || fcm_token.length > 4096)) {
      return json({ error: 'Invalid push token' }, 400);
    }
    if (platform !== undefined && platform !== null
      && !['web', 'android', 'ios', 'other'].includes(platform)) {
      return json({ error: 'Invalid platform' }, 400);
    }

    const hasLat = lat !== undefined && lat !== null;
    const hasLng = lng !== undefined && lng !== null;
    if (hasLat !== hasLng) return json({ error: 'Both coordinates are required' }, 400);
    if (hasLat && (
      typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90
      || typeof lng !== 'number' || !Number.isFinite(lng) || lng < -180 || lng > 180
    )) {
      return json({ error: 'Invalid coordinates' }, 400);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return json({ error: 'Invalid or expired session' }, 401);

    const userId = authData.user.id;
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: existing, error: lookupError } = await admin
      .from('citizen_devices')
      .select('user_id, revoked_at')
      .eq('device_uuid', device_uuid)
      .maybeSingle();

    if (lookupError) {
      console.error('Device ownership lookup failed:', lookupError.code);
      return json({ error: 'Could not verify device ownership' }, 500);
    }
    if (existing && existing.user_id !== userId) {
      return json({ error: 'This device is already registered to another account' }, 409);
    }
    if (existing?.revoked_at) {
      return json({ error: 'This device registration has been revoked' }, 409);
    }

    const now = new Date().toISOString();
    if (!existing) {
      const { error: insertError } = await admin.from('citizen_devices').insert({
        device_uuid,
        user_id: userId,
        platform: platform ?? 'web',
        last_seen_at: now,
      });
      if (insertError) {
        console.error('Device registration insert failed:', insertError.code);
        return json({ error: 'Could not register this device' }, insertError.code === '23505' ? 409 : 500);
      }
    } else {
      const { error: updateError } = await admin.from('citizen_devices')
        .update({ last_seen_at: now, platform: platform ?? 'web' })
        .eq('device_uuid', device_uuid)
        .eq('user_id', userId);
      if (updateError) {
        console.error('Device registration update failed:', updateError.code);
        return json({ error: 'Could not update this device' }, 500);
      }
    }

    const location = hasLat ? `POINT(${lng} ${lat})` : undefined;
    let tokenRegistered = false;
    if (typeof fcm_token === 'string' && fcm_token.length > 0) {
      const tokenPayload: Record<string, unknown> = {
        user_id: userId,
        device_uuid,
        fcm_token,
        platform: platform ?? 'web',
        last_seen_at: now,
        token_updated_at: now,
        is_active: true,
      };
      if (location) tokenPayload.last_location = location;

      const { error: tokenError } = await admin.from('device_tokens')
        .upsert(tokenPayload, { onConflict: 'device_uuid' });
      if (tokenError) {
        console.error('Push token registration failed:', tokenError.code);
        return json({
          success: true,
          device_uuid,
          device_registered: true,
          token_registered: false,
          push_error: tokenError.code === '23505'
            ? 'This push token is already registered to another device'
            : 'Could not register push notifications',
        });
      }
      tokenRegistered = true;
    } else if (location) {
      const { error: locationError } = await admin.from('device_tokens')
        .update({ last_location: location, last_seen_at: now })
        .eq('device_uuid', device_uuid)
        .eq('user_id', userId);
      if (locationError) {
        console.error('Device location update failed:', locationError.code);
        return json({ success: true, device_uuid, device_registered: true, token_registered: false, location_error: 'Could not update device location' });
      }
    }

    return json({ success: true, device_uuid, token_registered: tokenRegistered });
  } catch (error) {
    console.error('Device registration request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Invalid device registration request' }, 400);
  }
});
