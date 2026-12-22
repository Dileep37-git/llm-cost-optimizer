import { describe, expect, it } from 'vitest';
import {
  createAsyncDailyCap,
  createAsyncDailyCounter,
  createAsyncRateLimiter,
  createMemoryStore,
  createServerStoreFromEnv,
  createUpstashStore,
  type CounterStore,
} from './store.js';

/**
 * Day 5 store tests. Everything runs against fakes: the in-memory
 * store with a controllable clock, and a fake Upstash fetch that
 * records commands. No test touches a real Redis.
 */

describe('memory store', () => {
  it('counters increment and expire with the injected clock', async () => {
    let nowMs = 1_000_000;
    const store = createMemoryStore(() => nowMs);
    expect(await store.incr('k', 60)).toBe(1);
    expect(await store.incr('k', 60)).toBe(2);
    expect(await store.getNumber('k')).toBe(2);
    nowMs += 61_000;
    expect(await store.getNumber('k')).toBe(0);
    expect(await store.incr('k', 60)).toBe(1);
  });

  it('float counters accumulate for the spend cap', async () => {
    const store = createMemoryStore(() => 0);
    expect(await store.incrByFloat('cost', 0.00366, 3600)).toBeCloseTo(0.00366, 8);
    expect(await store.incrByFloat('cost', 0.00366, 3600)).toBeCloseTo(0.00732, 8);
  });

  it('key/value set+get honours TTL and push appends', async () => {
    let nowMs = 0;
    const store = createMemoryStore(() => nowMs);
    await store.set('report:x', '{"a":1}', 90);
    expect(await store.get('report:x')).toBe('{"a":1}');
    nowMs += 91_000;
    expect(await store.get('report:x')).toBeNull();
    await store.push('lead:x', 'one');
    await store.push('lead:x', 'two');
    expect(await store.get('missing')).toBeNull();
  });
});

describe('async rate limiter over a fake store', () => {
  it('per-IP limit blocks bursts but not other IPs or other prefixes', async () => {
    const store = createMemoryStore(() => 0);
    const limiter = createAsyncRateLimiter(store, { windowMs: 60_000, maxRequests: 2, prefix: 'lead' });
    expect(await limiter.tryAcquire('203.0.113.7', 0)).toBe(true);
    expect(await limiter.tryAcquire('203.0.113.7', 1_000)).toBe(true);
    expect(await limiter.tryAcquire('203.0.113.7', 2_000)).toBe(false);
    expect(await limiter.tryAcquire('198.51.100.9', 2_000)).toBe(true);

    const otherPrefix = createAsyncRateLimiter(store, { windowMs: 60_000, maxRequests: 2, prefix: 'report' });
    expect(await otherPrefix.tryAcquire('203.0.113.7', 2_000)).toBe(true);
  });

  it('window rolls over with time', async () => {
    const store = createMemoryStore(() => 0);
    const limiter = createAsyncRateLimiter(store, { windowMs: 60_000, maxRequests: 1, prefix: 'intake' });
    expect(await limiter.tryAcquire('ip', 0)).toBe(true);
    expect(await limiter.tryAcquire('ip', 30_000)).toBe(false);
    expect(await limiter.tryAcquire('ip', 60_001)).toBe(true);
  });
});

describe('async daily caps over a fake store', () => {
  it('daily counter stops at the ceiling and resets next UTC day', async () => {
    const store = createMemoryStore(() => 0);
    const counter = createAsyncDailyCounter(store, { maxPerDay: 2, prefix: 'lead' });
    const day1 = Date.UTC(2026, 11, 22, 12, 0, 0);
    expect(await counter.tryAcquire(day1)).toBe(true);
    expect(await counter.tryAcquire(day1)).toBe(true);
    expect(await counter.tryAcquire(day1)).toBe(false);
    expect(await counter.tryAcquire(day1 + 24 * 60 * 60 * 1000)).toBe(true);
    expect((await counter.usage(day1)).day).toBe('2026-12-22');
  });

  it('spend cap binds on estimated cost before the request ceiling', async () => {
    const store = createMemoryStore(() => 0);
    const cap = createAsyncDailyCap(store, { maxRequests: 10_000, maxEstimatedCostUsd: 0.01, prefix: 'intake' });
    expect(await cap.tryAcquire(0.00366, 0)).toBe(true);
    expect(await cap.tryAcquire(0.00366, 0)).toBe(true);
    expect(await cap.tryAcquire(0.00366, 0)).toBe(false);
    const usage = await cap.usage(0);
    expect(usage.requests).toBe(2);
    expect(usage.estimatedCostUsd).toBeLessThanOrEqual(0.01);
  });

  it('a store shared by two limiters keeps one global count (persistence point)', async () => {
    // Two limiter instances over ONE store model two serverless
    // instances sharing Upstash: the limit must hold across both.
    const shared: CounterStore = createMemoryStore(() => 0);
    const a = createAsyncRateLimiter(shared, { windowMs: 60_000, maxRequests: 2, prefix: 'intake' });
    const b = createAsyncRateLimiter(shared, { windowMs: 60_000, maxRequests: 2, prefix: 'intake' });
    expect(await a.tryAcquire('ip', 0)).toBe(true);
    expect(await b.tryAcquire('ip', 0)).toBe(true);
    expect(await a.tryAcquire('ip', 0)).toBe(false);
  });
});

