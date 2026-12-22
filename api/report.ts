import { clientIp, parseJsonBody } from '../src/server/http.js';
import {
  createReportStore,
  handleReportRequest,
  REPORT_CREATE_DAILY_MAX,
  REPORT_CREATE_RATE_LIMIT,
  REPORT_READ_RATE_LIMIT,
} from '../src/server/report.js';
import {
  createAsyncDailyCounter,
  createAsyncRateLimiter,
  createServerStoreFromEnv,
} from '../src/server/store.js';

/**
 * Vercel endpoint for saved reports (Day 5):
 *   POST /api/report  {"lines": [...]}  ->  201 {"id", "url", "report"}
 *   GET  /api/report?id=<id>            ->  200 {"report": <public view>}
 *
 * Thin wrapper: storage, validation, server-side recompute and the
 * privacy projection all live in src/server/report.ts (unit-tested).
 * Storage is Upstash Redis when configured; the in-memory fallback is
 * local/demo only and the response says so (persistentStorage: false)
 * so the UI can label it honestly.
 */

interface VercelRequest {
  method?: string;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status(code: number): VercelResponse;
  json(body: unknown): void;
}

const store = createServerStoreFromEnv(process.env);
const reportStore = createReportStore(store);
const createLimiter = createAsyncRateLimiter(store, { ...REPORT_CREATE_RATE_LIMIT, prefix: 'report-create' });
const readLimiter = createAsyncRateLimiter(store, { ...REPORT_READ_RATE_LIMIT, prefix: 'report-read' });
const createDailyCounter = createAsyncDailyCounter(store, {
  maxPerDay: REPORT_CREATE_DAILY_MAX,
  prefix: 'report-create',
});

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const rawId = req.query?.id;
  const result = await handleReportRequest(
    {
      method: req.method ?? 'GET',
      body: parseJsonBody(req.body),
      id: Array.isArray(rawId) ? rawId[0] : rawId,
      ip: clientIp(req),
    },
    {
      reportStore,
      createLimiter,
      readLimiter,
      createDailyCounter,
      persistentStorage: store.persistent,
    },
  );
  res.status(result.status).json(result.json);
}
