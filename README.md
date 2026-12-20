TokenTrim — LLM Cost Optimizer web app (Credex Round 1 take-home build for Meterline)

LLM Cost Optimizer web app — Credex Round 1 take-home build for Meterline

A web app for teams who pay for LLM APIs: describe your workload (models,
request volume, token sizes, task types) and instantly see what it costs
today, which cheaper models still meet your quality bar, and how much
prompt caching, batch pricing, request routing and Meterline
committed-capacity pricing could save you each month. No login is needed to
get results; the estimate is computed by deterministic code from published
provider prices, never by an LLM.

## Quick start

```bash
npm install
npm run dev     # start the app locally
npm run test    # run the cost-engine and validation tests
```

Other scripts: `npm run typecheck`, `npm run lint`, `npm run build`.

## Project docs

- `PRICING_SOURCES.md` — every price used by the engine, traced to an
  official provider page with its checked date.
- `MODEL_TIERS.md` — quality tiers per model and task type, with sources
  and judgement calls.
- `ARCHITECTURE.md` — data flow, stack rationale, and how LLM cost/latency
  will be bounded.
- `TESTS.md` — every automated test, what it covers, and how to run it.
- `BUILD_LOG.md` — day-by-day build log.

## Status

Day 3 of the six-day build: the results page is in — a hero with the
headline current/optimised/saving numbers, a lever contribution chart
(pure CSS bars with every value also written as text), a per-line
breakdown with a one-sentence deterministic recommendation reason, a
top-3 qualifying-model comparison table with the recommended model
highlighted, and the brief's two savings states (a "Book a Meterline
call" CTA above $1,000/month saved; an honest already-efficient message
with a price-drop email field under $50/month — UI only until the Day 5
backend). Underneath: the Day 2 React + TypeScript scaffold, deterministic
cost engine with sourced pricing for 17 models across six providers,
workload form with reload persistence, 40 automated tests, and CI.
Plain-English intake, shareable reports and deployment land in the
following days. Screenshots, a demo video and the deployed URL will be
added here before submission.
