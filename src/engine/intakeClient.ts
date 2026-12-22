import { MODELS, getModelById } from './pricing.js';
import { validateIntakePayload } from './intakeValidation.js';
import type { IntakeFieldName, IntakeLine, QualityRequirement, TaskType } from './types.js';

/**
 * Browser-side intake client (Day 4): sends the visitor's plain-English
 * description to the serverless endpoint and turns whatever comes back
 * into either reviewable workload lines or a clear manual-form fallback.
 *
 * Everything here is pure and transport-injected so it can be unit-tested
 * without a network: tests pass fake transports, the UI passes either the
 * HTTP transport (production, calls /api/intake) or the stub transport
 * (local demo mode, clearly labelled — never presented as a real LLM).
 *
 * The client re-validates the server response with the same validator the
 * server used. The server is trusted to hold the API key, never to be
 * infallible: a schema-invalid response falls back exactly like a
 * network failure.
 */

/** Maximum description length, enforced in the UI and again on the server. */
export const INTAKE_MAX_CHARS = 4000;

/** Example description offered by the "Use an example" button. */
export const EXAMPLE_INTAKE_TEXT =
  'We run a customer support chatbot on GPT-6.2 Sol answering about 200,000 requests a month. ' +
  'Each request sends roughly 4,000 input tokens (most of it is the same system prompt and help-centre ' +
  'context, maybe 60% repeated) and gets about 800 output tokens back. Quality matters but good enough ' +
  'is fine, and around 30% of requests could wait for batch processing.';

export interface IntakeTransportResponse {
  status: number;
  /** Parsed JSON body, or null when the body was not JSON. */
  body: unknown;
}

/** A transport delivers the description and returns the raw response. */
export type IntakeTransport = (request: {
  text: string;
  signal: AbortSignal;
}) => Promise<IntakeTransportResponse>;

export type IntakeClientStatus = 'success' | 'fallback' | 'ai-off' | 'invalid-input';

export interface IntakeClientResult {
  status: IntakeClientStatus;
  /** Visitor-facing explanation, always set. */
  message: string;
  /** Validated lines for review, present only on success. */
  lines?: IntakeLine[];
  /** True when the lines came from the local stub/demo transport. */
  demo: boolean;
  /** Machine-readable failure detail for logging/tests. */
  errors: string[];
}

const FALLBACK_MESSAGE =
  'The AI helper could not turn that into workload lines, so nothing was changed. ' +
  'You can describe it again in simpler words, or fill in the form below by hand — it works fully without AI.';

