import { useMemo, useState, type FormEvent } from 'react';
import IntakePanel from './components/IntakePanel';
import LeverChart from './components/LeverChart';
import SharePanel from './components/SharePanel';
import SharedReport from './components/SharedReport';
import WorkloadForm, { WORKLOAD_STORAGE_KEY } from './components/WorkloadForm';
import { EXAMPLE_WORKLOAD_LINE, analyseWorkload } from './engine/costEngine';
import { validateIntakePayload } from './engine/intakeValidation';
import { aggregateLeverShares } from './engine/leverShares';
import { buildRecommendationReason } from './engine/recommendationText';
import {
  createHttpReportTransport,
  parseSharedReportId,
  saveReport,
  submitLead,
} from './engine/reportClient';
import type { IntakeFieldName, IntakeLine, LineResult, TaskType, WorkloadLine } from './engine/types';
import './App.css';

/**
 * PRODUCT NAME — Dileep picks the final name on Sunday (Day 3).
 * Candidates from the Day 3 pack: TokenTrim, SpendLens, MeterMate, BillShrink AI.
 * To rename the product, change this one constant and the <title> in
 * index.html (kept in sync by hand, since index.html cannot import code).
 */
export const PRODUCT_NAME = 'TokenTrim';

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function loadInitialLines(): WorkloadLine[] {
  try {
    const stored = localStorage.getItem(WORKLOAD_STORAGE_KEY);
    if (stored) {
      const parsed: unknown = JSON.parse(stored);
      const validated = validateIntakePayload(parsed);
      if (validated.ok && validated.lines && validated.lines.length > 0) {
        return validated.lines;
      }
    }
  } catch {
    // Corrupt or unavailable storage: fall through to the example workload.
  }
  return [{ ...EXAMPLE_WORKLOAD_LINE }];
}

/**
 * Savings state for > $1,000/month (brief feature 4): a prominent Meterline
 * call CTA. Day 5: the button anchors to the save/share panel, where the
 * visitor saves the report and leaves an email for the follow-up call —
 * email is only ever requested after results.
 */
function MeterlineCta({ totalMonthlySaving }: { totalMonthlySaving: number }) {
  return (
    <section className="callout callout-meterline cta-block" aria-labelledby="meterline-cta-heading">
      <h3 id="meterline-cta-heading">You could save over $1,000 a month</h3>
      <p>
        This workload models a saving of {money.format(totalMonthlySaving)}/month. Meterline sells
        discounted committed-use LLM capacity that can lock in part of that saving — worth a short
        call to confirm the exact numbers for your workload.
      </p>
      <a className="button button-primary cta-button" href="#save-share">
        Book a Meterline call
      </a>
      <p className="cta-note">
        Save the report below and leave your email — Meterline follows up with the call details and
        your report link.
      </p>
    </section>
  );
}

/**
 * "Tell me when prices drop" email field for the already-efficient state.
 * Day 5: wired to the real backend — submitting saves the report and
 * attaches the email as a lead (stored server-side, never on the public
 * page). The server's emailStatus is reported honestly: if email sending
 * is not configured yet, the message says so instead of claiming a send.
 */
function PriceDropForm({ lines }: { lines: WorkloadLine[] }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'sending' }
    | { kind: 'done'; message: string }
    | { kind: 'error'; message: string }
  >({ kind: 'idle' });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setState({ kind: 'sending' });
    void (async () => {
      const transport = createHttpReportTransport();
      const saved = await saveReport(lines, transport);
      if (!saved.ok) {
        setState({ kind: 'error', message: saved.message });
        return;
      }
      const lead = await submitLead({ reportId: saved.id, email: email.trim() }, transport);
      if (!lead.ok) {
        setState({ kind: 'error', message: lead.message });
        return;
      }
      setState({
        kind: 'done',
        message:
          lead.emailStatus === 'sent'
            ? 'Thanks — your report link is on its way, and we will email you when prices drop.'
            : 'Thanks — your email is saved against this report. Email sending is not switched on yet, so keep your share link from the panel below.',
      });
    })();
  };

  if (state.kind === 'done') {
    return (
      <p className="form-success" role="status">
        {state.message}
      </p>
    );
  }

  return (
    <form className="price-drop-form" onSubmit={handleSubmit}>
      <label htmlFor="price-drop-email">Tell me when prices drop</label>
      <div className="price-drop-row">
        <input
          id="price-drop-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
        <button type="submit" className="button button-primary" disabled={state.kind === 'sending'}>
          {state.kind === 'sending' ? 'Saving…' : 'Notify me'}
        </button>
      </div>
      <p className="field-hint">
        Your email is stored against this report for price-drop alerts and is never shown on the
        public share page.
      </p>
      {state.kind === 'error' && (
        <p className="share-status share-status-error" role="alert">
          {state.message}
        </p>
      )}
    </form>
  );
}

