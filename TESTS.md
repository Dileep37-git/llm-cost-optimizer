# Tests

Automated tests use Vitest. The cost engine and the
intake validator are framework-free, so tests run in Node with no browser.

## How to run

```bash
npm install
npm run test        # runs the full suite once (vitest run)
```

CI (`.github/workflows/ci.yml`) runs lint, type-check, tests and the
production build on every push to `main`.

The worked example used across the engine tests: GPT-6.2 Sol, RAG/Q&A,
"good enough is fine", 200,000 requests/month, 4,000 average input tokens,
800 average output tokens, 60% repeated prefix, 30% delay-tolerant.
Hand-checked expectation: current cost $3,200.00/month, optimised
$55.98/month, annual saving about $37,728.

## Cost engine — `src/engine/costEngine.test.ts`

| # | Test | What it covers |
|---|---|---|
| 1 | test 1: current-cost maths matches the worked example ($3,200) | Token totals (800M input / 160M output) and current monthly cost from published per-token prices. |
| 2 | test 2: cheapest valid downgrade is picked (Mistral Small 4, $216) | Lever 1 selects the cheapest qualifying model by line cost and reports the $2,984 downgrade saving. |
| 3 | test 4: caching saving uses only the repeated-prefix % ($64.80) | Lever 2 bills only the repeated 60% of input at the cache-read price; cost after caching is $151.20. |
| 4 | batch and routing steps match the worked example | Lever 3 batch saving $22.68; lever 4 routes 70% to Ministral 3B, cost after routing $69.972. |
| 5 | test 5: no double-counting — five savings sum to current − optimised ($55.98) | The five lever savings sum exactly to current − optimised; optimised cost is within $0.01 of $55.98; annual saving ≈ $37,728. |
| 6 | top-3 qualifying comparison is cheapest-first | Top-3 list is sorted by line cost, starts with the downgrade pick, and shows GPT-OSS 120B ($377.60) and DeepSeek Flash at peak ($432). |
| 7 | test 3: must-stay-frontier blocks a downgrade below Frontier | With "must stay frontier", the downgrade pick is a Frontier model, routing is 0%, and Strong/Basic models do not qualify. |
| 8 | good-enough allows Basic only for classification, summarisation and chat | Task rules: Basic qualifies for classification-extraction and chat, not for RAG/Q&A or code generation. |
| 9 | DeepSeek Flash counts as Basic for agentic work (judgement call) | The documented MODEL_TIERS.md judgement call is encoded in `effectiveQualityLevel`. |
| 10 | test 6: batch saving is 0 when delay-tolerant % is 0 | Lever 3 is a no-op at 0% delay tolerance. |
| 11 | caching saving is 0 when repeated-prefix % is 0 | Lever 2 is a no-op at 0% repeated prefix. |
| 12 | models without a batch offer record null batch prices (DeepSeek, Qwen) | Missing batch/cache prices are stored as null (treated as 0 saving) and a DeepSeek line still prices finitely. |
| 13 | zero requests and tokens produce 0 cost, never NaN | Edge case: all-zero line yields 0 current/optimised cost. |
| 14 | percentages above 100 are clamped instead of over-saving | 250%/400% inputs behave exactly like 100%/100%; optimised cost never goes negative. |
| 15 | unknown model id returns an error result instead of crashing | Bad model ids produce an `error` result with 0 cost. |
| 16 | cheapest-that-works routes 90% and may pick a Basic downgrade | With "cheapest that works" the downgrade pick is Ministral 3B ($96) and the optimised cost beats the good-enough result. |
| 17 | Claude Haiku uses the >100k price step for long average prompts | Haiku long-prompt pricing: $0.60 vs $3.00 for 1M input + 1M output tokens below/above the 100k threshold. |
| 18 | DeepSeek defaults to peak rates and halves off-peak | Peak $432 vs off-peak $216 for the worked-example token volume on DeepSeek Flash. |
| 19 | workload totals aggregate lines and annualise the saving | `analyseWorkload` sums line results; annual saving = monthly × 12. |

## LLM output validation — `src/engine/intakeValidation.test.ts`

