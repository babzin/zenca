import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.112.2';
import { corsHeadersFor } from '../_shared/cors.ts';

function json(req: Request, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeadersFor(req),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeadersFor(req) });
  if (req.method !== 'POST') return json(req, { error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json(req, { error: 'Authentication required' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? Deno.env.get('URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error('Trusted-contact eligibility environment is incomplete');
    return json(req, { error: 'Consent status is temporarily unavailable' }, 503);
  }

  try {
    const rawBody = await req.text();
    if (rawBody.length > 4096) return json(req, { error: 'Request too large' }, 413);
    const body = JSON.parse(rawBody);
    const contactIds = body?.contact_ids;

    if (!Array.isArray(contactIds) || contactIds.length < 1 || contactIds.length > 20
      || !contactIds.every(isUuid) || new Set(contactIds).size !== contactIds.length) {
      return json(req, { error: 'Provide between one and twenty unique trusted-contact IDs' }, 400);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser();
    if (authError || !authData.user) return json(req, { error: 'Invalid or expired session' }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: rateLimit, error: rateLimitError } = await admin.rpc('consume_rate_limit', {
      p_user_id: authData.user.id,
      p_action: 'trusted_contact_consent_check',
      p_limit: 60,
      p_window_seconds: 60,
    });
    if (rateLimitError) return json(req, { error: 'Consent status is temporarily unavailable' }, 503);
    if (rateLimit?.allowed !== true) {
      return json(req, { error: 'Consent checks are arriving too quickly.', retry_after: rateLimit.retry_after }, 429);
    }

    const { data: ownedContacts, error: contactsError } = await admin
      .from('trusted_contacts')
      .select('id, phone')
      .eq('user_id', authData.user.id)
      .in('id', contactIds);
    if (contactsError) return json(req, { error: 'Could not verify trusted-contact ownership' }, 503);

    const ownedById = new Map((ownedContacts || []).map((contact) => [contact.id, contact]));
    if (ownedById.size !== contactIds.length || contactIds.some((id: string) => !ownedById.has(id))) {
      return json(req, { error: 'One or more contacts do not belong to this account' }, 403);
    }

    const eligibility: Record<string, { sms: boolean; whatsapp: boolean; phone: string }> = {};
    for (const contactId of contactIds as string[]) {
      const [sms, whatsapp] = await Promise.all([
        admin.rpc('is_trusted_contact_channel_eligible', {
          p_trusted_contact_id: contactId,
          p_channel: 'sms',
        }),
        admin.rpc('is_trusted_contact_channel_eligible', {
          p_trusted_contact_id: contactId,
          p_channel: 'whatsapp',
        }),
      ]);
      if (sms.error || whatsapp.error) {
        console.error('Trusted-contact eligibility check failed');
        return json(req, { error: 'Consent status is temporarily unavailable' }, 503);
      }
      eligibility[contactId] = {
        sms: sms.data === true,
        whatsapp: whatsapp.data === true,
        phone: ownedById.get(contactId)?.phone || '',
      };
    }

    return json(req, { success: true, eligibility });
  } catch (error) {
    console.error('Trusted-contact eligibility request failed:', error instanceof Error ? error.message : 'unknown');
    return json(req, { error: 'Invalid consent eligibility request' }, 400);
  }
});
