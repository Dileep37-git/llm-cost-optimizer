TokenTrim — LLM Cost Optimizer web app (Credex Round 1 take-home build for Meterline)

LLM Cost Optimizer web app — Credex Round 1 take-home build for Meterline

A web app for teams who pay for LLM APIs: describe your workload in plain
English (or fill in the form: models, request volume, token sizes, task
types) and see what it costs today, which cheaper models still meet your
quality bar, and how much prompt caching, batch pricing, request routing
and Meterline committed-capacity pricing could save you each month. No
login is needed to get results; the estimate is computed by deterministic
code from published provider prices, never by an LLM. The optional
plain-English intake only fills in the form — AI-estimated fields are
marked for review, nothing is priced until you confirm the lines, and the
manual form works fully with AI off.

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
  is bounded.
- `PROMPTS.md` — the exact intake prompts and output schema, why they are
  built that way, and what broke during local testing.
- `TESTS.md` — every automated test, what it covers, and how to run it.
- `BUILD_LOG.md` — day-by-day build log.

## Status

Day 4 of the six-day build: the plain-English intake is in — describe
your workload in words and a serverless LLM call (Gemini structured
output, key held server-side only, per-IP rate limit and a hard daily
cap well under $5/day) fills in the workload form. Extracted values are
validated in code against a schema before use, fields the AI estimated
are marked "AI-guessed — please check", results wait behind a review
step until you confirm the lines, and any AI failure falls back to the
manual form with a clear message. A labelled demo mode (on-device
sample extraction, no AI call) covers local review before deployment.
Underneath: the Day 3 results page (hero numbers, lever chart, per-line
reasons, top-3 comparison, the two savings states), the Day 2 React +
TypeScript scaffold, deterministic cost engine with sourced pricing for
17 models across six providers, workload form with reload persistence,
72 automated tests, and CI. Shareable reports, lead capture and
deployment land on Day 5; the live intake endpoint starts working once
deployed with a `GEMINI_API_KEY` configured (see `.env.example`).
Screenshots, a demo video and the deployed URL will be added here
before submission.
