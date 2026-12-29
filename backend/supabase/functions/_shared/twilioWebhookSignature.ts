export async function validateTwilioWebhookSignature(url: string, params: URLSearchParams, signature: string, authToken: string): Promise<boolean> {
  if (!url.startsWith('https://') || !signature || !authToken) return false;
  const grouped = new Map<string, string[]>();
  params.forEach((value, key) => grouped.set(key, [...(grouped.get(key) ?? []), value]));
  let payload = url;
  for (const key of [...grouped.keys()].sort()) payload += key + grouped.get(key)!.sort().join('');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(authToken), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const expected = btoa(String.fromCharCode(...new Uint8Array(digest)));
  const left = new TextEncoder().encode(expected);
  const right = new TextEncoder().encode(signature);
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index];
  return difference === 0;
}
