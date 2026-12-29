import { createNotificationWorkerSignature } from './notificationWorkerAuth.ts';

export async function invokeTrustedContactMessagingWorker(supabaseUrl: string, limit = 50) {
  const secret = Deno.env.get('TRUSTED_CONTACT_WORKER_SECRET');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  if (!secret || secret.length < 32) return { ok: false, error: 'TRUSTED_CONTACT_WORKER_NOT_CONFIGURED' };
  const body = JSON.stringify({ limit });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = await createNotificationWorkerSignature(secret, timestamp, body);
  try {
    const response = await fetch(`${supabaseUrl.replace(/\/$/, '')}/functions/v1/process-trusted-contact-dispatch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-notification-worker-timestamp': timestamp,
        'x-notification-worker-signature': signature,
        ...(anonKey ? { apikey: anonKey } : {}),
      },
      body,
    });
    const data = await response.json().catch(() => ({}));
    return response.ok
      ? { ok: true, data: data as Record<string, unknown> }
      : { ok: false, error: 'TRUSTED_CONTACT_WORKER_REJECTED' };
  } catch {
    return { ok: false, error: 'TRUSTED_CONTACT_WORKER_UNREACHABLE' };
  }
}
