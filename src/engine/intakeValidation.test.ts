import { describe, expect, it } from 'vitest';
import { parseAndValidateIntake, validateIntakePayload } from './intakeValidation';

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
});
