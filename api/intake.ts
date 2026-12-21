import {
  createDailyCap,
  createGeminiTransport,
  createOpenRouterTransport,
  createRateLimiter,
  handleIntakeRequest,
  type LlmTransport,
} from '../src/server/intakeHandler';

/**
 * Vercel serverless endpoint for the plain-English intake (Day 4):
 * POST /api/intake  {"text": "..."}  ->  {"lines": [...]}
 *
 * This file is deliberately thin: it reads the API key from the
 * environment, picks the provider adapter, extracts the client IP, and
 * delegates everything else to handleIntakeRequest (unit-tested in
 * src/server/intakeHandler.test.ts).
 *
 * Secrets: the key comes only from server environment variables
 * (GEMINI_API_KEY, or OPENROUTER_API_KEY with LLM_PROVIDER=openrouter).
 * It is never returned in a response, never logged, and never reaches
 * the browser bundle — this file and src/server/ are not imported by
 * the client entry point.
 *
 * Day 5 note: the rate limiter and daily cap below are module-level
 * in-memory counters. Serverless instances are ephemeral, so Day 5 must
 * replace them with a persistent store (Upstash Redis or the report
 * database) to make the $5/day bound global across instances.
 */

interface VercelRequest {
  method?: string;
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status(code: number): VercelResponse;
  json(body: unknown): void;
}

function buildTransport(): LlmTransport | null {
  const provider = (process.env.LLM_PROVIDER ?? 'gemini').toLowerCase();
  if (provider === 'openrouter') {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) return null;
    return createOpenRouterTransport(key, process.env.LLM_MODEL ?? undefined);
  }
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  return createGeminiTransport(key, process.env.LLM_MODEL ?? undefined);
}

// Module-level singletons: shared across warm invocations of this
// instance (see the Day 5 persistent-store note above).
const rateLimiter = createRateLimiter();
const dailyCap = createDailyCap();

function clientIp(req: VercelRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  return first?.split(',')[0]?.trim() || 'unknown';
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  let body: unknown = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body) as unknown;
    } catch {
      body = undefined;
    }
  }

  const result = await handleIntakeRequest(
    { method: req.method ?? 'GET', body, ip: clientIp(req) },
    { transport: buildTransport(), rateLimiter, dailyCap },
  );
  res.status(result.status).json(result.json);
}
