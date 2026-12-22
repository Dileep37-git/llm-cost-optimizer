import { resolvePublicBaseUrl } from '../src/server/http.js';
import { createReportStore } from '../src/server/report.js';
import { handleShareRequest } from '../src/server/share.js';
import { createServerStoreFromEnv } from '../src/server/store.js';

/**
 * Crawler preview for share links (Day 5). vercel.json rewrites
 * /r/:id here; the response carries per-report OG/Twitter meta and
 * redirects human visitors into the SPA report view (/?r=:id). See
 * src/server/share.ts for the honest routing note.
 */

interface VercelRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status(code: number): VercelResponse;
  setHeader(name: string, value: string): void;
  send(body: string): void;
}

const store = createServerStoreFromEnv(process.env);
const reportStore = createReportStore(store);

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const rawId = req.query?.id;
  const result = await handleShareRequest(Array.isArray(rawId) ? rawId[0] : rawId, {
    reportStore,
    publicBaseUrl: resolvePublicBaseUrl(process.env, req.headers),
  });
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.status(result.status).send(result.html);
}
