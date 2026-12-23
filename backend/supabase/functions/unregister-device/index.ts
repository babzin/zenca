import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';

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

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'Authentication required' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Device token management environment is incomplete');
    return json({ error: 'Device settings are temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 2048) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (!validUuid(body?.device_uuid)) return json({ error: 'Invalid device identifier' }, 400);
    if (!['disable_push', 'revoke_device'].includes(body?.action)) {
      return json({ error: 'Invalid device action' }, 400);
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
    const { data: device, error: deviceError } = await admin
      .from('citizen_devices')
      .select('device_uuid')
      .eq('device_uuid', body.device_uuid)
      .eq('user_id', authData.user.id)
      .maybeSingle();
    if (deviceError) {
      console.error('Device ownership lookup failed:', deviceError.code);
      return json({ error: 'Could not verify device ownership' }, 500);
    }
    if (!device) return json({ success: true, action: 'not_registered' });

    const { data, error } = await admin.rpc('set_device_token_state', {
      p_user_id: authData.user.id,
      p_device_uuid: body.device_uuid,
      p_action: body.action,
    });
    if (error) {
      const status = error.code === '42501' ? 403 : error.code === '22023' ? 400 : 500;
      console.error('Device token state update rejected:', error.code);
      return json({ error: status === 403 ? 'This device is not registered to your account' : 'Could not update device notification settings' }, status);
    }

    return json({ success: true, action: data?.action });
  } catch (error) {
    console.error('Device token state request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Invalid device action request' }, 400);
  }
});
