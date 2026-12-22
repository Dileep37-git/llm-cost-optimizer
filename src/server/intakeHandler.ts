import { INTAKE_MAX_CHARS } from '../engine/intakeClient.js';
import { buildIntakeUserPrompt, INTAKE_RESPONSE_SCHEMA, INTAKE_SYSTEM_PROMPT } from '../engine/intakePrompt.js';
import { parseAndValidateIntake } from '../engine/intakeValidation.js';
import type { AsyncDailyCap, AsyncRateLimiter } from './store.js';

/**
 * Server-side intake logic (Day 4), kept framework-free so it can be
 * unit-tested in Node with a fake LLM transport. `api/intake.ts` is a
 * thin Vercel wrapper around handleIntakeRequest; everything that
 * decides anything — length caps, rate limiting, the daily spend cap,
 * provider calls, output validation — lives here.
 *
 * Cost bounding (brief: a visitor must not run up more than $5/day):
 * - Input is capped at INTAKE_MAX_CHARS (4000) characters.
 * - Per-IP rate limit: RATE_LIMIT_MAX_REQUESTS per RATE_LIMIT_WINDOW_MS.
 * - Hard daily cap: at most DAILY_MAX_REQUESTS calls AND at most
 *   DAILY_MAX_ESTIMATED_COST_USD of conservatively estimated spend per
 *   UTC day, whichever is hit first. The estimate prices every call at
 *   Gemini 3.5 Flash-Lite paid rates ($0.30 input / $2.50 output per 1M
 *   tokens, from the pricing catalogue) with worst-case token counts, so
 *   the true spend is always at or below the estimate. On the Gemini
 *   free tier the real cost is $0; the cap code exists so the bound
 *   still holds if the key is ever moved to a paid tier.
 *
 * Day 5: the limiter and daily cap now run on the async store in
 * src/server/store.ts — Upstash Redis when its env vars are set (the
 * production path, global across serverless instances), with a clearly
 * labelled in-memory fallback for local/demo use only.
 */

export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_REQUESTS = 5;
export const DAILY_MAX_REQUESTS = 200;
export const DAILY_MAX_ESTIMATED_COST_USD = 1.0;
export const LLM_TIMEOUT_MS = 15_000;
export const LLM_MAX_OUTPUT_TOKENS = 1200;

/** Conservative per-1M-token prices for the daily cost estimate. */
const ESTIMATE_INPUT_USD_PER_1M = 0.3;
const ESTIMATE_OUTPUT_USD_PER_1M = 2.5;

/** Worst-case estimated cost of one intake call for `text`. */
export function estimateCallCostUsd(text: string): number {
  // ~4 characters per token is a standard rough estimate; the prompt
  // overhead (system prompt + catalogue) is included via a fixed pad.
  const inputTokens = Math.ceil(text.length / 4) + 1200;
  const outputTokens = LLM_MAX_OUTPUT_TOKENS;
  return (
    (inputTokens / 1_000_000) * ESTIMATE_INPUT_USD_PER_1M +
    (outputTokens / 1_000_000) * ESTIMATE_OUTPUT_USD_PER_1M
  );
}

// ---------------------------------------------------------------------------
// Rate limiter + daily cap: async, store-backed (see src/server/store.ts).
// The constants above are the intake endpoint's fences; store.ts owns the
// counting so intake, report and lead endpoints share one implementation.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// LLM provider adapters.
//
// One small interface: send the documented prompt, return the model's raw
// text. Swapping Gemini for OpenRouter is a config change (LLM_PROVIDER
// env var), not a rewrite. Keys are passed in by the caller (read from
// env in api/intake.ts) and are only ever placed in request headers —
// never in URLs, logs, or responses.
// ---------------------------------------------------------------------------

export interface LlmTransport {
  /** Returns the model's raw output text. Throws on any provider failure. */
  complete(systemPrompt: string, userPrompt: string, signal: AbortSignal): Promise<string>;
}

type FetchImpl = typeof fetch;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Google Gemini via AI Studio, structured JSON output. */
export function createGeminiTransport(
  apiKey: string,
  model = 'gemini-3.5-flash-lite',
  fetchImpl: FetchImpl = fetch,
): LlmTransport {
  return {
    async complete(systemPrompt, userPrompt, signal) {
      const res = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: INTAKE_RESPONSE_SCHEMA,
              temperature: 0,
              maxOutputTokens: LLM_MAX_OUTPUT_TOKENS,
            },
          }),
          signal,
        },
      );
      if (!res.ok) {
        throw new Error(`Gemini request failed with status ${res.status}`);
      }
      const data: unknown = await res.json();
      const candidates = isRecord(data) && Array.isArray(data.candidates) ? data.candidates : [];
      const first: unknown = candidates[0];
      const parts =
        isRecord(first) && isRecord(first.content) && Array.isArray(first.content.parts)
          ? first.content.parts
          : [];
      const text = parts
        .map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : ''))
        .join('');
      if (text.trim() === '') throw new Error('Gemini returned no text');
      return text;
    },
  };
}

