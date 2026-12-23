import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';

type ServiceAccount = {
  client_email: string;
  private_key: string;
};

type DeviceRecipient = {
  device_uuid: string;
  fcm_token: string;
};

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

function tokenRole(authorization: string): string | null {
  try {
    const token = authorization.slice('Bearer '.length);
    const payloadPart = token.split('.')[1];
    if (!payloadPart) return null;
    const base64 = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const payload = JSON.parse(atob(padded));
    return typeof payload.role === 'string' ? payload.role : null;
  } catch {
    return null;
  }
}

function parsePoint(value: unknown): { latitude: number; longitude: number } | null {
  if (typeof value !== 'string') return null;
  const match = value.match(/^POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)$/i);
  if (match) {
    const longitude = Number(match[1]);
    const latitude = Number(match[2]);
    if (Number.isFinite(latitude) && Number.isFinite(longitude)
      && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180) {
      return { latitude, longitude };
    }
  }

  // PostGIS may serialize geography as 25-byte EWKB hex rather than WKT.
  if (/^(?:[0-9a-f]{2}){25}$/i.test(value)) {
    try {
      const bytes = Uint8Array.from(value.match(/.{2}/g) ?? [], (pair) => Number.parseInt(pair, 16));
      const view = new DataView(bytes.buffer);
      const littleEndian = bytes[0] === 1;
      const longitude = view.getFloat64(9, littleEndian);
      const latitude = view.getFloat64(17, littleEndian);
      if (Number.isFinite(latitude) && Number.isFinite(longitude)
        && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180) {
        return { latitude, longitude };
      }
    } catch {
      return null;
    }
  }
  return null;
}

let cachedAccessToken: string | null = null;
let accessTokenExpiresAt = 0;

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const encoded = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

async function createServiceJwt(account: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const payload = base64Url(new TextEncoder().encode(JSON.stringify({
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })));
  const unsigned = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(account.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
}

async function getFcmAccessToken(): Promise<string> {
  if (cachedAccessToken && Date.now() < accessTokenExpiresAt) return cachedAccessToken;

  const rawAccount = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON');
  if (!rawAccount) throw new Error('FCM service account is not configured');
  const account = JSON.parse(rawAccount) as ServiceAccount;
  if (!account.client_email || !account.private_key) throw new Error('FCM service account configuration is invalid');

  const assertion = await createServiceJwt(account);
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) throw new Error(`FCM authentication failed with status ${response.status}`);

  const tokenData = await response.json() as { access_token?: string; expires_in?: number };
  const expiresIn = tokenData.expires_in;
  if (!tokenData.access_token || typeof expiresIn !== 'number' || !Number.isFinite(expiresIn)) {
    throw new Error('FCM authentication response was incomplete');
  }
  cachedAccessToken = tokenData.access_token;
  accessTokenExpiresAt = Date.now() + Math.max(60, expiresIn - 60) * 1000;
  return cachedAccessToken;
}

