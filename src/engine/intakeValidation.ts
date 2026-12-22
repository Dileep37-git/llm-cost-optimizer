import { MODELS, getModelById } from './pricing.js';
import type { IntakeFieldName, IntakeLine, QualityRequirement, TaskType } from './types.js';

/**
 * Validation for structured workload JSON produced by the plain-English
 * intake (Day 4: free text -> LLM -> structured lines).
 *
 * The LLM's output is never trusted directly: it must pass this schema
 * check before it can pre-fill the workload form. Any failure returns
 * ok=false with fallbackToManualForm=true, and the UI falls back to the
 * manual form with a clear message. Cost maths never comes from the LLM;
 * validated lines still go through the deterministic cost engine.
 *
 * This module is shared by three callers, so the rules can never drift:
 * the serverless endpoint (api/intake.ts) validates model output before
 * returning it, the browser client re-validates what it receives, and
 * App.tsx reuses it to sanity-check workload lines restored from
 * localStorage.
 */

export const TASK_TYPES: TaskType[] = [
  'chat',
  'classification-extraction',
  'summarisation',
  'code-generation',
  'rag-qa',
  'agentic',
];

export const QUALITY_REQUIREMENTS: QualityRequirement[] = [
  'must-stay-frontier',
  'good-enough',
  'cheapest-that-works',
];

/** Every field name an intake line may list in `inferredFields`. */
export const INTAKE_FIELD_NAMES: IntakeFieldName[] = [
  'provider',
  'modelId',
  'requestsPerMonth',
  'avgInputTokens',
  'avgOutputTokens',
  'taskType',
  'qualityRequirement',
  'repeatedPrefixPct',
  'delayTolerantPct',
];

/** Hard caps: an intake response with more lines than this is rejected. */
export const MAX_INTAKE_LINES = 10;
/** Sanity ceilings so a hallucinated huge number cannot reach the engine. */
export const MAX_REQUESTS_PER_MONTH = 100_000_000;
export const MAX_TOKENS_PER_REQUEST = 2_000_000;

export interface IntakeValidationResult {
  /** True only when every line passed every check. */
  ok: boolean;
  /** Human-readable problems, e.g. "lines[0].modelId: unknown model". */
  errors: string[];
  /** True when the UI should fall back to the manual workload form. */
  fallbackToManualForm: boolean;
  /** Normalised workload lines, present only when ok is true. */
  lines?: IntakeLine[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkBoundedNumber(
  value: unknown,
  path: string,
  max: number,
  errors: string[],
): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push(`${path}: must be a number`);
    return null;
  }
  if (value < 0) {
    errors.push(`${path}: must be 0 or more`);
    return null;
  }
  if (value > max) {
    errors.push(`${path}: must be ${max} or less`);
    return null;
  }
  return value;
}

function checkPercentage(value: unknown, path: string, errors: string[]): number | null {
  return checkBoundedNumber(value, path, 100, errors);
}

function checkInferredFields(
  value: unknown,
  path: string,
  errors: string[],
): IntakeFieldName[] | null {
  // inferredFields is optional: older payloads (and lines restored from
  // localStorage) may not carry it. Absent means "nothing was inferred".
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.push(`${path}: must be an array of field names`);
    return null;
  }
  const fields: IntakeFieldName[] = [];
  for (const entry of value) {
    if (typeof entry === 'string' && INTAKE_FIELD_NAMES.includes(entry as IntakeFieldName)) {
      if (!fields.includes(entry as IntakeFieldName)) {
        fields.push(entry as IntakeFieldName);
      }
    } else {
      errors.push(`${path}: unknown field name ${JSON.stringify(entry)}`);
      return null;
    }
  }
  return fields;
}

