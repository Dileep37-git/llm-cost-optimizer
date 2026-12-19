# Pricing Sources

Every price used by the cost engine, traced to an official provider page. All prices are USD per 1M tokens, standard/paid tier, checked 2026-12-18. "Derived" means calculated from a provider's published discount rule (e.g. batch = 50% of standard), not a separately listed price.

## OpenAI

| Model ID | Input | Output | Cache read | Cache write | Batch input/output | Source |
|---|---:|---:|---:|---:|---:|---|
| gpt-6.3-astra | $8.00 | $40.00 | $0.40 | $10.00 (30m) / $20.00 (12h) | $4.00 / $20.00 (derived: official 50% batch rate) | https://developers.openai.com/api/docs/pricing |
| gpt-6.2-sol | $2.00 | $10.00 | $0.10 | $2.50 (30m) / $5.00 (12h) | $1.00 / $5.00 (derived) | https://developers.openai.com/api/docs/pricing |
| gpt-6-luna | $0.10 | $0.50 | $0.01 | $0.125 (30m) / $0.25 (12h) | $0.05 / $0.25 (derived) | https://developers.openai.com/api/docs/pricing |

Model pages: https://developers.openai.com/api/docs/models/gpt-6.3-astra · https://developers.openai.com/api/docs/models/gpt-6.2-sol. Context 1,050,000 each. Long-context: above 272,000 input tokens, 2× input/cache and 1.5× output apply to the whole request; the engine uses short-context rates for average-token inputs and states this assumption.

## Anthropic

| Model ID | Input | Output | Cache read | Cache write | Batch input/output | Source |
|---|---:|---:|---:|---:|---:|---|
| claude-fable-5-2 | $8 | $40 | $0.20 | $10 (5m) / $16 (1h) | $4 / $20 | https://platform.claude.com/docs/en/about-claude/pricing |
| claude-sonnet-5-5 | $2 | $10 | $0.10 | $2.50 (5m) / $4 (1h) | $1 / $5 | https://platform.claude.com/docs/en/about-claude/pricing |
| claude-haiku-5-5 | $0.10 (prompt ≤100k) / $0.50 (>100k) | $0.50 / $2.50 | $0.01 / $0.05 | $0.125 / $0.20 (≤100k) | $0.05 / $0.25 (≤100k) | https://platform.claude.com/docs/en/about-claude/pricing |

Models overview: https://platform.claude.com/docs/en/models/overview. Context 1M each; no long-context surcharge except Haiku's >100k step. Note: Claude 4.7+ tokenizer produces ~30% more tokens for the same text, so cross-provider token comparisons are estimates.

## Google Gemini (paid tier)

| Model ID | Input | Output | Cached input | Batch input/output | Source |
|---|---:|---:|---:|---:|---|
| gemini-4-carbon | $4.00 | $20.00 | $0.20 (implicit) | $2.00 / $10.00 | https://aistudio.google.com/docs/pricing?hl=id |
| gemini-4-hydrogen | $1.50 | $7.50 | $0.075 (implicit) | $0.75 / $3.75 | https://aistudio.google.com/docs/pricing?hl=id |
| gemini-3.5-flash-lite | $0.30 | $2.50 | $0.03 + storage $1.00 per 1M tokens/hour | $0.15 / $1.25 | https://aistudio.google.com/docs/pricing?hl=id |

Output prices include thinking tokens. Gemini 4 caching is implicit only with no write price listed as of the checked date; from 2027-01-12 cache writes cost 1.25× base input. The engine excludes Flash-Lite's hourly storage cost because cache retention time is not a user input.

## Mistral

| Model ID | Input | Output | Cached input | Batch input/output | Source |
|---|---:|---:|---:|---:|---|
| mistral-large-4 | $0.70 | $2.10 | $0.07 (listed) | $0.35 / $1.05 (derived: official 50% batch discount) | https://docs.mistral.ai/inference/pricing |
| mistral-small-2603 | $0.15 | $0.60 | $0.015 (derived: official 10% caching rule) | $0.075 / $0.30 (derived) | https://docs.mistral.ai/inference/pricing |
| ministral-3b-2512 | $0.10 | $0.10 | $0.01 (derived: 10% rule) | $0.05 / $0.05 (derived) | https://docs.mistral.ai/inference/pricing |

Caching rules: https://docs.mistral.ai/inference/conversations/advanced/prompt-caching (64-token blocks; cached tokens billed at 10% of input unless a different cached price is listed). Batch: https://docs.mistral.ai/inference/batch-processing. Regional inference adds 10%; the engine uses global rates.

## DeepSeek

| Model ID | Input cache-miss (peak / off-peak) | Cache-hit (peak / off-peak) | Output (peak / off-peak) | Batch | Source |
|---|---:|---:|---:|---|---|
| deepseek-v4-pro | $1.32 / $0.66 | $0.044 / $0.022 | $3.96 / $1.98 | Not listed | https://api-docs.deepseek.com/quick_start/pricing/?utm_source=chatgpt.com |
| deepseek-flash | $0.30 / $0.15 | $0.006 / $0.003 | $1.20 / $0.60 | Not listed | https://api-docs.deepseek.com/quick_start/pricing/?utm_source=chatgpt.com |

Peak hours 01:00–04:00 and 06:00–10:00 UTC, Mon–Fri, excluding Chinese public holidays; off-peak is 50% of peak. No separate cache-write fee is listed. DeepSeek lists only these two chat models as of 2026-12-18, so there is no mid-tier DeepSeek model to include; this gap is documented rather than filled with a retired model.

## Open-weight models via Groq

Llama check (2026-12-18): Groq lists Llama 3.3 70B and Llama 3.1 8B as Enterprise "Contact Sales" with no public per-token price (self-serve shutdown 2026-08-16, https://console.groq.com/docs/changelog), and Together AI offers Llama only on dedicated endpoints (serverless Llama removed Oct 2026, https://docs.together.ai/docs/deprecations). Because no official public Llama $/1M price exists to cite, the engine uses these priced Groq open-weight models instead:

| Model ID | Input | Cached input | Output | Batch input/output | Source |
|---|---:|---:|---:|---:|---|
| openai/gpt-oss-120b | $0.33 | $0.17 | $0.71 | $0.165 / $0.355 (derived: official 50% batch discount) | https://console.groq.com/docs/model/openai/gpt-oss-120b |
| qwen/qwen3.8-27b | $0.80 | Not listed | $4.00 | Not listed | https://console.groq.com/docs/model/qwen/qwen3.8-27b |
| openai/gpt-oss-20b | $0.17 | $0.09 | $0.36 | $0.085 / $0.18 (derived) | https://console.groq.com/docs/model/openai/gpt-oss-20b |

Batch rules: https://console.groq.com/docs/batch (50% discount; does not stack with caching). Caching: https://console.groq.com/docs/prompt-caching (50% discount on cached input, no write fee, GPT-OSS models). Qwen 3.8 27B is a Preview model on Groq.

## Engine assumptions

- Cache-write costs are listed above but excluded from savings maths: the repeated prefix is assumed already cached, so the saving is the cache-read discount on repeated input tokens.
- DeepSeek lines default to peak rates (conservative); off-peak is 50%.
- Claude Haiku 5.5 uses the ≤100k prompt rate when average input tokens per request are ≤100,000, otherwise the >100k rate.
- Levers are applied in order (downgrade → caching → batch → routing → 20% committed-capacity assumption), each on the remaining cost, so savings are never double-counted. Groq's batch does not stack with caching in reality; this is a stated v1 simplification for Groq lines.
- Prices change often; re-check every source before submission.
