import { getModelById } from './pricing';
import type { QualityRequirement, TaskType, WorkloadLine } from './types';

/**
 * Validation for structured workload JSON produced by the plain-English
 * intake (Day 4: free text -> LLM -> structured lines).
 *
 * The LLM's output is never trusted directly: it must pass this schema
 * check before it can pre-fill the workload form. Any failure returns
 * ok=false with fallbackToManualForm=true, and the UI falls back to the
 * manual form with a clear message. Cost maths never comes from the LLM;
 * validated lines still go through the deterministic cost engine.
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

export interface IntakeValidationResult {
  /** True only when every line passed every check. */
  ok: boolean;
  /** Human-readable problems, e.g. "lines[0].modelId: unknown model". */
  errors: string[];
  /** True when the UI should fall back to the manual workload form. */
  fallbackToManualForm: boolean;
  /** Normalised workload lines, present only when ok is true. */
  lines?: WorkloadLine[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkNonNegativeNumber(
  value: unknown,
  path: string,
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
  return value;
}

function checkPercentage(value: unknown, path: string, errors: string[]): number | null {
  const num = checkNonNegativeNumber(value, path, errors);
  if (num === null) return null;
  if (num > 100) {
    errors.push(`${path}: must be between 0 and 100`);
    return null;
  }
  return num;
}

function validateLine(raw: unknown, index: number, errors: string[]): WorkloadLine | null {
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

  const requestsPerMonth = checkNonNegativeNumber(raw.requestsPerMonth, `${path}.requestsPerMonth`, errors);
  const avgInputTokens = checkNonNegativeNumber(raw.avgInputTokens, `${path}.avgInputTokens`, errors);
  const avgOutputTokens = checkNonNegativeNumber(raw.avgOutputTokens, `${path}.avgOutputTokens`, errors);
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

  if (
    provider === null ||
    modelId === null ||
    requestsPerMonth === null ||
    avgInputTokens === null ||
    avgOutputTokens === null ||
    repeatedPrefixPct === null ||
    delayTolerantPct === null ||
    taskType === null ||
    qualityRequirement === null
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
  };
}

/**
 * Validate an intake payload: either an array of workload lines, or an
 * object with a `lines` array. Returns normalised lines when valid.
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

  const lines: WorkloadLine[] = [];
  (rawLines as unknown[]).forEach((raw, index) => {
    const line = validateLine(raw, index, errors);
    if (line) lines.push(line);
  });

  if (errors.length > 0) {
    return { ok: false, errors, fallbackToManualForm: true };
  }
  return { ok: true, errors: [], fallbackToManualForm: false, lines };
}

/** Parse raw LLM output text as JSON, then validate it. */
export function parseAndValidateIntake(text: string): IntakeValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      errors: ['payload: response was not valid JSON'],
      fallbackToManualForm: true,
    };
  }
  return validateIntakePayload(parsed);
}