function fallback(errors: string[], demo: boolean, message: string = FALLBACK_MESSAGE): IntakeClientResult {
  return { status: 'fallback', message, demo, errors };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Run one intake extraction.
 *
 * Failure mapping (every path lands on the manual form, never a crash):
 * AI off -> 'ai-off' (no transport call); empty/over-long text ->
 * 'invalid-input' (no transport call); transport throws, times out,
 * returns non-200, returns non-JSON, returns schema-invalid lines, or
 * returns zero lines -> 'fallback' with a clear message.
 */
export async function runIntake(
  text: string,
  transport: IntakeTransport,
  options: { aiEnabled: boolean; timeoutMs?: number; demo?: boolean },
): Promise<IntakeClientResult> {
  const demo = options.demo ?? false;
  if (!options.aiEnabled) {
    return {
      status: 'ai-off',
      message: 'AI help is off. Fill in the workload form below by hand — it works fully without AI.',
      demo,
      errors: [],
    };
  }

  const trimmed = text.trim();
  if (trimmed === '') {
    return {
      status: 'invalid-input',
      message: 'Describe your workload first — for example which model you use and roughly how many requests you send each month.',
      demo,
      errors: ['input: empty'],
    };
  }
  if (trimmed.length > INTAKE_MAX_CHARS) {
    return {
      status: 'invalid-input',
      message: `That description is ${trimmed.length} characters — please shorten it to ${INTAKE_MAX_CHARS} characters or less.`,
      demo,
      errors: [`input: ${trimmed.length} chars exceeds ${INTAKE_MAX_CHARS}`],
    };
  }

  const timeoutMs = options.timeoutMs ?? 20_000;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`intake timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  let response: IntakeTransportResponse;
  try {
    response = await Promise.race([transport({ text: trimmed, signal: controller.signal }), timeout]);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return fallback([`transport: ${detail}`], demo);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  if (response.status !== 200) {
    const code =
      isRecord(response.body) && isRecord(response.body.error) && typeof response.body.error.code === 'string'
        ? response.body.error.code
        : `http_${response.status}`;
    const friendly =
      code === 'rate_limited'
        ? 'The AI helper is busy right now (too many requests). Please wait a minute, or fill in the form below by hand.'
        : code === 'daily_cap_reached' || code === 'ai_unavailable'
          ? 'The AI helper is unavailable right now. The form below works fully without AI — please fill it in by hand.'
          : FALLBACK_MESSAGE;
    return fallback([`server: ${code}`], demo, friendly);
  }

  // Success body shape: { lines: [...] } (validated again here).
  const validated = validateIntakePayload(response.body);
  if (!validated.ok || !validated.lines) {
    return fallback(validated.errors, demo);
  }

  return {
    status: 'success',
    message: demo
      ? `Demo mode: sample extraction filled in ${validated.lines.length} workload line${validated.lines.length === 1 ? '' : 's'} below. This did not use a real AI model — review every field, especially the ones marked "AI-guessed", then calculate.`
      : `Filled in ${validated.lines.length} workload line${validated.lines.length === 1 ? '' : 's'} below. Review every field — especially the ones marked "AI-guessed" — edit anything that looks wrong, then calculate.`,
    lines: validated.lines,
    demo,
    errors: [],
  };
}

/** Production transport: POSTs to the serverless endpoint. */
export function createHttpTransport(
  fetchImpl: typeof fetch = fetch,
  endpoint = '/api/intake',
): IntakeTransport {
  return async ({ text, signal }) => {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal,
    });
    let body: unknown = null;
    try {
      body = (await res.json()) as unknown;
    } catch {
      body = null;
    }
    return { status: res.status, body };
  };
}

// ---------------------------------------------------------------------------
// Stub/demo transport.
//
// A deterministic keyword extractor used for local review and tests. It
// exists so the Day 4 UI can be reviewed on Monday before any API key or
// deployment exists. It is NOT an LLM: the UI labels every result from it
// as demo mode, and fields it guesses are marked inferred exactly like
// real LLM guesses. It only recognises catalogue models and simple
// number patterns; anything else returns zero lines and the client falls
// back to the manual form, which is also the honest demo of the fallback.
// ---------------------------------------------------------------------------

function parseLooseNumber(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim().toLowerCase();
  const match = cleaned.match(/^(\d+(?:\.\d+)?)\s*(k|m|million|thousand)?$/);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return null;
  const unit = match[2];
  if (unit === 'k' || unit === 'thousand') return Math.round(base * 1_000);
  if (unit === 'm' || unit === 'million') return Math.round(base * 1_000_000);
  return Math.round(base);
}

function findNumberNear(text: string, patterns: RegExp[]): number | null {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      const value = parseLooseNumber(match[1]);
      if (value !== null) return value;
    }
  }
  return null;
}

function detectTaskType(lower: string): { taskType: TaskType; inferred: boolean } {
  if (/(classif|extract|label|tagging|moderation)/.test(lower)) {
    return { taskType: 'classification-extraction', inferred: false };
  }
  if (/(summar|digest|tl;?dr)/.test(lower)) return { taskType: 'summarisation', inferred: false };
  if (/(code|programming|developer|coding)/.test(lower)) {
    return { taskType: 'code-generation', inferred: false };
  }
  if (/(rag|retrieval|knowledge base|help-centre|help center|documents? q&a|search)/.test(lower)) {
    return { taskType: 'rag-qa', inferred: false };
  }
  if (/(agent|multi-step|workflow|tool use|autonomous)/.test(lower)) {
    return { taskType: 'agentic', inferred: false };
  }
  if (/(chat|support|assistant|conversation)/.test(lower)) {
    return { taskType: 'chat', inferred: false };
  }
  return { taskType: 'chat', inferred: true };
}

function detectQuality(lower: string): { qualityRequirement: QualityRequirement; inferred: boolean } {
  if (/(frontier|best possible|highest quality|cannot drop|must not drop|top quality)/.test(lower)) {
    return { qualityRequirement: 'must-stay-frontier', inferred: false };
  }
  if (/(cheapest|cost matters most|lowest cost|as cheap as possible)/.test(lower)) {
    return { qualityRequirement: 'cheapest-that-works', inferred: false };
  }
  if (/(good enough|good-enough)/.test(lower)) {
    return { qualityRequirement: 'good-enough', inferred: false };
  }
  return { qualityRequirement: 'good-enough', inferred: true };
}

/** Extract demo lines from text with plain keyword rules (see header note). */
export function stubExtractLines(text: string): { lines: Record<string, unknown>[] } {
  const lower = text.toLowerCase();
  const model =
    MODELS.find((m) => lower.includes(m.modelId.toLowerCase())) ??
    MODELS.find((m) => lower.includes(m.displayName.toLowerCase().replace(/\s*\(groq\)$/, ''))) ??
    MODELS.find((m) => lower.includes(m.provider.toLowerCase().replace(' (open-weight)', '')));
  if (!model) return { lines: [] };

  const inferred: IntakeFieldName[] = [];
  const modelMatchedById =
    lower.includes(model.modelId.toLowerCase()) ||
    lower.includes(model.displayName.toLowerCase().replace(/\s*\(groq\)$/, ''));
  if (!modelMatchedById) inferred.push('provider', 'modelId');

  const requestsPerMonth =
    findNumberNear(lower, [
      /([\d,.]+\s*(?:k|m|million|thousand)?)\s*(?:requests?|calls?|messages?|queries)\s*(?:per|\/)\s*month/,
      /([\d,.]+\s*(?:k|m|million|thousand)?)\s*(?:requests?|calls?|messages?|queries)\s*a\s*month/,
      /([\d,.]+\s*(?:k|m|million|thousand)?)\s*(?:monthly\s*)?(?:requests?|calls?)/,
    ]) ?? 50_000;
  if (requestsPerMonth === 50_000) inferred.push('requestsPerMonth');

  const avgInputTokens =
    findNumberNear(lower, [
      /([\d,.]+\s*(?:k|m|million|thousand)?)\s*(?:input|prompt)\s*tokens?/,
      /([\d,.]+\s*(?:k|m|million|thousand)?)\s*tokens?\s*(?:of\s*)?(?:input|prompt)/,
    ]) ?? 2_000;
  if (avgInputTokens === 2_000) inferred.push('avgInputTokens');

  const avgOutputTokens =
    findNumberNear(lower, [
      /([\d,.]+\s*(?:k|m|million|thousand)?)\s*(?:output|response|completion)\s*tokens?/,
      /([\d,.]+\s*(?:k|m|million|thousand)?)\s*tokens?\s*(?:of\s*)?(?:output|response)/,
    ]) ?? 500;
  if (avgOutputTokens === 500) inferred.push('avgOutputTokens');

  const repeatedPrefixPct =
    findNumberNear(lower, [/(\d+(?:\.\d+)?)\s*%\s*(?:repeated|shared|same|system prompt)/, /(?:repeated|shared)[^%]{0,40}?(\d+(?:\.\d+)?)\s*%/]) ?? 30;
  if (repeatedPrefixPct === 30) inferred.push('repeatedPrefixPct');

  const delayTolerantPct =
    findNumberNear(lower, [/(\d+(?:\.\d+)?)\s*%[^.]{0,60}?(?:batch|wait|delay|overnight)/, /(?:batch|delay)[^%]{0,40}?(\d+(?:\.\d+)?)\s*%/]) ?? 10;
  if (delayTolerantPct === 10) inferred.push('delayTolerantPct');

  const { taskType, inferred: taskInferred } = detectTaskType(lower);
  if (taskInferred) inferred.push('taskType');
  const { qualityRequirement, inferred: qualityInferred } = detectQuality(lower);
  if (qualityInferred) inferred.push('qualityRequirement');

  const known = getModelById(model.modelId);
  if (!known) return { lines: [] };

  return {
    lines: [
      {
        provider: known.provider,
        modelId: known.modelId,
        requestsPerMonth,
        avgInputTokens,
        avgOutputTokens,
        taskType,
        qualityRequirement,
        repeatedPrefixPct,
        delayTolerantPct,
        inferredFields: inferred,
      },
    ],
  };
}

/** Demo transport wrapping stubExtractLines in the server response shape. */
export function createStubTransport(): IntakeTransport {
  return ({ text }) => Promise.resolve({ status: 200, body: stubExtractLines(text) });
}
