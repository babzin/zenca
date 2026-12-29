// Public, invitation-token-authenticated provider OTP workflow.
// Twilio Verify owns OTP generation, delivery, expiry and code-attempt controls.
// Raw codes, full phone numbers, provider response bodies and tokens are never logged.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { corsHeadersFor } from '../_shared/cors.ts';
import { sha256Hex } from '../_shared/trustedContactConsent.ts';
import {
  isApprovedVerificationResponse,
  isPendingVerificationResponse,
  isVerificationRequest,
  twilioVerificationChannel,
  twilioVerificationMethod,
} from '../_shared/trustedContactChannelVerification.ts';

function response(req: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeadersFor(req),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function originAllowed(req: Request): boolean {
  return Boolean(corsHeadersFor(req)['Access-Control-Allow-Origin']);
}

async function callTwilio(
  accountSid: string,
  authToken: string,
  serviceSid: string,
  endpoint: 'Verifications' | 'VerificationCheck',
  fields: Record<string, string>,
) {
  const body = new URLSearchParams(fields);
  const credentials = btoa(`${accountSid}:${authToken}`);
  const result = await fetch(
    `https://verify.twilio.com/v2/Services/${serviceSid}/${endpoint}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!result.ok) {
    // Do not read/log provider response bodies: they may contain contact data.
    throw new Error(`Twilio Verify request failed (${result.status})`);
  }
  return await result.json();
}

serve(async (req: Request) => {
  const cors = corsHeadersFor(req);
  if (req.method === 'OPTIONS') {
    if (!cors['Access-Control-Allow-Origin']) return new Response('Forbidden', { status: 403 });
    return new Response(null, { status: 204, headers: cors });
  }
  if (req.method !== 'POST') return response(req, { error: 'Method not allowed' }, 405);
  if (!originAllowed(req)) return new Response('Forbidden', { status: 403 });

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  const apiKeySid = Deno.env.get('TWILIO_API_KEY_SID');
  const apiKeySecret = Deno.env.get('TWILIO_API_KEY_SECRET');
  const verifyServiceSid = Deno.env.get('TWILIO_VERIFY_SERVICE_SID');
  if (!supabaseUrl || !serviceRoleKey || !apiKeySid || !apiKeySecret
    || !/^SK[a-f0-9]{32}$/i.test(apiKeySid)
    || !verifyServiceSid
    || !/^VA[a-f0-9]{32}$/i.test(verifyServiceSid)) {
    console.error('Contact channel verification provider is not configured');
    return response(req, { error: 'Phone verification is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 2048) return response(req, { error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    if (!isVerificationRequest(body)) return response(req, { error: 'Invalid verification request' }, 400);

    const tokenHash = await sha256Hex(body.token);
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: target, error: targetError } = await admin.rpc(
      'get_trusted_contact_channel_verification_target',
      { p_token_hash: tokenHash },
    );
    if (targetError) {
      console.error('Contact verification target lookup failed:', targetError.code);
      return response(req, { error: 'Could not validate this invitation' }, 503);
    }
    const channel = twilioVerificationChannel(target?.channel);
    if (!target || !channel || typeof target.trusted_contact_id !== 'string'
      || typeof target.phone_e164_snapshot !== 'string') {
      return response(req, { error: 'This invitation is invalid, expired or unavailable' }, 404);
    }

    if (body.action === 'start') {
      const phoneHash = await sha256Hex(target.phone_e164_snapshot);
      const { data: allowed, error: rateLimitError } = await admin.rpc(
        'reserve_trusted_contact_verification_send',
        { p_phone_hash: phoneHash, p_channel: channel },
      );
      if (rateLimitError) {
        console.error('Contact verification send limit check failed:', rateLimitError.code);
        return response(req, { error: 'Phone verification is temporarily unavailable' }, 503);
      }
      if (allowed !== true) {
        return response(req, { error: 'Please wait before requesting another code. The hourly verification limit may also have been reached.' }, 429);
      }
      const startResult = await callTwilio(apiKeySid, apiKeySecret, verifyServiceSid, 'Verifications', {
        To: target.phone_e164_snapshot,
        Channel: channel,
      });
      if (!isPendingVerificationResponse(startResult)) {
        return response(req, { error: 'The verification provider did not confirm that a code was sent.' }, 502);
      }
      return response(req, {
        success: true,
        status: 'code_sent',
        channel,
        phone_masked: target.phone_e164_snapshot.replace(/^.*(.{4})$/, '••••$1'),
        message: 'If the provider can deliver to this channel, a verification code has been sent.',
      });
    }

    const providerResult = await callTwilio(apiKeySid, apiKeySecret, verifyServiceSid, 'VerificationCheck', {
      To: target.phone_e164_snapshot,
      Code: body.code as string,
    });
    if (!isApprovedVerificationResponse(providerResult)) {
      return response(req, { success: false, status: 'not_verified', error: 'The code is invalid, expired or not approved.' }, 400);
    }

    const evidenceHash = await sha256Hex([
      'zenca-twilio-verify-v1',
      providerResult.sid,
      tokenHash,
      channel,
    ].join('\n'));
    const { error: recordError } = await admin.rpc(
      'record_trusted_contact_channel_verification',
      {
        p_trusted_contact_id: target.trusted_contact_id,
        p_channel: channel,
        p_phone_e164_snapshot: target.phone_e164_snapshot,
        p_verification_method: twilioVerificationMethod(channel),
        p_evidence_hash: evidenceHash,
      },
    );
    if (recordError) {
      console.error('Provider-confirmed channel verification could not be recorded:', recordError.code);
      return response(req, { error: 'Verification was approved but could not be saved. Please contact the Zenca account owner.' }, 503);
    }

    return response(req, { success: true, status: 'verified', channel });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return response(req, { error: 'The verification provider timed out. Please try again.' }, 504);
    }
    // Do not log exception messages from provider requests; they may include PII.
    return response(req, { error: 'Phone verification could not be completed. Please try again.' }, 503);
  }
});
