export async function createNotificationWorkerSignature(
  secret: string,
  timestamp: string,
  rawBody: string,
): Promise<string> {
  if (secret.length < 32) throw new Error('WORKER_SECRET_TOO_SHORT');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestamp}.${rawBody}`),
  );
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function verifyNotificationWorkerSignature(
  timestamp: string | null,
  signature: string | null,
  rawBody: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!timestamp || !signature || secret.length < 32) return false;
  const timestampSeconds = Number(timestamp);
  if (!Number.isInteger(timestampSeconds) || Math.abs(nowSeconds - timestampSeconds) > 60) return false;
  if (!/^[0-9a-f]{64}$/i.test(signature)) return false;

  const signatureBytes = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) {
    signatureBytes[index] = Number.parseInt(signature.slice(index * 2, index * 2 + 2), 16);
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  return crypto.subtle.verify(
    'HMAC',
    key,
    signatureBytes,
    new TextEncoder().encode(`${timestamp}.${rawBody}`),
  );
}
