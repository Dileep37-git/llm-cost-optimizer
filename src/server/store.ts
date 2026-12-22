/**
 * Shared server store (Day 5): one small async interface behind every
 * counter and record the backend keeps — rate limits, daily caps,
 * saved reports and leads.
 *
 * Two implementations:
 * - Upstash Redis over its REST API (plain fetch, no SDK dependency),
 *   used when UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are
 *   set in the server environment. This is the production store: every
 *   serverless instance sees the same counters and reports, so the
 *   brief's $5/day LLM bound and the report share links hold globally.
 * - An in-memory store, used when those env vars are absent. This is a
 *   LOCAL / DEMO FALLBACK ONLY: serverless instances are ephemeral and
 *   parallel, so in-memory counters are per-instance and reports vanish
 *   on cold start. It exists so the app runs end to end on a laptop
 *   (`vite preview`, unit tests) before the Day 5 deploy configures
 *   Upstash. Code and docs must never present it as production storage.
 *
 * Keys are namespaced by prefix (rl:, cap:, report:, lead:) so one
 * Redis database can hold everything without collisions.
 */

export interface CounterStore {
  /** Increment an integer counter by 1 (creating it with the TTL when new). */
  incr(key: string, ttlSeconds: number): Promise<number>;
  /** Increment a float counter (used for the estimated-spend cap). */
  incrByFloat(key: string, amount: number, ttlSeconds: number): Promise<number>;
  /** Current counter value, 0 when the key does not exist. */
  getNumber(key: string): Promise<number>;
}

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  /** Store a value; ttlSeconds omitted means no expiry. */
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  /** Append to a list value (used for leads attached to a report). */
  push(key: string, value: string, ttlSeconds?: number): Promise<void>;
}

export interface ServerStore extends CounterStore, KeyValueStore {
  /** True only for the Upstash implementation. */
  readonly persistent: boolean;
  readonly kind: 'upstash' | 'memory';
}

// ---------------------------------------------------------------------------
// In-memory fallback (local/demo only — see the header note)
// ---------------------------------------------------------------------------

interface MemoryEntry {
  value: string;
  expiresAtMs: number | null;
}

export function createMemoryStore(now: () => number = Date.now): ServerStore {
  const values = new Map<string, MemoryEntry>();
  const lists = new Map<string, { items: string[]; expiresAtMs: number | null }>();

  const liveValue = (key: string): MemoryEntry | null => {
    const entry = values.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs !== null && entry.expiresAtMs <= now()) {
      values.delete(key);
      return null;
    }
    return entry;
  };

  return {
    persistent: false,
    kind: 'memory',
    async incr(key, ttlSeconds) {
      const entry = liveValue(key);
      const next = (entry ? Number(entry.value) || 0 : 0) + 1;
      values.set(key, {
        value: String(next),
        expiresAtMs: entry?.expiresAtMs ?? now() + ttlSeconds * 1000,
      });
      return next;
    },
    async incrByFloat(key, amount, ttlSeconds) {
      const entry = liveValue(key);
      const next = (entry ? Number(entry.value) || 0 : 0) + amount;
      values.set(key, {
        value: String(next),
        expiresAtMs: entry?.expiresAtMs ?? now() + ttlSeconds * 1000,
      });
      return next;
    },
    async getNumber(key) {
      const entry = liveValue(key);
      return entry ? Number(entry.value) || 0 : 0;
    },
    async get(key) {
      return liveValue(key)?.value ?? null;
    },
    async set(key, value, ttlSeconds) {
      values.set(key, {
        value,
        expiresAtMs: ttlSeconds === undefined ? null : now() + ttlSeconds * 1000,
      });
    },
    async push(key, value, ttlSeconds) {
      const existing = lists.get(key);
      const live =
        existing && (existing.expiresAtMs === null || existing.expiresAtMs > now())
          ? existing
          : { items: [], expiresAtMs: ttlSeconds === undefined ? null : now() + ttlSeconds * 1000 };
      live.items.push(value);
      lists.set(key, live);
    },
  };
}

