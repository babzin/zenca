// Guardian availability is changed only by the authenticated guardian.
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
    return json({ error: 'Availability updates are temporarily unavailable' }, 503);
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

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: guardian, error: guardianError } = await admin
      .from('guardians')
      .select('id, is_verified, revoked_at')
      .eq('user_id', authData.user.id)
      .maybeSingle();

    if (guardianError) {
      console.error('Guardian lookup failed:', guardianError.code);
      return json({ error: 'Could not verify guardian profile' }, 500);
    }
    if (!guardian || guardian.is_verified !== true || guardian.revoked_at) {
      return json({ error: 'A verified guardian profile is required' }, 403);
    }

    const { data: updatedGuardian, error: updateError } = await admin
      .from('guardians')
      .update({ is_available: body.is_available, last_active: new Date().toISOString() })
      .eq('id', guardian.id)
      .eq('user_id', authData.user.id)
      .eq('is_verified', true)
      .is('revoked_at', null)
      .select('id')
      .maybeSingle();

    if (updateError) {
      console.error('Guardian availability update failed:', updateError.code);
      return json({ error: 'Could not update availability' }, 500);
    }
    if (!updatedGuardian) return json({ error: 'Guardian access changed. Refresh your profile and try again.' }, 409);

    return json({ success: true, is_available: body.is_available });
  } catch (error) {
    console.error('Guardian availability request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Invalid availability request' }, 400);
  }
});