| # | Test | What it covers |
|---|---|---|
| 20 | test 7: a valid structured workload JSON passes the schema check | A well-formed `{ lines: [...] }` payload returns ok=true, no fallback, normalised lines with generated ids. |
| 21 | accepts a bare array of lines as well as a { lines } object | Both payload shapes the intake may return are accepted. |
| 22 | test 8: a missing field is rejected and triggers the manual-form fallback | Removing `requestsPerMonth` returns ok=false, fallbackToManualForm=true, and names the missing field. |
| 23 | test 8: a wrong-typed field is rejected | A string where a number belongs is rejected with the field named. |
| 24 | test 8: an unknown model id is rejected | Model ids must exist in `src/engine/pricing.ts`; `gpt-99-ultra` is rejected as unknown. |
| 25 | rejects invalid enum values and out-of-range percentages | Bad `taskType`, 140% repeated prefix and negative token counts are each rejected. |
| 26 | rejects a provider that does not match the model | Provider/model consistency is checked against the pricing data. |
| 27 | non-JSON LLM output falls back to the manual form | Unparseable LLM text returns ok=false with the manual-form fallback. |
| 28 | valid JSON text from the LLM parses and passes | `parseAndValidateIntake` parses JSON text and validates the lines. |

## Recommendation reasons — `src/engine/recommendationText.test.ts` (Day 3)

| # | Test | What it covers |
|---|---|---|
| 29 | worked example names both models, the tier, the task and the 93% saving | The one-sentence reason for the worked example: GPT-6.2 Sol → Mistral Small 4, Strong-tier, RAG / Q&A, 93% lower token cost. |
| 30 | returns exactly one sentence | The reason ends with one full stop, has no line breaks and no mid-text sentence breaks (model names contain dots, so breaks are counted as ". "). |
| 31 | must-stay-frontier reasons cite the Frontier tier | With "must stay frontier" the reason names GPT-OSS 120B (Groq) and the Frontier tier. |
| 32 | a line already on the cheapest qualifying model says so honestly | A Ministral 3B cheapest-that-works line: "Staying on Ministral 3B is already the cheapest qualifying choice…". |
| 33 | zero-volume lines ask for volume | 0 requests produces an "add request volume" sentence instead of an invented recommendation. |
| 34 | unpriceable lines explain the problem | An unknown model id produces a "could not be priced" sentence instead of crashing. |

## Lever contribution shares — `src/engine/leverShares.test.ts` (Day 3)

| # | Test | What it covers |
|---|---|---|
| 35 | worked example: downgrade is about 94.9% of the saving | $2,984 of the $3,144.02 total saving is the downgrade lever. |
| 36 | shares sum to 100% within rounding | The five lever shares add up to exactly 100 (to 6 decimal places). |
| 37 | lists all five levers in engine order with the engine savings | Order downgrade → caching → batch → routing → committed capacity; each share's saving matches the engine result. |
| 38 | zero savings produce 0% shares, never NaN | All-zero savings give 0% everywhere (no division by zero). |
| 39 | a non-positive total is safe | A negative total saving gives 0% shares, all finite. |
| 40 | aggregates savings across lines before sharing them out | Two lines: aggregate downgrade saving is the sum of both lines; shares still sum to 100%. |

## Intake validation, Day 4 additions — `src/engine/intakeValidation.test.ts`

| # | Test | What it covers |
|---|---|---|
| 41 | preserves inferredFields so the UI can mark AI-guessed values | `inferredFields` survive validation unchanged, so the form can badge estimated fields. |
| 42 | treats a missing inferredFields as "nothing inferred" (localStorage lines) | Lines without `inferredFields` (manual entry, restored storage) validate with an empty list. |
| 43 | rejects unknown or wrongly-typed inferredFields entries | A made-up field name (`monthlyCost`) or a non-array value is rejected with the field named. |
| 44 | rejects NaN, infinite and over-ceiling numbers | NaN token counts and a 999-billion request count fail the numeric bounds instead of reaching the engine. |
| 45 | rejects an unknown quality requirement | `premium` is not one of the three quality values. |
| 46 | empty lines fall back instead of clearing the visitor workload | `{"lines": []}` (text described no workload) returns the manual-form fallback. |
| 47 | rejects more lines than the intake cap allows | 11 lines exceed the 10-line intake cap. |
| 48 | prose-wrapped JSON breaks a naive parser but is extracted and validated | The breaking input from local Day 4 testing: prose + Markdown fence around valid JSON throws under `JSON.parse` alone, then extraction + validation succeeds with inferred marks intact. |
| 49 | prose-wrapped JSON with an unknown model is still rejected after extraction | Extraction never bypasses the schema check: `gpt-99-ultra` is rejected. |
| 50 | extractJsonFromText returns null for text with no JSON span | Plain prose and truncated JSON extract to null (→ fallback). |

