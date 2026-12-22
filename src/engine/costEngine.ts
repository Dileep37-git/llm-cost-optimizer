import { MODELS, getModelById } from './pricing.js';
import type {
  EffectivePrices,
  LineResult,
  ModelComparison,
  ModelPricing,
  QualityLevel,
  TaskType,
  WorkloadLine,
  WorkloadResult,
} from './types.js';

/**
 * Deterministic cost engine for the LLM Cost Optimizer.
 *
 * Pure functions only: no React, no fetch, no LLM. Every number in a report
 * comes from the published prices in pricing.ts and the lever maths below,
 * so results are reproducible and unit-testable.
 *
 * Lever order (each lever is measured against the cost left by the previous
 * lever, so the five savings always sum exactly to current - optimised and
 * nothing is double-counted):
 *   1. Downgrade  - cheapest model that meets the quality requirement.
 *   2. Caching    - repeated-prefix input tokens at the cache-read price.
 *   3. Batch      - delay-tolerant share at batch prices.
 *   4. Routing    - a stated share of easy requests to the cheapest Basic
 *                   model, with the same caching/batch proportions applied
 *                   to the routed share.
 *   5. Meterline  - flat 20% committed-capacity discount (brief assumption).
 */

export interface EngineOptions {
  /** Use DeepSeek off-peak rates (50% of peak). Defaults to peak. */
  deepSeekOffPeak?: boolean;
}

/** Meterline committed-capacity discount, per the brief's stated assumption. */
export const METERLINE_DISCOUNT = 0.2;

/** Routing shares by quality requirement (see MODEL_TIERS.md for rationale). */
export const ROUTING_SHARE_PCT: Record<WorkloadLine['qualityRequirement'], number> = {
  'must-stay-frontier': 0,
  'good-enough': 70,
  'cheapest-that-works': 90,
};

/** Task types where a Basic model may qualify under "good enough is fine". */
const BASIC_OK_TASKS: TaskType[] = ['classification-extraction', 'summarisation', 'chat'];

function safeNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/**
 * The prices that apply to a line on a given model: selects the Haiku
 * long-prompt step when the average prompt exceeds its threshold, and
 * DeepSeek off-peak rates when requested.
 */
export function getEffectivePrices(
  model: ModelPricing,
  avgInputTokens: number,
  options: EngineOptions = {},
): EffectivePrices {
  if (model.longPrompt && avgInputTokens > model.longPrompt.thresholdInputTokens) {
    return {
      inputPricePer1M: model.longPrompt.inputPricePer1M,
      outputPricePer1M: model.longPrompt.outputPricePer1M,
      cacheReadPricePer1M: model.longPrompt.cacheReadPricePer1M,
      batchInputPricePer1M: model.longPrompt.batchInputPricePer1M,
      batchOutputPricePer1M: model.longPrompt.batchOutputPricePer1M,
    };
  }
  if (options.deepSeekOffPeak && model.offPeak) {
    return {
      inputPricePer1M: model.offPeak.inputPricePer1M,
      outputPricePer1M: model.offPeak.outputPricePer1M,
      cacheReadPricePer1M: model.offPeak.cacheReadPricePer1M,
      batchInputPricePer1M: model.batchInputPricePer1M,
      batchOutputPricePer1M: model.batchOutputPricePer1M,
    };
  }
  return {
    inputPricePer1M: model.inputPricePer1M,
    outputPricePer1M: model.outputPricePer1M,
    cacheReadPricePer1M: model.cacheReadPricePer1M,
    batchInputPricePer1M: model.batchInputPricePer1M,
    batchOutputPricePer1M: model.batchOutputPricePer1M,
  };
}

/**
 * Quality level used for qualification. DeepSeek Flash is a judgement call:
 * Strong for chat/RAG/summarisation, treated as Basic for agentic work.
 */
export function effectiveQualityLevel(model: ModelPricing, taskType: TaskType): QualityLevel {
  if (model.modelId === 'deepseek-flash' && taskType === 'agentic') {
    return 'Basic';
  }
  return model.qualityLevel;
}

/** Whether a model meets a line's quality requirement for its task type. */
export function qualifiesForLine(model: ModelPricing, line: WorkloadLine): boolean {
  const level = effectiveQualityLevel(model, line.taskType);
  switch (line.qualityRequirement) {
    case 'must-stay-frontier':
      return level === 'Frontier';
    case 'good-enough':
      if (level === 'Frontier' || level === 'Strong') return true;
      return BASIC_OK_TASKS.includes(line.taskType);
    case 'cheapest-that-works':
      return true;
  }
}

/** Monthly cost of a token volume on a model at standard (non-batch) prices. */
export function tokenCost(
  model: ModelPricing,
  inputTokens: number,
  outputTokens: number,
  avgInputTokens: number,
  options: EngineOptions = {},
): number {
  const prices = getEffectivePrices(model, avgInputTokens, options);
  return (
    (safeNonNegative(inputTokens) / 1e6) * prices.inputPricePer1M +
    (safeNonNegative(outputTokens) / 1e6) * prices.outputPricePer1M
  );
}

