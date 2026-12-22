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

Day 5 of the six-day build: reports can be saved, shared and emailed.
After seeing results, a visitor can save the report (the server
recomputes every number from the workload lines — browser-sent savings
are never trusted) and get an unguessable share link (/r/:id) with a
rich social preview and a dynamically generated Open Graph image
showing current → optimised and the annual saving. The public view is
built field by field so email/company can never appear on it; leaving
an email after results stores the lead server-side and emails the
report link through Resend (when configured — otherwise the UI says
email is not switched on yet, never faking a send). Every saved lead
also emails a notification to the operator inbox (LEAD_NOTIFY_EMAIL)
with the modelled saving and report link, flagging savings above
$1,000/month for a Meterline call. Honest limitation: Resend's test
sender can only deliver to the Resend account owner's inbox, so
visitor copies to other addresses need a verified sending domain —
the operator notification works either way, and the API reports each
send's outcome separately instead of overstating it. Rate limits and
the LLM daily spend cap now run on a persistent store (Upstash Redis;
a clearly labelled in-memory fallback covers local/demo use), and the
app is deploy-ready for Vercel (`vercel.json`, `.env.example` with
placeholder names only). Underneath: the Day 4 plain-English intake
(schema-validated, AI-guessed fields marked, manual fallback for every
failure), the Day 3 results page, the Day 2 React + TypeScript
scaffold, deterministic cost engine with sourced pricing for 17 models
across six providers, workload form with reload persistence, 126
automated tests, and CI. The deployed URL, screenshots and a demo
video will be added here at submission time (Day 6) — no live URL is
claimed yet.
