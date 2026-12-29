export const CONSENT_TOKEN_PATTERN = /^[0-9a-f]{64}$/i;
const CONSENT_ACTIONS = new Set(['accept', 'decline', 'withdraw']);

export function isConsentToken(value: unknown): value is string {
  return typeof value === 'string' && CONSENT_TOKEN_PATTERN.test(value);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function createConsentEvidenceHash(
  tokenHash: string,
  action: string,
  consentVersion: string,
  recordedAt: string,
): Promise<string> {
  if (!/^[0-9a-f]{64}$/.test(tokenHash)
    || !CONSENT_ACTIONS.has(action)
    || !/^[a-zA-Z0-9._-]{1,64}$/.test(consentVersion)
    || !Number.isFinite(Date.parse(recordedAt))) {
    throw new Error('Invalid consent evidence input');
  }

  const canonicalEvidence = [
    'zenca-contact-consent',
    tokenHash,
    action,
    consentVersion,
    new Date(recordedAt).toISOString(),
  ].join('\n');
  return sha256Hex(canonicalEvidence);
}
