# Architecture

Updated on Day 3 (results page) — expanded as the build progresses. The app is an
"LLM Cost Optimizer" for Meterline: a visitor describes their LLM workload,
gets an instant breakdown of current spend and modelled savings, can save
the report by email, and can share a public result URL. No login; email is
only requested after results.

## Diagram

```mermaid
flowchart TD
    A[Workload form<br/>manual lines, localStorage persistence] --> C[Validated workload lines]
    B[Plain-English intake<br/>Day 4: serverless LLM call] --> V[Schema validation<br/>src/engine/intakeValidation.ts]
    V -->|valid| C
    V -->|invalid / timeout| A
    C --> E[Cost engine<br/>pure functions + pricing data]
    P[Pricing data<br/>src/engine/pricing.ts] --> E
    E --> R[Results<br/>headlines, per-line breakdown, top-3, lever chart]
    R --> S[Shareable report<br/>public URL + OG image, Day 5]
    R --> L[Lead capture<br/>email + transactional send, Day 5]
    S --> DB[(Backend storage<br/>Day 5)]
    L --> DB
```

## Data flow

1. The visitor enters workload lines in the form (provider/model, requests
   per month, average input/output tokens, task type, quality requirement,
   repeated-prefix % and delay-tolerant %). Form state is saved to
   `localStorage` on every change and reloaded on start, so a refresh never
   loses work. From Day 4, a plain-English description can pre-fill the same
   lines: a serverless LLM call returns structured JSON, which must pass
   the schema check in `src/engine/intakeValidation.ts` (required fields,
   valid enums, model ids that exist in the pricing data, numbers in range)
   before the visitor reviews and edits it. Any LLM failure, timeout or
   invalid output falls back to the manual form with a clear message; the
   app works fully with AI off.
2. Validated lines go to the cost engine (`src/engine/costEngine.ts`), a
   set of pure functions with no React, no network and no LLM. It prices
   each line from `src/engine/pricing.ts` (17 models, six providers, every
   price traced in PRICING_SOURCES.md) and applies five levers in order —
   downgrade to the cheapest qualifying model, prompt caching on the
   repeated-prefix share, batch pricing on the delay-tolerant share,
   routing easy requests to the cheapest Basic model, then a flat 20%
   Meterline committed-capacity discount. Each lever is measured against
   the remaining cost, so the five savings sum exactly to
   current − optimised and nothing is double-counted. Quality rules and
   routing shares are documented in MODEL_TIERS.md.
3. The UI renders headline current/optimised spend and annual saving, a
   per-line breakdown (current model/cost → recommended change → saving,
   with a one-sentence reason), a top-3 qualifying-model comparison per
   line, and a chart of each lever's contribution. Savings above
   $1,000/month surface a Meterline call offer; savings under $50/month are
   reported honestly with a price-drop signup instead.

## Results page (Day 3)

The results page is a pure rendering of engine output — no number is
computed in a component. `App.tsx` holds the workload lines, runs
`analyseWorkload` in a `useMemo`, and passes the resulting `WorkloadResult`
down: the hero and summary cards read the four totals directly, the lever
chart aggregates each line's `savings` through `aggregateLeverShares`
(`src/engine/leverShares.ts`, share = lever saving ÷ total saving, drawn
as CSS bars with the dollar value and percentage always shown as text),
and each line card renders its `LineResult` — the per-lever table from
`savings`, the top-3 table from `top3` with the `downgradeModel` row
highlighted, and a one-sentence reason built by
`buildRecommendationReason` (`src/engine/recommendationText.ts`) from the
line's current/downgrade models, quality tier, task type and saving
percentage. Both helpers are framework-free and unit-tested (TESTS.md
29–40), so the sentences and percentages are as deterministic as the
money maths. The two savings states branch on `totalMonthlySaving` only:
above $1,000/month shows the "Book a Meterline call" CTA (a `#`
placeholder until Day 5 lead capture), below $50/month shows the honest
already-efficient message with a "Tell me when prices drop" email field
that is UI-only on Day 3 — it stores and sends nothing until the Day 5
backend exists, and says so on screen. Because everything derives
synchronously from form state, results update on every keystroke with no
loading state and no layout shift.
4. From Day 5, results can be saved: the report (with email/company
   stripped from the public version) is stored in a real backend, exposed
   at a unique shareable URL with a dynamically generated Open Graph image
   showing the savings figure, and emailed to the visitor through a
   transactional email provider.

## Stack rationale

- **React + TypeScript + Vite.** The brief strongly prefers TypeScript,
  and the workload/report data model benefits from static types: a wrong
  field name in pricing data or engine output is a compile error, not a
  silent wrong number on a results page. Vite gives a fast dev loop and a
  small static build that deploys anywhere (Vercel/Netlify/Cloudflare
  Pages) with no server to run for the MVP.
- **Engine kept framework-free.** `src/engine/` has no React or DOM
  imports, so the money maths is unit-tested directly in Node with Vitest
  (see TESTS.md) and could be reused server-side later without a rewrite.
  This separation is also what makes the "deterministic code, never LLM"
  rule enforceable: recommendations come only from these functions.
- **No dashboard template.** The UI is hand-built components and CSS
  (Tailwind/shadcn were considered; plain CSS keeps the Day 2 bundle small
  and the Lighthouse budget safe — revisited if the results page needs
  richer components on Day 3).
- **localStorage for form persistence** meets the brief's
  reload-persistence requirement with zero backend; report storage (Day 5)
  moves to a hosted Postgres (Supabase/Neon) or Cloudflare D1, chosen for
  a free tier, simple SQL and row-level simplicity for public report reads.

## Bounding LLM cost and latency (Day 4 intake)

The only LLM use is turning free text into structured workload lines, and
it is bounded on every side:

- **Server/serverless only.** The LLM API key never reaches the browser or
  the repo; calls go through a serverless function.
- **Input caps.** Hard maximum input length (characters and lines), output
  constrained to the workload JSON schema with structured output, and a
  short timeout after which the manual form is offered.
- **Rate limiting and spend cap.** Per-IP rate limiting on the intake
  endpoint and the lead form, plus a hard daily spend cap on the LLM key
  (the brief requires that a visitor cannot run up more than $5/day). When
  the cap is hit, the endpoint returns a friendly "describe it manually"
  response and the app continues without AI.
- **Validation before use.** LLM output is parsed and checked by
  `validateIntakePayload` (schema, enums, known model ids, numeric ranges).
  Extracted fields are shown for review/editing with inferred values
  marked; nothing is priced until the visitor confirms the lines.
- **Deterministic maths.** Cost calculations and recommendations are always
  computed by the engine from published prices — never generated by the
  LLM — so a bad LLM response can at worst produce a rejected form, never a
  wrong savings figure.

## Scaling to 10,000 reports/day

The engine is stateless and CPU-cheap (a few dozen arithmetic operations
per line), so report generation scales horizontally with the static
frontend and serverless functions; pricing data is a small in-bundle table
that can be cached and versioned. The real bottlenecks would be storage
writes, email sends and OG-image generation: reports get indexed random
IDs (unguessable public URLs), email is queued and sent asynchronously
with provider rate limits respected, and OG images are generated once at
save time and served from CDN cache. Rate limits and the LLM daily spend
cap stay in place per IP and globally, so abuse cost stays bounded even
under load spikes. Pricing updates become a scheduled job that re-checks
provider pages and opens a pull request, keeping PRICING_SOURCES.md and
`pricing.ts` in sync.
