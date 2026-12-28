export type CorsOptions = {
  methods?: string;
  additionalOriginEnvNames?: string[];
};

function normalizeOrigin(value: string): string | null {
  const candidate = value.trim();
  if (!candidate || candidate === '*') return null;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Pure CORS builder so exact-origin behaviour can be tested without reading
 * deployment environment variables.
 */
export function buildCorsHeaders(
  req: Request,
  configuredOrigins: string[],
  methods = 'POST, OPTIONS',
): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': methods,
    'Vary': 'Origin',
    'Cache-Control': 'no-store',
  };

  const requestOrigin = normalizeOrigin(req.headers.get('Origin') ?? '');
  if (!requestOrigin) return headers;

  const allowed = new Set(
    configuredOrigins
      .map(normalizeOrigin)
      .filter((origin): origin is string => Boolean(origin)),
  );
  if (allowed.has(requestOrigin)) {
    headers['Access-Control-Allow-Origin'] = requestOrigin;
  }

  return headers;
}

/**
 * APP_ORIGIN remains the primary web origin. APP_ORIGINS adds exact,
 * comma-separated first-party origins such as the Android WebView asset
 * origin. Optional function-specific origin variables remain explicit.
 */
export function corsHeadersFor(req: Request, options: CorsOptions = {}) {
  const configuredOrigins = [
    Deno.env.get('APP_ORIGIN') ?? '',
    ...(Deno.env.get('APP_ORIGINS') ?? '').split(','),
  ];

  for (const envName of options.additionalOriginEnvNames ?? []) {
    configuredOrigins.push(...(Deno.env.get(envName) ?? '').split(','));
  }

  return buildCorsHeaders(req, configuredOrigins, options.methods ?? 'POST, OPTIONS');
}
