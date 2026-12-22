import type { PublicReport } from '../engine/reportTypes.js';
import { isValidReportId, toPublicReport, type ReportStore } from './report.js';

/**
 * Share-page crawler preview (Day 5, brief requirement 5).
 *
 * Routing, honestly: Vercel rewrites cannot cleanly split crawlers
 * from humans by user agent, so vercel.json rewrites every /r/:id to
 * /api/share?id=:id. This handler returns a tiny HTML page carrying
 * the per-report Open Graph / Twitter meta (built from the real,
 * server-recomputed numbers) and immediately sends human visitors on
 * to the SPA report view at /?r=:id via meta-refresh + a JS redirect
 * + a visible link (so it still works with JS off). Crawlers read the
 * meta tags and stop; humans land on the full report. The cost is one
 * extra hop for humans, documented in ARCHITECTURE.md.
 *
 * A missing/expired report returns 404 with generic TokenTrim meta
 * and a link home — never another report's numbers.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(value: number): string {
  return `$${value.toFixed(2)}`;
}

export interface ShareMeta {
  title: string;
  description: string;
  ogImageUrl: string;
  canonicalUrl: string;
  redirectUrl: string;
}

const GENERIC_TITLE = 'TokenTrim — LLM Cost Optimizer by Meterline';
const GENERIC_DESCRIPTION =
  'See what your LLM workload costs today and how much cheaper models, caching, batch pricing and routing could save.';

/** Meta for one report (or the generic fallback when report is null). */
export function buildShareMeta(report: PublicReport | null, baseUrl: string): ShareMeta {
  const base = baseUrl.replace(/\/+$/, '');
  if (!report) {
    return {
      title: GENERIC_TITLE,
      description: GENERIC_DESCRIPTION,
      ogImageUrl: `${base}/api/og`,
      canonicalUrl: `${base}/`,
      redirectUrl: `${base}/`,
    };
  }
  const { totals } = report;
  const title = `TokenTrim report: save ${formatMoney(totals.totalMonthlySaving)}/month`;
  const description =
    totals.totalMonthlySaving > 0
      ? `From ${formatMoney(totals.totalCurrentMonthly)}/month to ${formatMoney(totals.totalOptimisedMonthly)}/month — a modelled saving of ${formatMoney(totals.totalAnnualSaving)} a year. See the line-by-line breakdown.`
      : `A TokenTrim workload report: ${formatMoney(totals.totalCurrentMonthly)}/month today, with the line-by-line breakdown of what could change it.`;
  return {
    title,
    description,
    ogImageUrl: `${base}/api/og?id=${encodeURIComponent(report.id)}`,
    canonicalUrl: `${base}/r/${encodeURIComponent(report.id)}`,
    redirectUrl: `${base}/?r=${encodeURIComponent(report.id)}`,
  };
}

/** The full share HTML page: meta for crawlers, redirect for humans. */
export function buildShareHtml(report: PublicReport | null, baseUrl: string): string {
  const meta = buildShareMeta(report, baseUrl);
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const ogImage = escapeHtml(meta.ogImageUrl);
  const canonical = escapeHtml(meta.canonicalUrl);
  const redirect = escapeHtml(meta.redirectUrl);
  const bodyText = report
    ? 'Opening your TokenTrim report…'
    : 'This report could not be found. It may have expired — run your own numbers instead.';
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${title}</title>`,
    `<meta name="description" content="${description}">`,
    `<link rel="canonical" href="${canonical}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="TokenTrim by Meterline">',
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:image" content="${ogImage}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:url" content="${canonical}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${title}">`,
    `<meta name="twitter:description" content="${description}">`,
    `<meta name="twitter:image" content="${ogImage}">`,
    `<meta http-equiv="refresh" content="0; url=${redirect}">`,
    '</head>',
    '<body>',
    `<p>${bodyText} <a href="${redirect}">Continue to TokenTrim</a></p>`,
    `<script>window.location.replace(${JSON.stringify(meta.redirectUrl)});</script>`,
    '</body>',
    '</html>',
  ].join('\n');
}

export interface ShareHttpResponse {
  status: number;
  html: string;
}

/** Resolve a share request: public meta only, via toPublicReport. */
export async function handleShareRequest(
  id: string | null | undefined,
  deps: { reportStore: ReportStore; publicBaseUrl: string },
): Promise<ShareHttpResponse> {
  if (!isValidReportId(id)) {
    return { status: 404, html: buildShareHtml(null, deps.publicBaseUrl) };
  }
  const stored = await deps.reportStore.get(id);
  if (!stored) {
    return { status: 404, html: buildShareHtml(null, deps.publicBaseUrl) };
  }
  return { status: 200, html: buildShareHtml(toPublicReport(stored), deps.publicBaseUrl) };
}
