export type FcmSendResult = {
  messageId: string;
};

export class FcmSendError extends Error {
  code: string;
  httpStatus: number;

  constructor(code: string, httpStatus: number) {
    super(code);
    this.name = 'FcmSendError';
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

type ServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
};

let cachedAccessToken: string | null = null;
let cachedAccessTokenExpiresAt = 0;
let cachedAccount: ServiceAccount | null = null;

function base64Url(value: string | Uint8Array): string {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function pemToBytes(pem: string): Uint8Array {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s/g, '');
  const binary = atob(body);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function getServiceAccount(): Promise<ServiceAccount> {
  if (cachedAccount) return cachedAccount;
  const raw = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON');
  if (!raw) throw new Error('FCM_NOT_CONFIGURED');

  let parsed: ServiceAccount;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('FCM_SERVICE_ACCOUNT_INVALID');
  }

  if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
    throw new Error('FCM_SERVICE_ACCOUNT_INVALID');
  }

  cachedAccount = parsed;
  return parsed;
}

async function getAccessToken(): Promise<string> {
  if (cachedAccessToken && Date.now() < cachedAccessTokenExpiresAt - 60_000) {
    return cachedAccessToken;
  }

  const account = await getServiceAccount();
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64Url(JSON.stringify({
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claims}`;

  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToBytes(account.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(unsigned),
  ));
  const assertion = `${unsigned}.${base64Url(signature)}`;

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!response.ok) throw new Error('FCM_AUTH_FAILED');
  const tokenData = await response.json();
  if (typeof tokenData.access_token !== 'string' || typeof tokenData.expires_in !== 'number') {
    throw new Error('FCM_AUTH_RESPONSE_INVALID');
  }

  cachedAccessToken = tokenData.access_token;
  cachedAccessTokenExpiresAt = Date.now() + tokenData.expires_in * 1000;
  return cachedAccessToken;
}

export async function sendFcmNotification(
  registrationToken: string,
  payload: { title: string; body: string; data: Record<string, string> },
): Promise<FcmSendResult> {
  const account = await getServiceAccount();
  const accessToken = await getAccessToken();

  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token: registrationToken,
          notification: {
            title: payload.title,
            body: payload.body,
          },
          data: payload.data,
          android: { priority: 'HIGH' },
          apns: { headers: { 'apns-priority': '10' } },
        },
      }),
    },
  );

  const responseBody = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = typeof responseBody?.error?.status === 'string'
      ? responseBody.error.status
      : `FCM_HTTP_${response.status}`;
    throw new FcmSendError(code, response.status);
  }

  if (typeof responseBody?.name !== 'string') {
    throw new FcmSendError('FCM_RESPONSE_INVALID', 502);
  }

  return { messageId: responseBody.name };
}
