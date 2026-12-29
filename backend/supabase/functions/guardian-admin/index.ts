// Platform-admin operations for guardian invitations, reviews and revocation.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { corsHeadersFor } from '../_shared/cors.ts';

function json(req: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeadersFor(req, { additionalOriginEnvNames: ['ADMIN_APP_ORIGIN'] }), 'Content-Type': 'application/json; charset=utf-8' },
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
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeadersFor(req, { additionalOriginEnvNames: ['ADMIN_APP_ORIGIN'] }) });
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json(req, { error: 'Authentication required' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Guardian admin environment is incomplete');
    return json(req, { error: 'Administrator services are temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 8192) return json(req, { error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user || authData.user.is_anonymous === true || !authData.user.email_confirmed_at) {
      return json(req, { error: 'A permanent administrator account with a verified email is required' }, 401);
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
      return json(req, { error: 'Could not verify administrator permissions' }, 500);
    }
    if (staff?.role !== 'platform_admin' || staff.is_active !== true) {
      return json(req, { error: 'Platform administrator access is required' }, 403);
    }

    const action = body?.action;
    const isInviteCreation = action === 'create_invites';
    const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: authData.user.id,
      p_action: isInviteCreation ? 'guardian_invitation' : 'guardian_admin',
      p_limit: isInviteCreation ? 10 : 120,
      p_window_seconds: isInviteCreation ? 86400 : 60,
    });
    if (rateLimitError) return json(req, { error: 'Administrator services are temporarily unavailable' }, 503);
    if (rateLimit?.allowed !== true) {
      return json(req, { error: 'Too many administrator requests. Try again later.', retry_after: rateLimit.retry_after }, 429);
    }

    if (action === 'trusted_contact_dispatch_health') {
      const [healthResult, runsResult] = await Promise.all([
        admin.rpc('get_trusted_contact_dispatch_health'),
        admin.from('trusted_contact_dispatch_worker_runs')
          .select('started_at, completed_at, claimed, accepted, retried, failed, cancelled, update_failures, error_code')
          .order('completed_at', { ascending: false })
          .limit(20),
      ]);
      if (healthResult.error || runsResult.error) {
        console.error('Trusted-contact dispatch health lookup failed:', healthResult.error?.code ?? runsResult.error?.code);
        return json(req, { error: 'Trusted-contact dispatch monitoring is unavailable. Confirm the Phase 30 migration has been deployed.' }, 503);
      }
      return json(req, {
        success: true,
        health: healthResult.data ?? null,
        runs: runsResult.data ?? [],
        observed_at: new Date().toISOString(),
      });
    }

    if (action === 'list_guardians') {
      const { data, error } = await admin
        .from('guardians')
        .select('id, user_id, full_name, phone, email, certification, reputation_score, is_verified, is_available, created_at, revoked_at, revocation_reason')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) return json(req, { error: 'Could not load guardian records' }, 500);
      return json(req, { success: true, guardians: data ?? [] });
    }

    if (action === 'list_applications') {
      const { data, error } = await admin
        .from('guardian_applications')
        .select('id, user_id, full_name, phone, email, certification, certification_id, insurance_provider, insurance_policy, ref1_name, ref1_phone, ref2_name, ref2_phone, status, reviewer_user_id, reviewed_at, review_notes, created_at')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) return json(req, { error: 'Could not load guardian applications' }, 500);
      return json(req, { success: true, applications: data ?? [] });
    }

    if (action === 'list_invites') {
      const { data, error } = await admin
        .from('guardian_invites')
        .select('id, token_prefix, email, created_by, eligibility_verified_by, eligibility_verified_at, eligibility_verification_method, eligibility_verification_reference, used_by, application_id, expires_at, used_at, revoked_at, created_at')
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) return json(req, { error: 'Could not load guardian invitations' }, 500);
      return json(req, { success: true, invites: data ?? [] });
    }

    if (action === 'create_invites') {
      if (body.eligibility_confirmed !== true) {
        return json(req, { error: 'Confirm that the applicant meets the required adult and guardian eligibility criteria before issuing an invitation.' }, 400);
      }
      const verificationMethod = body.eligibility_verification_method;
      const verificationReference = typeof body.eligibility_verification_reference === 'string'
        ? body.eligibility_verification_reference.trim()
        : '';
      if (!['approved_provider', 'in_person_review'].includes(verificationMethod)
        || verificationReference.length < 6 || verificationReference.length > 128) {
        return json(req, { error: 'A valid approved verification method and reference are required.' }, 400);
      }
      const count = Number(body.count ?? 1);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (count !== 1 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        return json(req, { error: 'Generate one invitation for one verified applicant email at a time' }, 400);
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
        return json(req, { error: 'Could not create invitations' }, 500);
      }

      const { error: auditError } = await admin.from('audit_logs').insert({
        actor_user_id: authData.user.id,
        action: 'guardian_invites_created',
        entity_type: 'guardian_invite_batch',
        entity_id: data?.[0]?.id ?? null,
        metadata: { count, email_bound: Boolean(email) },
      });
      if (auditError) console.error('Invitation audit event could not be recorded:', auditError.code);

      return json(req, {
        success: true,
        invites: (data ?? []).map((row) => ({ ...row, token: tokenByPrefix.get(row.token_prefix) })),
      });
    }

    if (action === 'revoke_invite') {
      if (!validUuid(body.invite_id)) return json(req, { error: 'Invalid invitation identifier' }, 400);
      const { data, error } = await admin
        .from('guardian_invites')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', body.invite_id)
        .is('used_at', null)
        .is('revoked_at', null)
        .select('id')
        .maybeSingle();
      if (error) return json(req, { error: 'Could not revoke invitation' }, 500);
      if (!data) return json(req, { error: 'Invitation was already used, expired or revoked' }, 409);

      const { error: auditError } = await admin.from('audit_logs').insert({
        actor_user_id: authData.user.id,
        action: 'guardian_invite_revoked',
        entity_type: 'guardian_invite',
        entity_id: data.id,
      });
      if (auditError) console.error('Invitation revocation audit could not be recorded:', auditError.code);
      return json(req, { success: true, invite_id: data.id });
    }

    if (action === 'review_application') {
      if (!validUuid(body.application_id) || !['approved', 'rejected'].includes(body.decision)) {
        return json(req, { error: 'Invalid application review request' }, 400);
      }
      if (body.review_notes != null && (typeof body.review_notes !== 'string' || body.review_notes.length > 2000)) {
        return json(req, { error: 'Review notes are too long or invalid' }, 400);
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
        return json(req, { error: mapped.message }, mapped.status);
      }
      return json(req, data);
    }

    if (action === 'revoke_guardian') {
      if (!validUuid(body.guardian_id)) return json(req, { error: 'Invalid guardian identifier' }, 400);
      if (body.reason != null && (typeof body.reason !== 'string' || body.reason.length > 2000)) {
        return json(req, { error: 'Revocation reason is too long or invalid' }, 400);
      }
      const { data, error } = await admin.rpc('revoke_guardian_profile', {
        p_guardian_id: body.guardian_id,
        p_reviewer_user_id: authData.user.id,
        p_reason: body.reason || null,
      });
      if (error) {
        const mapped = rpcError(error);
        console.error('Guardian revocation failed:', error.code);
        return json(req, { error: mapped.message }, mapped.status);
      }
      return json(req, data);
    }

    if (action === 'dashboard_summary') {
      const checks = await Promise.all([
        admin.from('guardian_applications').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        admin.from('guardians').select('id', { count: 'exact', head: true }).eq('is_verified', true),
        admin.from('guardians').select('id', { count: 'exact', head: true }).eq('is_verified', true).eq('is_available', true),
        admin.from('alerts').select('id', { count: 'exact', head: true }).in('alert_status', ['pending', 'active', 'en_route']).eq('deleted', false),
        admin.from('citizen_devices').select('device_uuid', { count: 'exact', head: true }).is('revoked_at', null),
        admin.from('notification_deliveries').select('id', { count: 'exact', head: true }).in('status', ['queued', 'failed']),
        admin.from('error_logs').select('id', { count: 'exact', head: true }),
      ]);
      if (checks.some((result) => result.error)) {
        console.error('Admin summary query failed:', checks.find((result) => result.error)?.error?.code);
        return json(req, { error: 'Could not load dashboard summary' }, 500);
      }
      return json(req, {
        success: true,
        summary: {
          pending_applications: checks[0].count ?? 0,
          verified_guardians: checks[1].count ?? 0,
          available_guardians: checks[2].count ?? 0,
          open_alerts: checks[3].count ?? 0,
          active_devices: checks[4].count ?? 0,
          queued_or_failed_notifications: checks[5].count ?? 0,
          error_logs: checks[6].count ?? 0,
        },
      });
    }

    if (action === 'list_alerts') {
      const { data, error } = await admin
        .from('alerts')
        .select('id, user_id, text, category, severity, alert_status, is_guardian_alert, created_at, updated_at')
        .eq('deleted', false)
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return json(req, { error: 'Could not load alert records' }, 500);
      return json(req, { success: true, alerts: data ?? [] });
    }

    if (action === 'list_devices') {
      const { data, error } = await admin
        .from('citizen_devices')
        .select('device_uuid, user_id, label, platform, created_at, last_seen_at, revoked_at')
        .order('last_seen_at', { ascending: false })
        .limit(200);
      if (error) return json(req, { error: 'Could not load device records' }, 500);
      return json(req, { success: true, devices: data ?? [] });
    }

    if (action === 'list_notification_deliveries') {
      const { data, error } = await admin
        .from('notification_deliveries')
        .select('id, alert_id, recipient_user_id, event_type, status, attempt_count, last_error_code, created_at, updated_at, sent_at, next_attempt_at')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return json(req, { error: 'Could not load notification delivery records' }, 500);
      return json(req, { success: true, deliveries: data ?? [] });
    }

    if (action === 'list_audit_logs') {
      const { data, error } = await admin
        .from('audit_logs')
        .select('id, actor_user_id, action, entity_type, entity_id, created_at')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return json(req, { error: 'Could not load audit records' }, 500);
      return json(req, { success: true, audit_logs: data ?? [] });
    }

    if (action === 'list_error_logs') {
      const { data, error } = await admin
        .from('error_logs')
        .select('id, service, error_message, alert_id, device_uuid, created_at')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return json(req, { error: 'Could not load error records' }, 500);
      return json(req, { success: true, error_logs: data ?? [] });
    }

    if (action === 'analytics') {
      const [alertResult, assignmentResult] = await Promise.all([
        admin.from('alerts').select('category, alert_status, created_at').eq('deleted', false).order('created_at', { ascending: false }).limit(1000),
        admin.from('guardian_alerts').select('status, created_at, accepted_at, completed_at').order('created_at', { ascending: false }).limit(1000),
      ]);
      if (alertResult.error || assignmentResult.error) {
        console.error('Admin analytics query failed:', alertResult.error?.code ?? assignmentResult.error?.code);
        return json(req, { error: 'Could not load analytics' }, 500);
      }
      const categoryCounts: Record<string, number> = {};
      const alertStatusCounts: Record<string, number> = {};
      for (const row of alertResult.data ?? []) {
        categoryCounts[row.category] = (categoryCounts[row.category] ?? 0) + 1;
        alertStatusCounts[row.alert_status] = (alertStatusCounts[row.alert_status] ?? 0) + 1;
      }
      const assignmentStatusCounts: Record<string, number> = {};
      const responseTimes: number[] = [];
      for (const row of assignmentResult.data ?? []) {
        assignmentStatusCounts[row.status] = (assignmentStatusCounts[row.status] ?? 0) + 1;
        if (row.accepted_at) {
          const elapsed = new Date(row.accepted_at).getTime() - new Date(row.created_at).getTime();
          if (Number.isFinite(elapsed) && elapsed >= 0) responseTimes.push(elapsed);
        }
      }
      const averageAcceptanceMs = responseTimes.length
        ? Math.round(responseTimes.reduce((sum, value) => sum + value, 0) / responseTimes.length)
        : null;
      return json(req, {
        success: true,
        sample_limit: 1000,
        alert_total_in_sample: alertResult.data?.length ?? 0,
        assignment_total_in_sample: assignmentResult.data?.length ?? 0,
        category_counts: categoryCounts,
        alert_status_counts: alertStatusCounts,
        assignment_status_counts: assignmentStatusCounts,
        average_acceptance_ms: averageAcceptanceMs,
      });
    }

    return json(req, { error: 'Unknown administrator action' }, 400);
  } catch (error) {
    console.error('Guardian admin request failed:', error instanceof Error ? error.message : 'unknown');
    return json(req, { error: 'Invalid administrator request' }, 400);
  }
});
