export const CHANNEL_VERIFICATION_ACTIONS = new Set(['start', 'check']);

export function isVerificationRequest(value: unknown): value is {
  token: string;
  action: 'start' | 'check';
  code?: string;
} {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const request = value as Record<string, unknown>;
  if (typeof request.token !== 'string' || !/^[0-9a-f]{64}$/i.test(request.token)) return false;
  if (typeof request.action !== 'string' || !CHANNEL_VERIFICATION_ACTIONS.has(request.action)) return false;
  if (request.action === 'check' && (typeof request.code !== 'string' || !/^\d{4,10}$/.test(request.code))) return false;
  if (request.action === 'start' && request.code !== undefined) return false;
  return true;
}

export function twilioVerificationChannel(channel: unknown): 'sms' | 'whatsapp' | null {
  return channel === 'sms' || channel === 'whatsapp' ? channel : null;
}

export function twilioVerificationMethod(channel: 'sms' | 'whatsapp'): 'sms_otp' | 'whatsapp_otp' {
  return channel === 'sms' ? 'sms_otp' : 'whatsapp_otp';
}

export function isApprovedVerificationResponse(value: unknown): value is { status: 'approved'; sid: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const response = value as Record<string, unknown>;
  return response.status === 'approved'
    && typeof response.sid === 'string'
    && /^VE[a-f0-9]{32}$/i.test(response.sid);
}

export function isPendingVerificationResponse(value: unknown): value is { status: 'pending'; sid: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const response = value as Record<string, unknown>;
  return response.status === 'pending'
    && typeof response.sid === 'string'
    && /^VE[a-f0-9]{32}$/i.test(response.sid);
}
