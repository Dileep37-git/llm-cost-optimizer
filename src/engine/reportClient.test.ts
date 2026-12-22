import { describe, expect, it } from 'vitest';
import { EXAMPLE_WORKLOAD_LINE } from './costEngine.js';
import {
  buildShareUrl,
  createHttpReportTransport,
  fetchSharedReport,
  isPublicReportShape,
  parseSharedReportId,
  saveReport,
  submitLead,
  type ReportTransport,
} from './reportClient.js';

/**
 * Day 5 report-client tests: every server response is shape-checked,
 * failures become honest messages, and the lead emailStatus passes
 * through untouched. All transports are fakes.
 */

const REPORT_ID = 'client-test-report-123';

function validReportBody() {
  return {
    id: REPORT_ID,
    createdAt: '2026-12-22T00:00:00.000Z',
    totals: {
      totalCurrentMonthly: 3200,
      totalOptimisedMonthly: 55.98,
      totalMonthlySaving: 3144.02,
      totalAnnualSaving: 37728.24,
    },
    leverShares: [],
    lines: [
      {
        index: 1,
        modelDisplayName: 'GPT-6.2 Sol',
        reason: 'Switching saves money.',
        currentCost: 3200,
        optimisedCost: 55.98,
        monthlySaving: 3144.02,
        savings: { downgrade: 2984, caching: 64.8, batch: 22.68, routing: 58.55, committedCapacity: 13.99 },
      },
    ],
  };
}

describe('share id parsing', () => {
  it('reads ?r= ids and rejects junk', () => {
    expect(parseSharedReportId(`?r=${REPORT_ID}`)).toBe(REPORT_ID);
    expect(parseSharedReportId(`r=${REPORT_ID}&x=1`)).toBe(REPORT_ID);
    expect(parseSharedReportId('?r=short')).toBeNull();
    expect(parseSharedReportId('')).toBeNull();
    expect(parseSharedReportId('?other=1')).toBeNull();
  });

  it('builds share urls from an origin', () => {
    expect(buildShareUrl('https://tokentrim.example/', REPORT_ID)).toBe(
      `https://tokentrim.example/r/${REPORT_ID}`,
    );
  });
});

describe('save report', () => {
  it('posts lines only and returns the saved id/url', async () => {
    let seenPath = '';
    let seenPayload: unknown;
    const transport: ReportTransport = {
      post: async (path, payload) => {
        seenPath = path;
        seenPayload = payload;
        return {
          status: 201,
          body: { id: REPORT_ID, url: `/r/${REPORT_ID}`, persistentStorage: true, report: validReportBody() },
        };
      },
      get: async () => ({ status: 500, body: null }),
    };
    const result = await saveReport([{ ...EXAMPLE_WORKLOAD_LINE }], transport);
    expect(seenPath).toBe('/api/report');
    expect(Object.keys(seenPayload as Record<string, unknown>)).toEqual(['lines']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.id).toBe(REPORT_ID);
      expect(result.persistentStorage).toBe(true);
    }
  });

  it('maps server errors and network failures to honest messages', async () => {
    const rejecting: ReportTransport = {
      post: async () => ({ status: 429, body: { error: { code: 'rate_limited', message: 'Too many reports saved — please wait a minute.' } } }),
      get: async () => ({ status: 500, body: null }),
    };
    const limited = await saveReport([{ ...EXAMPLE_WORKLOAD_LINE }], rejecting);
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.message).toContain('wait a minute');

    const throwing: ReportTransport = {
      post: async () => {
        throw new Error('offline');
      },
      get: async () => ({ status: 500, body: null }),
    };
    const offline = await saveReport([{ ...EXAMPLE_WORKLOAD_LINE }], throwing);
    expect(offline.ok).toBe(false);
    if (!offline.ok) expect(offline.message).toContain('check your connection');
  });

  it('refuses a malformed 201 payload instead of sharing junk', async () => {
    const transport: ReportTransport = {
      post: async () => ({ status: 201, body: { id: REPORT_ID, url: '/r/x', report: { totals: {} } } }),
      get: async () => ({ status: 500, body: null }),
    };
    const result = await saveReport([{ ...EXAMPLE_WORKLOAD_LINE }], transport);
    expect(result.ok).toBe(false);
  });
});

describe('fetch shared report', () => {
  it('returns the public report on 200 and notFound on 404', async () => {
    const transport: ReportTransport = {
      post: async () => ({ status: 500, body: null }),
      get: async (path) =>
        path.includes('missing')
          ? { status: 404, body: { error: { code: 'report_not_found', message: 'gone' } } }
          : { status: 200, body: { report: validReportBody() } },
    };
    const ok = await fetchSharedReport(REPORT_ID, transport);
    expect(ok.ok).toBe(true);
    const missing = await fetchSharedReport('missing-report-123456', transport);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.notFound).toBe(true);
  });

  it('shape check rejects NaN money and missing lines', () => {
    expect(isPublicReportShape(validReportBody())).toBe(true);
    const nan = validReportBody();
    nan.totals.totalCurrentMonthly = Number.NaN;
    expect(isPublicReportShape(nan)).toBe(false);
    expect(isPublicReportShape({ ...validReportBody(), lines: 'nope' })).toBe(false);
    expect(isPublicReportShape(null)).toBe(false);
  });
});

describe('submit lead', () => {
  it('passes emailStatus through untouched, including not_configured', async () => {
    const transport: ReportTransport = {
      post: async () => ({
        status: 200,
        body: { ok: true, emailStatus: 'not_configured', message: 'Saved. Email sending is not switched on yet.' },
      }),
      get: async () => ({ status: 500, body: null }),
    };
    const result = await submitLead({ reportId: REPORT_ID, email: 'a@b.example' }, transport);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.emailStatus).toBe('not_configured');
      expect(result.message).toContain('not switched on yet');
    }
  });

  it('omits empty company and surfaces server validation messages', async () => {
    let seenPayload: Record<string, unknown> = {};
    const transport: ReportTransport = {
      post: async (_path, payload) => {
        seenPayload = payload as Record<string, unknown>;
        return { status: 400, body: { error: { code: 'invalid_lead', message: 'email: must look like an email address' } } };
      },
      get: async () => ({ status: 500, body: null }),
    };
    const result = await submitLead({ reportId: REPORT_ID, email: 'nope', company: '  ' }, transport);
    expect(seenPayload).toEqual({ reportId: REPORT_ID, email: 'nope' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('email address');
  });
});

describe('http transport', () => {
  it('posts JSON and tolerates non-JSON replies', async () => {
    const calls: { url: string; init?: { method: string; body?: string } }[] = [];
    const fakeFetch = (async (url: string, init?: { method: string; body?: string }) => {
      calls.push({ url, init });
      return {
        status: 502,
        json: async () => {
          throw new Error('not json');
        },
      };
    }) as unknown as typeof fetch;
    const transport = createHttpReportTransport(fakeFetch);
    const result = await transport.post('/api/report', { lines: [] });
    expect(result).toEqual({ status: 502, body: null });
    expect(calls[0].init?.body).toBe('{"lines":[]}');
  });
});
