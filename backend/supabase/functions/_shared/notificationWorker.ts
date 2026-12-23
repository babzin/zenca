export type NotificationWorkerResult = {
  ok: boolean;
  status?: number;
  data?: Record<string, unknown>;
  error?: string;
};

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function invokeNotificationWorker(
  supabaseUrl: string,
  limit = 50,
): Promise<NotificationWorkerResult> {
  const secret = Deno.env.get('NOTIFICATION_WORKER_SECRET');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  if (!secret || secret.length < 32) {
    return { ok: false, error: 'NOTIFICATION_WORKER_SECRET_NOT_CONFIGURED' };
  }
  const body = JSON.stringify({ limit });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = await hmacHex(secret, `${timestamp}.${body}`);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-notification-worker-timestamp': timestamp,
    'x-notification-worker-signature': signature,
  };
  if (anonKey) headers.apikey = anonKey;

  try {
    const response = await fetch(`${supabaseUrl.replace(/\/$/, '')}/functions/v1/process-notification-queue`, {
      method: 'POST',
      headers,
      body,
    });
    const data = await response.json().catch(() => ({})) as Record<string, unknown>;
    return response.ok
      ? { ok: true, status: response.status, data }
      : { ok: false, status: response.status, data, error: 'NOTIFICATION_WORKER_REJECTED' };
  } catch {
    return { ok: false, error: 'NOTIFICATION_WORKER_UNREACHABLE' };
  }
}
