// Transfers an anonymous guest's owned records only after both sessions
// have been independently verified. The browser never supplies trusted user IDs.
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

  const targetAuthorization = req.headers.get('Authorization');
  if (!targetAuthorization?.startsWith('Bearer ')) {
    return json({ error: 'Sign in to the destination account first' }, 401);
  }

  const contentLength = Number(req.headers.get('content-length') ?? 0);
  if (contentLength > 8192) return json({ error: 'Request too large' }, 413);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Account merge environment is incomplete');
    return json({ error: 'Account transfer is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 8192) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    const guestAccessToken = body?.guest_access_token;
    if (typeof guestAccessToken !== 'string' || guestAccessToken.length < 100 || guestAccessToken.length > 8192) {
      return json({ error: 'A valid guest session is required' }, 400);
    }

    const authOptions = { persistSession: false, autoRefreshToken: false };
    const targetClient = createClient(supabaseUrl, anonKey, {
      auth: authOptions,
      global: { headers: { Authorization: targetAuthorization } },
    });
    const guestClient = createClient(supabaseUrl, anonKey, {
      auth: authOptions,
      global: { headers: { Authorization: `Bearer ${guestAccessToken}` } },
    });

    const [targetResult, guestResult] = await Promise.all([
      targetClient.auth.getUser(),
      guestClient.auth.getUser(),
    ]);

    if (targetResult.error || !targetResult.data.user) {
      return json({ error: 'Destination account session is invalid' }, 401);
    }
    if (guestResult.error || !guestResult.data.user) {
      return json({ error: 'Guest session is invalid or expired; guest data was not transferred' }, 401);
    }

    const targetUser = targetResult.data.user;
    const guestUser = guestResult.data.user;
    if (guestUser.id === targetUser.id) return json({ success: true, migrated: {} });
    if (guestUser.is_anonymous !== true || targetUser.is_anonymous === true) {
      return json({ error: 'Only a guest session can be transferred to a permanent account' }, 403);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: authOptions });
    const { data, error } = await admin.rpc('merge_anonymous_account', {
      source_user_id: guestUser.id,
      target_user_id: targetUser.id,
    });

    if (error) {
      console.error('Account merge rejected:', error.code);
      const status = error.code === '23505' ? 409 : error.code === '42501' ? 403 : 500;
      return json({
        error: status === 409
          ? 'The destination account has conflicting records; no data was transferred'
          : status === 403
            ? 'These accounts cannot be safely transferred'
            : 'Account transfer failed; the guest account has not been deleted',
      }, status);
    }

    return json({ success: true, migrated: data ?? {} });
  } catch (error) {
    console.error('Account merge request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Invalid account transfer request' }, 400);
  }
});
