# Build Log

## Day 1 — 2026-12-18

**Hours worked:** 2

**Shipped today:** Created the public GitHub repository and planned the 6-day build.

**Learned:** The assignment needs exact file names, sourced pricing, and commits on at least 5 different days.

**Stuck on:** Getting the repository set up on Day 1.

**Tomorrow:** Scaffold the React + TypeScript app and start the cost engine.

## Day 2 — 2026-12-19

**Hours worked:** 3

**Shipped today:** Sent 9 customer-conversation outreach messages to indie makers building AI tools. Pushed the React + TypeScript scaffold, the cost engine with sourced pricing for 17 models, the workload input form with reload persistence, 28 automated tests and GitHub Actions CI (first CI run green). Completed a walkthrough of the engine code so I can explain the five savings levers.

**Learned:** Tests and CI prove the maths: the engine's savings are checked by automated tests against a hand-worked example ($3,200 to $55.98 per month), and CI runs the tests, type-check and build on every push.

**Stuck on:** Finding people to message for the customer conversations — I did not know where to start until I found a list of indie makers building AI tools. A git push error in Codespaces on my phone also blocked my scaffold push in the morning.

**Tomorrow:** Results page — headline savings, per-line breakdown, top-3 model comparison and a chart of each lever's contribution; one gentle outreach bump to non-replies.

## Day 3 — 2026-12-20

**Hours worked:** 2

**Shipped today:** Pushed the TokenTrim results page in four batches, all with green CI: headline current/optimised/annual savings, per-line breakdown with one-sentence reasons, top-3 model comparison, a lever-contribution chart (downgrade 94.9%, caching 2.1%, routing 1.9%, batch 0.7%, Meterline 0.4% on the worked example), and honest high-savings / already-efficient states. Reviewed the page at phone width. On outreach: sent the 5 customer-conversation questions to Bhanu Teja P (SiteGPT), who replied with his answers, and sent one gentle bump to the other 8 contacts. Reviewed and approved the GTM, unit economics, metrics and landing copy drafts for Wednesday.

**Learned:** Phone-width checking catches layout problems that a desktop view hides. I reviewed the results page on my phone — the headline savings, lever chart and top-3 table all have to stay readable on a small screen, because most visitors will open a shared result link on their phone.

**Stuck on:** Getting Bhanu's answers out of X. His replies are in my X chat on my phone, but the encrypted chat history would not sync to the browser even after passcode recovery and approving chat download, so capturing his exact words for CUSTOMER_CONVERSATIONS.md is still pending.

**Tomorrow:** Plain-English intake — free-text workload description converted to structured fields with validation and a review step, falling back to the manual form; check outreach replies and use the backup contacts if fewer than 2 more conversations are booked by noon.

## Day 4 — 2026-12-21

**Hours worked:** 2

**Shipped today:** Pushed the TokenTrim plain-English intake in six batches, all with green CI (runs #8–#15): intake schema validation, prompt and client with manual fallback; the serverless intake endpoint with per-IP rate limit and a hard daily cap; the intake panel with "AI-guessed — please check" badges; a review-before-calculate step so nothing is priced until the user confirms the extracted lines; styles; and PROMPTS.md, architecture and test docs (72 automated tests). The Day 4 code was pre-built with AI assistance on 20 December; today I reviewed it in three parts (visitor flow, failure fallback, server safety), confirmed I can explain it, and approved the push. On outreach: I checked Bhanu Teja P's X thread and found my 5 questions had not actually been sent on Sunday, so I sent them today in three blocks and confirmed all three are visible in the thread; his answers are pending. Backup outreach went to five more indie makers (Mukesh Jaipur, Tushar Kapil, Manish Rana, Aqeel Shamsudheen, Manu Arora). Created and verified the free Gemini, Upstash and Resend keys for Tuesday's deploy.

**Learned:** Every AI failure needs a manual fallback. The intake can time out, return bad JSON, or invent a model name, so each failure lands on the manual form with the visitor's work untouched — and the app still works with the AI helper switched off.

**Stuck on:** Waiting for customer replies. Bhanu's answers and the backup outreach replies are still pending, and all 3 conversations must finish by Tuesday.

**Tomorrow:** Day 5 — review the pre-built backend (report storage, /r/:id share URLs, lead email), set the Vercel environment variables, deploy, run live tests, and finish all 3 customer conversations (Bhanu's answers plus two more; rescue candidates ready if replies are short).
