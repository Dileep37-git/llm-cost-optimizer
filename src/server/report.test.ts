import { describe, expect, it } from 'vitest';
import { EXAMPLE_WORKLOAD_LINE } from '../engine/costEngine.js';
import {
  buildPublicReport,
  createReportStore,
  generateReportId,
  handleReportRequest,
  isValidReportId,
  toPublicReport,
  type ReportDeps,
  type StoredReport,
} from './report.js';
import {
  createAsyncDailyCounter,
  createAsyncRateLimiter,
  createMemoryStore,
} from './store.js';

/**
 * Day 5 report tests: server-side recompute (client savings are never
 * trusted), the privacy projection (email/company absent by
 * construction), unguessable ids, and the GET/POST handler contract.
 */

function makeDeps(overrides: Partial<ReportDeps> = {}): ReportDeps {
  const store = createMemoryStore(() => 1_700_000_000_000);
  return {
    reportStore: createReportStore(store),
    createLimiter: createAsyncRateLimiter(store, { windowMs: 60_000, maxRequests: 10, prefix: 'report-create' }),
    readLimiter: createAsyncRateLimiter(store, { windowMs: 60_000, maxRequests: 60, prefix: 'report-read' }),
    createDailyCounter: createAsyncDailyCounter(store, { maxPerDay: 500, prefix: 'report-create' }),
    persistentStorage: false,
    now: () => 1_700_000_000_000,
    idGen: () => 'test-report-id-123456',
    ...overrides,
  };
}

const workedExampleBody = { lines: [{ ...EXAMPLE_WORKLOAD_LINE }] };

describe('report ids', () => {
  it('generates 24-char base64url ids from 18 random bytes', () => {
    const id = generateReportId((length) => new Uint8Array(length).fill(7));
    expect(id).toHaveLength(24);
    expect(isValidReportId(id)).toBe(true);
    expect(generateReportId()).not.toBe(generateReportId());
  });

  it('validates id format strictly', () => {
    expect(isValidReportId('abc')).toBe(false);
    expect(isValidReportId('has spaces in it here!!')).toBe(false);
    expect(isValidReportId('../../etc/passwd-1234')).toBe(false);
    expect(isValidReportId(42)).toBe(false);
    expect(isValidReportId('AbC_123-xyzABC_123-xyz')).toBe(true);
  });
});

describe('server-side recompute', () => {
  it('worked example recomputes to $3,200 -> $55.98 on the server', async () => {
    const result = await handleReportRequest(
      { method: 'POST', body: workedExampleBody, ip: '203.0.113.7' },
      makeDeps(),
    );
    expect(result.status).toBe(201);
    expect(result.json.id).toBe('test-report-id-123456');
    expect(result.json.url).toBe('/r/test-report-id-123456');
    const report = result.json.report as { totals: Record<string, number> };
    expect(report.totals.totalCurrentMonthly).toBeCloseTo(3200, 2);
    expect(report.totals.totalOptimisedMonthly).toBeCloseTo(55.98, 2);
  });

  it('ignores client-claimed savings entirely', async () => {
    const tampered = {
      lines: [{ ...EXAMPLE_WORKLOAD_LINE }],
      totals: { totalCurrentMonthly: 999999, totalMonthlySaving: 999999 },
      totalMonthlySaving: 999999,
    };
    const result = await handleReportRequest({ method: 'POST', body: tampered, ip: 'ip' }, makeDeps());
    expect(result.status).toBe(201);
    const report = result.json.report as { totals: Record<string, number> };
    expect(report.totals.totalCurrentMonthly).toBeCloseTo(3200, 2);
    expect(report.totals.totalMonthlySaving).toBeCloseTo(3144.02, 2);
  });

  it('rejects invalid lines with the validator message', async () => {
    const bad = { lines: [{ ...EXAMPLE_WORKLOAD_LINE, modelId: 'gpt-99-ultra' }] };
    const result = await handleReportRequest({ method: 'POST', body: bad, ip: 'ip' }, makeDeps());
    expect(result.status).toBe(400);
    expect(JSON.stringify(result.json)).toContain('invalid_lines');
    expect(JSON.stringify(result.json)).toContain('unknown model');
  });

  it('rejects a missing lines field and wrong methods', async () => {
    const deps = makeDeps();
    expect((await handleReportRequest({ method: 'POST', body: {}, ip: 'ip' }, deps)).status).toBe(400);
    expect((await handleReportRequest({ method: 'DELETE', body: {}, ip: 'ip' }, deps)).status).toBe(405);
  });
});

