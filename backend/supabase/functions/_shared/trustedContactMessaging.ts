export type TrustedContactMessage = {
  delivery_id: string;
  alert_id: string;
  channel: 'sms' | 'whatsapp';
  phone_e164: string;
  owner_display_name: string;
  alert_category: string;
  alert_created_at: string;
  map_url: string;
  attempt_count: number;
};

const categories: Record<string, string> = {
  kidnapping: 'Kidnapping',
  banditry: 'Banditry',
  terrorism: 'Security threat',
  accident: 'Accident',
  other: 'Emergency',
};

export function isTrustedContactMessage(value: unknown): value is TrustedContactMessage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.delivery_id === 'string'
    && /^[0-9a-f-]{36}$/i.test(item.delivery_id)
    && typeof item.alert_id === 'string'
    && /^[0-9a-f-]{36}$/i.test(item.alert_id)
    && (item.channel === 'sms' || item.channel === 'whatsapp')
    && typeof item.phone_e164 === 'string'
    && /^\+[1-9][0-9]{7,14}$/.test(item.phone_e164)
    && typeof item.owner_display_name === 'string'
    && typeof item.alert_category === 'string'
    && typeof item.alert_created_at === 'string'
    && typeof item.map_url === 'string'
    && /^https:\/\/maps\.google\.com\/\?q=-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(item.map_url)
    && Number.isInteger(item.attempt_count);
}

export function trustedContactContentVariables(item: TrustedContactMessage): string {
  const name = item.owner_display_name.replace(/[<>\r\n]/g, ' ').trim().slice(0, 80) || 'A Zenca user';
  const category = categories[item.alert_category] ?? 'Emergency';
  const timestamp = new Date(item.alert_created_at);
  const when = Number.isNaN(timestamp.getTime()) ? 'just now' : timestamp.toISOString();
  return JSON.stringify({ '1': name, '2': category, '3': item.map_url, '4': when });
}

export function trustedContactMessageBody(item: TrustedContactMessage): string {
  const name = item.owner_display_name.replace(/[<>\r\n]/g, ' ').trim().slice(0, 80) || 'A Zenca user';
  const category = categories[item.alert_category] ?? 'Emergency';
  const timestamp = new Date(item.alert_created_at);
  const when = Number.isNaN(timestamp.getTime()) ? 'just now' : timestamp.toISOString();
  return [
    'Zenca emergency alert.',
    `${name} has triggered an emergency alert (${category}).`,
    `Last reported location: ${item.map_url}`,
    `Alert time: ${when}.`,
    'Please contact them and follow your local emergency procedures. Zenca is not an emergency service.',
  ].join(' ');
}

export function twilioSender(channel: 'sms' | 'whatsapp', smsFrom: string, whatsappFrom: string): string {
  if (channel === 'sms') {
    if (!/^\+[1-9][0-9]{7,14}$/.test(smsFrom)) throw new Error('SMS sender is not configured');
    return smsFrom;
  }
  if (!/^whatsapp:\+[1-9][0-9]{7,14}$/.test(whatsappFrom)) {
    throw new Error('WhatsApp sender is not configured');
  }
  return whatsappFrom;
}

export function isTwilioMessageSid(value: unknown): value is string {
  return typeof value === 'string' && /^SM[a-f0-9]{32}$/i.test(value);
}

export type NormalizedTwilioStatus = 'queued' | 'sending' | 'sent' | 'delivered' | 'failed' | 'undelivered';

export function normalizeTwilioMessageStatus(value: unknown): NormalizedTwilioStatus | null {
  if (value === 'read') return 'delivered';
  if (value === 'queued' || value === 'sending' || value === 'sent'
    || value === 'delivered' || value === 'failed' || value === 'undelivered') return value;
  return null;
}

export function twilioFailure(errorCode: unknown, status: number): { code: string; permanent: boolean } {
  const code = typeof errorCode === 'number' || (typeof errorCode === 'string' && /^\d{1,6}$/.test(errorCode))
    ? String(errorCode)
    : '';
  if (status === 429 || status >= 500) return { code: 'TWILIO_TEMPORARY_ERROR', permanent: false };
  if (status >= 400 && status < 500) return { code: code ? `TWILIO_${code}` : 'TWILIO_REJECTED', permanent: true };
  return { code: 'TWILIO_UNKNOWN_ERROR', permanent: true };
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