## Intake client — `src/engine/intakeClient.test.ts` (Day 4)

| # | Test | What it covers |
|---|---|---|
| 51 | valid extraction returns reviewable lines with inferred marks preserved | A 200 response with valid lines yields status `success`, the catalogue model id and the inferred-field list. |
| 52 | AI off never calls the transport and leaves the manual path unaffected | With AI off the transport is not invoked and the message points at the manual form. |
| 53 | empty and over-long input are rejected before any transport call | Blank text and 4,001 characters return `invalid-input` with no network call. |
| 54 | network failure falls back to the manual form with a clear message | A throwing transport yields `fallback` plus the "fill in the form below by hand" message. |
| 55 | timeout falls back instead of hanging | A transport that never resolves is cut off by the client timeout. |
| 56 | non-200 responses map to friendly fallback messages | 429 `rate_limited` says "wait a minute"; 503 `ai_unavailable` says the form works without AI. |
| 57 | schema-invalid server output falls back (client re-validates) | A 200 naming `gpt-99-ultra` is rejected by the client's own validator. |
| 58 | empty lines from the server fall back with the manual-form message | `{"lines": []}` from the server is a fallback, not a cleared form. |
| 59 | non-JSON 200 body falls back | A null body on a 200 response still falls back safely. |
| 60 | HTTP transport posts JSON to /api/intake and tolerates non-JSON replies | The production transport POSTs `{"text": ...}` and turns an unparseable reply into `{status, body: null}`. |
| 61 | stub transport extracts the example text and labels itself demo | Demo mode extracts GPT-6.2 Sol, 200,000 requests, 4,000/800 tokens from the example text and its message says no real AI model was used. |
| 62 | stub extractor marks guessed fields inferred and returns no lines for non-workloads | A sparse description gets inferred marks on guessed numbers; a weather sentence extracts zero lines. |

## Intake server — `src/server/intakeHandler.test.ts` (Day 4)

| # | Test | What it covers |
|---|---|---|
| 63 | valid model output returns 200 with validated lines | Fake-transport model text passes validation and returns lines with inferred fields. |
| 64 | rejects non-POST, missing text and over-long text before any LLM call | 405/400 responses with zero provider calls. |
| 65 | missing API key (null transport) reports ai_unavailable, never a key | 503 `ai_unavailable`; the response contains no key material. |
| 66 | LLM failure and invalid LLM output both map to typed fallback errors | Provider throw → `llm_failed` (detail stays server-side); non-JSON and unknown-model output → `invalid_llm_output`. |
| 67 | per-IP rate limit blocks bursts but not other IPs | The third rapid request from one IP gets 429 `rate_limited`; a different IP still succeeds. |
| 68 | rate limiter window slides with time | A request is allowed again once the window has passed. |
| 69 | daily cap stops at the request ceiling and resets next UTC day | After the daily request ceiling, calls get 429 `daily_cap_reached`; the next UTC day succeeds. |
| 70 | daily cap also stops on estimated cost, well under $5/day | A worst-case 4,000-char call estimates under $0.01, and the cost ceiling binds before the request ceiling. |
| 71 | Gemini adapter sends structured-output config and the key only as a header | `responseMimeType: application/json` + `responseSchema` are sent; the key is in the `x-goog-api-key` header and never in the URL. |
| 72 | Gemini adapter throws on provider errors without leaking the key | A provider 500 becomes a status-only error with no key material. |

## Coverage notes

- The brief's minimums are covered: 19 cost-engine tests (5+ required),
  including the no-double-counting identity (test 5), and 19 LLM-output
  validation tests (2+ required).
- Day 3 added 12 tests for the results page's pure helpers (recommendation
  sentences and lever shares), taking the suite to 40 tests. The helpers
  live in `src/engine/` precisely so this maths is tested without a browser.
- Day 4 added 32 intake tests (validator hardening, client failure
  mapping, server rate-limit/daily-cap/provider-adapter units), taking
  the suite to 72 tests. All LLM interaction in tests uses fake
  transports — no test makes a live model call or needs an API key.
- Remaining UI behaviour (form persistence across reload, inline validation
  messages, chart/table rendering, the two savings states, intake panel
  states and AI-guessed badges) is verified manually in the browser
  during development.
