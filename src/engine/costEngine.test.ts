import { describe, expect, it } from 'vitest';
import {
  EXAMPLE_WORKLOAD_LINE,
  analyseLine,
  analyseWorkload,
  qualifiesForLine,
  tokenCost,
} from './costEngine.js';
import { getModelById } from './pricing.js';
import type { WorkloadLine } from './types.js';

/**
 * Worked example (hand-checked in the Day 2 pack):
 * GPT-6.2 Sol, RAG/Q&A, good-enough, 200,000 requests/month,
 * 4,000 avg input tokens, 800 avg output tokens,
 * 60% repeated prefix, 30% delay-tolerant.
 * Current $3,200.00 -> optimised $55.98 (annual saving ~$37,728).
 */
const example: WorkloadLine = { ...EXAMPLE_WORKLOAD_LINE };

describe('cost engine — worked example', () => {
  it('test 1: current-cost maths matches the worked example ($3,200)', () => {
    const result = analyseLine(example);
    expect(result.inputTokensPerMonth).toBe(800_000_000);
    expect(result.outputTokensPerMonth).toBe(160_000_000);
    expect(result.currentCost).toBeCloseTo(3200, 2);
  });

  it('test 2: cheapest valid downgrade is picked (Mistral Small 4, $216)', () => {
    const result = analyseLine(example);
    expect(result.downgradeModel?.modelId).toBe('mistral-small-2603');
    expect(result.costAfterDowngrade).toBeCloseTo(216, 2);
    expect(result.savings.downgrade).toBeCloseTo(2984, 2);
  });

  it('test 4: caching saving uses only the repeated-prefix % ($64.80)', () => {
    const result = analyseLine(example);
    // 60% of 800M input tokens = 480M at ($0.15 - $0.015) saved per 1M.
    expect(result.savings.caching).toBeCloseTo(64.8, 2);
    expect(result.costAfterCaching).toBeCloseTo(151.2, 2);
  });

  it('batch and routing steps match the worked example', () => {
    const result = analyseLine(example);
    expect(result.savings.batch).toBeCloseTo(22.68, 2);
    expect(result.costAfterBatch).toBeCloseTo(128.52, 2);
    expect(result.routingModel?.modelId).toBe('ministral-3b-2512');
    expect(result.routingSharePct).toBe(70);
    expect(result.costAfterRouting).toBeCloseTo(69.972, 3);
    expect(result.savings.routing).toBeCloseTo(58.548, 3);
  });

  it('test 5: no double-counting — five savings sum to current - optimised ($55.98)', () => {
    const result = analyseLine(example);
    const sum =
      result.savings.downgrade +
      result.savings.caching +
      result.savings.batch +
      result.savings.routing +
      result.savings.committedCapacity;
    expect(sum).toBeCloseTo(result.currentCost - result.optimisedCost, 6);
    expect(result.optimisedCost).toBeGreaterThanOrEqual(55.97);
    expect(result.optimisedCost).toBeLessThanOrEqual(55.99);
    expect(result.monthlySaving).toBeCloseTo(3144.02, 2);
    expect(result.annualSaving).toBeCloseTo(37_728, 0);
  });

  it('top-3 qualifying comparison is cheapest-first and includes the downgrade pick', () => {
    const result = analyseLine(example);
    expect(result.top3).toHaveLength(3);
    expect(result.top3[0].model.modelId).toBe('mistral-small-2603');
    expect(result.top3[0].monthlyCost).toBeCloseTo(216, 2);
    expect(result.top3[1].monthlyCost).toBeGreaterThanOrEqual(result.top3[0].monthlyCost);
    expect(result.top3[2].monthlyCost).toBeGreaterThanOrEqual(result.top3[1].monthlyCost);
    // GPT-OSS 120B (Frontier, $377.60) and DeepSeek Flash (Strong, $432 at peak).
    expect(result.top3[1].model.modelId).toBe('openai/gpt-oss-120b');
    expect(result.top3[1].monthlyCost).toBeCloseTo(377.6, 2);
    expect(result.top3[2].model.modelId).toBe('deepseek-flash');
    expect(result.top3[2].monthlyCost).toBeCloseTo(432, 2);
  });
});

describe('cost engine — quality rules', () => {
  it('test 3: must-stay-frontier blocks a downgrade below Frontier', () => {
    const frontierLine: WorkloadLine = { ...example, qualityRequirement: 'must-stay-frontier' };
    const result = analyseLine(frontierLine);
    expect(result.downgradeModel?.qualityLevel).toBe('Frontier');
    expect(result.routingSharePct).toBe(0);
    expect(result.savings.routing).toBe(0);

    const small = getModelById('mistral-small-2603');
    const ministral = getModelById('ministral-3b-2512');
    expect(small).toBeDefined();
    expect(ministral).toBeDefined();
    expect(qualifiesForLine(small!, frontierLine)).toBe(false);
    expect(qualifiesForLine(ministral!, frontierLine)).toBe(false);
  });

  it('good-enough allows Basic only for classification, summarisation and chat', () => {
    const ministral = getModelById('ministral-3b-2512')!;
    const ragLine: WorkloadLine = { ...example, taskType: 'rag-qa' };
    const chatLine: WorkloadLine = { ...example, taskType: 'chat' };
    const classifyLine: WorkloadLine = { ...example, taskType: 'classification-extraction' };
    const codeLine: WorkloadLine = { ...example, taskType: 'code-generation' };
    expect(qualifiesForLine(ministral, ragLine)).toBe(false);
    expect(qualifiesForLine(ministral, chatLine)).toBe(true);
    expect(qualifiesForLine(ministral, classifyLine)).toBe(true);
    expect(qualifiesForLine(ministral, codeLine)).toBe(false);
  });

  it('DeepSeek Flash counts as Basic for agentic work (judgement call)', () => {
    const flash = getModelById('deepseek-flash')!;
    const agenticLine: WorkloadLine = { ...example, taskType: 'agentic' };
    const ragLine: WorkloadLine = { ...example, taskType: 'rag-qa' };
    expect(qualifiesForLine(flash, agenticLine)).toBe(false);
    expect(qualifiesForLine(flash, ragLine)).toBe(true);
  });
});

