import { describe, expect, it } from 'vitest';
import { INTAKE_MAX_CHARS } from '../engine/intakeClient.js';
import {
  createGeminiTransport,
  estimateCallCostUsd,
  handleIntakeRequest,
  type IntakeDeps,
  type LlmTransport,
} from './intakeHandler.js';
import {
  createAsyncDailyCap,
  createAsyncRateLimiter,
  createMemoryStore,
  type CounterStore,
} from './store.js';

// Day 5: the limiter/cap are async and store-backed. Each test gets a
// fresh in-memory store (the same code path the Upstash store uses).
function makeRateLimiter(windowMs = 60_000, maxRequests = 5, store: CounterStore = createMemoryStore()) {
  return createAsyncRateLimiter(store, { windowMs, maxRequests, prefix: 'intake-test' });
}

function makeDailyCap(maxRequests = 200, maxEstimatedCostUsd = 1.0, store: CounterStore = createMemoryStore()) {
  return createAsyncDailyCap(store, { maxRequests, maxEstimatedCostUsd, prefix: 'intake-test' });
}

const validModelText = JSON.stringify({
  lines: [
    {
      provider: 'OpenAI',
      modelId: 'gpt-6.2-sol',
      requestsPerMonth: 200_000,
      avgInputTokens: 4_000,
      avgOutputTokens: 800,
      taskType: 'rag-qa',
      qualityRequirement: 'good-enough',
      repeatedPrefixPct: 60,
      delayTolerantPct: 30,
      inferredFields: ['delayTolerantPct'],
    },
  ],
});

function fakeTransport(text: string): LlmTransport {
  return { complete: () => Promise.resolve(text) };
}

function makeDeps(overrides: Partial<IntakeDeps> = {}): IntakeDeps {
  return {
    transport: fakeTransport(validModelText),
    rateLimiter: makeRateLimiter(),
    dailyCap: makeDailyCap(),
    now: () => 1_700_000_000_000,
    ...overrides,
  };
}

const post = (text: string) => ({ method: 'POST', body: { text }, ip: '203.0.113.7' });

