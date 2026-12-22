import { describe, expect, it } from 'vitest';
import { EXAMPLE_WORKLOAD_LINE } from '../engine/costEngine.js';
import {
  buildLeadEmail,
  createResendTransport,
  handleLeadRequest,
  validateLeadInput,
  type EmailTransport,
  type LeadDeps,
  type LeadEmailMessage,
} from './lead.js';
import { buildPublicReport, createReportStore } from './report.js';
import {
  createAsyncDailyCounter,
  createAsyncRateLimiter,
  createMemoryStore,
} from './store.js';

/**
 * Day 5 lead tests: strict validation, the email payload built from
 * the public report only, honest emailStatus values, and a fake
 * transport throughout — no test sends a real email.
 */

const REPORT_ID = 'lead-test-report-12345';

async function makeDeps(overrides: Partial<LeadDeps> = {}): Promise<LeadDeps> {
  const store = createMemoryStore(() => 1_700_000_000_000);
  const reportStore = createReportStore(store);
  const pub = buildPublicReport(REPORT_ID, [{ ...EXAMPLE_WORKLOAD_LINE }], '2026-12-22T00:00:00.000Z');
  await reportStore.save({
    id: REPORT_ID,
    createdAt: pub.createdAt,
    lines: [{ ...EXAMPLE_WORKLOAD_LINE }],
    public: pub,
  });
  return {
    reportStore,
    limiter: createAsyncRateLimiter(store, { windowMs: 60_000, maxRequests: 5, prefix: 'lead' }),
    dailyCounter: createAsyncDailyCounter(store, { maxPerDay: 200, prefix: 'lead' }),
    emailTransport: null,
    publicBaseUrl: 'https://tokentrim.example',
    now: () => 1_700_000_000_000,
    ...overrides,
  };
}

const validLead = { reportId: REPORT_ID, email: 'founder@acme.example', company: 'Acme Ltd' };

describe('lead validation', () => {
  it('accepts a valid lead and trims fields', () => {
    const result = validateLeadInput({ reportId: REPORT_ID, email: '  a@b.example ', company: ' B ' });
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({ reportId: REPORT_ID, email: 'a@b.example', company: 'B' });
  });

  it('rejects malformed emails, oversized fields and bad report ids', () => {
    expect(validateLeadInput({ reportId: REPORT_ID, email: 'not-an-email' }).ok).toBe(false);
    expect(validateLeadInput({ reportId: REPORT_ID, email: 'a@b' }).ok).toBe(false);
    expect(validateLeadInput({ reportId: REPORT_ID, email: '' }).ok).toBe(false);
    expect(validateLeadInput({ reportId: REPORT_ID, email: `${'x'.repeat(250)}@b.example` }).ok).toBe(false);
    expect(validateLeadInput({ reportId: REPORT_ID, email: 'a@b.example', company: 'x'.repeat(121) }).ok).toBe(false);
    expect(validateLeadInput({ reportId: 'short', email: 'a@b.example' }).ok).toBe(false);
    expect(validateLeadInput({ reportId: REPORT_ID, email: 'a@b.example\r\nBcc: x@y.example' }).ok).toBe(false);
    expect(validateLeadInput(null).ok).toBe(false);
  });

  it('company is optional and empty company is dropped', () => {
    expect(validateLeadInput({ reportId: REPORT_ID, email: 'a@b.example' }).value?.company).toBeUndefined();
    expect(validateLeadInput({ reportId: REPORT_ID, email: 'a@b.example', company: '' }).value?.company).toBeUndefined();
  });
});

describe('lead email payload', () => {
  it('builds subject/body from real report numbers with the share link', () => {
    const report = buildPublicReport(REPORT_ID, [{ ...EXAMPLE_WORKLOAD_LINE }], '2026-12-22T00:00:00.000Z');
    const message = buildLeadEmail({
      from: 'TokenTrim <reports@tokentrim.example>',
      to: 'founder@acme.example',
      report,
      reportUrl: `https://tokentrim.example/r/${REPORT_ID}`,
    });
    expect(message.subject).toContain('$3144.02/month');
    expect(message.text).toContain('$3200.00/month');
    expect(message.text).toContain(`https://tokentrim.example/r/${REPORT_ID}`);
    expect(message.html).toContain('GPT-6.2 Sol');
    // The payload carries the recipient only as the To field.
    expect(message.text).not.toContain('founder@acme.example');
  });

  it('escapes HTML in model names and reasons', () => {
    const report = buildPublicReport(REPORT_ID, [{ ...EXAMPLE_WORKLOAD_LINE }], '2026-12-22T00:00:00.000Z');
    report.lines[0].modelDisplayName = '<script>alert(1)</script>';
    const message = buildLeadEmail({
      from: 'a@b.example',
      to: 'c@d.example',
      report,
      reportUrl: 'https://tokentrim.example/r/x',
    });
    expect(message.html).not.toContain('<script>alert(1)</script>');
    expect(message.html).toContain('&lt;script&gt;');
  });

  it('Resend transport posts the payload with the key only as a header', async () => {
    let seenUrl = '';
    let seenHeaders: Record<string, string> = {};
    let seenBody = '';
    const fakeFetch = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
      seenUrl = url;
      seenHeaders = init.headers;
      seenBody = init.body;
      return { ok: true, status: 200, json: async () => ({ id: 'email-1' }) };
    }) as unknown as typeof fetch;
    const transport = createResendTransport('re_test_key', fakeFetch);
    const message: LeadEmailMessage = {
      from: 'TokenTrim <reports@tokentrim.example>',
      to: 'founder@acme.example',
      subject: 's',
      text: 't',
      html: '<p>t</p>',
    };
    await transport.send(message);
    expect(seenUrl).toBe('https://api.resend.com/emails');
    expect(seenHeaders.authorization).toBe('Bearer re_test_key');
    expect(seenUrl).not.toContain('re_test_key');
    expect(JSON.parse(seenBody).to).toEqual(['founder@acme.example']);
  });
});

