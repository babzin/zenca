// Public, token-authenticated contact consent endpoint.
// The bearer token is accepted only in the POST body; it is never placed in a URL query or logged.
import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { corsHeadersFor } from '../_shared/cors.ts';
import {
  createConsentEvidenceHash,
  isConsentToken,
  sha256Hex,
} from '../_shared/trustedContactConsent.ts';

type ConsentAction = 'preview' | 'accept' | 'decline' | 'withdraw';

function response(
  req: Request,
  body: Record<string, unknown>,
  status = 200,
) {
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
  if (!supabaseUrl || !serviceRoleKey) {
    console.error('Trusted contact consent endpoint is not configured');
    return response(req, { error: 'Consent confirmation is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 2048) return response(req, { error: 'Request too large' }, 413);

    const body = JSON.parse(rawBody);
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || !isConsentToken(body.token)
      || !['preview', 'accept', 'decline', 'withdraw'].includes(body.action)) {
      return response(req, { error: 'Invalid consent request' }, 400);
    }

    const action = body.action as ConsentAction;
    const tokenHash = await sha256Hex(body.token);
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: invite, error: previewError } = await admin.rpc(
      'get_trusted_contact_consent_invite',
      { p_token_hash: tokenHash },
    );
    if (previewError) {
      console.error('Trusted contact consent preview failed:', previewError.code);
      return response(req, { error: 'Could not validate this consent link' }, 503);
    }
    if (!invite) return response(req, { error: 'This consent link is invalid or unavailable' }, 404);

    if (action === 'preview') {
      return response(req, { success: true, invite });
    }

    const canProceed = action === 'withdraw'
      ? invite.can_withdraw === true
      : invite.can_accept === true;
    if (!canProceed) {
      return response(req, {
        error: 'This consent link can no longer accept that decision',
        status: invite.status,
      }, 409);
    }

    const recordedAt = new Date().toISOString();
    const evidenceHash = await createConsentEvidenceHash(
      tokenHash,
      action,
      String(invite.consent_version),
      recordedAt,
    );

    const { data: result, error: resolveError } = await admin.rpc(
      'resolve_trusted_contact_consent_invite',
      {
        p_token_hash: tokenHash,
        p_action: action,
        p_consent_version: invite.consent_version,
        p_evidence_hash: evidenceHash,
      },
    );
    if (resolveError) {
      if (resolveError.code === '22023') {
        return response(req, { error: 'This consent link is expired or no longer valid' }, 409);
      }
      console.error('Trusted contact consent decision failed:', resolveError.code);
      return response(req, { error: 'Could not save this consent decision' }, 503);
    }

    return response(req, { success: true, ...result });
  } catch {
    // Never log request bodies, bearer tokens, phone numbers or contact details.
    return response(req, { error: 'Invalid consent request' }, 400);
  }
});
