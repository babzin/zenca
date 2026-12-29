import { validateTwilioWebhookSignature } from './twilioWebhookSignature.ts';

Deno.test('validates Twilio signatures against the exact HTTPS callback URL and sorted fields', async () => {
  const url = 'https://example.supabase.co/functions/v1/trusted-contact-message-status';
  const token = 'test-account-auth-token';
  const params = new URLSearchParams({ AccountSid: 'AC123', MessageSid: 'SM123', MessageStatus: 'delivered' });
  const payload = url + 'AccountSidAC123MessageSidSM123MessageStatusdelivered';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(token), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const signature = btoa(String.fromCharCode(...new Uint8Array(digest)));
  if (!await validateTwilioWebhookSignature(url, params, signature, token)) throw new Error('valid signature rejected');
  if (await validateTwilioWebhookSignature(url + '?changed=1', params, signature, token)) throw new Error('different URL accepted');
  if (await validateTwilioWebhookSignature(url, params, signature, 'wrong-token')) throw new Error('wrong token accepted');
});

Deno.test('sorts values for repeated form parameters deterministically', async () => {
  const url = 'https://example.supabase.co/callback';
  const token = 'another-token';
  const params = new URLSearchParams();
  params.append('Tag', 'z');
  params.append('Tag', 'a');
  params.append('MessageStatus', 'sent');
  const payload = url + 'MessageStatussentTaga z'.replace(' ', '');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(token), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const signature = btoa(String.fromCharCode(...new Uint8Array(digest)));
  if (!await validateTwilioWebhookSignature(url, params, signature, token)) throw new Error('repeated parameter signature rejected');
});
