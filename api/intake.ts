import {
  createGeminiTransport,
  createOpenRouterTransport,
  DAILY_MAX_ESTIMATED_COST_USD,
  DAILY_MAX_REQUESTS,
  handleIntakeRequest,
  RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_WINDOW_MS,
  type LlmTransport,
} from '../src/server/intakeHandler.js';
import {
  createAsyncDailyCap,
  createAsyncRateLimiter,
  createServerStoreFromEnv,
} from '../src/server/store.js';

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
 * Day 5: the rate limiter and daily cap run on the shared async store
 * (Upstash Redis when configured, so the $5/day bound is global across
 * serverless instances; in-memory local/demo fallback otherwise — see
 * src/server/store.ts).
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

// Module-level singletons: the store is shared across warm invocations
// of this instance; with Upstash configured the counters themselves
// live in Redis, so they are global across instances too.
const store = createServerStoreFromEnv(process.env);
const rateLimiter = createAsyncRateLimiter(store, {
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequests: RATE_LIMIT_MAX_REQUESTS,
  prefix: 'intake',
});
const dailyCap = createAsyncDailyCap(store, {
  maxRequests: DAILY_MAX_REQUESTS,
  maxEstimatedCostUsd: DAILY_MAX_ESTIMATED_COST_USD,
  prefix: 'intake',
});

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
