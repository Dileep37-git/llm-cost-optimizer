# Model Tiers

How the cost engine decides whether a cheaper model is "good enough" for a
workload line. Every model is assigned one of three quality levels —
**Frontier**, **Strong**, **Basic** — based first on the provider's own
positioning of the model, cross-checked against public leaderboards. Where
a placement is my judgement rather than a provider statement, it is marked
**judgement call**.

Prices for all models are in PRICING_SOURCES.md (checked 2026-12-18).

## Quality levels

### Frontier

Models positioned by their providers for the hardest reasoning, coding and
long-horizon agentic work.

| Model | Provider positioning | Source |
|---|---|---|
| GPT-6.3 Astra (`gpt-6.3-astra`) | Flagship for hardest projects | https://developers.openai.com/api/docs/models/gpt-6.3-astra |
| Claude Fable 5.2 (`claude-fable-5-2`) | Demanding reasoning, long-horizon agentic work | https://platform.claude.com/docs/en/models/overview |
| Gemini 4 Carbon (`gemini-4-carbon`) | Most capable reasoning model | https://aistudio.google.com/docs/pricing?hl=id |
| Mistral Large 4 (`mistral-large-4`) | Mistral's most capable model | https://docs.mistral.ai/inference/pricing |
| DeepSeek V4-Pro (`deepseek-v4-pro`) | DeepSeek flagship | https://api-docs.deepseek.com/quick_start/pricing/?utm_source=chatgpt.com |
| GPT-OSS 120B (`openai/gpt-oss-120b`) | Largest open-weight model served by Groq | https://console.groq.com/docs/model/openai/gpt-oss-120b |

### Strong

Everyday workhorse models: strong general capability at a mid price.

| Model | Provider positioning | Source |
|---|---|---|
| GPT-6.2 Sol (`gpt-6.2-sol`) | Go-to model for everyday work | https://developers.openai.com/api/docs/models/gpt-6.2-sol |
| Claude Sonnet 5.5 (`claude-sonnet-5-5`) | Best balance of speed and intelligence | https://platform.claude.com/docs/en/models/overview |
| Gemini 4 Hydrogen (`gemini-4-hydrogen`) | Everyday coding and agentic work | https://aistudio.google.com/docs/pricing?hl=id |
| Mistral Small 4 (`mistral-small-2603`) | GA generalist model | https://docs.mistral.ai/inference/pricing |
| DeepSeek Flash (`deepseek-flash`) | DeepSeek fast tier — **judgement call** (see below) | https://api-docs.deepseek.com/quick_start/pricing/?utm_source=chatgpt.com |
| Qwen 3.8 27B (`qwen/qwen3.8-27b`) | 27B Preview generalist — **judgement call** (see below) | https://console.groq.com/docs/model/qwen/qwen3.8-27b |

### Basic

Small, fast, cheap models for high-volume and easily checked work.

| Model | Provider positioning | Source |
|---|---|---|
| GPT-6 Luna (`gpt-6-luna`) | Most efficient model, built for high volume | https://developers.openai.com/api/docs/pricing |
| Claude Haiku 5.5 (`claude-haiku-5-5`) | Classification, extraction and routing | https://platform.claude.com/docs/en/models/overview |
| Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`) | Cost-efficient, simple data processing | https://aistudio.google.com/docs/pricing?hl=id |
| Ministral 3B (`ministral-3b-2512`) | 3B edge model | https://docs.mistral.ai/inference/pricing |
| GPT-OSS 20B (`openai/gpt-oss-20b`) | 20B open-weight model | https://console.groq.com/docs/model/openai/gpt-oss-20b |

## Judgement calls

- **DeepSeek Flash — Strong, but Basic for agentic work (judgement call).**
  DeepSeek positions Flash as its fast tier rather than a flagship. I treat
  it as Strong for chat, RAG/Q&A and summarisation, where its speed and
  price are competitive, but as Basic for agentic/multi-step work, where
  weaker models fail more often and errors compound across steps. The
  engine encodes this in `effectiveQualityLevel` in
  `src/engine/costEngine.ts`, and a unit test covers it.
- **Qwen 3.8 27B — Strong (judgement call).** It is a Preview model on
  Groq and its output price ($4.00/1M) is higher than the Groq flagship
  GPT-OSS 120B ($0.71/1M), so price alone would mis-tier it. I place it in
  Strong by capability class (a 27B generalist) and footnote the Preview
  status and missing cache/batch prices in PRICING_SOURCES.md. Because it
  is rarely the cheapest qualifying model, this placement seldom changes a
  recommendation; it mainly affects the top-3 comparison.
- **GPT-OSS 120B — Frontier (judgement call).** Open-weight models are
  hard to place against closed flagships. As the largest open-weight model
  Groq serves, it is the open-weight flagship slot; if a visitor needs
  guaranteed frontier quality, the UI still shows the closed flagships in
  the top-3 comparison with their trade-offs.

## Task rules (how tiers are used)

The downgrade lever searches for the cheapest model that qualifies under
the line's quality requirement:

- **Must stay frontier** → only Frontier models qualify. No downgrade below
  Frontier, and routing is 0%.
- **Good enough is fine** → Frontier or Strong models qualify. Basic models
  also qualify for classification/extraction, summarisation and simple
  chat — short, checkable outputs where a small model is usually enough —
  but not for code generation, RAG/Q&A or agentic work.
- **Cheapest that works** → any level qualifies; the engine picks the
  cheapest overall. The UI warns that Basic models are risky for agentic
  and code tasks.

"Cheapest" always means cheapest for that line's own token mix (input and
output priced separately), across all providers — not cheapest input price.

## Routing shares

After downgrade, caching and batch, the routing lever sends a share of
"easy" requests to the cheapest Basic model:

- Must stay frontier → 0% routed.
- Good enough is fine → 70% routed. Most production traffic is short and
  routine; the remaining 30% (long, ambiguous, high-stakes requests) stays
  on the stronger model.
- Cheapest that works → 90% routed, keeping 10% on the stronger model as a
  safety margin.

These percentages are stated assumptions, shown in the UI, not measured
facts. The routed share receives the same caching and batch proportions as
the rest of the line, so routing savings never double-count earlier levers.

## Cross-check

Placements were sanity-checked against the LMArena leaderboard
(official site: https://lmarena.ai), a public human-preference ranking of
chat models. LMArena measures what voters prefer in chat, which favours
agreeable, well-formatted answers, so it is used only as a rough ordering
cross-check for the Frontier/Strong boundary — provider positioning remains
the primary source for every placement above, and task suitability (for
example, agentic reliability) is not something a chat-preference board can
measure.

## Known limits

- Three quality levels are a simplification: two models in the same level
  are not identical, and the top-3 comparison shows the alternatives so the
  visitor can judge.
- Tiers do not capture latency, context-window fit, tool-use reliability or
  data-residency needs; the results page states the trade-off in one line
  per model.
- Tokenizers differ by provider, so a model that looks cheaper per token
  may use more tokens for the same text (noted in PRICING_SOURCES.md for
  Claude). Costs are estimates from the visitor's entered token counts.
