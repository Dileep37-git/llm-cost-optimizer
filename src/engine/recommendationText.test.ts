import { describe, expect, it } from 'vitest';
import { EXAMPLE_WORKLOAD_LINE, analyseLine } from './costEngine.js';
import { buildRecommendationReason } from './recommendationText.js';
import type { WorkloadLine } from './types.js';

/**
 * Day 3: the one-sentence recommendation reason is deterministic template
 * text from the LineResult, so it is tested like the engine maths.
 */
describe('recommendation reason builder', () => {
  it('worked example names both models, the tier, the task and the 93% saving', () => {
    const result = analyseLine({ ...EXAMPLE_WORKLOAD_LINE });
    const reason = buildRecommendationReason(result, EXAMPLE_WORKLOAD_LINE.taskType);
    expect(reason).toContain('GPT-6.2 Sol');
    expect(reason).toContain('Mistral Small 4');
    expect(reason).toContain('Strong-tier');
    expect(reason).toContain('RAG / Q&A');
    expect(reason).toContain('93% lower token cost');
  });

  it('returns exactly one sentence (one full stop at the end, no line breaks)', () => {
    const result = analyseLine({ ...EXAMPLE_WORKLOAD_LINE });
    const reason = buildRecommendationReason(result, EXAMPLE_WORKLOAD_LINE.taskType);
    expect(reason.endsWith('.')).toBe(true);
    expect(reason).not.toContain('\n');
    // Model names contain dots (e.g. "GPT-6.2"), so count sentence breaks.
    expect(reason.split('. ')).toHaveLength(1);
  });

  it('must-stay-frontier reasons cite the Frontier tier', () => {
    const line: WorkloadLine = {
      ...EXAMPLE_WORKLOAD_LINE,
      qualityRequirement: 'must-stay-frontier',
    };
    const reason = buildRecommendationReason(analyseLine(line), line.taskType);
    expect(reason).toContain('GPT-OSS 120B (Groq)');
    expect(reason).toContain('Frontier-tier');
  });

  it('a line already on the cheapest qualifying model says so honestly', () => {
    const line: WorkloadLine = {
      ...EXAMPLE_WORKLOAD_LINE,
      provider: 'Mistral',
      modelId: 'ministral-3b-2512',
      taskType: 'chat',
      qualityRequirement: 'cheapest-that-works',
    };
    const result = analyseLine(line);
    expect(result.downgradeModel?.modelId).toBe('ministral-3b-2512');
    const reason = buildRecommendationReason(result, line.taskType);
    expect(reason).toContain('Staying on Ministral 3B');
    expect(reason).toContain('already the cheapest qualifying choice');
  });

  it('zero-volume lines ask for volume instead of inventing a recommendation', () => {
    const line: WorkloadLine = { ...EXAMPLE_WORKLOAD_LINE, requestsPerMonth: 0 };
    const reason = buildRecommendationReason(analyseLine(line), line.taskType);
    expect(reason).toContain('Add request volume and token sizes');
  });

  it('unpriceable lines explain the problem instead of crashing', () => {
    const line: WorkloadLine = { ...EXAMPLE_WORKLOAD_LINE, modelId: 'gpt-99-ultra' };
    const reason = buildRecommendationReason(analyseLine(line), line.taskType);
    expect(reason).toContain('could not be priced');
  });
});