describe('intake server handler', () => {
  it('valid model output returns 200 with validated lines', async () => {
    const result = await handleIntakeRequest(post('support bot on GPT-6.2 Sol'), makeDeps());
    expect(result.status).toBe(200);
    const lines = result.json.lines as Record<string, unknown>[];
    expect(lines).toHaveLength(1);
    expect(lines[0].modelId).toBe('gpt-6.2-sol');
    expect(lines[0].inferredFields).toEqual(['delayTolerantPct']);
  });

  it('rejects non-POST, missing text and over-long text before any LLM call', async () => {
    let calls = 0;
    const deps = makeDeps({
      transport: {
        complete: () => {
          calls += 1;
          return Promise.resolve(validModelText);
        },
      },
    });
    expect((await handleIntakeRequest({ method: 'GET', body: {}, ip: 'x' }, deps)).status).toBe(405);
    expect((await handleIntakeRequest({ method: 'POST', body: {}, ip: 'x' }, deps)).status).toBe(400);
    const tooLong = await handleIntakeRequest(post('x'.repeat(INTAKE_MAX_CHARS + 1)), deps);
    expect(tooLong.status).toBe(400);
    expect(JSON.stringify(tooLong.json)).toContain('text_too_long');
    expect(calls).toBe(0);
  });

  it('missing API key (null transport) reports ai_unavailable, never a key', async () => {
    const result = await handleIntakeRequest(post('a workload'), makeDeps({ transport: null }));
    expect(result.status).toBe(503);
    expect(JSON.stringify(result.json)).toContain('ai_unavailable');
    expect(JSON.stringify(result.json)).not.toContain('GEMINI');
  });

  it('LLM failure and invalid LLM output both map to typed fallback errors', async () => {
    const failing = makeDeps({
      transport: { complete: () => Promise.reject(new Error('provider down')) },
    });
    const failed = await handleIntakeRequest(post('a workload'), failing);
    expect(failed.status).toBe(502);
    expect(JSON.stringify(failed.json)).toContain('llm_failed');
    expect(JSON.stringify(failed.json)).not.toContain('provider down');

    const invalid = makeDeps({ transport: fakeTransport('not json at all') });
    const bad = await handleIntakeRequest(post('a workload'), invalid);
    expect(bad.status).toBe(502);
    expect(JSON.stringify(bad.json)).toContain('invalid_llm_output');

    const unknownModel = makeDeps({
      transport: fakeTransport(validModelText.replace('gpt-6.2-sol', 'gpt-99-ultra')),
    });
    const rejected = await handleIntakeRequest(post('a workload'), unknownModel);
    expect(rejected.status).toBe(502);
    expect(JSON.stringify(rejected.json)).toContain('invalid_llm_output');
  });

  it('per-IP rate limit blocks bursts but not other IPs', async () => {
    const deps = makeDeps({ rateLimiter: makeRateLimiter(60_000, 2) });
    expect((await handleIntakeRequest(post('one'), deps)).status).toBe(200);
    expect((await handleIntakeRequest(post('two'), deps)).status).toBe(200);
    const blocked = await handleIntakeRequest(post('three'), deps);
    expect(blocked.status).toBe(429);
    expect(JSON.stringify(blocked.json)).toContain('rate_limited');

    const otherIp = await handleIntakeRequest(
      { method: 'POST', body: { text: 'other' }, ip: '198.51.100.9' },
      deps,
    );
    expect(otherIp.status).toBe(200);
  });

  it('rate limiter window slides with time', async () => {
    const limiter = makeRateLimiter(60_000, 1);
    expect(await limiter.tryAcquire('ip', 0)).toBe(true);
    expect(await limiter.tryAcquire('ip', 30_000)).toBe(false);
    expect(await limiter.tryAcquire('ip', 60_001)).toBe(true);
  });

  it('daily cap stops at the request ceiling and resets next UTC day', async () => {
    const cap = makeDailyCap(2, 100);
    const deps = makeDeps({ dailyCap: cap, rateLimiter: makeRateLimiter(60_000, 100) });
    expect((await handleIntakeRequest(post('one'), deps)).status).toBe(200);
    expect((await handleIntakeRequest(post('two'), deps)).status).toBe(200);
    const blocked = await handleIntakeRequest(post('three'), deps);
    expect(blocked.status).toBe(429);
    expect(JSON.stringify(blocked.json)).toContain('daily_cap_reached');

    const nextDay = makeDeps({
      dailyCap: cap,
      rateLimiter: makeRateLimiter(60_000, 100),
      now: () => 1_700_000_000_000 + 24 * 60 * 60 * 1000,
    });
    expect((await handleIntakeRequest(post('tomorrow'), nextDay)).status).toBe(200);
  });

  it('daily cap also stops on estimated cost, well under $5/day', async () => {
    // Worst case: 4000-char input. The estimate must keep a full day of
    // max-size calls under the $1.00 internal ceiling (brief: $5/day).
    const worstCase = estimateCallCostUsd('x'.repeat(INTAKE_MAX_CHARS));
    expect(worstCase).toBeGreaterThan(0);
    expect(worstCase).toBeLessThan(0.01);

    const cap = makeDailyCap(10_000, 0.01);
    expect(await cap.tryAcquire(worstCase, 0)).toBe(true);
    expect(await cap.tryAcquire(worstCase, 0)).toBe(true);
    // 3 x ~$0.00366 > $0.01 ceiling: the cost ceiling binds before requests.
    expect(await cap.tryAcquire(worstCase, 0)).toBe(false);
    expect((await cap.usage(0)).estimatedCostUsd).toBeLessThanOrEqual(0.01);
  });

  it('Gemini adapter sends structured-output config and the key only as a header', async () => {
    let seenUrl = '';
    let seenInit: { headers: Record<string, string>; body: string } | undefined;
    const fakeFetch = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
      seenUrl = url;
      seenInit = init;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: validModelText }] } }],
        }),
      };
    }) as unknown as typeof fetch;

    const transport = createGeminiTransport('test-key-not-real', 'gemini-3.5-flash-lite', fakeFetch);
    const text = await transport.complete('sys', 'user', new AbortController().signal);
    expect(text).toBe(validModelText);
    expect(seenUrl).toContain('generativelanguage.googleapis.com');
    expect(seenUrl).not.toContain('test-key-not-real');
    expect(seenInit?.headers['x-goog-api-key']).toBe('test-key-not-real');
    const body = JSON.parse(seenInit?.body ?? '{}') as {
      generationConfig: { responseMimeType: string; responseSchema: unknown };
    };
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema).toBeDefined();
  });

  it('Gemini adapter throws on provider errors without leaking the key', async () => {
    const fakeFetch = (async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch;
    const transport = createGeminiTransport('test-key-not-real', 'gemini-3.5-flash-lite', fakeFetch);
    await expect(
      transport.complete('sys', 'user', new AbortController().signal),
    ).rejects.toThrow('status 500');
  });
});