describe('cost engine — lever edge cases', () => {
  it('test 6: batch saving is 0 when delay-tolerant % is 0', () => {
    const result = analyseLine({ ...example, delayTolerantPct: 0 });
    expect(result.savings.batch).toBe(0);
    expect(result.costAfterBatch).toBe(result.costAfterCaching);
  });

  it('caching saving is 0 when repeated-prefix % is 0', () => {
    const result = analyseLine({ ...example, repeatedPrefixPct: 0 });
    expect(result.savings.caching).toBe(0);
    expect(result.costAfterCaching).toBe(result.costAfterDowngrade);
  });

  it('models without a batch offer record null batch prices (DeepSeek, Qwen)', () => {
    // DeepSeek lists no Batch price and Qwen 3.8 27B lists neither batch nor
    // cached-input prices; the engine treats a missing price as 0 saving.
    expect(getModelById('deepseek-v4-pro')?.batchInputPricePer1M).toBeNull();
    expect(getModelById('deepseek-flash')?.batchOutputPricePer1M).toBeNull();
    expect(getModelById('qwen/qwen3.8-27b')?.cacheReadPricePer1M).toBeNull();

    const deepseekLine: WorkloadLine = {
      ...example,
      provider: 'DeepSeek',
      modelId: 'deepseek-v4-pro',
    };
    const result = analyseLine(deepseekLine);
    expect(Number.isFinite(result.optimisedCost)).toBe(true);
    expect(result.currentCost).toBeCloseTo(800 * 1.32 + 160 * 3.96, 2);
  });

  it('zero requests and tokens produce 0 cost, never NaN', () => {
    const zero: WorkloadLine = {
      ...example,
      requestsPerMonth: 0,
      avgInputTokens: 0,
      avgOutputTokens: 0,
    };
    const result = analyseLine(zero);
    expect(result.currentCost).toBe(0);
    expect(result.optimisedCost).toBe(0);
    expect(result.monthlySaving).toBe(0);
    expect(Number.isNaN(result.optimisedCost)).toBe(false);
  });

  it('percentages above 100 are clamped instead of over-saving', () => {
    const over = analyseLine({ ...example, repeatedPrefixPct: 250, delayTolerantPct: 400 });
    const clamped = analyseLine({ ...example, repeatedPrefixPct: 100, delayTolerantPct: 100 });
    expect(over.optimisedCost).toBeCloseTo(clamped.optimisedCost, 6);
    expect(over.optimisedCost).toBeGreaterThanOrEqual(0);
  });

  it('unknown model id returns an error result instead of crashing', () => {
    const result = analyseLine({ ...example, modelId: 'not-a-real-model' });
    expect(result.error).toContain('Unknown model id');
    expect(result.currentCost).toBe(0);
  });

  it('cheapest-that-works routes 90% and may pick a Basic downgrade', () => {
    const result = analyseLine({ ...example, qualityRequirement: 'cheapest-that-works' });
    expect(result.downgradeModel?.modelId).toBe('ministral-3b-2512');
    expect(result.costAfterDowngrade).toBeCloseTo(96, 2);
    expect(result.optimisedCost).toBeLessThan(analyseLine(example).optimisedCost);
  });
});

describe('cost engine — pricing rules', () => {
  it('Claude Haiku uses the >100k price step for long average prompts', () => {
    const haiku = getModelById('claude-haiku-5-5')!;
    const shortCost = tokenCost(haiku, 1_000_000, 1_000_000, 4_000);
    const longCost = tokenCost(haiku, 1_000_000, 1_000_000, 150_000);
    expect(shortCost).toBeCloseTo(0.1 + 0.5, 6);
    expect(longCost).toBeCloseTo(0.5 + 2.5, 6);
  });

  it('DeepSeek defaults to peak rates and halves off-peak', () => {
    const flash = getModelById('deepseek-flash')!;
    const peak = tokenCost(flash, 800_000_000, 160_000_000, 4_000);
    const offPeak = tokenCost(flash, 800_000_000, 160_000_000, 4_000, {
      deepSeekOffPeak: true,
    });
    expect(peak).toBeCloseTo(432, 2);
    expect(offPeak).toBeCloseTo(216, 2);
  });

  it('workload totals aggregate lines and annualise the saving', () => {
    const result = analyseWorkload([example, { ...example, id: 'second' }]);
    expect(result.totalCurrentMonthly).toBeCloseTo(6400, 2);
    expect(result.totalMonthlySaving).toBeCloseTo(2 * 3144.0224, 2);
    expect(result.totalAnnualSaving).toBeCloseTo(result.totalMonthlySaving * 12, 6);
  });
});
