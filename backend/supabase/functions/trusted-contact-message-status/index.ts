import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { sha256Hex, isTwilioMessageSid } from '../_shared/trustedContactMessaging.ts';
import { validateTwilioWebhookSignature } from '../_shared/twilioWebhookSignature.ts';

serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const authToken = Deno.env.get('TWILIO_AUTH_TOKEN');
  const expectedAccountSid = Deno.env.get('TWILIO_ACCOUNT_SID');
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  const configuredCallbackUrl = Deno.env.get('TWILIO_STATUS_CALLBACK_URL');
  if (!authToken || !expectedAccountSid || !supabaseUrl || !serviceRoleKey
    || !configuredCallbackUrl || !configuredCallbackUrl.startsWith('https://')) {
    return new Response('Webhook unavailable', { status: 503 });
  }

  try {
    const raw = await req.text();
    if (raw.length > 16_384) return new Response('Request too large', { status: 413 });
    const params = new URLSearchParams(raw);
    const signature = req.headers.get('X-Twilio-Signature') ?? '';
    const canonicalUrl = configuredCallbackUrl;
    if (!await validateTwilioWebhookSignature(canonicalUrl, params, signature, authToken)) {
      return new Response('Forbidden', { status: 403 });
    }
    if (params.get('AccountSid') !== expectedAccountSid) return new Response('Forbidden', { status: 403 });
    const sid = params.get('MessageSid');
    const status = params.get('MessageStatus');
    if (!isTwilioMessageSid(sid) || !status || !['queued', 'sending', 'sent', 'delivered', 'failed', 'undelivered'].includes(status)) {
      return new Response('Invalid callback', { status: 400 });
    }
    const providerError = params.get('ErrorCode');
    const errorCode = providerError && /^\d{1,6}$/.test(providerError) ? `TWILIO_${providerError}` : null;
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await admin.rpc('record_trusted_contact_alert_delivery_status', {
      p_provider_message_id_hash: await sha256Hex(sid),
      p_provider_status: status,
      p_error_code: errorCode,
    });
    if (error) {
      console.error('Trusted-contact delivery status update failed:', error.code);
      return new Response('Webhook processing failed', { status: 503 });
    }
    return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return new Response('Webhook processing failed', { status: 503 });
  }
});