async function sendFcm(
  projectId: string,
  accessToken: string,
  recipient: DeviceRecipient,
  notification: { title: string; body: string },
  data: Record<string, string>,
): Promise<void> {
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token: recipient.fcm_token,
        notification,
        data,
        android: { priority: 'high' },
        apns: { headers: { 'apns-priority': '10' } },
      },
    }),
  });
  if (!response.ok) {
    // Do not log provider response bodies; they can contain sensitive destination details.
    throw new Error(`FCM delivery failed with status ${response.status}`);
  }
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'Authentication required' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  const projectId = Deno.env.get('FCM_PROJECT_ID');
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !projectId) {
    console.error('Broadcast alert environment is incomplete');
    return json({ error: 'Alert notification service is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 2048) return json({ error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (!validUuid(body?.alert_id)) return json({ error: 'A valid alert identifier is required' }, 400);

    const eventType = body.type ?? 'create';
    if (!['create', 'update', 'cancel', 'resolve'].includes(eventType)) {
      return json({ error: 'Unsupported alert event' }, 400);
    }

    // The Supabase gateway verifies the JWT signature before this function runs.
    // Broadcast dispatch is restricted to trusted service-role workflows and platform admins.
    const isServiceRole = tokenRole(authorization) === 'service_role';
    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (!isServiceRole && (authError || !authData.user)) {
      return json({ error: 'Invalid or expired session' }, 401);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: alert, error: alertError } = await admin
      .from('alerts')
      .select('id, user_id, device_uuid, text, category, location, alert_status, deleted')
      .eq('id', body.alert_id)
      .maybeSingle();

    if (alertError) {
      console.error('Broadcast alert lookup failed:', alertError.code);
      return json({ error: 'Could not verify the alert' }, 500);
    }
    if (!alert || alert.deleted) return json({ error: 'Alert not found' }, 404);

    let isPlatformAdmin = false;
    if (!isServiceRole) {
      const { data: staff, error: staffError } = await admin
        .from('staff_members')
        .select('role, is_active')
        .eq('user_id', authData.user.id)
        .maybeSingle();
      if (staffError) {
        console.error('Broadcast alert role lookup failed:', staffError.code);
        return json({ error: 'Could not verify alert permissions' }, 500);
      }
      isPlatformAdmin = staff?.is_active === true && staff.role === 'platform_admin';
    }
    if (!isServiceRole && !isPlatformAdmin) {
      return json({ error: 'Broadcast dispatch is restricted to trusted backend workflows' }, 403);
    }

    if (eventType === 'create' && alert.alert_status !== 'pending' && alert.alert_status !== 'active') {
      return json({ error: 'Only an open alert can be broadcast' }, 409);
    }
    if (eventType === 'update' && !['pending', 'active', 'en_route'].includes(alert.alert_status)) {
      return json({ error: 'A closed alert cannot be updated' }, 409);
    }
    if (eventType === 'cancel' && alert.alert_status !== 'cancelled') {
      return json({ error: 'The alert must be cancelled before cancellation notices are sent' }, 409);
    }
    if (eventType === 'resolve' && alert.alert_status !== 'resolved') {
      return json({ error: 'The alert must be resolved before resolution notices are sent' }, 409);
    }

    const point = parsePoint(alert.location);
    if (!point) {
      console.error('Canonical alert location could not be parsed');
      return json({ error: 'Alert location is unavailable' }, 500);
    }

    const { data: recipients, error: recipientsError } = await admin.rpc('devices_within_radius', {
      alert_lat: point.latitude,
      alert_lng: point.longitude,
      radius_m: 5000,
      exclude_device_uuid: alert.device_uuid,
    });
    if (recipientsError) {
      console.error('Broadcast recipient lookup failed:', recipientsError.code);
      return json({ error: 'Could not find nearby notification recipients' }, 500);
    }

    const targets = (Array.isArray(recipients) ? recipients : []) as DeviceRecipient[];
    if (targets.length === 0) {
      return json({ success: true, targeted: 0, acceptedByProvider: 0, failed: 0 });
    }

    const prefixes: Record<string, string> = {
      kidnapping: 'KIDNAPPING: ',
      banditry: 'BANDITRY: ',
      terrorism: 'TERRORISM: ',
      accident: 'ACCIDENT: ',
      other: 'ALERT: ',
    };
    const prefix = prefixes[alert.category] ?? 'ALERT: ';
    const titleByEvent: Record<string, string> = {
      create: 'Zenca Emergency Alert',
      update: 'Zenca Alert Updated',
      cancel: 'Zenca Alert Cancelled',
      resolve: 'Zenca Alert Resolved',
    };
    const bodyByEvent: Record<string, string> = {
      create: `${prefix}${(alert.text || 'Check Zenca for details').slice(0, 100 - prefix.length)}`,
      update: `The sender updated a ${alert.category} alert. Open Zenca for details.`,
      cancel: 'The sender cancelled this emergency alert.',
      resolve: 'The sender marked this emergency alert as resolved.',
    };

    const accessToken = await getFcmAccessToken();
    const results = await Promise.allSettled(targets.map((recipient) => sendFcm(
      projectId,
      accessToken,
      recipient,
      { title: titleByEvent[eventType], body: bodyByEvent[eventType] },
      {
        alert_id: alert.id,
        event_type: eventType,
        category: alert.category,
        status: alert.alert_status,
      },
    )));

    const failed = results.filter((result) => result.status === 'rejected').length;
    const acceptedByProvider = results.length - failed;
    return json({
      success: failed === 0,
      targeted: targets.length,
      acceptedByProvider,
      failed,
    }, failed === 0 ? 200 : 502);
  } catch (error) {
    console.error('Broadcast alert failed:', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Alert notification request failed' }, 500);
  }
});
