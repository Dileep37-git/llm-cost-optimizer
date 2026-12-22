import { clientIp, parseJsonBody, resolvePublicBaseUrl } from '../src/server/http.js';
import {
  createResendTransport,
  handleLeadRequest,
  LEAD_DAILY_MAX,
  LEAD_RATE_LIMIT,
  type EmailTransport,
} from '../src/server/lead.js';
import { createReportStore } from '../src/server/report.js';
import {
  createAsyncDailyCounter,
  createAsyncRateLimiter,
  createServerStoreFromEnv,
} from '../src/server/store.js';

/**
 * Vercel endpoint for lead capture (Day 5):
 *   POST /api/lead {"reportId", "email", "company"?}
 *     -> 200 {"ok": true, "emailStatus": "sent" | "not_configured" | "send_failed"}
 *
 * The email is sent through Resend only when RESEND_API_KEY and
 * LEAD_FROM_EMAIL are set; otherwise the lead is saved and the
 * response says email is not configured yet — never a faked send.
 * Validation, storage and the email payload live in
 * src/server/lead.ts (unit-tested with a fake transport).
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

const store = createServerStoreFromEnv(process.env);
const reportStore = createReportStore(store);
const limiter = createAsyncRateLimiter(store, { ...LEAD_RATE_LIMIT, prefix: 'lead' });
const dailyCounter = createAsyncDailyCounter(store, { maxPerDay: LEAD_DAILY_MAX, prefix: 'lead' });

function buildEmailTransport(): EmailTransport | null {
  const key = process.env.RESEND_API_KEY;
  if (!key || !process.env.LEAD_FROM_EMAIL) return null;
  return createResendTransport(key);
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const result = await handleLeadRequest(
    { method: req.method ?? 'GET', body: parseJsonBody(req.body), ip: clientIp(req) },
    {
      reportStore,
      limiter,
      dailyCounter,
      emailTransport: buildEmailTransport(),
      fromEmail: process.env.LEAD_FROM_EMAIL,
      notifyEmail: process.env.LEAD_NOTIFY_EMAIL,
      publicBaseUrl: resolvePublicBaseUrl(process.env, req.headers),
    },
  );
  res.status(result.status).json(result.json);
}