describe('lead handler', () => {
  it('saves the lead and honestly reports not_configured without email env', async () => {
    const deps = await makeDeps();
    const result = await handleLeadRequest({ method: 'POST', body: validLead, ip: 'ip' }, deps);
    expect(result.status).toBe(200);
    expect(result.json.emailStatus).toBe('not_configured');
    expect(String(result.json.message)).toContain('not switched on yet');
    const stored = await deps.reportStore.get(REPORT_ID);
    expect(stored?.lead?.email).toBe('founder@acme.example');
    expect(stored?.lead?.company).toBe('Acme Ltd');
  });

  it('sends via the fake transport and reports sent', async () => {
    const sent: LeadEmailMessage[] = [];
    const transport: EmailTransport = {
      send: async (message) => {
        sent.push(message);
      },
    };
    const deps = await makeDeps({ emailTransport: transport, fromEmail: 'TokenTrim <reports@tokentrim.example>' });
    const result = await handleLeadRequest({ method: 'POST', body: validLead, ip: 'ip' }, deps);
    expect(result.status).toBe(200);
    expect(result.json.emailStatus).toBe('sent');
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('founder@acme.example');
    expect(sent[0].text).toContain(`/r/${REPORT_ID}`);
  });

  it('a transport failure saves the lead and reports send_failed', async () => {
    const transport: EmailTransport = {
      send: async () => {
        throw new Error('provider down');
      },
    };
    const deps = await makeDeps({ emailTransport: transport, fromEmail: 'a@b.example' });
    const result = await handleLeadRequest({ method: 'POST', body: validLead, ip: 'ip' }, deps);
    expect(result.status).toBe(200);
    expect(result.json.emailStatus).toBe('send_failed');
    expect((await deps.reportStore.get(REPORT_ID))?.lead?.email).toBe('founder@acme.example');
  });

  it('rejects leads for missing reports and invalid input before storing', async () => {
    const deps = await makeDeps();
    const missing = await handleLeadRequest(
      { method: 'POST', body: { reportId: 'no-such-report-123456', email: 'a@b.example' }, ip: 'ip' },
      deps,
    );
    expect(missing.status).toBe(404);
    const invalid = await handleLeadRequest(
      { method: 'POST', body: { reportId: REPORT_ID, email: 'nope' }, ip: 'ip' },
      deps,
    );
    expect(invalid.status).toBe(400);
    expect((await deps.reportStore.get(REPORT_ID))?.lead).toBeUndefined();
  });

  it('owner notification lands even when the visitor copy is refused', async () => {
    // Resend's test sender refuses non-owner recipients: visitor send
    // throws, owner send succeeds. The lead must still be saved and
    // the operator must still hear about it.
    const sent: LeadEmailMessage[] = [];
    const transport: EmailTransport = {
      send: async (message) => {
        if (message.to === 'founder@acme.example') throw new Error('403 test sender');
        sent.push(message);
      },
    };
    const deps = await makeDeps({
      emailTransport: transport,
      fromEmail: 'TokenTrim <onboarding@resend.dev>',
      notifyEmail: 'owner@tokentrim.example',
    });
    const result = await handleLeadRequest({ method: 'POST', body: validLead, ip: 'ip' }, deps);
    expect(result.status).toBe(200);
    expect(result.json.emailStatus).toBe('send_failed');
    expect(result.json.ownerNotified).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('owner@tokentrim.example');
    expect(sent[0].text).toContain('founder@acme.example');
    expect(sent[0].text).toContain(`/r/${REPORT_ID}`);
    expect((await deps.reportStore.get(REPORT_ID))?.lead?.email).toBe('founder@acme.example');
  });

  it('no duplicate notification when the visitor is the operator', async () => {
    const sent: LeadEmailMessage[] = [];
    const transport: EmailTransport = {
      send: async (message) => {
        sent.push(message);
      },
    };
    const deps = await makeDeps({
      emailTransport: transport,
      fromEmail: 'TokenTrim <onboarding@resend.dev>',
      notifyEmail: 'founder@acme.example',
    });
    const result = await handleLeadRequest({ method: 'POST', body: validLead, ip: 'ip' }, deps);
    expect(result.json.emailStatus).toBe('sent');
    expect(result.json.ownerNotified).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it('per-IP rate limit blocks lead bursts', async () => {
    const store = createMemoryStore(() => 0);
    const deps = await makeDeps({
      limiter: createAsyncRateLimiter(store, { windowMs: 60_000, maxRequests: 1, prefix: 'lead' }),
    });
    expect((await handleLeadRequest({ method: 'POST', body: validLead, ip: 'ip' }, deps)).status).toBe(200);
    const blocked = await handleLeadRequest({ method: 'POST', body: validLead, ip: 'ip' }, deps);
    expect(blocked.status).toBe(429);
  });
});
