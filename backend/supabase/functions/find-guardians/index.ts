import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) return json({ error: 'Server configuration unavailable' }, 503);

  if (req.headers.get('Authorization') !== `Bearer ${serviceRoleKey}`) {
    return json({ error: 'Internal service authorization required' }, 401);
  }

  let body: { alert_id?: unknown };
  try {
    const raw = await req.text();
    if (raw.length > 2048) return json({ error: 'Request too large' }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  if (!isUuid(body.alert_id)) return json({ error: 'A valid alert_id is required' }, 400);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { error: expiryError } = await admin.rpc('expire_stale_alerts');
  if (expiryError) {
    console.error('find-guardians: expiry sweep failed', expiryError.code ?? 'UNKNOWN');
    return json({ error: 'Could not prepare alert matching' }, 503);
  }

  const { data, error } = await admin.rpc('assign_guardians_to_alert', {
    p_alert_id: body.alert_id,
    p_radius_m: 5000,
  });

  if (error) {
    const status = error.code === 'P0002' ? 404 : error.code === '23514' ? 409 : 500;
    console.error('find-guardians: matching failed', error.code ?? 'UNKNOWN');
    return json({ error: status === 404 ? 'Alert not found' : 'Guardian matching failed' }, status);
  }

  return json({
    success: true,
    new_assignments: Number(data?.new_assignments ?? 0),
    total_pending: Number(data?.total_pending ?? 0),
  });
});
