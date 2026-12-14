// @ts-nocheck
/// <reference lib="deno.ns" />
import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.38.0';

const supabase = createClient(
  Deno.env.get('URL'),
  Deno.env.get('SERVICE_ROLE_KEY')
);

async function logError(service, error, metadata) {
  try {
    const logUrl = `${Deno.env.get('URL')}/functions/v1/log-error`;
    await fetch(logUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${Deno.env.get('SERVICE_ROLE_KEY')}`,
      },
      body: JSON.stringify({
        service,
        error_message: error.message,
        stack_trace: error.stack,
        metadata,
      }),
    });
  } catch (_) {}
}

async function sendFcm(token, title, body, data) {
  const accessToken = await getFcmAccessToken();
  const projectId = Deno.env.get('FCM_PROJECT_ID');
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token,
        notification: { title, body },
        data,
        android: { priority: 'high' },
        apns: { headers: { 'apns-priority': '10' } },
      },
    }),
  });
  if (!response.ok) {
    const details = await response.text();
    throw new Error(`FCM delivery failed with status ${response.status}: ${details}`);
  }
}

let cachedToken = null;
let tokenExpiry = 0;

async function getFcmAccessToken() {
  if (cachedToken && Date.now() < tokenExpiry) return cachedToken;
  const serviceAccount = JSON.parse(Deno.env.get('FCM_SERVICE_ACCOUNT_JSON'));
  const jwt = await createJwt(serviceAccount);
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  if (!response.ok) throw new Error(`FCM OAuth request failed with status ${response.status}`);
  const { access_token, expires_in } = await response.json();
  if (!access_token || !Number.isFinite(expires_in)) throw new Error('FCM OAuth response was incomplete');
  cachedToken = access_token;
  tokenExpiry = Date.now() + (expires_in - 60) * 1000;
  return cachedToken;
}

async function createJwt(serviceAccount) {
  const header = { alg: 'RS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  };
  const base64UrlEncode = (value) => btoa(value).replace(/=/g, '').replace(/\\+/g, '-').replace(/\\//g, '_');
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signatureInput = `${encodedHeader}.${encodedPayload}`;
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(serviceAccount.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, new TextEncoder().encode(signatureInput));
  const encodedSignature = base64UrlEncode(String.fromCharCode(...new Uint8Array(signature)));
  return `${signatureInput}.${encodedSignature}`;
}

function pemToArrayBuffer(pem) {
  const b64 = pem.replace(/-+(BEGIN|END) PRIVATE KEY-+/g, '').replace(/\s/g, '');
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

serve(async (req) => {
  let alertId = null;
  try {
    if (req.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
    }

    const payload = await req.json();
    const { type, alert } = payload || {};
    alertId = alert?.id ?? null;

    if (!alert || !alert.location || !alert.device_uuid || !alert.id) {
      return new Response(JSON.stringify({ error: 'Invalid alert payload' }), { status: 400 });
    }
    if (type && !['create', 'edit', 'delete'].includes(type)) {
      return new Response(JSON.stringify({ error: 'Unsupported alert event type' }), { status: 400 });
    }

    const match = typeof alert.location === 'string'
      ? alert.location.match(/^POINT\\(([-\\d.]+) ([-\\d.]+)\\)$/)
      : null;
    if (!match) return new Response(JSON.stringify({ error: 'Invalid location format' }), { status: 400 });

    const lng = Number(match[1]);
    const lat = Number(match[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return new Response(JSON.stringify({ error: 'Location is outside valid coordinate bounds' }), { status: 400 });
    }

    const { data: devices, error } = await supabase.rpc('devices_within_radius', {
      alert_lat: lat,
      alert_lng: lng,
      radius_m: 5000,
      exclude_device_uuid: alert.device_uuid,
    });
    if (error) throw error;

    const categoryPrefix = {
      kidnapping: 'KIDNAPPING: ',
      banditry: 'BANDITRY: ',
      terrorism: 'TERRORISM: ',
      accident: 'ACCIDENT: ',
      other: 'ALERT: ',
    };
    const prefix = categoryPrefix[alert.category] || 'ALERT: ';
    let title = 'Zenca Alert';
    let body = prefix + (alert.text?.substring(0, 80 - prefix.length) || 'Check app');
    if (type === 'edit') {
      title = 'Zenca Alert Updated';
      body = `Sender updated ${alert.category || 'an'} alert: ${alert.text?.substring(0, 60) || 'Check app'}`;
    } else if (type === 'delete') {
      title = 'Zenca Alert Deleted';
      body = 'The sender updated or removed an alert.';
    }

    const recipients = Array.isArray(devices) ? devices : [];
    const results = await Promise.allSettled(recipients.map((device) => {
      if (!device?.fcm_token) throw new Error('A selected device has no FCM token');
      return sendFcm(device.fcm_token, title, body, {
        alert_id: String(alert.id),
        type: type || 'create',
        category: alert.category || 'other',
        latitude: String(lat),
        longitude: String(lng),
      });
    }));

    const failed = results.filter((result) => result.status === 'rejected').length;
    const deliveredRequests = results.length - failed;
    return new Response(JSON.stringify({
      success: failed === 0,
      targeted: recipients.length,
      acceptedByProvider: deliveredRequests,
      failed,
    }), { status: failed === 0 ? 200 : 502 });
  } catch (err) {
    console.error('Error in broadcast-alert:', err);
    await logError('broadcast-alert', err, { alert_id: alertId });
    const message = err instanceof Error ? err.message : 'Internal server error';
    return new Response(JSON.stringify({ error: message }), { status: 500 });
  }
});