describe('public projection privacy', () => {
  it('email and company never appear in the public view', async () => {
    const deps = makeDeps();
    const created = await handleReportRequest(
      { method: 'POST', body: workedExampleBody, ip: 'ip' },
      deps,
    );
    expect(created.status).toBe(201);

    const attached = await deps.reportStore.attachLead('test-report-id-123456', {
      email: 'founder@secret-company.example',
      company: 'Secret Company Ltd',
      capturedAt: '2026-12-22T00:00:00.000Z',
    });
    expect(attached).toBe(true);

    const fetched = await handleReportRequest(
      { method: 'GET', body: undefined, id: 'test-report-id-123456', ip: '198.51.100.9' },
      deps,
    );
    expect(fetched.status).toBe(200);
    const serialised = JSON.stringify(fetched.json);
    expect(serialised).not.toContain('founder@secret-company.example');
    expect(serialised).not.toContain('Secret Company');
    expect(serialised).not.toContain('email');
    expect(serialised).not.toContain('company');
    expect(serialised).not.toContain('lead');
  });

  it('toPublicReport copies public fields only, even from a lead-carrying record', () => {
    const pub = buildPublicReport('test-report-id-123456', [{ ...EXAMPLE_WORKLOAD_LINE }], '2026-12-22T00:00:00.000Z');
    const stored: StoredReport = {
      id: pub.id,
      createdAt: pub.createdAt,
      lines: [{ ...EXAMPLE_WORKLOAD_LINE }],
      public: pub,
      lead: { email: 'a@b.example', company: 'B Ltd', capturedAt: '2026-12-22T00:00:00.000Z' },
    };
    const projected = toPublicReport(stored);
    expect(Object.keys(projected).sort()).toEqual(['createdAt', 'id', 'leverShares', 'lines', 'totals']);
    expect(JSON.stringify(projected)).not.toContain('a@b.example');
    // Projection is a copy: mutating it cannot corrupt the stored record.
    projected.totals.totalCurrentMonthly = -1;
    expect(stored.public.totals.totalCurrentMonthly).toBeCloseTo(3200, 2);
  });
});

describe('report reads and limits', () => {
  it('unknown or malformed ids 404/400 without leaking anything', async () => {
    const deps = makeDeps();
    const missing = await handleReportRequest(
      { method: 'GET', body: undefined, id: 'no-such-report-123456', ip: 'ip' },
      deps,
    );
    expect(missing.status).toBe(404);
    const malformed = await handleReportRequest(
      { method: 'GET', body: undefined, id: '../secret', ip: 'ip' },
      deps,
    );
    expect(malformed.status).toBe(400);
  });

  it('create rate limit blocks bursts per IP', async () => {
    const store = createMemoryStore(() => 0);
    const deps = makeDeps({
      createLimiter: createAsyncRateLimiter(store, { windowMs: 60_000, maxRequests: 1, prefix: 'report-create' }),
    });
    expect((await handleReportRequest({ method: 'POST', body: workedExampleBody, ip: 'ip' }, deps)).status).toBe(201);
    const blocked = await handleReportRequest({ method: 'POST', body: workedExampleBody, ip: 'ip' }, deps);
    expect(blocked.status).toBe(429);
    expect(JSON.stringify(blocked.json)).toContain('rate_limited');
  });

  it('stored reports round-trip through the KV store with a 90-day TTL', async () => {
    let nowMs = 0;
    const kv = createMemoryStore(() => nowMs);
    const reportStore = createReportStore(kv);
    const pub = buildPublicReport('round-trip-id-1234567', [{ ...EXAMPLE_WORKLOAD_LINE }], '2026-12-22T00:00:00.000Z');
    await reportStore.save({ id: pub.id, createdAt: pub.createdAt, lines: [{ ...EXAMPLE_WORKLOAD_LINE }], public: pub });
    expect((await reportStore.get(pub.id))?.public.totals.totalCurrentMonthly).toBeCloseTo(3200, 2);
    nowMs += 91 * 24 * 60 * 60 * 1000;
    expect(await reportStore.get(pub.id)).toBeNull();
  });
});
