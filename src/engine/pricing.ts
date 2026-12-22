import type { ModelPricing } from './types.js';

/**
 * Pricing data for the cost engine.
 *
 * Every price is USD per 1M tokens (standard/paid tier), checked on the
 * provider's official pricing page on 2026-12-18. The full traceability
 * table lives in PRICING_SOURCES.md at the repo root; each model below
 * carries its source URL and a "derived" note wherever a price was
 * calculated from a published discount rule instead of listed directly.
 *
 * Coverage: six providers, flagship/mid/smallest tiers, 17 models.
 * DeepSeek publishes only two chat models, so its mid tier is a documented
 * gap (see the DeepSeek section) rather than an invented third model.
 * Llama has no public per-token price on Groq or Together as of the checked
 * date, so the open-weight slot uses priced Groq open-weight models; the
 * Llama check is documented in PRICING_SOURCES.md.
 */
export const MODELS: ModelPricing[] = [
  // ---------------------------------------------------------------- OpenAI
  // Source: https://developers.openai.com/api/docs/pricing
  {
    provider: 'OpenAI',
    modelId: 'gpt-6.3-astra',
    displayName: 'GPT-6.3 Astra',
    tier: 'flagship',
    qualityLevel: 'Frontier',
    inputPricePer1M: 8.0,
    outputPricePer1M: 40.0,
    cacheReadPricePer1M: 0.4,
    cacheWritePricePer1M: 10.0,
    cacheWriteNote: '$10.00 (30m TTL) / $20.00 (12h TTL)',
    batchInputPricePer1M: 4.0,
    batchOutputPricePer1M: 20.0,
    contextWindow: 1_050_000,
    sourceUrl: 'https://developers.openai.com/api/docs/pricing',
    derived: 'Batch prices derived from the official 50% batch rate.',
    notes:
      'Long-context surcharge above 272,000 input tokens (2x input/cache, 1.5x output) is not modelled; the engine uses short-context rates for average-token inputs.',
  },
  {
    provider: 'OpenAI',
    modelId: 'gpt-6.2-sol',
    displayName: 'GPT-6.2 Sol',
    tier: 'mid',
    qualityLevel: 'Strong',
    inputPricePer1M: 2.0,
    outputPricePer1M: 10.0,
    cacheReadPricePer1M: 0.1,
    cacheWritePricePer1M: 2.5,
    cacheWriteNote: '$2.50 (30m TTL) / $5.00 (12h TTL)',
    batchInputPricePer1M: 1.0,
    batchOutputPricePer1M: 5.0,
    contextWindow: 1_050_000,
    sourceUrl: 'https://developers.openai.com/api/docs/pricing',
    derived: 'Batch prices derived from the official 50% batch rate.',
  },
  {
    provider: 'OpenAI',
    modelId: 'gpt-6-luna',
    displayName: 'GPT-6 Luna',
    tier: 'smallest',
    qualityLevel: 'Basic',
    inputPricePer1M: 0.1,
    outputPricePer1M: 0.5,
    cacheReadPricePer1M: 0.01,
    cacheWritePricePer1M: 0.125,
    cacheWriteNote: '$0.125 (30m TTL) / $0.25 (12h TTL)',
    batchInputPricePer1M: 0.05,
    batchOutputPricePer1M: 0.25,
    contextWindow: 1_050_000,
    sourceUrl: 'https://developers.openai.com/api/docs/pricing',
    derived: 'Batch prices derived from the official 50% batch rate.',
  },

  // ------------------------------------------------------------- Anthropic
  // Source: https://platform.claude.com/docs/en/about-claude/pricing
  {
    provider: 'Anthropic',
    modelId: 'claude-fable-5-2',
    displayName: 'Claude Fable 5.2',
    tier: 'flagship',
    qualityLevel: 'Frontier',
    inputPricePer1M: 8.0,
    outputPricePer1M: 40.0,
    cacheReadPricePer1M: 0.2,
    cacheWritePricePer1M: 10.0,
    cacheWriteNote: '$10 (5m TTL) / $16 (1h TTL)',
    batchInputPricePer1M: 4.0,
    batchOutputPricePer1M: 20.0,
    contextWindow: 1_000_000,
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
  },
  {
    provider: 'Anthropic',
    modelId: 'claude-sonnet-5-5',
    displayName: 'Claude Sonnet 5.5',
    tier: 'mid',
    qualityLevel: 'Strong',
    inputPricePer1M: 2.0,
    outputPricePer1M: 10.0,
    cacheReadPricePer1M: 0.1,
    cacheWritePricePer1M: 2.5,
    cacheWriteNote: '$2.50 (5m TTL) / $4 (1h TTL)',
    batchInputPricePer1M: 1.0,
    batchOutputPricePer1M: 5.0,
    contextWindow: 1_000_000,
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
  },
  {
    provider: 'Anthropic',
    modelId: 'claude-haiku-5-5',
    displayName: 'Claude Haiku 5.5',
    tier: 'smallest',
    qualityLevel: 'Basic',
    // Base prices apply to prompts of 100k tokens or fewer; see longPrompt.
    inputPricePer1M: 0.1,
    outputPricePer1M: 0.5,
    cacheReadPricePer1M: 0.01,
    cacheWritePricePer1M: 0.125,
    cacheWriteNote: '$0.125 (5m TTL) / $0.20 (1h TTL), prompts <=100k tokens',
    batchInputPricePer1M: 0.05,
    batchOutputPricePer1M: 0.25,
    contextWindow: 1_000_000,
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
    longPrompt: {
      thresholdInputTokens: 100_000,
      inputPricePer1M: 0.5,
      outputPricePer1M: 2.5,
      cacheReadPricePer1M: 0.05,
      // Cache-write and batch prices are only listed for the <=100k step.
      cacheWritePricePer1M: null,
      batchInputPricePer1M: null,
      batchOutputPricePer1M: null,
    },
    notes:
      'Two price steps by prompt size: the engine uses the >100k step when average input tokens per request exceed 100,000. Claude 4.7+ tokenizers produce ~30% more tokens for the same text, so cross-provider token comparisons are estimates.',
  },

  // ---------------------------------------------------------- Google Gemini
  // Source: https://aistudio.google.com/docs/pricing?hl=id (paid tier)
  {
    provider: 'Google Gemini',
    modelId: 'gemini-4-carbon',
    displayName: 'Gemini 4 Carbon',
    tier: 'flagship',
    qualityLevel: 'Frontier',
    inputPricePer1M: 4.0,
    outputPricePer1M: 20.0,
    cacheReadPricePer1M: 0.2,
    cacheWritePricePer1M: null,
    cacheWriteNote:
      'Implicit caching only; no cache-write price listed as of 2026-12-18 (writes cost 1.25x input from 2027-01-12).',
    batchInputPricePer1M: 2.0,
    batchOutputPricePer1M: 10.0,
    contextWindow: 1_000_000,
    sourceUrl: 'https://aistudio.google.com/docs/pricing?hl=id',
    notes: 'Output price includes thinking tokens.',
  },
  {
    provider: 'Google Gemini',
    modelId: 'gemini-4-hydrogen',
    displayName: 'Gemini 4 Hydrogen',
    tier: 'mid',
    qualityLevel: 'Strong',
    inputPricePer1M: 1.5,
    outputPricePer1M: 7.5,
    cacheReadPricePer1M: 0.075,
    cacheWritePricePer1M: null,
    cacheWriteNote:
      'Implicit caching only; no cache-write price listed as of 2026-12-18 (writes cost 1.25x input from 2027-01-12).',
    batchInputPricePer1M: 0.75,
    batchOutputPricePer1M: 3.75,
    contextWindow: 1_000_000,
    sourceUrl: 'https://aistudio.google.com/docs/pricing?hl=id',
    notes: 'Output price includes thinking tokens.',
  },
  {
    provider: 'Google Gemini',
    modelId: 'gemini-3.5-flash-lite',
    displayName: 'Gemini 3.5 Flash-Lite',
    tier: 'smallest',
    qualityLevel: 'Basic',
    inputPricePer1M: 0.3,
    outputPricePer1M: 2.5,
    cacheReadPricePer1M: 0.03,
    cacheWritePricePer1M: null,
    cacheWriteNote:
      'Cached input is $0.03 plus storage of $1.00 per 1M tokens/hour; the engine excludes storage because cache retention time is not a user input.',
    batchInputPricePer1M: 0.15,
    batchOutputPricePer1M: 1.25,
    contextWindow: 1_048_576,
    sourceUrl: 'https://aistudio.google.com/docs/pricing?hl=id',
    notes: 'Output price includes thinking tokens.',
  },

  // --------------------------------------------------------------- Mistral
  // Source: https://docs.mistral.ai/inference/pricing
  {
    provider: 'Mistral',
    modelId: 'mistral-large-4',
    displayName: 'Mistral Large 4',
    tier: 'flagship',
    qualityLevel: 'Frontier',
    inputPricePer1M: 0.7,
    outputPricePer1M: 2.1,
    cacheReadPricePer1M: 0.07,
    cacheWritePricePer1M: null,
    batchInputPricePer1M: 0.35,
    batchOutputPricePer1M: 1.05,
    contextWindow: 1_000_000,
    sourceUrl: 'https://docs.mistral.ai/inference/pricing',
    derived: 'Batch prices derived from the official 50% batch discount.',
    notes:
      'Cached-input price is listed directly. Cache blocks are 64 tokens; regional inference adds 10% (engine uses global rates).',
  },
  {
    provider: 'Mistral',
    modelId: 'mistral-small-2603',
    displayName: 'Mistral Small 4',
    tier: 'mid',
    qualityLevel: 'Strong',
    inputPricePer1M: 0.15,
    outputPricePer1M: 0.6,
    cacheReadPricePer1M: 0.015,
    cacheWritePricePer1M: null,
    batchInputPricePer1M: 0.075,
    batchOutputPricePer1M: 0.3,
    contextWindow: 256_000,
    sourceUrl: 'https://docs.mistral.ai/inference/pricing',
    derived:
      'Cache-read price derived from the official 10% caching rule; batch prices derived from the official 50% batch discount.',
  },
  {
    provider: 'Mistral',
    modelId: 'ministral-3b-2512',
    displayName: 'Ministral 3B',
    tier: 'smallest',
    qualityLevel: 'Basic',
    inputPricePer1M: 0.1,
    outputPricePer1M: 0.1,
    cacheReadPricePer1M: 0.01,
    cacheWritePricePer1M: null,
    batchInputPricePer1M: 0.05,
    batchOutputPricePer1M: 0.05,
    contextWindow: 256_000,
    sourceUrl: 'https://docs.mistral.ai/inference/pricing',
    derived:
      'Cache-read price derived from the official 10% caching rule; batch prices derived from the official 50% batch discount.',
  },

  // -------------------------------------------------------------- DeepSeek
  // Source: https://api-docs.deepseek.com/quick_start/pricing/?utm_source=chatgpt.com
  // DeepSeek lists only two chat models as of 2026-12-18. The mid tier is
  // "Not offered by provider as of 2026-12-18" — documented here instead of
  // inventing a third model. Base prices below are PEAK rates; off-peak is
  // exactly 50% (see offPeak). Peak = 01:00-04:00 and 06:00-10:00 UTC,
  // Mon-Fri, excluding Chinese public holidays. No cache-write fee and no
  // Batch price are listed, so batch prices are null.
  {
    provider: 'DeepSeek',
    modelId: 'deepseek-v4-pro',
    displayName: 'DeepSeek V4-Pro',
    tier: 'flagship',
    qualityLevel: 'Frontier',
    inputPricePer1M: 1.32,
    outputPricePer1M: 3.96,
    cacheReadPricePer1M: 0.044,
    cacheWritePricePer1M: null,
    cacheWriteNote: 'No cache-write fee listed.',
    batchInputPricePer1M: null,
    batchOutputPricePer1M: null,
    contextWindow: 1_000_000,
    sourceUrl:
      'https://api-docs.deepseek.com/quick_start/pricing/?utm_source=chatgpt.com',
    offPeak: {
      inputPricePer1M: 0.66,
      outputPricePer1M: 1.98,
      cacheReadPricePer1M: 0.022,
    },
  },
  {
    provider: 'DeepSeek',
    modelId: 'deepseek-flash',
    displayName: 'DeepSeek Flash',
    tier: 'smallest',
    qualityLevel: 'Strong',
    inputPricePer1M: 0.3,
    outputPricePer1M: 1.2,
    cacheReadPricePer1M: 0.006,
    cacheWritePricePer1M: null,
    cacheWriteNote: 'No cache-write fee listed.',
    batchInputPricePer1M: null,
    batchOutputPricePer1M: null,
    contextWindow: 1_000_000,
    sourceUrl:
      'https://api-docs.deepseek.com/quick_start/pricing/?utm_source=chatgpt.com',
    offPeak: {
      inputPricePer1M: 0.15,
      outputPricePer1M: 0.6,
      cacheReadPricePer1M: 0.003,
    },
    notes:
      'Quality placement is a judgement call: Strong for chat/RAG/summarisation, treated as Basic for agentic work (see MODEL_TIERS.md).',
  },

  // ------------------------------------------- Open-weight models via Groq
  // Llama check (2026-12-18): neither Groq nor Together publishes a
  // self-serve per-token Llama price, so this slot uses priced Groq
  // open-weight models instead. See PRICING_SOURCES.md for the full check.
  {
    provider: 'Groq (open-weight)',
    modelId: 'openai/gpt-oss-120b',
    displayName: 'GPT-OSS 120B (Groq)',
    tier: 'flagship',
    qualityLevel: 'Frontier',
    inputPricePer1M: 0.33,
    outputPricePer1M: 0.71,
    cacheReadPricePer1M: 0.17,
    cacheWritePricePer1M: null,
    cacheWriteNote: 'No cache-write fee; cached input is discounted 50%.',
    batchInputPricePer1M: 0.165,
    batchOutputPricePer1M: 0.355,
    contextWindow: 131_072,
    sourceUrl: 'https://console.groq.com/docs/model/openai/gpt-oss-120b',
    derived: 'Batch prices derived from the official 50% batch discount.',
    notes:
      'Groq batch does not stack with caching in reality; applying levers sequentially for Groq lines is a stated v1 simplification.',
  },
  {
    provider: 'Groq (open-weight)',
    modelId: 'qwen/qwen3.8-27b',
    displayName: 'Qwen 3.8 27B (Groq)',
    tier: 'mid',
    qualityLevel: 'Strong',
    inputPricePer1M: 0.8,
    outputPricePer1M: 4.0,
    cacheReadPricePer1M: null,
    cacheWritePricePer1M: null,
    batchInputPricePer1M: null,
    batchOutputPricePer1M: null,
    contextWindow: 131_072,
    sourceUrl: 'https://console.groq.com/docs/model/qwen/qwen3.8-27b',
    notes:
      'Preview model on Groq. No cached-input or batch price listed. Its output price exceeds the Groq flagship, so it is tiered by capability, not price (judgement call, see MODEL_TIERS.md).',
  },
  {
    provider: 'Groq (open-weight)',
    modelId: 'openai/gpt-oss-20b',
    displayName: 'GPT-OSS 20B (Groq)',
    tier: 'smallest',
    qualityLevel: 'Basic',
    inputPricePer1M: 0.17,
    outputPricePer1M: 0.36,
    cacheReadPricePer1M: 0.09,
    cacheWritePricePer1M: null,
    cacheWriteNote: 'No cache-write fee; cached input is discounted 50%.',
    batchInputPricePer1M: 0.085,
    batchOutputPricePer1M: 0.18,
    contextWindow: 131_072,
    sourceUrl: 'https://console.groq.com/docs/model/openai/gpt-oss-20b',
    derived: 'Batch prices derived from the official 50% batch discount.',
    notes:
      'Groq batch does not stack with caching in reality; applying levers sequentially for Groq lines is a stated v1 simplification.',
  },
];

/** Look up a model by its provider model id. */
export function getModelById(modelId: string): ModelPricing | undefined {
  return MODELS.find((model) => model.modelId === modelId);
}

/** Provider names in the order they first appear in MODELS. */
export const PROVIDERS: string[] = [...new Set(MODELS.map((m) => m.provider))];

/** Models grouped by provider, for grouped select dropdowns. */
export function modelsByProvider(): { provider: string; models: ModelPricing[] }[] {
  return PROVIDERS.map((provider) => ({
    provider,
    models: MODELS.filter((model) => model.provider === provider),
  }));
}