interface LineVolumes {
  inputTokens: number;
  outputTokens: number;
  repeatedPrefixPct: number;
  delayTolerantPct: number;
  avgInputTokens: number;
}

function lineVolumes(line: WorkloadLine): LineVolumes {
  const requests = safeNonNegative(line.requestsPerMonth);
  return {
    inputTokens: requests * safeNonNegative(line.avgInputTokens),
    outputTokens: requests * safeNonNegative(line.avgOutputTokens),
    repeatedPrefixPct: clampPct(line.repeatedPrefixPct),
    delayTolerantPct: clampPct(line.delayTolerantPct),
    avgInputTokens: safeNonNegative(line.avgInputTokens),
  };
}

/** Cheapest model from a candidate set for this line's token mix. */
function cheapestByLineCost(
  candidates: ModelPricing[],
  volumes: LineVolumes,
  options: EngineOptions,
): ModelPricing | null {
  let best: ModelPricing | null = null;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const model of candidates) {
    const cost = tokenCost(model, volumes.inputTokens, volumes.outputTokens, volumes.avgInputTokens, options);
    if (cost < bestCost) {
      best = model;
      bestCost = cost;
    }
  }
  return best;
}

/**
 * Cost after the caching lever: the repeated-prefix share of input tokens
 * is billed at the cache-read price. Cache-write cost is excluded (the
 * prefix is assumed already cached); write prices are listed in
 * PRICING_SOURCES.md. No published cache price -> no saving.
 */
function costAfterCaching(
  model: ModelPricing,
  baseCost: number,
  volumes: LineVolumes,
  options: EngineOptions,
): { cost: number; saving: number } {
  const prices = getEffectivePrices(model, volumes.avgInputTokens, options);
  if (prices.cacheReadPricePer1M === null || prices.cacheReadPricePer1M >= prices.inputPricePer1M) {
    return { cost: baseCost, saving: 0 };
  }
  const repeatedInputTokens = volumes.inputTokens * (volumes.repeatedPrefixPct / 100);
  const saving =
    (repeatedInputTokens / 1e6) * (prices.inputPricePer1M - prices.cacheReadPricePer1M);
  return { cost: baseCost - saving, saving };
}

/**
 * Cost after the batch lever: the delay-tolerant share of the remaining
 * cost is discounted by the model's batch discount (derived from its batch
 * prices versus standard prices for this token mix). No batch offer -> 0.
 */
function costAfterBatch(
  model: ModelPricing,
  costBefore: number,
  volumes: LineVolumes,
  options: EngineOptions,
): { cost: number; saving: number } {
  const prices = getEffectivePrices(model, volumes.avgInputTokens, options);
  if (prices.batchInputPricePer1M === null || prices.batchOutputPricePer1M === null) {
    return { cost: costBefore, saving: 0 };
  }
  const standardCost =
    (volumes.inputTokens / 1e6) * prices.inputPricePer1M +
    (volumes.outputTokens / 1e6) * prices.outputPricePer1M;
  if (standardCost <= 0) return { cost: costBefore, saving: 0 };
  const batchCost =
    (volumes.inputTokens / 1e6) * prices.batchInputPricePer1M +
    (volumes.outputTokens / 1e6) * prices.batchOutputPricePer1M;
  const discount = Math.min(1, Math.max(0, 1 - batchCost / standardCost));
  const saving = costBefore * (volumes.delayTolerantPct / 100) * discount;
  return { cost: costBefore - saving, saving };
}

/** Apply caching then batch to a token volume on a model (used for routing). */
function costAfterCacheAndBatch(
  model: ModelPricing,
  volumes: LineVolumes,
  options: EngineOptions,
): number {
  const base = tokenCost(model, volumes.inputTokens, volumes.outputTokens, volumes.avgInputTokens, options);
  const cached = costAfterCaching(model, base, volumes, options);
  return costAfterBatch(model, cached.cost, volumes, options).cost;
}

function tradeOffNote(level: QualityLevel): string {
  switch (level) {
    case 'Frontier':
      return 'Frontier quality tier — highest capability, usually the priciest option.';
    case 'Strong':
      return 'Strong quality tier — balanced capability and price for everyday work.';
    case 'Basic':
      return 'Basic quality tier — cheapest, best for simple and easily checked outputs.';
  }
}

