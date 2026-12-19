import { useMemo, useState } from 'react';
import WorkloadForm, { WORKLOAD_STORAGE_KEY } from './components/WorkloadForm';
import { EXAMPLE_WORKLOAD_LINE, analyseWorkload } from './engine/costEngine';
import { validateIntakePayload } from './engine/intakeValidation';
import type { LineResult, WorkloadLine } from './engine/types';
import './App.css';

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

function LineBreakdown({ result, index }: { result: LineResult; index: number }) {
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
      <p className="result-headline">
        {money.format(result.currentCost)}/month today →{' '}
        <strong>{money.format(result.optimisedCost)}/month</strong> optimised · saves{' '}
        <strong>{money.format(result.monthlySaving)}/month</strong> (
        {money.format(result.annualSaving)}/year)
      </p>

      <table className="lever-table">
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
              <td>{lever.label}</td>
              <td>{lever.detail}</td>
              <td className="money-cell">{money.format(lever.saving)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {result.top3.length > 0 && (
        <>
          <h4>Top qualifying models for this line</h4>
          <ul className="top3-list">
            {result.top3.map((entry) => (
              <li key={entry.model.modelId}>
                <strong>{entry.model.displayName}</strong> ({entry.model.provider}) —{' '}
                {money.format(entry.monthlyCost)}/month before caching/batch ·{' '}
                {entry.qualityLevel} tier. {entry.tradeOff}
              </li>
            ))}
          </ul>
        </>
      )}
    </article>
  );
}

export default function App() {
  const [lines, setLines] = useState<WorkloadLine[]>(loadInitialLines);
  const result = useMemo(() => analyseWorkload(lines), [lines]);

  const showMeterlineCall = result.totalMonthlySaving > 1000;
  const alreadyEfficient = result.totalMonthlySaving < 50;

  return (
    <main className="app">
      <header className="app-header">
        <p className="eyebrow">Meterline</p>
        <h1>LLM Cost Optimizer</h1>
        <p className="intro">
          Describe your LLM workload and see, line by line, what it costs today, which cheaper
          models still meet your quality bar, and how much prompt caching, batch pricing, routing
          and committed capacity could save you every month. No login — your numbers stay in your
          browser.
        </p>
      </header>

      <WorkloadForm lines={lines} onChange={setLines} />

      <section className="results" aria-label="Your savings summary">
        <h2>Your savings summary</h2>
        <div className="summary-grid">
          <div className="summary-card">
            <span className="summary-label">Current spend</span>
            <span className="summary-value">{money.format(result.totalCurrentMonthly)}/mo</span>
          </div>
          <div className="summary-card">
            <span className="summary-label">Optimised spend</span>
            <span className="summary-value">{money.format(result.totalOptimisedMonthly)}/mo</span>
          </div>
          <div className="summary-card">
            <span className="summary-label">Monthly saving</span>
            <span className="summary-value">{money.format(result.totalMonthlySaving)}/mo</span>
          </div>
          <div className="summary-card">
            <span className="summary-label">Annual saving</span>
            <span className="summary-value">{money.format(result.totalAnnualSaving)}/yr</span>
          </div>
        </div>

        {showMeterlineCall && (
          <div className="callout callout-meterline">
            <strong>You could save over $1,000 a month.</strong> Meterline sells discounted
            committed-use LLM capacity that can lock in part of this saving — worth a short call
            to see the exact numbers for your workload.
          </div>
        )}
        {!showMeterlineCall && alreadyEfficient && (
          <div className="callout">
            <strong>Your workload already looks efficient.</strong> The modelled saving is under
            $50/month, so there is little to gain from switching today. Prices change often —
            re-check when provider pricing moves.
          </div>
        )}

        {result.lines.map((lineResult, index) => (
          <LineBreakdown key={lineResult.lineId} result={lineResult} index={index} />
        ))}
      </section>

      <section className="assumptions" aria-label="How the estimate works">
        <h2>How this estimate works</h2>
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
  );
}
