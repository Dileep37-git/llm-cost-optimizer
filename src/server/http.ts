/**
 * Small HTTP helpers shared by the Day 5 api/ wrappers: client IP
 * extraction, JSON body parsing, and the public base URL used in
 * share links, OG meta and lead emails.
 */

export interface HeaderBag {
  headers: Record<string, string | string[] | undefined>;
}

function firstHeader(headers: HeaderBag['headers'], name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/** First hop of x-forwarded-for (Vercel sets it), else "unknown". */
export function clientIp(req: HeaderBag): string {
  const forwarded = firstHeader(req.headers, 'x-forwarded-for');
  return forwarded?.split(',')[0]?.trim() || 'unknown';
}

/** Vercel may hand us a parsed object or a raw string; normalise both. */
export function parseJsonBody(body: unknown): unknown {
  if (typeof body !== 'string') return body;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Absolute base for share/OG/email links. PUBLIC_BASE_URL wins when
 * set (production); otherwise the request's own host is used, which
 * keeps preview deployments and `vercel dev` correct without config.
 */
export function resolvePublicBaseUrl(
  env: Record<string, string | undefined>,
  headers: HeaderBag['headers'],
): string {
  const configured = env.PUBLIC_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const host = firstHeader(headers, 'x-forwarded-host') ?? firstHeader(headers, 'host');
  const proto = firstHeader(headers, 'x-forwarded-proto') ?? 'https';
  return host ? `${proto}://${host}` : 'http://localhost:5173';
}
