# Architecture

Updated on Day 5 (reports, sharing, lead capture, deploy readiness) — expanded as the build progresses. The app is an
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
    R --> S[Shareable report<br/>Day 5: /r/:id + OG image]
    R --> L[Lead capture<br/>Day 5: email after results]
    S --> DB[(Upstash Redis<br/>reports, leads, counters)]
    L --> DB
    S --> OG[api/og.tsx<br/>edge OG image]
    L --> EM[Resend<br/>report email]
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
above $1,000/month shows the "Book a Meterline call" CTA (Day 5: it
anchors to the save/share panel, where the visitor saves the report
and leaves an email for the follow-up), below $50/month shows the
honest already-efficient message with a "Tell me when prices drop"
email field (Day 5: wired to the real lead endpoint, with the
server's email status reported honestly on screen). Because everything derives
synchronously from form state, results update on every keystroke with no
loading state and no layout shift.
4. From Day 5, results can be saved and shared (next section): the
   server recomputes the report from the workload lines, stores it
   under an unguessable id, and serves a public view at /r/:id with a
   dynamic Open Graph image. Email/company live only in the private
   stored record; the public projection is built field by field so
   they cannot appear. A visitor who leaves an email after seeing
   results gets the report link by transactional email.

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
  reload-persistence requirement with zero backend. Report storage
  (Day 5) uses Upstash Redis over its REST API: the data is small
  (one JSON record per report, counters, leads), every access is by
  key, and the free tier covers this build's volume with room to
  spare — a SQL database would add schema and connection weight for
  no benefit at this scale. The store sits behind one async interface
  (`src/server/store.ts`), so swapping it later is one module.

## Plain-English intake (Day 4) and bounding LLM cost and latency

The only LLM use is turning free text into structured workload lines, and
it is bounded on every side. Data flow: the intake panel
(`src/components/IntakePanel.tsx`) sends the visitor's description
(≤4,000 characters) through the intake client
(`src/engine/intakeClient.ts`) to the serverless endpoint
(`api/intake.ts`, logic in `src/server/intakeHandler.ts`). The endpoint
calls Gemini with structured output (the prompt and schema are
documented in PROMPTS.md; an OpenRouter adapter is a config switch),
validates the model's output with `parseAndValidateIntake`, and returns
only validated lines. The browser re-validates with the same code,
pre-fills the workload form, marks every AI-estimated field with an
"AI-guessed — please check" badge (from the line's `inferredFields`),
and holds results behind a review step until the visitor confirms the
lines. Any failure — timeout, provider error, invalid JSON,
schema-invalid output, zero lines, rate limit, daily cap — maps to a
typed error and a clear manual-form fallback message; the app works
fully with AI off. Until the Day 5 deployment, a clearly labelled demo
mode (deterministic on-device keyword extractor, never presented as a
real AI result) lets the review flow be checked without a key.

- **Server/serverless only.** The LLM API key exists only in server
  environment variables (`GEMINI_API_KEY`), is sent header-only, and
  never reaches the browser bundle or the repo (verified by grepping
  the production build; the provider URL lives only in `src/server/`).
- **Input caps.** Hard maximum input length (4,000 characters, enforced
  in the UI, the client and the server), output constrained to the
  workload JSON schema with structured output (≤10 lines, ≤1,200 output
  tokens), and timeouts on both sides (15 s server, 20 s client) after
  which the manual form is offered.
- **Rate limiting and spend cap.** Per-IP rate limiting (5
  requests/minute) plus a hard daily cap: at most 200 requests and
  $1.00 of conservatively estimated spend per UTC day, whichever binds
  first — well under the brief's $5/day bound (the Gemini free tier
  costs $0, but the cap code exists so the bound holds on a paid tier).
  When a cap is hit, the endpoint returns a friendly "describe it
  manually" response and the app continues without AI. Since Day 5
  the counters run on the shared async store (Upstash Redis in
  production), so the bound is global across serverless instances;
  the in-memory fallback is local/demo only and labelled as such.
- **Validation before use.** LLM output is parsed (tolerating
  prose-wrapped JSON, a failure mode found in local testing — see
  PROMPTS.md) and checked by `validateIntakePayload` (schema, enums,
  catalogue model ids, provider/model consistency, numeric ranges,
  inferred-field names, line-count cap). Extracted fields are shown
  for review/editing with inferred values marked; nothing is priced
  until the visitor confirms the lines.
- **Deterministic maths.** Cost calculations and recommendations are always
  computed by the engine from published prices — never generated by the
  LLM — so a bad LLM response can at worst produce a rejected form, never a
  wrong savings figure.

## Reports, sharing and lead capture (Day 5)

**Saving a report.** After results, "Save this report & get a share
link" POSTs the workload lines to `api/report.ts` (logic in
`src/server/report.ts`). The server re-validates the lines with the
intake validator and recomputes every number with the deterministic
engine — client-sent savings are never read, so a tampered request
can only produce numbers the engine itself computed. The report is
stored as one JSON record under `report:<id>` with a 90-day TTL;
ids are 18 CSPRNG bytes in base64url (24 characters), so share URLs
are unguessable. Saves are rate-limited (10/min/IP, 500/day).

