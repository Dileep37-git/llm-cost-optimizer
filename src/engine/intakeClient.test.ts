import { describe, expect, it } from 'vitest';
import {
  EXAMPLE_INTAKE_TEXT,
  INTAKE_MAX_CHARS,
  createHttpTransport,
  createStubTransport,
  runIntake,
  stubExtractLines,
  type IntakeTransport,
} from './intakeClient.js';

const validBody = {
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
      inferredFields: ['repeatedPrefixPct'],
    },
  ],
};

const okTransport: IntakeTransport = () => Promise.resolve({ status: 200, body: validBody });

describe('intake client', () => {
  it('valid extraction returns reviewable lines with inferred marks preserved', async () => {
    const result = await runIntake('support bot on GPT-6.2 Sol', okTransport, { aiEnabled: true });
    expect(result.status).toBe('success');
    expect(result.lines).toHaveLength(1);
    expect(result.lines?.[0].modelId).toBe('gpt-6.2-sol');
    expect(result.lines?.[0].inferredFields).toEqual(['repeatedPrefixPct']);
    expect(result.demo).toBe(false);
  });

  it('AI off never calls the transport and leaves the manual path unaffected', async () => {
    let called = false;
    const transport: IntakeTransport = () => {
      called = true;
      return Promise.resolve({ status: 200, body: validBody });
    };
    const result = await runIntake('anything', transport, { aiEnabled: false });
    expect(result.status).toBe('ai-off');
    expect(called).toBe(false);
    expect(result.message).toContain('without AI');
  });

  it('empty and over-long input are rejected before any transport call', async () => {
    let called = false;
    const transport: IntakeTransport = () => {
      called = true;
      return Promise.resolve({ status: 200, body: validBody });
    };
    const empty = await runIntake('   ', transport, { aiEnabled: true });
    expect(empty.status).toBe('invalid-input');

    const long = await runIntake('x'.repeat(INTAKE_MAX_CHARS + 1), transport, { aiEnabled: true });
    expect(long.status).toBe('invalid-input');
    expect(long.message).toContain(String(INTAKE_MAX_CHARS));
    expect(called).toBe(false);
  });

  it('network failure falls back to the manual form with a clear message', async () => {
    const transport: IntakeTransport = () => Promise.reject(new Error('socket hang up'));
    const result = await runIntake('a workload', transport, { aiEnabled: true });
    expect(result.status).toBe('fallback');
    expect(result.lines).toBeUndefined();
    expect(result.message).toContain('fill in the form below by hand');
    expect(result.errors.join(' ')).toContain('socket hang up');
  });

  it('timeout falls back instead of hanging', async () => {
    const transport: IntakeTransport = () => new Promise(() => undefined);
    const result = await runIntake('a workload', transport, { aiEnabled: true, timeoutMs: 20 });
    expect(result.status).toBe('fallback');
    expect(result.errors.join(' ')).toContain('timed out');
  });

  it('non-200 responses map to friendly fallback messages', async () => {
    const rateLimited: IntakeTransport = () =>
      Promise.resolve({ status: 429, body: { error: { code: 'rate_limited' } } });
    const limited = await runIntake('a workload', rateLimited, { aiEnabled: true });
    expect(limited.status).toBe('fallback');
    expect(limited.message).toContain('wait a minute');

    const unavailable: IntakeTransport = () =>
      Promise.resolve({ status: 503, body: { error: { code: 'ai_unavailable' } } });
    const down = await runIntake('a workload', unavailable, { aiEnabled: true });
    expect(down.status).toBe('fallback');
    expect(down.message).toContain('works fully without AI');
  });

  it('schema-invalid server output falls back (client re-validates)', async () => {
    const transport: IntakeTransport = () =>
      Promise.resolve({
        status: 200,
        body: { lines: [{ ...validBody.lines[0], modelId: 'gpt-99-ultra' }] },
      });
    const result = await runIntake('a workload', transport, { aiEnabled: true });
    expect(result.status).toBe('fallback');
    expect(result.errors.join(' ')).toContain('unknown model');
  });

  it('empty lines from the server fall back with the manual-form message', async () => {
    const transport: IntakeTransport = () => Promise.resolve({ status: 200, body: { lines: [] } });
    const result = await runIntake('the weather is nice', transport, { aiEnabled: true });
    expect(result.status).toBe('fallback');
    expect(result.errors.join(' ')).toContain('no workload lines');
  });

  it('non-JSON 200 body falls back', async () => {
    const transport: IntakeTransport = () => Promise.resolve({ status: 200, body: null });
    const result = await runIntake('a workload', transport, { aiEnabled: true });
    expect(result.status).toBe('fallback');
  });

  it('HTTP transport posts JSON to /api/intake and tolerates non-JSON replies', async () => {
    const seen: { url?: string; body?: string } = {};
    const fakeFetch = (async (url: string, init: { body: string }) => {
      seen.url = url;
      seen.body = init.body;
      return { status: 200, json: async () => validBody };
    }) as unknown as typeof fetch;
    const transport = createHttpTransport(fakeFetch);
    const controller = new AbortController();
    const response = await transport({ text: 'hello', signal: controller.signal });
    expect(seen.url).toBe('/api/intake');
    expect(JSON.parse(seen.body ?? '{}')).toEqual({ text: 'hello' });
    expect(response.status).toBe(200);

    const badJsonFetch = (async () => ({
      status: 502,
      json: async () => {
        throw new Error('not json');
      },
    })) as unknown as typeof fetch;
    const bad = await createHttpTransport(badJsonFetch)({
      text: 'hello',
      signal: controller.signal,
    });
    expect(bad).toEqual({ status: 502, body: null });
  });

  it('stub transport extracts the example text and labels itself demo', async () => {
    const result = await runIntake(EXAMPLE_INTAKE_TEXT, createStubTransport(), {
      aiEnabled: true,
      demo: true,
    });
    expect(result.status).toBe('success');
    expect(result.demo).toBe(true);
    expect(result.message).toContain('Demo mode');
    expect(result.message).toContain('did not use a real AI model');
    expect(result.lines?.[0].modelId).toBe('gpt-6.2-sol');
    expect(result.lines?.[0].requestsPerMonth).toBe(200_000);
    expect(result.lines?.[0].avgInputTokens).toBe(4_000);
    expect(result.lines?.[0].avgOutputTokens).toBe(800);
  });

  it('stub extractor marks guessed fields inferred and returns no lines for non-workloads', () => {
    const sparse = stubExtractLines('We use Mistral Small 4 for chat.');
    expect(sparse.lines).toHaveLength(1);
    const inferred = sparse.lines[0].inferredFields as string[];
    expect(inferred).toContain('requestsPerMonth');
    expect(inferred).toContain('avgInputTokens');

    expect(stubExtractLines('The weather in Theni is warm today.').lines).toEqual([]);
  });
});