function validateLine(raw: unknown, index: number, errors: string[]): IntakeLine | null {
  const path = `lines[${index}]`;
  if (!isRecord(raw)) {
    errors.push(`${path}: must be an object`);
    return null;
  }

  const required = [
    'provider',
    'modelId',
    'requestsPerMonth',
    'avgInputTokens',
    'avgOutputTokens',
    'taskType',
    'qualityRequirement',
    'repeatedPrefixPct',
    'delayTolerantPct',
  ];
  for (const field of required) {
    if (!(field in raw)) {
      errors.push(`${path}.${field}: missing required field`);
    }
  }

  let provider: string | null = null;
  if (typeof raw.provider === 'string' && raw.provider.trim() !== '') {
    provider = raw.provider;
  } else if ('provider' in raw) {
    errors.push(`${path}.provider: must be a non-empty string`);
  }

  let modelId: string | null = null;
  if (typeof raw.modelId === 'string' && raw.modelId.trim() !== '') {
    const model = getModelById(raw.modelId);
    if (!model) {
      errors.push(`${path}.modelId: unknown model "${raw.modelId}"`);
    } else {
      modelId = raw.modelId;
      if (provider !== null && provider !== model.provider) {
        errors.push(
          `${path}.provider: "${provider}" does not match model "${raw.modelId}" (provider "${model.provider}")`,
        );
      }
    }
  } else if ('modelId' in raw) {
    errors.push(`${path}.modelId: must be a non-empty string`);
  }

  const requestsPerMonth = checkBoundedNumber(
    raw.requestsPerMonth,
    `${path}.requestsPerMonth`,
    MAX_REQUESTS_PER_MONTH,
    errors,
  );
  const avgInputTokens = checkBoundedNumber(
    raw.avgInputTokens,
    `${path}.avgInputTokens`,
    MAX_TOKENS_PER_REQUEST,
    errors,
  );
  const avgOutputTokens = checkBoundedNumber(
    raw.avgOutputTokens,
    `${path}.avgOutputTokens`,
    MAX_TOKENS_PER_REQUEST,
    errors,
  );
  const repeatedPrefixPct = checkPercentage(raw.repeatedPrefixPct, `${path}.repeatedPrefixPct`, errors);
  const delayTolerantPct = checkPercentage(raw.delayTolerantPct, `${path}.delayTolerantPct`, errors);

  let taskType: TaskType | null = null;
  if (typeof raw.taskType === 'string' && TASK_TYPES.includes(raw.taskType as TaskType)) {
    taskType = raw.taskType as TaskType;
  } else if ('taskType' in raw) {
    errors.push(`${path}.taskType: must be one of ${TASK_TYPES.join(', ')}`);
  }

  let qualityRequirement: QualityRequirement | null = null;
  if (
    typeof raw.qualityRequirement === 'string' &&
    QUALITY_REQUIREMENTS.includes(raw.qualityRequirement as QualityRequirement)
  ) {
    qualityRequirement = raw.qualityRequirement as QualityRequirement;
  } else if ('qualityRequirement' in raw) {
    errors.push(
      `${path}.qualityRequirement: must be one of ${QUALITY_REQUIREMENTS.join(', ')}`,
    );
  }

  const inferredFields = checkInferredFields(raw.inferredFields, `${path}.inferredFields`, errors);

  if (
    provider === null ||
    modelId === null ||
    requestsPerMonth === null ||
    avgInputTokens === null ||
    avgOutputTokens === null ||
    repeatedPrefixPct === null ||
    delayTolerantPct === null ||
    taskType === null ||
    qualityRequirement === null ||
    inferredFields === null
  ) {
    return null;
  }

  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : `line-${index + 1}`,
    provider,
    modelId,
    requestsPerMonth,
    avgInputTokens,
    avgOutputTokens,
    taskType,
    qualityRequirement,
    repeatedPrefixPct,
    delayTolerantPct,
    inferredFields,
  };
}

/**
 * Validate an intake payload: either an array of workload lines, or an
 * object with a `lines` array. Returns normalised lines when valid.
 * An empty lines array is a failure (the text described no workload), so
 * the UI falls back to the manual form with a "could not find a workload"
 * message instead of silently clearing the visitor's lines.
 */
