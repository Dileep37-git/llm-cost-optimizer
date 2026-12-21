/**
 * Shared types for the LLM Cost Optimizer cost engine.
 *
 * The engine is deliberately framework-free: these types describe the
 * workload a visitor enters and the pricing data the maths runs on, so the
 * same code can be unit-tested in Node and reused by the React UI.
 */

/** Task types a workload line can describe (brief: six task types). */
export type TaskType =
  | 'chat'
  | 'classification-extraction'
  | 'summarisation'
  | 'code-generation'
  | 'rag-qa'
  | 'agentic';

/** How much quality the visitor is willing to trade for a lower bill. */
export type QualityRequirement =
  | 'must-stay-frontier'
  | 'good-enough'
  | 'cheapest-that-works';

/** Quality level assigned to each model (see MODEL_TIERS.md). */
export type QualityLevel = 'Frontier' | 'Strong' | 'Basic';

/** Provider tier slot: flagship / mid / smallest. */
export type ModelTier = 'flagship' | 'mid' | 'smallest';

/** One line of a visitor's workload. */
export interface WorkloadLine {
  /** Stable id used as a React key and in result output. */
  id: string;
  /** Provider display name, e.g. "OpenAI". */
  provider: string;
  /** Model id as used by the provider API, e.g. "gpt-6.2-sol". */
  modelId: string;
  /** Requests per month. Must be >= 0. */
  requestsPerMonth: number;
  /** Average input tokens per request. Must be >= 0. */
  avgInputTokens: number;
  /** Average output tokens per request. Must be >= 0. */
  avgOutputTokens: number;
  taskType: TaskType;
  qualityRequirement: QualityRequirement;
  /**
   * Percentage (0-100) of input tokens that repeat across requests
   * (system prompt, shared context). Drives the prompt-caching lever.
   */
  repeatedPrefixPct: number;
  /**
   * Percentage (0-100) of requests that can wait for batch processing.
   * Drives the batch-pricing lever.
   */
  delayTolerantPct: number;
}

/** Off-peak price set (DeepSeek publishes peak and off-peak rates). */
export interface OffPeakPricing {
  inputPricePer1M: number;
  outputPricePer1M: number;
  cacheReadPricePer1M: number;
}

/**
 * Second price step that applies once the average prompt is longer than a
 * threshold (Claude Haiku 5.5 charges more for prompts over 100k tokens).
 */
export interface LongPromptPricing {
  /** Average input tokens per request above which this step applies. */
  thresholdInputTokens: number;
  inputPricePer1M: number;
  outputPricePer1M: number;
  cacheReadPricePer1M: number;
  /** Null when the provider does not list a cache-write price for this step. */
  cacheWritePricePer1M: number | null;
  /** Null when the provider does not list batch prices for this step. */
  batchInputPricePer1M: number | null;
  batchOutputPricePer1M: number | null;
}

/**
 * Fields of a workload line that the plain-English intake (Day 4) can fill.
 * Used to mark which extracted values were inferred by the LLM rather than
 * stated directly by the visitor.
 */
export type IntakeFieldName =
  | 'provider'
  | 'modelId'
  | 'requestsPerMonth'
  | 'avgInputTokens'
  | 'avgOutputTokens'
  | 'taskType'
  | 'qualityRequirement'
  | 'repeatedPrefixPct'
  | 'delayTolerantPct';

/**
 * A workload line produced by the plain-English intake, before the visitor
 * reviews it. `inferredFields` lists every value the LLM guessed (for
 * example a default repeated-prefix %) instead of reading directly from the
 * visitor's text; the UI marks those fields so the visitor checks them
 * before calculating. An IntakeLine is a WorkloadLine plus this review
 * metadata — the cost engine only ever sees the WorkloadLine fields.
 */
export interface IntakeLine extends WorkloadLine {
  inferredFields: IntakeFieldName[];
}

/** Published pricing for one model. All prices are USD per 1M tokens. */
export interface ModelPricing {
  provider: string;
  modelId: string;
  displayName: string;
  tier: ModelTier;
  qualityLevel: QualityLevel;
  inputPricePer1M: number;
  outputPricePer1M: number;
  /** Cache-read (cache-hit) price; null when the provider lists none. */
  cacheReadPricePer1M: number | null;
  /** Shortest-TTL cache-write price; null when none is listed/charged. */
  cacheWritePricePer1M: number | null;
  /** Human-readable cache-write details (e.g. both TTL prices). */
  cacheWriteNote?: string;
  /** Batch API prices; null when the provider offers no batch pricing. */
  batchInputPricePer1M: number | null;
  batchOutputPricePer1M: number | null;
  contextWindow: number;
  /** Official provider pricing page the numbers were taken from. */
  sourceUrl: string;
  /**
   * Set when any price above was calculated from a provider's published
   * discount rule instead of being listed directly (e.g. batch = 50%).
   */
  derived?: string;
  /** DeepSeek off-peak rates (50% of peak). */
  offPeak?: OffPeakPricing;
  /** Claude Haiku long-prompt price step. */
  longPrompt?: LongPromptPricing;
  /** Extra sourcing notes shown in PRICING_SOURCES.md. */
  notes?: string;
}

/** The prices that actually apply to a line after step/off-peak selection. */
export interface EffectivePrices {
  inputPricePer1M: number;
  outputPricePer1M: number;
  cacheReadPricePer1M: number | null;
  batchInputPricePer1M: number | null;
  batchOutputPricePer1M: number | null;
}

/** One model in a line's top-3 qualifying comparison. */
export interface ModelComparison {
  model: ModelPricing;
  /** Monthly cost of the line on this model, before caching/batch levers. */
  monthlyCost: number;
  qualityLevel: QualityLevel;
  /** One-line quality/price trade-off shown next to the model. */
  tradeOff: string;
}

/** Saving contributed by each lever, in lever order. */
export interface LeverSavings {
  downgrade: number;
  caching: number;
  batch: number;
  routing: number;
  committedCapacity: number;
}

/** Full result for one workload line. All money values are USD/month. */
export interface LineResult {
  lineId: string;
  /** The model the visitor said they use today. */
  currentModel: ModelPricing | null;
  /** Cheapest qualifying model found by the downgrade lever. */
  downgradeModel: ModelPricing | null;
  /** Cheapest Basic model used by the routing lever (null if no routing). */
  routingModel: ModelPricing | null;
  /** Share of requests routed to the Basic model, 0-100. */
  routingSharePct: number;
  inputTokensPerMonth: number;
  outputTokensPerMonth: number;
  currentCost: number;
  costAfterDowngrade: number;
  costAfterCaching: number;
  costAfterBatch: number;
  costAfterRouting: number;
  optimisedCost: number;
  savings: LeverSavings;
  monthlySaving: number;
  annualSaving: number;
  /** Up to three cheapest qualifying models for this line, cheapest first. */
  top3: ModelComparison[];
  /** Set when the line could not be priced (e.g. unknown model id). */
  error?: string;
}

/** Aggregated result for a whole workload. */
export interface WorkloadResult {
  lines: LineResult[];
  totalCurrentMonthly: number;
  totalOptimisedMonthly: number;
  totalMonthlySaving: number;
  totalAnnualSaving: number;
}