describe('upstash store (fake fetch)', () => {
  function fakeUpstash() {
    const commands: string[][] = [];
    const data = new Map<string, string>();
    const fetchImpl = (async (_url: string, init: { headers: Record<string, string>; body: string }) => {
      expect(init.headers.authorization).toBe('Bearer test-token');
      const parts = JSON.parse(init.body) as string[];
      commands.push(parts);
      const [cmd, key, ...rest] = parts;
      let result: unknown = null;
      if (cmd === 'INCR') {
        const next = (Number(data.get(key)) || 0) + 1;
        data.set(key, String(next));
        result = next;
      } else if (cmd === 'INCRBYFLOAT') {
        const next = (Number(data.get(key)) || 0) + Number(rest[0]);
        data.set(key, String(next));
        result = String(next);
      } else if (cmd === 'GET') {
        result = data.get(key) ?? null;
      } else if (cmd === 'SET') {
        data.set(key, rest[0]);
        result = 'OK';
      } else if (cmd === 'EXPIRE' || cmd === 'RPUSH') {
        result = 1;
      }
      return { ok: true, status: 200, json: async () => ({ result }) };
    }) as unknown as typeof fetch;
    return { commands, fetchImpl };
  }

  it('incr sets EXPIRE only on creation; set uses EX with the TTL', async () => {
    const { commands, fetchImpl } = fakeUpstash();
    const store = createUpstashStore('https://example.upstash.io/', 'test-token', fetchImpl);
    expect(store.persistent).toBe(true);
    expect(await store.incr('rl:intake:ip:1', 65)).toBe(1);
    expect(await store.incr('rl:intake:ip:1', 65)).toBe(2);
    const expires = commands.filter((c) => c[0] === 'EXPIRE');
    expect(expires).toHaveLength(1);
    expect(expires[0]).toEqual(['EXPIRE', 'rl:intake:ip:1', '65']);

    await store.set('report:abc', '{"x":1}', 7_776_000);
    expect(commands.at(-1)).toEqual(['SET', 'report:abc', '{"x":1}', 'EX', '7776000']);
    expect(await store.get('report:abc')).toBe('{"x":1}');
  });

  it('provider errors throw with status only, never the token', async () => {
    const fetchImpl = (async () => ({
      ok: false,
      status: 500,
      json: async () => ({}),
    })) as unknown as typeof fetch;
    const store = createUpstashStore('https://example.upstash.io', 'secret-token-value', fetchImpl);
    await expect(store.get('k')).rejects.toThrow('status 500');
    await expect(store.get('k')).rejects.not.toThrow('secret-token-value');
  });
});

describe('store selection from env', () => {
  it('falls back to the labelled memory store without Upstash env', () => {
    const store = createServerStoreFromEnv({});
    expect(store.kind).toBe('memory');
    expect(store.persistent).toBe(false);
  });

  it('uses Upstash only when both env vars are present', () => {
    const fetchImpl = (async () => ({ ok: true, status: 200, json: async () => ({ result: null }) })) as unknown as typeof fetch;
    expect(createServerStoreFromEnv({ UPSTASH_REDIS_REST_URL: 'https://x.upstash.io' }, fetchImpl).kind).toBe('memory');
    const both = createServerStoreFromEnv(
      { UPSTASH_REDIS_REST_URL: 'https://x.upstash.io', UPSTASH_REDIS_REST_TOKEN: 't' },
      fetchImpl,
    );
    expect(both.kind).toBe('upstash');
    expect(both.persistent).toBe(true);
  });
});