function LineBreakdown({
  result,
  index,
  taskType,
}: {
  result: LineResult;
  index: number;
  taskType: TaskType;
}) {
  if (result.error) {
    return (
      <article className="result-line">
        <h3>Line {index + 1}</h3>
        <p className="field-error">{result.error}</p>
      </article>
    );
  }

  const levers: { label: string; saving: number; detail: string }[] = [
    {
      label: 'Downgrade',
      saving: result.savings.downgrade,
      detail: result.downgradeModel
        ? `Switch to ${result.downgradeModel.displayName} (${result.downgradeModel.provider})`
        : 'No cheaper qualifying model',
    },
    {
      label: 'Prompt caching',
      saving: result.savings.caching,
      detail: 'Repeated-prefix input billed at the cache-read price',
    },
    {
      label: 'Batch pricing',
      saving: result.savings.batch,
      detail: 'Delay-tolerant requests billed at batch prices',
    },
    {
      label: 'Routing',
      saving: result.savings.routing,
      detail: result.routingModel
        ? `Route ${result.routingSharePct}% of easy requests to ${result.routingModel.displayName}`
        : 'No routing applied for this quality requirement',
    },
    {
      label: 'Meterline committed capacity',
      saving: result.savings.committedCapacity,
      detail: 'Flat 20% committed-capacity discount (Meterline assumption)',
    },
  ];

  return (
    <article className="result-line">
      <h3>
        Line {index + 1}: {result.currentModel?.displayName ?? 'Unknown model'}
      </h3>
      <p className="recommendation-reason">{buildRecommendationReason(result, taskType)}</p>
      <p className="result-headline">
        {money.format(result.currentCost)}/month today →{' '}
        <strong>{money.format(result.optimisedCost)}/month</strong> optimised · saves{' '}
        <strong>{money.format(result.monthlySaving)}/month</strong> (
        {money.format(result.annualSaving)}/year)
      </p>

      <div
        className="table-wrap"
        role="region"
        aria-label={`Savings by lever for line ${index + 1}`}
        tabIndex={0}
      >
        <table className="data-table lever-table">
          <thead>
            <tr>
              <th scope="col">Lever (applied in order)</th>
              <th scope="col">What changes</th>
              <th scope="col">Saving / month</th>
            </tr>
          </thead>
          <tbody>
            {levers.map((lever) => (
              <tr key={lever.label}>
                <th scope="row">{lever.label}</th>
                <td>{lever.detail}</td>
                <td className="money-cell">{money.format(lever.saving)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {result.top3.length > 0 && (
        <>
          <h4>Top qualifying models for this line</h4>
          <div
            className="table-wrap"
            role="region"
            aria-label={`Top qualifying models for line ${index + 1}`}
            tabIndex={0}
          >
            <table className="data-table top3-table">
              <caption>
                Price is this line&apos;s monthly token cost on each model, before the caching and
                batch levers.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Model (provider)</th>
                  <th scope="col">Price for this line ($/month)</th>
                  <th scope="col">Quality tier</th>
                  <th scope="col">Trade-off</th>
                </tr>
              </thead>
              <tbody>
                {result.top3.map((entry) => {
                  const recommended = entry.model.modelId === result.downgradeModel?.modelId;
                  return (
                    <tr key={entry.model.modelId} className={recommended ? 'recommended-row' : undefined}>
                      <th scope="row">
                        {entry.model.displayName}{' '}
                        <span className="provider-name">({entry.model.provider})</span>
                        {recommended && <span className="recommended-badge">Recommended</span>}
                      </th>
                      <td className="money-cell">{money.format(entry.monthlyCost)}</td>
                      <td>{entry.qualityLevel}</td>
                      <td>{entry.tradeOff}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </article>
  );
}

export default function App() {
  const [lines, setLines] = useState<WorkloadLine[]>(loadInitialLines);
  // Day 4 intake review state: which fields the AI guessed (per line id),
  // and whether extracted lines are still waiting for the visitor's
  // review. Results stay hidden behind the review step until the visitor
  // confirms — extracted values are never priced sight-unseen.
  const [inferredByLineId, setInferredByLineId] = useState<Record<string, IntakeFieldName[]>>({});
  const [reviewPending, setReviewPending] = useState(false);
  const [reviewDemo, setReviewDemo] = useState(false);
  // Day 5: a shared report link lands on /?r=<id> (the /r/:id crawler
  // page redirects humans here). While set, the app shows the public
  // report instead of the calculator.
  const [sharedReportId, setSharedReportId] = useState<string | null>(() =>
    parseSharedReportId(window.location.search),
  );
  const result = useMemo(() => analyseWorkload(lines), [lines]);

  const handleExtracted = (extracted: IntakeLine[], demo: boolean) => {
    // Fresh ids so React keys and localStorage never collide with the
    // visitor's previous lines; inferred marks travel with each line.
    const stamp = Date.now().toString(36);
    const nextLines: WorkloadLine[] = [];
    const nextInferred: Record<string, IntakeFieldName[]> = {};
    extracted.forEach((line, index) => {
      const id = `intake-${stamp}-${index + 1}`;
      const { inferredFields, ...workload } = line;
      nextLines.push({ ...workload, id });
      if (inferredFields.length > 0) nextInferred[id] = inferredFields;
    });
    setLines(nextLines);
    setInferredByLineId(nextInferred);
    setReviewDemo(demo);
    setReviewPending(true);
  };

  const handleFieldEdited = (lineId: string, field: IntakeFieldName) => {
    setInferredByLineId((current) => {
      const fields = current[lineId];
      if (!fields || !fields.includes(field)) return current;
      const remaining = fields.filter((f) => f !== field);
      const next = { ...current };
      if (remaining.length === 0) {
        delete next[lineId];
      } else {
        next[lineId] = remaining;
      }
      return next;
    });
  };

  const handleLinesChange = (next: WorkloadLine[]) => {
    setLines(next);
    // Drop inferred marks for lines that no longer exist.
    setInferredByLineId((current) => {
      const ids = new Set(next.map((line) => line.id));
      const kept = Object.entries(current).filter(([id]) => ids.has(id));
      return kept.length === Object.keys(current).length ? current : Object.fromEntries(kept);
    });
  };

  const handleRunOwn = () => {
    window.history.replaceState(null, '', window.location.pathname);
    setSharedReportId(null);
  };

  if (sharedReportId) {
    return (
      <div className="app">
        <header className="app-header">
          <p className="eyebrow">Meterline</p>
          <h1>{PRODUCT_NAME}</h1>
          <p className="intro">
            A shared LLM cost report: what this workload costs today, which cheaper models still
            meet its quality bar, and how much prompt caching, batch pricing, routing and committed
            capacity could save every month.
          </p>
        </header>
        <main>
          <SharedReport reportId={sharedReportId} onRunOwn={handleRunOwn} />
        </main>
        <footer className="app-footer">
          <p>
            {PRODUCT_NAME} by Meterline — estimates from published provider prices, computed by
            deterministic code, never by an LLM.
          </p>
        </footer>
      </div>
    );
  }

  const showMeterlineCall = result.totalMonthlySaving > 1000;
  const alreadyEfficient = result.totalMonthlySaving < 50;

  return (
    <div className="app">
      <header className="app-header">
        <p className="eyebrow">Meterline</p>
        <h1>{PRODUCT_NAME}</h1>
        <p className="intro">
          Describe your LLM workload — in plain English or with the form — and see, line by line,
          what it costs today, which cheaper models still meet your quality bar, and how much
          prompt caching, batch pricing, routing and committed capacity could save you every
          month. No login needed; the cost maths runs in your browser from published prices.
        </p>
      </header>

      <main>
        <IntakePanel onExtracted={handleExtracted} />

        <WorkloadForm
          lines={lines}
          onChange={handleLinesChange}
          inferredByLineId={inferredByLineId}
          onFieldEdited={handleFieldEdited}
        />

        {reviewPending ? (
          <section className="results review-gate" aria-labelledby="review-heading">
            <h2 id="review-heading">Review the filled-in lines, then calculate</h2>
            <p>
              {reviewDemo
                ? 'Demo mode filled in the form above with a sample extraction (no real AI model was used). '
                : 'The AI helper filled in the form above from your description. '}
              Check every field — the ones marked “AI-guessed — please check” were estimated rather
              than read from your words — edit anything that looks wrong, and calculate when the
              lines describe your workload accurately. Nothing has been priced yet.
            </p>
            <button
              type="button"
              className="button button-primary"
              onClick={() => setReviewPending(false)}
            >
              Looks good — calculate my savings
            </button>
          </section>
        ) : (
        <section className="results" aria-labelledby="results-heading">
          <h2 id="results-heading">Your savings summary</h2>

          <div className="hero-summary">
            {result.totalMonthlySaving > 0 ? (
              <p className="hero-line">
                From <strong>{money.format(result.totalCurrentMonthly)}/mo</strong> today to{' '}
                <strong>{money.format(result.totalOptimisedMonthly)}/mo</strong> optimised — saving{' '}
                <strong className="hero-saving">{money.format(result.totalMonthlySaving)}/mo</strong>
              </p>
            ) : (
              <p className="hero-line">
                From <strong>{money.format(result.totalCurrentMonthly)}/mo</strong> today to{' '}
                <strong>{money.format(result.totalOptimisedMonthly)}/mo</strong> optimised — no
                saving is modelled at current prices
              </p>
            )}
            <p className="hero-sub">
              {result.totalMonthlySaving > 0
                ? `That is ${money.format(result.totalAnnualSaving)} a year. The breakdown below shows exactly which change earns each part of it.`
                : 'The line-by-line breakdown below shows why, and what would have to change for a saving to appear.'}
            </p>
          </div>

          <div className="summary-grid">
            <div className="summary-card">
              <span className="summary-label">Current spend</span>
              <span className="summary-value">{money.format(result.totalCurrentMonthly)}/mo</span>
            </div>
            <div className="summary-card">
              <span className="summary-label">Optimised spend</span>
              <span className="summary-value">{money.format(result.totalOptimisedMonthly)}/mo</span>
            </div>
            <div className="summary-card summary-card-saving">
              <span className="summary-label">Monthly saving</span>
              <span className="summary-value">{money.format(result.totalMonthlySaving)}/mo</span>
            </div>
            <div className="summary-card summary-card-saving">
              <span className="summary-label">Annual saving</span>
              <span className="summary-value">{money.format(result.totalAnnualSaving)}/yr</span>
            </div>
          </div>

          {showMeterlineCall ? (
            <MeterlineCta totalMonthlySaving={result.totalMonthlySaving} />
          ) : alreadyEfficient ? (
            <section className="callout" aria-labelledby="efficient-heading">
              <h3 id="efficient-heading">Your workload already looks efficient</h3>
              <p>
                {result.totalMonthlySaving > 0 ? (
                  <>
                    The modelled saving is {money.format(result.totalMonthlySaving)}/month — under
                    $50/month, so there is little to gain from switching today.
                  </>
                ) : (
                  <>
                    No monthly saving is modelled for this workload at current published prices,
                    so there is nothing worth switching for today.
                  </>
                )}{' '}
                Prices change often, and a new model or price cut could change this picture.
              </p>
              <PriceDropForm lines={lines} />
            </section>
          ) : null}

          <SharePanel lines={lines} />

          <LeverChart shares={aggregateLeverShares(result.lines)} totalMonthlySaving={result.totalMonthlySaving} />

          {result.lines.map((lineResult, index) => (
            <LineBreakdown
              key={lineResult.lineId}
              result={lineResult}
              index={index}
              taskType={lines[index]?.taskType ?? 'chat'}
            />
          ))}
        </section>
        )}

        <section className="assumptions" aria-labelledby="assumptions-heading">
          <h2 id="assumptions-heading">How this estimate works</h2>
          <ul>
            <li>
              Prices are published per-token rates checked on official provider pages (see
              PRICING_SOURCES.md in the project repo). Levers are applied in order — downgrade,
              caching, batch, routing, then a 20% Meterline committed-capacity assumption — each on
              the remaining cost, so savings are never double-counted.
            </li>
            <li>
              Cache-write costs are excluded: the repeated prefix is assumed already cached, so the
              caching saving is the cache-read discount on repeated input tokens.
            </li>
            <li>
              DeepSeek lines use peak rates by default (off-peak is 50%). Claude Haiku 5.5 uses its
              higher price step when average input exceeds 100,000 tokens per request.
            </li>
            <li>
              Token counts are used exactly as entered. Tokenizers differ by provider (for example,
              newer Claude models produce roughly 30% more tokens for the same text), so
              cross-provider comparisons are estimates, not exact quotes.
            </li>
            <li>
              Routing sends 70% of requests to a small model when quality is “good enough” and 90%
              when it is “cheapest that works” (0% when work must stay frontier). Basic models can
              be risky for agentic and code tasks — check outputs before switching those.
            </li>
          </ul>
        </section>
      </main>

      <footer className="app-footer">
        <p>
          {PRODUCT_NAME} by Meterline — estimates from published provider prices, computed by
          deterministic code, never by an LLM.
        </p>
      </footer>
    </div>
  );
}
