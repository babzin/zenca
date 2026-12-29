import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { verifyNotificationWorkerSignature } from '../_shared/notificationWorkerAuth.ts';
import {
  isTwilioMessageSid,
  isTrustedContactMessage,
  sha256Hex,
  trustedContactContentVariables,
  trustedContactMessageBody,
  twilioFailure,
  twilioSender,
} from '../_shared/trustedContactMessaging.ts';

const headers = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-notification-worker-timestamp, x-notification-worker-signature',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Vary': 'Origin',
};

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}

async function sendTwilioMessage(accountSid: string, keySid: string, keySecret: string, to: string, from: string, channel: 'sms' | 'whatsapp', body: string, contentSid: string, callbackUrl: string) {
  const credentials = btoa(`${keySid}:${keySecret}`);
  const fields: Record<string, string> = { To: to, From: from, StatusCallback: callbackUrl };
  if (channel === 'whatsapp') {
    fields.ContentSid = contentSid;
    fields.ContentVariables = body;
  } else fields.Body = body;
  const form = new URLSearchParams(fields);
  const response = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form,
      signal: AbortSignal.timeout(12_000),
    },
  );
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  return { response, data };
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  const workerSecret = Deno.env.get('TRUSTED_CONTACT_WORKER_SECRET');
  const accountSid = Deno.env.get('TWILIO_ACCOUNT_SID');
  const apiKeySid = Deno.env.get('TWILIO_API_KEY_SID');
  const apiKeySecret = Deno.env.get('TWILIO_API_KEY_SECRET');
  const smsFrom = Deno.env.get('TWILIO_SMS_FROM');
  const whatsappFrom = Deno.env.get('TWILIO_WHATSAPP_FROM');
  const callbackUrl = Deno.env.get('TWILIO_STATUS_CALLBACK_URL');
  const whatsappContentSid = Deno.env.get('TWILIO_WHATSAPP_CONTENT_SID');

  if (!supabaseUrl || !serviceRoleKey || !workerSecret || workerSecret.length < 32
    || !accountSid || !/^AC[a-f0-9]{32}$/i.test(accountSid)
    || !apiKeySid || !/^SK[a-f0-9]{32}$/i.test(apiKeySid)
    || !apiKeySecret || !smsFrom || !/^\+[1-9][0-9]{7,14}$/.test(smsFrom)
    || !whatsappFrom || !/^whatsapp:\+[1-9][0-9]{7,14}$/.test(whatsappFrom)
    || !callbackUrl || !callbackUrl.startsWith('https://')
    || !whatsappContentSid || !/^HX[a-f0-9]{32}$/i.test(whatsappContentSid)) {
    console.error('Trusted-contact messaging worker configuration is incomplete');
    return json({ error: 'Trusted-contact messaging is not configured' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 1024) return json({ error: 'Request too large' }, 413);
    const valid = await verifyNotificationWorkerSignature(
      req.headers.get('x-notification-worker-timestamp'),
      req.headers.get('x-notification-worker-signature'),
      rawBody,
      workerSecret,
    );
    if (!valid) return json({ error: 'Invalid worker signature' }, 403);
    const body = rawBody ? JSON.parse(rawBody) : {};
    const limit = Number.isInteger(body.limit) ? body.limit : 50;
    if (limit < 1 || limit > 50) return json({ error: 'limit must be between 1 and 50' }, 400);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const workerStartedAt = new Date().toISOString();
    const workerId = crypto.randomUUID();
    const { data, error } = await admin.rpc('claim_trusted_contact_alert_deliveries', {
      p_worker_id: workerId,
      p_limit: limit,
    });
    if (error) {
      console.error('Trusted-contact dispatch claim failed:', error.code);
      const { error: metricsError } = await admin.rpc('record_trusted_contact_dispatch_worker_run', {
        p_started_at: workerStartedAt, p_claimed: 0, p_accepted: 0, p_retried: 0,
        p_failed: 0, p_cancelled: 0, p_update_failures: 0, p_error_code: 'CLAIM_FAILED',
      });
      if (metricsError) console.error('Trusted-contact worker metrics could not be recorded:', metricsError.code);
      return json({ error: 'Could not claim trusted-contact deliveries' }, 500);
    }

    const deliveries = Array.isArray(data) ? data : [];
    const summary = { claimed: deliveries.length, accepted: 0, retried: 0, failed: 0, cancelled: 0, updateFailures: 0 };

    for (let index = 0; index < deliveries.length; index += 5) {
      await Promise.all(deliveries.slice(index, index + 5).map(async (raw: unknown) => {
        if (!isTrustedContactMessage(raw)) {
          summary.updateFailures += 1;
          console.error('Claimed trusted-contact delivery had an invalid shape');
          return;
        }
        const item = raw;
        try {
          const from = twilioSender(item.channel, smsFrom, whatsappFrom);
          const message = item.channel === 'whatsapp'
            ? trustedContactContentVariables(item)
            : trustedContactMessageBody(item);
          let result: Awaited<ReturnType<typeof sendTwilioMessage>>;
          try {
            result = await sendTwilioMessage(
              accountSid, apiKeySid, apiKeySecret, item.channel === 'whatsapp' ? `whatsapp:${item.phone_e164}` : item.phone_e164,
              from, item.channel, message, whatsappContentSid, callbackUrl,
            );
          } catch {
            // The request may have reached Twilio before the network failed. Do not
            // retry an ambiguous outcome automatically because that could duplicate SOS messages.
            const { data: status, error: updateError } = await admin.rpc('fail_trusted_contact_alert_delivery', {
              p_delivery_id: item.delivery_id,
              p_worker_id: workerId,
              p_error_code: 'PROVIDER_OUTCOME_UNKNOWN',
              p_permanent: true,
            });
            if (updateError) summary.updateFailures += 1;
            else if (status === 'cancelled') summary.cancelled += 1;
            else summary.failed += 1;
            return;
          }

          if (!result.response.ok) {
            const failure = twilioFailure(result.data.code, result.response.status);
            const { data: status, error: updateError } = await admin.rpc('fail_trusted_contact_alert_delivery', {
              p_delivery_id: item.delivery_id,
              p_worker_id: workerId,
              p_error_code: failure.code,
              p_permanent: failure.permanent,
            });
            if (updateError) summary.updateFailures += 1;
            else if (status === 'pending') summary.retried += 1;
            else if (status === 'cancelled') summary.cancelled += 1;
            else summary.failed += 1;
            return;
          }

          if (!isTwilioMessageSid(result.data.sid)) {
            const { error: updateError } = await admin.rpc('fail_trusted_contact_alert_delivery', {
              p_delivery_id: item.delivery_id,
              p_worker_id: workerId,
              p_error_code: 'PROVIDER_RESPONSE_UNKNOWN',
              p_permanent: true,
            });
            if (updateError) summary.updateFailures += 1;
            else summary.failed += 1;
            return;
          }

          const { data: completed, error: completeError } = await admin.rpc('complete_trusted_contact_alert_delivery', {
            p_delivery_id: item.delivery_id,
            p_worker_id: workerId,
            p_provider_message_id_hash: await sha256Hex(result.data.sid),
          });
          if (completeError || completed !== true) {
            summary.updateFailures += 1;
            console.error('Trusted-contact provider acceptance could not be recorded:', completeError?.code ?? 'LOCK_NOT_OWNED');
          } else summary.accepted += 1;
        } catch (error) {
          const { data: status, error: updateError } = await admin.rpc('fail_trusted_contact_alert_delivery', {
            p_delivery_id: item.delivery_id,
            p_worker_id: workerId,
            p_error_code: 'WORKER_PROCESSING_ERROR',
            p_permanent: true,
          });
          if (updateError) summary.updateFailures += 1;
          else if (status === 'cancelled') summary.cancelled += 1;
          else summary.failed += 1;
          console.error('Trusted-contact delivery processing failed:', error instanceof Error ? error.name : 'unknown');
        }
      }));
    }
    const { error: metricsError } = await admin.rpc('record_trusted_contact_dispatch_worker_run', {
      p_started_at: workerStartedAt, p_claimed: summary.claimed, p_accepted: summary.accepted,
      p_retried: summary.retried, p_failed: summary.failed, p_cancelled: summary.cancelled,
      p_update_failures: summary.updateFailures,
      p_error_code: summary.updateFailures > 0 ? 'DELIVERY_STATE_UPDATE_FAILED' : null,
    });
    if (metricsError) {
      console.error('Trusted-contact worker metrics could not be recorded:', metricsError.code);
      summary.updateFailures += 1;
    }
    if (summary.failed > 0 || summary.updateFailures > 0) {
      console.warn('Trusted-contact dispatch needs operator attention:', JSON.stringify({
        failed: summary.failed, updateFailures: summary.updateFailures, retried: summary.retried,
      }));
    }
    return json({ success: true, ...summary });
  } catch {
    console.error('Trusted-contact messaging worker failed');
    return json({ error: 'Trusted-contact messaging worker failed' }, 500);
  }
});
