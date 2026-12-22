import { describe, expect, it } from 'vitest';
import { EXAMPLE_WORKLOAD_LINE } from '../engine/costEngine.js';
import { buildOgText, formatOgMoney } from './ogText.js';
import { buildPublicReport, createReportStore } from './report.js';
import { buildShareHtml, buildShareMeta, escapeHtml, handleShareRequest } from './share.js';
import { createMemoryStore } from './store.js';

/**
 * Day 5 share/OG tests: meta built from real numbers, HTML escaping,
 * the human redirect into the SPA, honest 404 behaviour, and the OG
 * card text helpers (pixels are only verifiable on Vercel).
 */

const REPORT_ID = 'share-test-report-1234';
const BASE = 'https://tokentrim.example';

function workedReport() {
  return buildPublicReport(REPORT_ID, [{ ...EXAMPLE_WORKLOAD_LINE }], '2026-12-22T00:00:00.000Z');
}

describe('share meta', () => {
  it('title and description carry the real report numbers', () => {
    const meta = buildShareMeta(workedReport(), BASE);
    expect(meta.title).toContain('$3144.02/month');
    expect(meta.description).toContain('$3200.00/month');
    expect(meta.description).toContain('$55.98/month');
    expect(meta.ogImageUrl).toBe(`${BASE}/api/og?id=${REPORT_ID}`);
    expect(meta.canonicalUrl).toBe(`${BASE}/r/${REPORT_ID}`);
    expect(meta.redirectUrl).toBe(`${BASE}/?r=${REPORT_ID}`);
  });

  it('share HTML has OG/Twitter tags and redirects humans to the SPA view', () => {
    const html = buildShareHtml(workedReport(), BASE);
    expect(html).toContain('property="og:image"');
    expect(html).toContain(`${BASE}/api/og?id=${REPORT_ID}`);
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain(`http-equiv="refresh" content="0; url=${BASE}/?r=${REPORT_ID}"`);
    expect(html).toContain(`href="${BASE}/?r=${REPORT_ID}"`);
  });

  it('escapes HTML in meta values', () => {
    expect(escapeHtml('<a href="x">&\'</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    const report = workedReport();
    report.id = 'x"><script>alert(1)</script>';
    const html = buildShareHtml(report, BASE);
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('missing reports get generic meta, a 404, and no other numbers', async () => {
    const reportStore = createReportStore(createMemoryStore(() => 0));
    const result = await handleShareRequest('no-such-report-123456', { reportStore, publicBaseUrl: BASE });
    expect(result.status).toBe(404);
    expect(result.html).toContain('TokenTrim — LLM Cost Optimizer');
    expect(result.html).not.toContain('$3144.02');
    const malformed = await handleShareRequest('../../etc', { reportStore, publicBaseUrl: BASE });
    expect(malformed.status).toBe(404);
  });

  it('an existing report serves 200 with its own meta', async () => {
    const reportStore = createReportStore(createMemoryStore(() => 0));
    const pub = workedReport();
    await reportStore.save({ id: REPORT_ID, createdAt: pub.createdAt, lines: [{ ...EXAMPLE_WORKLOAD_LINE }], public: pub });
    const result = await handleShareRequest(REPORT_ID, { reportStore, publicBaseUrl: BASE });
    expect(result.status).toBe(200);
    expect(result.html).toContain('save $3144.02/month');
  });
});

describe('OG card text', () => {
  it('formats money for cards: grouped dollars, cents only when needed', () => {
    expect(formatOgMoney(3200)).toBe('$3,200');
    expect(formatOgMoney(55.98)).toBe('$55.98');
    expect(formatOgMoney(3144.02)).toBe('$3,144');
    expect(formatOgMoney(37728.24)).toBe('$37,728');
    expect(formatOgMoney(0)).toBe('$0');
    expect(formatOgMoney(Number.NaN)).toBe('$0');
    expect(formatOgMoney(12.5)).toBe('$12.50');
  });

  it('worked example card shows current -> optimised and annual saving', () => {
    const text = buildOgText(workedReport());
    expect(text.brand).toBe('TokenTrim by Meterline');
    expect(text.headline).toBe('Save $3,144/month');
    expect(text.subline).toContain('$3,200/mo');
    expect(text.subline).toContain('$55.98/mo');
    expect(text.annualLine).toContain('$37,728');
  });

  it('zero-saving and missing reports get honest generic cards', () => {
    const zero = buildPublicReport(REPORT_ID, [{ ...EXAMPLE_WORKLOAD_LINE, requestsPerMonth: 0 }], '2026-12-22T00:00:00.000Z');
    expect(buildOgText(zero).headline).toBe('Already running lean');
    expect(buildOgText(null).headline).toContain('What does your LLM workload');
  });
});
