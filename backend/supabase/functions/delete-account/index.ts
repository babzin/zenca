// User-requested account deletion. The server derives identity from the verified JWT.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { corsHeadersFor } from '../_shared/cors.ts';

function json(req: Request, body: Record<string, unknown>, status = 200, retryAfter?: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeadersFor(req),
      'Content-Type': 'application/json; charset=utf-8',
      ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
    },
  });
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
    console.error('Account deletion environment is incomplete');
    return json(req, { error: 'Account deletion is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 1024) return json(req, { error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (body?.confirmation !== 'DELETE_MY_ACCOUNT') {
      return json(req, { error: 'Explicit account deletion confirmation is required' }, 400);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return json(req, { error: 'Invalid or expired session' }, 401);

    if (authData.user.is_anonymous !== true) {
      if (!authData.user.email || typeof body.password !== 'string'
        || body.password.length < 8 || body.password.length > 256) {
        return json(req, { error: 'Re-enter your account password to confirm deletion.' }, 401);
      }
      const reauthClient = createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: reauthData, error: reauthError } = await reauthClient.auth.signInWithPassword({
        email: authData.user.email,
        password: body.password,
      });
      if (reauthError || reauthData.user?.id !== authData.user.id) {
        return json(req, { error: 'Password verification failed. Your account was not deleted.' }, 401);
      }
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: limit, error: limitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: authData.user.id,
      p_action: 'account_erasure',
      p_limit: 2,
      p_window_seconds: 86400,
    });
    if (limitError) {
      console.error('Account deletion rate limit unavailable:', limitError.code);
      return json(req, { error: 'Account deletion is temporarily unavailable' }, 503);
    }
    if (limit?.allowed !== true) {
      return json(req, { error: 'Please wait before retrying account deletion.' }, 429, Number(limit.retry_after) || 86400);
    }

    const { error: eraseError } = await admin.rpc('erase_user_personal_data', {
      p_user_id: authData.user.id,
    });
    if (eraseError) {
      if (eraseError.details === 'ACTIVE_STAFF') {
        return json(req, { error: 'An active staff role must be removed by an administrator before account deletion.' }, 409);
      }
      if (eraseError.details === 'ACTIVE_ALERTS') {
        return json(req, { error: 'Resolve or cancel your active alerts before deleting your account.' }, 409);
      }
      if (eraseError.details === 'ACTIVE_ASSIGNMENTS') {
        return json(req, { error: 'Complete or have an administrator revoke your active guardian assignments before deleting your account.' }, 409);
      }
      if (eraseError.code === 'P0002') return json(req, { error: 'Account not found' }, 404);
      console.error('Account personal-data erasure failed:', eraseError.code);
      return json(req, { error: 'Account data could not be erased' }, 500);
    }

    const { error: deleteError } = await admin.auth.admin.deleteUser(authData.user.id);
    if (deleteError) {
      // Data erasure is idempotent; the authenticated caller can safely retry.
      console.error('Auth account deletion failed after data erasure:', deleteError.status ?? 'unknown');
      return json(req, { error: 'Personal data was erased, but account closure is pending. Retry from this signed-in session.' }, 503);
    }

    return json(req, { success: true, account_deleted: true });
  } catch {
    return json(req, { error: 'Invalid account deletion request' }, 400);
  }
});