export function validateIntakePayload(payload: unknown): IntakeValidationResult {
  const errors: string[] = [];

  let rawLines: unknown = null;
  if (Array.isArray(payload)) {
    rawLines = payload;
  } else if (isRecord(payload) && Array.isArray(payload.lines)) {
    rawLines = payload.lines;
  } else {
    errors.push('payload: must be an array of workload lines or an object with a "lines" array');
    return { ok: false, errors, fallbackToManualForm: true };
  }

  const rawArray = rawLines as unknown[];
  if (rawArray.length === 0) {
    errors.push('lines: no workload lines found');
    return { ok: false, errors, fallbackToManualForm: true };
  }
  if (rawArray.length > MAX_INTAKE_LINES) {
    errors.push(`lines: too many lines (maximum ${MAX_INTAKE_LINES})`);
    return { ok: false, errors, fallbackToManualForm: true };
  }

  const lines: IntakeLine[] = [];
  rawArray.forEach((raw, index) => {
    const line = validateLine(raw, index, errors);
    if (line) lines.push(line);
  });

  if (errors.length > 0) {
    return { ok: false, errors, fallbackToManualForm: true };
  }
  return { ok: true, errors: [], fallbackToManualForm: false, lines };
}

/**
 * Extract the first JSON object/array from model output text.
 *
 * Structured output should return bare JSON, but local testing on
 * 20 December 2026 (Day 4 pre-build) showed a naive `JSON.parse` breaks
 * the moment the model wraps its answer in prose or a Markdown fence
 * ("Here is the workload: ```json ... ```"). This extractor is the fix:
 * it finds the outermost {...} or [...] span and parses only that. It
 * never repairs numbers or invents fields — anything extracted still has
 * to pass validateIntakePayload, and unparseable text still falls back.
 */
export function extractJsonFromText(text: string): unknown | null {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    // Fall through to span extraction.
  }
  const firstBrace = trimmed.indexOf('{');
  const firstBracket = trimmed.indexOf('[');
  const starts = [firstBrace, firstBracket].filter((i) => i >= 0);
  if (starts.length === 0) return null;
  const start = Math.min(...starts);
  const end = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'));
  if (end <= start) return null;
  try {
    return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
}

/** Parse raw LLM output text as JSON (tolerating prose/fences), then validate it. */
export function parseAndValidateIntake(text: string): IntakeValidationResult {
  const parsed = extractJsonFromText(text);
  if (parsed === null) {
    return {
      ok: false,
      errors: ['payload: response was not valid JSON'],
      fallbackToManualForm: true,
    };
  }
  return validateIntakePayload(parsed);
}

/**
 * JSON Schema for the intake response, sent to the LLM provider as its
 * structured-output schema (Gemini `responseSchema`, OpenRouter
 * `response_format`). The modelId enum is generated from the pricing
 * catalogue so the model can only pick models the engine can price —
 * and validateIntakePayload still re-checks every value in code, because
 * a schema-constrained model can still pick the wrong enum member or an
 * out-of-range number.
 */
export const INTAKE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    lines: {
      type: 'array',
      maxItems: MAX_INTAKE_LINES,
      items: {
        type: 'object',
        properties: {
          provider: { type: 'string' },
          modelId: { type: 'string', enum: MODELS.map((model) => model.modelId) },
          requestsPerMonth: { type: 'number', minimum: 0, maximum: MAX_REQUESTS_PER_MONTH },
          avgInputTokens: { type: 'number', minimum: 0, maximum: MAX_TOKENS_PER_REQUEST },
          avgOutputTokens: { type: 'number', minimum: 0, maximum: MAX_TOKENS_PER_REQUEST },
          taskType: { type: 'string', enum: [...TASK_TYPES] },
          qualityRequirement: { type: 'string', enum: [...QUALITY_REQUIREMENTS] },
          repeatedPrefixPct: { type: 'number', minimum: 0, maximum: 100 },
          delayTolerantPct: { type: 'number', minimum: 0, maximum: 100 },
          inferredFields: {
            type: 'array',
            items: { type: 'string', enum: [...INTAKE_FIELD_NAMES] },
          },
        },
        required: [
          'provider',
          'modelId',
          'requestsPerMonth',
          'avgInputTokens',
          'avgOutputTokens',
          'taskType',
          'qualityRequirement',
          'repeatedPrefixPct',
          'delayTolerantPct',
          'inferredFields',
        ],
      },
    },
  },
  required: ['lines'],
} as const;