**The public view and privacy projection.** `GET /api/report?id=`
returns only `toPublicReport(stored)`: a fresh object built field by
field (totals, lever shares, per-line summaries with reasons and
top-3). The stored record may carry a private `lead` (email/company)
once a visitor requests the email; the projection never copies it,
and the public types in `src/engine/reportTypes.ts` have no lead
fields at all. A unit test attaches a lead, fetches the public view,
and asserts neither the address/company strings nor the words
email/company/lead appear anywhere in the JSON. The share page meta,
the OG image and the lead email all read through the same
projection, so there is exactly one exit point for public data.

**Share links and crawler previews.** `vercel.json` rewrites
`/r/:id` to `api/share.ts`, which returns a small HTML page with
per-report Open Graph/Twitter meta (title and description from the
real numbers, `og:image` pointing at `/api/og?id=...`) and
immediately redirects human visitors to the SPA report view at
`/?r=:id` (meta-refresh + JS + a visible link). Vercel rewrites
cannot cleanly split crawlers from humans by user agent, so this
one-extra-hop design is the honest trade-off: crawlers get rich
previews, humans get the full report (headline totals, per-line
reasons, the same lever chart component as the live results, the
>$1,000 Meterline state and the <$50 honest state, plus a "Run your
own numbers" CTA). A missing or expired report returns 404 with
generic TokenTrim meta and no other report's numbers.

**OG image.** `api/og.tsx` is a Vercel edge function using
`@vercel/og` to render a 1200×630 PNG: TokenTrim branding,
current → optimised, monthly and annual saving. All text/number
formatting lives in `src/server/ogText.ts` and is unit-tested; the
pixels themselves can only be verified on Vercel's edge runtime
after deploy (locally we type-check and test the text). The response
is CDN-cached for a day via `vercel.json` headers. With the
in-memory storage fallback the edge instance cannot see reports
saved by the Node functions, so local cards fall back to the generic
card; production reads Upstash over REST from the edge.

**Lead capture.** The email form appears only after results.
`POST /api/lead` (`src/server/lead.ts`) validates strictly (email
shape + 254-char cap, company ≤120 chars, control characters
rejected, report id must exist), applies a 5/min/IP limit and a
200/day ceiling on the shared store, stores the lead against the
report server-side, and emails the report link through Resend —
only when `RESEND_API_KEY` and `LEAD_FROM_EMAIL` are configured.
Without them the response is an honest `emailStatus:
"not_configured"` ("Saved. Email sending is not switched on yet…");
a provider failure is `"send_failed"` with the lead still saved. A
send is never faked. The email payload is built from the public
report only and unit-tested with a fake transport.

**Persistent limiter store.** Intake, report and lead endpoints
share `src/server/store.ts`: an async counter/KV interface with an
Upstash REST implementation (INCR/EXPIRE, INCRBYFLOAT for the spend
cap, SET EX for reports; daily keys by UTC date) and an in-memory
implementation used only when the Upstash env vars are absent. The
memory fallback is labelled in code, docs and the save response
(`persistentStorage: false`, which the UI surfaces as a demo-storage
note). Known honest limits: the per-IP limiter is a fixed window
(up to 2× burst across a bucket boundary; the daily caps are the
hard bound), and the spend cap checks before incrementing, so heavy
concurrency could overshoot by a few sub-cent calls — far inside
the brief's $5/day bound.

**Deploy shape.** One Vercel project: the Vite SPA plus five
functions (`api/intake.ts`, `api/report.ts`, `api/lead.ts`,
`api/share.ts`, `api/og.tsx`). `vercel.json` holds the /r/:id
rewrite, function durations and OG/share cache headers.
`.env.example` lists every variable by name with placeholders only:
`GEMINI_API_KEY`, `LLM_PROVIDER`, `OPENROUTER_API_KEY`,
`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`,
`RESEND_API_KEY`, `LEAD_FROM_EMAIL`, `PUBLIC_BASE_URL`. No secret
reaches the browser bundle — verified by grepping `dist/` for key
names and provider hosts (Day 5 notes record the exact checks).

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