// ---------------------------------------------------------------------------
// Upstash Redis via REST (production store when env vars exist)
// ---------------------------------------------------------------------------

type FetchImpl = typeof fetch;

interface UpstashResponse {
  result?: unknown;
  error?: unknown;
}

/**
 * Upstash REST client. Each command is one POST of a JSON array
 * (["INCR", "key"]) with the token as a Bearer header — the token never
 * appears in a URL, log line, or response body we return to visitors.
 * Failures throw with the HTTP status only.
 */
export function createUpstashStore(
  restUrl: string,
  restToken: string,
  fetchImpl: FetchImpl = fetch,
): ServerStore {
  const base = restUrl.replace(/\/+$/, '');

  async function command(parts: (string | number)[]): Promise<unknown> {
    const res = await fetchImpl(base, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${restToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(parts.map(String)),
    });
    if (!res.ok) {
      throw new Error(`Upstash request failed with status ${res.status}`);
    }
    const data = (await res.json()) as UpstashResponse;
    if (data.error !== undefined && data.error !== null) {
      throw new Error('Upstash command failed');
    }
    return data.result ?? null;
  }

  const toNumber = (value: unknown): number => {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
  };

  return {
    persistent: true,
    kind: 'upstash',
    async incr(key, ttlSeconds) {
      const next = toNumber(await command(['INCR', key]));
      // Set the TTL only when the counter is created, so a busy key's
      // window is never extended by later hits.
      if (next === 1) await command(['EXPIRE', key, ttlSeconds]);
      return next;
    },
    async incrByFloat(key, amount, ttlSeconds) {
      const next = toNumber(await command(['INCRBYFLOAT', key, amount]));
      // INCRBYFLOAT cannot tell us whether it created the key; EXPIRE
      // with NX sets the TTL only when none exists yet.
      await command(['EXPIRE', key, ttlSeconds, 'NX']);
      return next;
    },
    async getNumber(key) {
      return toNumber(await command(['GET', key]));
    },
    async get(key) {
      const value = await command(['GET', key]);
      return typeof value === 'string' ? value : null;
    },
    async set(key, value, ttlSeconds) {
      if (ttlSeconds === undefined) {
        await command(['SET', key, value]);
      } else {
        await command(['SET', key, value, 'EX', ttlSeconds]);
      }
    },
    async push(key, value, ttlSeconds) {
      await command(['RPUSH', key, value]);
      if (ttlSeconds !== undefined) await command(['EXPIRE', key, ttlSeconds, 'NX']);
    },
  };
}

// ---------------------------------------------------------------------------
// Environment selection
// ---------------------------------------------------------------------------

// One shared memory store per process, so local dev sees one coherent
// (if ephemeral) dataset across the api/ modules.
let sharedMemoryStore: ServerStore | null = null;

/**
 * Pick the store for this deployment: Upstash when both env vars are
 * present and non-empty, otherwise the in-memory local/demo fallback.
 * Callers that need to know which one they got can read `.persistent`
 * (the report handler surfaces it so the UI can label demo storage).
 */
export function createServerStoreFromEnv(
  env: Record<string, string | undefined>,
  fetchImpl: FetchImpl = fetch,
): ServerStore {
  const url = env.UPSTASH_REDIS_REST_URL?.trim();
  const token = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (url && token) {
    return createUpstashStore(url, token, fetchImpl);
  }
  if (!sharedMemoryStore) sharedMemoryStore = createMemoryStore();
  return sharedMemoryStore;
}

// ---------------------------------------------------------------------------
// Async rate limiter + daily caps, built on CounterStore
// ---------------------------------------------------------------------------

export interface AsyncRateLimiter {
  /** Returns true when the request is allowed (and records it). */
  tryAcquire(ip: string, nowMs: number): Promise<boolean>;
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  /** Key namespace, e.g. "intake", "report", "lead". */
  prefix: string;
}