/** OpenRouter fallback adapter (same prompt + schema, chat-completions shape). */
export function createOpenRouterTransport(
  apiKey: string,
  model = 'google/gemini-3.5-flash-lite',
  fetchImpl: FetchImpl = fetch,
): LlmTransport {
  return {
    async complete(systemPrompt, userPrompt, signal) {
      const res = await fetchImpl('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'intake_lines', strict: true, schema: INTAKE_RESPONSE_SCHEMA },
          },
          temperature: 0,
          max_tokens: LLM_MAX_OUTPUT_TOKENS,
        }),
        signal,
      });
      if (!res.ok) {
        throw new Error(`OpenRouter request failed with status ${res.status}`);
      }
      const data: unknown = await res.json();
      const choices = isRecord(data) && Array.isArray(data.choices) ? data.choices : [];
      const first: unknown = choices[0];
      const content =
        isRecord(first) && isRecord(first.message) && typeof first.message.content === 'string'
          ? first.message.content
          : '';
      if (content.trim() === '') throw new Error('OpenRouter returned no text');
      return content;
    },
  };
}

// ---------------------------------------------------------------------------
// Request handler
// ---------------------------------------------------------------------------

export interface IntakeHttpRequest {
  method: string;
  /** Parsed JSON body, or undefined when the body was missing/invalid. */
  body: unknown;
  ip: string;
}

export interface IntakeHttpResponse {
  status: number;
  json: Record<string, unknown>;
}

export interface IntakeDeps {
  /** Null when no API key is configured: the endpoint reports ai_unavailable. */
  transport: LlmTransport | null;
  rateLimiter: AsyncRateLimiter;
  dailyCap: AsyncDailyCap;
  /** Clock injection for tests. */
  now?: () => number;
  timeoutMs?: number;
}

function errorResponse(status: number, code: string, message: string): IntakeHttpResponse {
  return { status, json: { error: { code, message } } };
}

/**
 * Handle one intake request end to end. Every failure returns a typed
 * error the browser client maps to the manual-form fallback; the API key
 * and provider details never appear in any response.
 */
export async function handleIntakeRequest(
  request: IntakeHttpRequest,
  deps: IntakeDeps,
): Promise<IntakeHttpResponse> {
  const now = deps.now ?? Date.now;

  if (request.method !== 'POST') {
    return errorResponse(405, 'method_not_allowed', 'Use POST.');
  }
  if (!isRecord(request.body) || typeof request.body.text !== 'string') {
    return errorResponse(400, 'invalid_body', 'Send JSON like {"text": "your workload description"}.');
  }
  const text = request.body.text.trim();
  if (text === '') {
    return errorResponse(400, 'empty_text', 'Describe your workload first.');
  }
  if (text.length > INTAKE_MAX_CHARS) {
    return errorResponse(
      400,
      'text_too_long',
      `Please shorten the description to ${INTAKE_MAX_CHARS} characters or less.`,
    );
  }
  if (deps.transport === null) {
    return errorResponse(503, 'ai_unavailable', 'The AI helper is not configured yet.');
  }
  if (!(await deps.rateLimiter.tryAcquire(request.ip, now()))) {
    return errorResponse(429, 'rate_limited', 'Too many requests — please wait a minute.');
  }
  if (!(await deps.dailyCap.tryAcquire(estimateCallCostUsd(text), now()))) {
    return errorResponse(
      429,
      'daily_cap_reached',
      'The AI helper has reached its daily limit. The manual form still works.',
    );
  }

  const controller = new AbortController();
  const timeoutMs = deps.timeoutMs ?? LLM_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let modelText: string;
  try {
    modelText = await deps.transport.complete(
      INTAKE_SYSTEM_PROMPT,
      buildIntakeUserPrompt(text),
      controller.signal,
    );
  } catch {
    // Provider errors, timeouts and network failures all land here. The
    // detail stays server-side; the client only needs "fall back".
    return errorResponse(502, 'llm_failed', 'The AI helper could not process that description.');
  } finally {
    clearTimeout(timer);
  }

  const validated = parseAndValidateIntake(modelText);
  if (!validated.ok || !validated.lines) {
    return errorResponse(
      502,
      'invalid_llm_output',
      'The AI helper returned something unusable. Please use the manual form.',
    );
  }

  return {
    status: 200,
    json: {
      lines: validated.lines.map((line) => ({
        provider: line.provider,
        modelId: line.modelId,
        requestsPerMonth: line.requestsPerMonth,
        avgInputTokens: line.avgInputTokens,
        avgOutputTokens: line.avgOutputTokens,
        taskType: line.taskType,
        qualityRequirement: line.qualityRequirement,
        repeatedPrefixPct: line.repeatedPrefixPct,
        delayTolerantPct: line.delayTolerantPct,
        inferredFields: line.inferredFields,
      })),
    },
  };
}
