import { describe, expect, it } from 'vitest';
import {
  extractJsonFromText,
  parseAndValidateIntake,
  validateIntakePayload,
} from './intakeValidation.js';

const validLine = {
  provider: 'OpenAI',
  modelId: 'gpt-6.2-sol',
  requestsPerMonth: 200_000,
  avgInputTokens: 4_000,
  avgOutputTokens: 800,
  taskType: 'rag-qa',
  qualityRequirement: 'good-enough',
  repeatedPrefixPct: 60,
  delayTolerantPct: 30,
};

describe('intake validation', () => {
  it('test 7: a valid structured workload JSON passes the schema check', () => {
    const result = validateIntakePayload({ lines: [validLine] });
    expect(result.ok).toBe(true);
    expect(result.fallbackToManualForm).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.lines).toHaveLength(1);
    expect(result.lines?.[0].modelId).toBe('gpt-6.2-sol');
    expect(result.lines?.[0].id).toBe('line-1');
  });

  it('accepts a bare array of lines as well as a { lines } object', () => {
    const result = validateIntakePayload([validLine]);
    expect(result.ok).toBe(true);
    expect(result.lines).toHaveLength(1);
  });

  it('test 8: a missing field is rejected and triggers the manual-form fallback', () => {
    const missingField: Record<string, unknown> = { ...validLine };
    delete missingField.requestsPerMonth;
    const result = validateIntakePayload({ lines: [missingField] });
    expect(result.ok).toBe(false);
    expect(result.fallbackToManualForm).toBe(true);
    expect(result.errors.join(' ')).toContain('requestsPerMonth');
    expect(result.lines).toBeUndefined();
  });

  it('test 8: a wrong-typed field is rejected', () => {
    const result = validateIntakePayload({
      lines: [{ ...validLine, requestsPerMonth: 'two hundred thousand' }],
    });
    expect(result.ok).toBe(false);
    expect(result.fallbackToManualForm).toBe(true);
    expect(result.errors.join(' ')).toContain('requestsPerMonth');
  });

  it('test 8: an unknown model id is rejected', () => {
    const result = validateIntakePayload({
      lines: [{ ...validLine, modelId: 'gpt-99-ultra' }],
    });
    expect(result.ok).toBe(false);
    expect(result.fallbackToManualForm).toBe(true);
    expect(result.errors.join(' ')).toContain('unknown model');
  });

  it('rejects invalid enum values and out-of-range percentages', () => {
    const badTask = validateIntakePayload({
      lines: [{ ...validLine, taskType: 'poetry' }],
    });
    expect(badTask.ok).toBe(false);
    expect(badTask.errors.join(' ')).toContain('taskType');

    const badPct = validateIntakePayload({
      lines: [{ ...validLine, repeatedPrefixPct: 140 }],
    });
    expect(badPct.ok).toBe(false);
    expect(badPct.errors.join(' ')).toContain('repeatedPrefixPct');

    const negative = validateIntakePayload({
      lines: [{ ...validLine, avgOutputTokens: -5 }],
    });
    expect(negative.ok).toBe(false);
    expect(negative.errors.join(' ')).toContain('avgOutputTokens');
  });

  it('rejects a provider that does not match the model', () => {
    const result = validateIntakePayload({
      lines: [{ ...validLine, provider: 'Mistral' }],
    });
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('does not match');
  });

  it('non-JSON LLM output falls back to the manual form', () => {
    const result = parseAndValidateIntake('Sorry, I could not work that out.');
    expect(result.ok).toBe(false);
    expect(result.fallbackToManualForm).toBe(true);
  });

  it('valid JSON text from the LLM parses and passes', () => {
    const result = parseAndValidateIntake(JSON.stringify({ lines: [validLine] }));
    expect(result.ok).toBe(true);
    expect(result.lines?.[0].taskType).toBe('rag-qa');
  });

  // --- Day 4 additions -------------------------------------------------

  it('preserves inferredFields so the UI can mark AI-guessed values', () => {
    const result = validateIntakePayload({
      lines: [{ ...validLine, inferredFields: ['repeatedPrefixPct', 'delayTolerantPct'] }],
    });
    expect(result.ok).toBe(true);
    expect(result.lines?.[0].inferredFields).toEqual(['repeatedPrefixPct', 'delayTolerantPct']);
  });

  it('treats a missing inferredFields as "nothing inferred" (localStorage lines)', () => {
    const result = validateIntakePayload({ lines: [validLine] });
    expect(result.ok).toBe(true);
    expect(result.lines?.[0].inferredFields).toEqual([]);
  });

  it('rejects unknown or wrongly-typed inferredFields entries', () => {
    const unknown = validateIntakePayload({
      lines: [{ ...validLine, inferredFields: ['monthlyCost'] }],
    });
    expect(unknown.ok).toBe(false);
    expect(unknown.errors.join(' ')).toContain('inferredFields');

    const wrongType = validateIntakePayload({
      lines: [{ ...validLine, inferredFields: 'repeatedPrefixPct' }],
    });
    expect(wrongType.ok).toBe(false);
    expect(wrongType.fallbackToManualForm).toBe(true);
  });

  it('rejects NaN, infinite and over-ceiling numbers', () => {
    const nan = validateIntakePayload({ lines: [{ ...validLine, avgInputTokens: Number.NaN }] });
    expect(nan.ok).toBe(false);
    expect(nan.errors.join(' ')).toContain('avgInputTokens');

    const huge = validateIntakePayload({
      lines: [{ ...validLine, requestsPerMonth: 999_999_999_999 }],
    });
    expect(huge.ok).toBe(false);
    expect(huge.errors.join(' ')).toContain('requestsPerMonth');
  });

  it('rejects an unknown quality requirement', () => {
    const result = validateIntakePayload({
      lines: [{ ...validLine, qualityRequirement: 'premium' }],
    });
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('qualityRequirement');
  });

  it('empty lines fall back instead of clearing the visitor workload', () => {
    const result = validateIntakePayload({ lines: [] });
    expect(result.ok).toBe(false);
    expect(result.fallbackToManualForm).toBe(true);
    expect(result.errors.join(' ')).toContain('no workload lines');
  });

  it('rejects more lines than the intake cap allows', () => {
    const result = validateIntakePayload({
      lines: Array.from({ length: 11 }, () => ({ ...validLine })),
    });
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('too many lines');
  });

  it('prose-wrapped JSON breaks a naive parser but is extracted and validated', () => {
    // The concrete breaking input found in local Day 4 pre-build testing
    // (20 Dec 2026): a helpful model wraps valid JSON in prose and a
    // Markdown fence. JSON.parse alone throws on it; extractJsonFromText
    // recovers the object and the schema check still runs.
    const proseWrapped =
      'Here is the workload you described:\n```json\n' +
      JSON.stringify({ lines: [{ ...validLine, inferredFields: ['taskType'] }] }) +
      '\n```\nLet me know if you want changes!';
    expect(() => JSON.parse(proseWrapped)).toThrow();

    const result = parseAndValidateIntake(proseWrapped);
    expect(result.ok).toBe(true);
    expect(result.lines?.[0].inferredFields).toEqual(['taskType']);
  });

  it('prose-wrapped JSON with an unknown model is still rejected after extraction', () => {
    const proseWrapped =
      'Sure! ' + JSON.stringify({ lines: [{ ...validLine, modelId: 'gpt-99-ultra' }] });
    const result = parseAndValidateIntake(proseWrapped);
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('unknown model');
  });

  it('extractJsonFromText returns null for text with no JSON span', () => {
    expect(extractJsonFromText('no json here at all')).toBeNull();
    expect(extractJsonFromText('{"lines": [broken')).toBeNull();
  });
});
