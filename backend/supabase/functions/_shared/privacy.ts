export function redactSensitiveText(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, '[redacted bearer token]')
    .replace(/\b(?:access_token|refresh_token|fcm_token|api[_-]?key|password)\s*[:=]\s*["']?[^,\s"'&]+/gi, '[redacted credential]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[redacted token]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, '[redacted id]')
    .replace(/-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/g, '[redacted coordinates]')
    .replace(/https?:\/\/[^\s]+/gi, '[redacted url]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted email]')
    .replace(/\+?\d[\d ()-]{7,}\d/g, '[redacted phone]')
    .replace(/[\r\n\t\u0000-\u001f]+/g, ' ')
    .slice(0, 1000);
}

const allowedMetadataKeys = new Set([
  'code', 'operation', 'component', 'route', 'status', 'build', 'environment',
]);

export function sanitizeErrorMetadata(value: unknown): Record<string, string | number | boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, string | number | boolean> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (!allowedMetadataKeys.has(key)) continue;
    if (typeof item === 'string') result[key] = redactSensitiveText(item).slice(0, 120);
    else if (typeof item === 'number' && Number.isFinite(item)) result[key] = item;
    else if (typeof item === 'boolean') result[key] = item;
  }
  return result;
}
