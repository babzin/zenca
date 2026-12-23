// Authenticated alert tracking. This endpoint is the only tracker data surface;
// the browser never directly queries private alert or guardian location tables.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';

function corsHeadersFor(req: Request) {
  const origin = req.headers.get('Origin');
  const configuredOrigins = [
    Deno.env.get('APP_ORIGIN') ?? '',
    ...(Deno.env.get('TRACKER_ALLOWED_ORIGINS') ?? '').split(','),
  ].map((value) => value.trim()).filter(Boolean).map((value) => {
    if (value === '*') return value;
    try {
      return new URL(value).origin;
    } catch {
      return value;
    }
  });
  const originAllowed = !origin || configuredOrigins.includes(origin);
  return {
    ...(origin && originAllowed ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
  };
}

function response(req: Request, body: Record<string, unknown>, status = 200) {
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
  if (req.method !== 'POST') return response(req,{ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return response(req, { error: 'Sign in to view this tracking page' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Tracker environment is incomplete');
    return response(req, { error: 'Tracking is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 2048) return response(req, { error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (!validUuid(body?.alert_id)) return response(req, { error: 'Invalid alert identifier' }, 400);

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return response(req, { error: 'Invalid or expired session' }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const userId = authData.user.id;
    const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: userId, p_action: 'alert_tracking_read', p_limit: 120, p_window_seconds: 60,
    });
    if (rateLimitError) return response(req, { error: 'Tracking is temporarily unavailable' }, 503);
    if (rateLimit?.allowed !== true) {
      return response(req, { error: 'Too many tracking requests. Try again shortly.', retry_after: rateLimit.retry_after }, 429);
    }

    const { data: alert, error: alertError } = await admin
      .from('alerts')
      .select('id, user_id, category, severity, location, alert_status, created_at, updated_at')
      .eq('id', body.alert_id)
      .eq('deleted', false)
      .maybeSingle();

    if (alertError) {
      console.error('Tracker alert lookup failed:', alertError.code);
      return response(req, { error: 'Could not load tracking information' }, 500);
    }
    if (!alert) return response(req, { error: 'Alert not found' }, 404);

    const { data: assignments, error: assignmentError } = await admin
      .from('guardian_alerts')
      .select('id, guardian_id, guardian_user_id, status, created_at')
      .eq('alert_id', alert.id)
      .order('created_at', { ascending: false });

    if (assignmentError) {
      console.error('Tracker assignment lookup failed:', assignmentError.code);
      return response(req, { error: 'Could not load responder information' }, 500);
    }

    const ownAssignment = (assignments ?? []).some((item) =>
      item.guardian_user_id === userId && !['cancelled', 'declined', 'expired'].includes(item.status)
    );
    let staffAllowed = false;
    const { data: staff, error: staffError } = await admin
      .from('staff_members')
      .select('role, agency_id, is_active')
      .eq('user_id', userId)
      .maybeSingle();

    if (staffError) {
      console.error('Tracker staff lookup failed:', staffError.code);
      return response(req, { error: 'Could not verify tracking permissions' }, 500);
    }

    if (staff?.is_active === true && staff.role === 'platform_admin') {
      staffAllowed = true;
    } else if (staff?.is_active === true && staff.agency_id) {
      const { data: agencyAssignments, error: agencyError } = await admin
        .from('agency_alerts')
        .select('id')
        .eq('alert_id', alert.id)
        .eq('agency_id', staff.agency_id)
        .limit(1);
      if (agencyError) {
        console.error('Tracker agency authorization failed:', agencyError.code);
        return response(req, { error: 'Could not verify tracking permissions' }, 500);
      }
      staffAllowed = (agencyAssignments ?? []).length > 0
        && ['agency_staff', 'agency_admin'].includes(staff.role);
    }

    const alertOwner = alert.user_id === userId;
    if (!alertOwner && !ownAssignment && !staffAllowed) {
      return response(req, { error: 'You are not authorized to view this alert' }, 403);
    }

    const visibleAssignments = alertOwner || staffAllowed
      ? (assignments ?? [])
      : (assignments ?? []).filter((item) =>
        item.guardian_user_id === userId && !['cancelled', 'declined', 'expired'].includes(item.status)
      );

    // Do not disclose a guardian's last-known location while an assignment is
    // merely pending or after it has been declined, cancelled, expired or completed.
    const locationVisibleAssignments = visibleAssignments.filter((item) =>
      ['accepted', 'en_route', 'arrived'].includes(item.status)
    );
    const guardianIds = [...new Set(locationVisibleAssignments.map((item) => item.guardian_id))];
    let guardianRows: Array<Record<string, unknown>> = [];
    if (guardianIds.length > 0) {
      const { data, error } = await admin
        .from('guardians')
        .select('id, full_name, last_location, last_location_updated_at')
        .in('id', guardianIds);
      if (error) {
        console.error('Tracker guardian lookup failed:', error.code);
        return response(req, { error: 'Could not load responder location' }, 500);
      }
      guardianRows = data ?? [];
    }

    const guardianMap = new Map(guardianRows.map((item) => [item.id, item]));
    const responders = visibleAssignments.map((item) => {
      const guardian = guardianMap.get(item.guardian_id);
      const locationUpdatedAt = guardian?.last_location_updated_at;
      const locationUpdatedAtMs = typeof locationUpdatedAt === 'string' || typeof locationUpdatedAt === 'number'
        ? new Date(locationUpdatedAt).getTime()
        : Number.NaN;
      const locationAgeMs = Date.now() - locationUpdatedAtMs;
      const locationIsFresh = Number.isFinite(locationUpdatedAtMs)
        && locationAgeMs >= 0
        && locationAgeMs <= 5 * 60 * 1000;

      return {
        status: item.status,
        assigned_at: item.created_at,
        name: guardian?.full_name ?? 'Assigned guardian',
        location: ['accepted', 'en_route', 'arrived'].includes(item.status) && locationIsFresh
          ? guardian?.last_location ?? null
          : null,
        location_updated_at: ['accepted', 'en_route', 'arrived'].includes(item.status) && locationIsFresh
          ? locationUpdatedAt
          : null,
      };
    });

    return response(req, {
      success: true,
      viewer_role: alertOwner ? 'owner' : ownAssignment ? 'guardian' : staffAllowed ? 'staff' : 'unknown',
      alert: {
        id: alert.id,
        category: alert.category,
        severity: alert.severity,
        status: alert.alert_status,
        location: alert.location,
        created_at: alert.created_at,
        updated_at: alert.updated_at,
      },
      responders,
      as_of: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Tracker request failed:', error instanceof Error ? error.message : 'unknown');
    return response(req, { error: 'Invalid tracking request' }, 400);
  }
});