/** Analyse one workload line through all five levers. */
export function analyseLine(line: WorkloadLine, options: EngineOptions = {}): LineResult {
  const volumes = lineVolumes(line);
  const currentModel = getModelById(line.modelId) ?? null;

  const empty: LineResult = {
    lineId: line.id,
    currentModel,
    downgradeModel: null,
    routingModel: null,
    routingSharePct: 0,
    inputTokensPerMonth: volumes.inputTokens,
    outputTokensPerMonth: volumes.outputTokens,
    currentCost: 0,
    costAfterDowngrade: 0,
    costAfterCaching: 0,
    costAfterBatch: 0,
    costAfterRouting: 0,
    optimisedCost: 0,
    savings: { downgrade: 0, caching: 0, batch: 0, routing: 0, committedCapacity: 0 },
    monthlySaving: 0,
    annualSaving: 0,
    top3: [],
  };

  if (!currentModel) {
    return { ...empty, error: `Unknown model id: ${line.modelId}` };
  }

  // Current cost at the visitor's existing model and published prices.
  const currentCost = tokenCost(
    currentModel,
    volumes.inputTokens,
    volumes.outputTokens,
    volumes.avgInputTokens,
    options,
  );

  // Lever 1 — downgrade to the cheapest qualifying model across providers.
  const qualifying = MODELS.filter((model) => qualifiesForLine(model, line));
  const downgradeModel = cheapestByLineCost(qualifying, volumes, options) ?? currentModel;
  const costAfterDowngrade = tokenCost(
    downgradeModel,
    volumes.inputTokens,
    volumes.outputTokens,
    volumes.avgInputTokens,
    options,
  );

  // Top-3 qualifying comparison (before caching/batch levers).
  const top3: ModelComparison[] = qualifying
    .map((model) => ({
      model,
      monthlyCost: tokenCost(model, volumes.inputTokens, volumes.outputTokens, volumes.avgInputTokens, options),
      qualityLevel: effectiveQualityLevel(model, line.taskType),
      tradeOff: tradeOffNote(effectiveQualityLevel(model, line.taskType)),
    }))
    .sort((a, b) => a.monthlyCost - b.monthlyCost)
    .slice(0, 3);

  // Lever 2 — prompt caching on the downgraded model.
  const caching = costAfterCaching(downgradeModel, costAfterDowngrade, volumes, options);

  // Lever 3 — batch pricing on the delay-tolerant share.
  const batch = costAfterBatch(downgradeModel, caching.cost, volumes, options);

  // Lever 4 — route easy requests to the cheapest Basic model. The routed
  // share gets the same caching/batch proportions, so routing is measured
  // after levers 2-3 and never double-counts them. Routing is skipped if
  // the Basic model would not actually be cheaper for this token mix.
  const routingSharePct = ROUTING_SHARE_PCT[line.qualityRequirement];
  let routingModel: ModelPricing | null = null;
  let costAfterRouting = batch.cost;
  let routingSaving = 0;
  if (routingSharePct > 0) {
    const basics = MODELS.filter(
      (model) => effectiveQualityLevel(model, line.taskType) === 'Basic',
    );
    const target = cheapestByLineCost(basics, volumes, options);
    if (target) {
      const share = routingSharePct / 100;
      const routedVolumes: LineVolumes = {
        ...volumes,
        inputTokens: volumes.inputTokens * share,
        outputTokens: volumes.outputTokens * share,
      };
      const routedCost = costAfterCacheAndBatch(target, routedVolumes, options);
      const combined = batch.cost * (1 - share) + routedCost;
      if (combined < batch.cost) {
        routingModel = target;
        costAfterRouting = combined;
        routingSaving = batch.cost - combined;
      }
    }
  }

  // Lever 5 — Meterline committed-capacity discount (brief assumption: 20%).
  const committedSaving = costAfterRouting * METERLINE_DISCOUNT;
  const optimisedCost = costAfterRouting - committedSaving;

  const monthlySaving = currentCost - optimisedCost;

  return {
    lineId: line.id,
    currentModel,
    downgradeModel,
    routingModel,
    routingSharePct: routingModel ? routingSharePct : 0,
    inputTokensPerMonth: volumes.inputTokens,
    outputTokensPerMonth: volumes.outputTokens,
    currentCost,
    costAfterDowngrade,
    costAfterCaching: caching.cost,
    costAfterBatch: batch.cost,
    costAfterRouting,
    optimisedCost,
    savings: {
      downgrade: currentCost - costAfterDowngrade,
      caching: caching.saving,
      batch: batch.saving,
      routing: routingSaving,
      committedCapacity: committedSaving,
    },
    monthlySaving,
    annualSaving: monthlySaving * 12,
    top3,
  };
}

/** Analyse a whole workload and aggregate the totals. */
export function analyseWorkload(
  lines: WorkloadLine[],
  options: EngineOptions = {},
): WorkloadResult {
  const results = lines.map((line) => analyseLine(line, options));
  const totalCurrentMonthly = results.reduce((sum, r) => sum + r.currentCost, 0);
  const totalOptimisedMonthly = results.reduce((sum, r) => sum + r.optimisedCost, 0);
  const totalMonthlySaving = totalCurrentMonthly - totalOptimisedMonthly;
  return {
    lines: results,
    totalCurrentMonthly,
    totalOptimisedMonthly,
    totalMonthlySaving,
    totalAnnualSaving: totalMonthlySaving * 12,
  };
}

/** The worked-example line from the Day 2 pack, used by tests and the UI. */
export const EXAMPLE_WORKLOAD_LINE: WorkloadLine = {
  id: 'example-line',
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
