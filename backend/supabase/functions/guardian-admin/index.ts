// Platform-admin operations for guardian invitations, reviews and revocation.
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

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function rpcError(error: { code?: string }) {
  if (error.code === '42501') return { status: 403, message: 'You are not authorized to perform this action.' };
  if (error.code === '23505') return { status: 409, message: 'A conflicting record already exists.' };
  if (error.code === '23514') return { status: 409, message: 'This record is no longer in a reviewable state.' };
  if (error.code === 'P0002') return { status: 404, message: 'The requested record was not found.' };
  if (error.code === '22023') return { status: 400, message: 'The request is invalid.' };
  return { status: 500, message: 'The administrator operation could not be completed.' };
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
    console.error('Guardian admin environment is incomplete');
    return json({ error: 'Administrator services are temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 8192) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user || authData.user.is_anonymous === true) {
      return json({ error: 'A permanent administrator account is required' }, 401);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: staff, error: staffError } = await admin
      .from('staff_members')
      .select('role, is_active')
      .eq('user_id', authData.user.id)
      .maybeSingle();

    if (staffError) {
      console.error('Guardian admin role lookup failed:', staffError.code);
      return json({ error: 'Could not verify administrator permissions' }, 500);
    }
    if (staff?.role !== 'platform_admin' || staff.is_active !== true) {
      return json({ error: 'Platform administrator access is required' }, 403);
    }

    const action = body?.action;

    if (action === 'list_guardians') {
      const { data, error } = await admin
        .from('guardians')
        .select('id, user_id, full_name, phone, email, certification, reputation_score, is_verified, is_available, created_at, revoked_at, revocation_reason')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) return json({ error: 'Could not load guardian records' }, 500);
      return json({ success: true, guardians: data ?? [] });
    }

    if (action === 'list_applications') {
      const { data, error } = await admin
        .from('guardian_applications')
        .select('id, user_id, full_name, phone, email, certification, certification_id, insurance_provider, insurance_policy, ref1_name, ref1_phone, ref2_name, ref2_phone, status, reviewer_user_id, reviewed_at, review_notes, created_at')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) return json({ error: 'Could not load guardian applications' }, 500);
      return json({ success: true, applications: data ?? [] });
    }

    if (action === 'list_invites') {
      const { data, error } = await admin
        .from('guardian_invites')
        .select('id, token_prefix, email, created_by, eligibility_verified_by, eligibility_verified_at, eligibility_verification_method, eligibility_verification_reference, used_by, application_id, expires_at, used_at, revoked_at, created_at')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) return json({ error: 'Could not load guardian invitations' }, 500);
      return json({ success: true, invites: data ?? [] });
    }

    if (action === 'create_invites') {
      if (body.eligibility_confirmed !== true) {
        return json({ error: 'Confirm that the applicant meets the required adult and guardian eligibility criteria before issuing an invitation.' }, 400);
      }
      const verificationMethod = body.eligibility_verification_method;
      const verificationReference = typeof body.eligibility_verification_reference === 'string'
        ? body.eligibility_verification_reference.trim()
        : '';
      if (!['approved_provider', 'in_person_review'].includes(verificationMethod)
        || verificationReference.length < 6 || verificationReference.length > 128) {
        return json({ error: 'A valid approved verification method and reference are required.' }, 400);
      }
      const count = Number(body.count ?? 1);
      const email = typeof body.email === 'string' && body.email.trim()
        ? body.email.trim().toLowerCase()
        : null;
      if (!Number.isInteger(count) || count < 1 || count > 20) {
        return json({ error: 'Generate between 1 and 20 invitations at a time' }, 400);
      }
      if (email && (count !== 1 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)) {
        return json({ error: 'An email-bound invitation must be a single valid email invitation' }, 400);
      }

      const issued: string[] = [];
      const prefixes = new Set<string>();
      while (issued.length < count) {
        const token = randomToken();
        const prefix = token.slice(0, 8);
        if (prefixes.has(prefix)) continue;
        prefixes.add(prefix);
        issued.push(token);
      }
      const tokenByPrefix = new Map(issued.map((token) => [token.slice(0, 8), token]));
      const records = await Promise.all(issued.map(async (token) => ({
        token_hash: await sha256Hex(token),
        token_prefix: token.slice(0, 8),
        email,
        created_by: authData.user.id,
        eligibility_verified_by: authData.user.id,
        eligibility_verified_at: new Date().toISOString(),
        eligibility_verification_method: verificationMethod,
        eligibility_verification_reference: verificationReference,
        expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      })));

      const { data, error } = await admin
        .from('guardian_invites')
        .insert(records)
        .select('id, token_prefix, email, eligibility_verified_at, eligibility_verification_method, expires_at');
      if (error) {
        console.error('Guardian invitation creation failed:', error.code);
        return json({ error: 'Could not create invitations' }, 500);
      }

      const { error: auditError } = await admin.from('audit_logs').insert({
        actor_user_id: authData.user.id,
        action: 'guardian_invites_created',
        entity_type: 'guardian_invite_batch',
        entity_id: data?.[0]?.id ?? null,
        metadata: { count, email_bound: Boolean(email) },
      });
      if (auditError) console.error('Invitation audit event could not be recorded:', auditError.code);

      return json({
        success: true,
        invites: (data ?? []).map((row) => ({ ...row, token: tokenByPrefix.get(row.token_prefix) })),
      });
    }

    if (action === 'revoke_invite') {
      if (!validUuid(body.invite_id)) return json({ error: 'Invalid invitation identifier' }, 400);
      const { data, error } = await admin
        .from('guardian_invites')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', body.invite_id)
        .is('used_at', null)
        .is('revoked_at', null)
        .select('id')
        .maybeSingle();
      if (error) return json({ error: 'Could not revoke invitation' }, 500);
      if (!data) return json({ error: 'Invitation was already used, expired or revoked' }, 409);

      const { error: auditError } = await admin.from('audit_logs').insert({
        actor_user_id: authData.user.id,
        action: 'guardian_invite_revoked',
        entity_type: 'guardian_invite',
        entity_id: data.id,
      });
      if (auditError) console.error('Invitation revocation audit could not be recorded:', auditError.code);
      return json({ success: true, invite_id: data.id });
    }

    if (action === 'review_application') {
      if (!validUuid(body.application_id) || !['approved', 'rejected'].includes(body.decision)) {
        return json({ error: 'Invalid application review request' }, 400);
      }
      if (body.review_notes != null && (typeof body.review_notes !== 'string' || body.review_notes.length > 2000)) {
        return json({ error: 'Review notes are too long or invalid' }, 400);
      }
      const { data, error } = await admin.rpc('review_guardian_application', {
        p_application_id: body.application_id,
        p_reviewer_user_id: authData.user.id,
        p_decision: body.decision,
        p_review_notes: body.review_notes || null,
      });
      if (error) {
        const mapped = rpcError(error);
        console.error('Guardian application review failed:', error.code);
        return json({ error: mapped.message }, mapped.status);
      }
      return json(data);
    }

    if (action === 'revoke_guardian') {
      if (!validUuid(body.guardian_id)) return json({ error: 'Invalid guardian identifier' }, 400);
      if (body.reason != null && (typeof body.reason !== 'string' || body.reason.length > 2000)) {
        return json({ error: 'Revocation reason is too long or invalid' }, 400);
      }
      const { data, error } = await admin.rpc('revoke_guardian_profile', {
        p_guardian_id: body.guardian_id,
        p_reviewer_user_id: authData.user.id,
        p_reason: body.reason || null,
      });
      if (error) {
        const mapped = rpcError(error);
        console.error('Guardian revocation failed:', error.code);
        return json({ error: mapped.message }, mapped.status);
      }
      return json(data);
    }

    return json({ error: 'Unknown administrator action' }, 400);
  } catch (error) {
    console.error('Guardian admin request failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Invalid administrator request' }, 400);
  }
});