/**
 * Fixed-window per-IP limiter. The window bucket is part of the key
 * (rl:<prefix>:<ip>:<bucket>), so INCR + EXPIRE is the whole
 * algorithm and it works identically on Redis and in memory. Honest
 * limitation: a fixed window can allow up to 2x the limit across a
 * bucket boundary; the daily caps below are the hard bound, and the
 * per-IP limiter is burst protection, so this trade-off is fine here.
 */
export function createAsyncRateLimiter(store: CounterStore, options: RateLimiterOptions): AsyncRateLimiter {
  const ttlSeconds = Math.ceil(options.windowMs / 1000) + 5;
  return {
    async tryAcquire(ip, nowMs) {
      const bucket = Math.floor(nowMs / options.windowMs);
      const count = await store.incr(`rl:${options.prefix}:${ip}:${bucket}`, ttlSeconds);
      return count <= options.maxRequests;
    },
  };
}

const DAY_TTL_SECONDS = 2 * 24 * 60 * 60;

function utcDayOf(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export interface AsyncDailyCounter {
  /** Returns true when this call fits under the daily ceiling (and records it). */
  tryAcquire(nowMs: number): Promise<boolean>;
  usage(nowMs: number): Promise<{ day: string; requests: number }>;
}

/** Simple per-UTC-day request ceiling (report saves, lead submissions). */
export function createAsyncDailyCounter(
  store: CounterStore,
  options: { maxPerDay: number; prefix: string },
): AsyncDailyCounter {
  return {
    async tryAcquire(nowMs) {
      const count = await store.incr(`cap:${options.prefix}:${utcDayOf(nowMs)}`, DAY_TTL_SECONDS);
      return count <= options.maxPerDay;
    },
    async usage(nowMs) {
      const day = utcDayOf(nowMs);
      return { day, requests: await store.getNumber(`cap:${options.prefix}:${day}`) };
    },
  };
}

export interface AsyncDailyCap {
  /** Returns true when the call fits under both ceilings (and records it). */
  tryAcquire(estimatedCostUsd: number, nowMs: number): Promise<boolean>;
  usage(nowMs: number): Promise<{ day: string; requests: number; estimatedCostUsd: number }>;
}

/**
 * The intake endpoint's hard daily bound: at most maxRequests calls AND
 * at most maxEstimatedCostUsd of estimated spend per UTC day. The check
 * reads both counters before incrementing, so under heavy concurrency a
 * few extra calls could slip through between check and increment; the
 * per-IP limiter bounds that overshoot to a handful of sub-cent calls,
 * far inside the brief's $5/day bound (our cost ceiling is $1.00).
 */
export function createAsyncDailyCap(
  store: CounterStore,
  options: { maxRequests: number; maxEstimatedCostUsd: number; prefix: string },
): AsyncDailyCap {
  const requestKey = (day: string) => `cap:${options.prefix}:requests:${day}`;
  const costKey = (day: string) => `cap:${options.prefix}:cost:${day}`;
  return {
    async tryAcquire(estimatedCostUsd, nowMs) {
      const day = utcDayOf(nowMs);
      const requests = await store.getNumber(requestKey(day));
      if (requests + 1 > options.maxRequests) return false;
      const spent = await store.getNumber(costKey(day));
      if (spent + estimatedCostUsd > options.maxEstimatedCostUsd) return false;
      await store.incr(requestKey(day), DAY_TTL_SECONDS);
      await store.incrByFloat(costKey(day), estimatedCostUsd, DAY_TTL_SECONDS);
      return true;
    },
    async usage(nowMs) {
      const day = utcDayOf(nowMs);
      return {
        day,
        requests: await store.getNumber(requestKey(day)),
        estimatedCostUsd: await store.getNumber(costKey(day)),
      };
    },
  };
}
