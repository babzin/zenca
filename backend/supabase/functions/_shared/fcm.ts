export type FcmDeliveryResult = {
  ok: boolean;
  providerMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
  permanent?: boolean;
  invalidToken?: boolean;
};

type FcmServiceAccount = {
  client_email: string;
  private_key: string;
};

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

async function createServiceJwt(account: FcmServiceAccount): Promise<string> {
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

async function getAccessToken(): Promise<string> {
  if (cachedAccessToken && Date.now() < accessTokenExpiresAt) return cachedAccessToken;

  const rawAccount = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON');
  if (!rawAccount) throw new Error('FCM_SERVICE_ACCOUNT_NOT_CONFIGURED');
  let account: FcmServiceAccount;
  try {
    account = JSON.parse(rawAccount) as FcmServiceAccount;
  } catch {
    throw new Error('FCM_SERVICE_ACCOUNT_INVALID');
  }
  if (!account.client_email || !account.private_key) throw new Error('FCM_SERVICE_ACCOUNT_INVALID');

  const assertion = await createServiceJwt(account);
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) throw new Error(`FCM_OAUTH_HTTP_${response.status}`);

  const tokenData = await response.json() as { access_token?: string; expires_in?: number };
  const expiresIn = tokenData.expires_in;
  if (!tokenData.access_token || typeof expiresIn !== 'number' || !Number.isFinite(expiresIn)) {
    throw new Error('FCM_OAUTH_RESPONSE_INVALID');
  }
  cachedAccessToken = tokenData.access_token;
  accessTokenExpiresAt = Date.now() + Math.max(60, expiresIn - 60) * 1000;
  return cachedAccessToken;
}

export async function warmFcmAccessToken(): Promise<void> {
  await getAccessToken();
}

export async function sendFcmDataMessage(
  registrationToken: string,
  data: Record<string, string>,
): Promise<FcmDeliveryResult> {
  const projectId = Deno.env.get('FCM_PROJECT_ID');
  if (!projectId) throw new Error('FCM_PROJECT_ID_NOT_CONFIGURED');
  if (!registrationToken || registrationToken.length < 20) {
    return { ok: false, errorCode: 'TOKEN_INVALID', errorMessage: 'Recipient token is invalid.', permanent: true, invalidToken: true };
  }

  const accessToken = await getAccessToken();
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token: registrationToken,
        data,
        android: { priority: 'HIGH' },
        apns: {
          headers: { 'apns-priority': '10' },
          payload: { aps: { 'content-available': 1 } },
        },
        webpush: { headers: { Urgency: 'high' } },
      },
    }),
  });

  const responseBody = await response.json().catch(() => ({})) as {
    name?: string;
    error?: {
      status?: string;
      message?: string;
      details?: Array<{ '@type'?: string; errorCode?: string }>;
    };
  };

  if (response.ok) {
    return { ok: true, providerMessageId: responseBody.name };
  }

  const fcmDetail = responseBody.error?.details?.find((detail) =>
    detail['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError'
  );
  const providerStatus = responseBody.error?.status ?? 'FCM_ERROR';
  const errorCode = fcmDetail?.errorCode ?? providerStatus;
  const invalidToken = errorCode === 'UNREGISTERED' || providerStatus === 'NOT_FOUND';
  const permanent = invalidToken || (
    response.status >= 400 && response.status < 500 && response.status !== 429
  );

  return {
    ok: false,
    errorCode,
    errorMessage: `FCM request failed with HTTP ${response.status}.`,
    permanent,
    invalidToken,
  };
}
