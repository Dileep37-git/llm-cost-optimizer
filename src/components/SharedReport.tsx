import { useEffect, useState } from 'react';
import { TASK_LABELS } from '../engine/recommendationText';
import {
  createHttpReportTransport,
  fetchSharedReport,
  type ReportTransport,
} from '../engine/reportClient';
import type { PublicLineSummary, PublicReport } from '../engine/reportTypes';
import LeverChart from './LeverChart';

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Human view of a shared report (Day 5): the SPA renders this when the
 * URL carries ?r=<id> (the /r/:id crawler page redirects humans here).
 * It renders only the public projection from GET /api/report — the
 * same headline numbers, per-line reasons, lever chart and two
 * savings states as the live results page, plus a "Run your own
 * numbers" CTA. No email or company can appear here: the payload
 * shape has no such fields (see reportTypes.ts).
 */

type LoadState =
  | { kind: 'loaded'; forId: string; report: PublicReport }
  | { kind: 'error'; forId: string; notFound: boolean; message: string };

function SharedLine({ line }: { line: PublicLineSummary }) {
  const levers: { label: string; saving: number; detail: string }[] = [
    {
      label: 'Downgrade',
      saving: line.savings.downgrade,
      detail: line.downgradeModelName
        ? `Switch to ${line.downgradeModelName}${line.downgradeProvider ? ` (${line.downgradeProvider})` : ''}`
        : 'No cheaper qualifying model',
    },
    {
      label: 'Prompt caching',
      saving: line.savings.caching,
      detail: 'Repeated-prefix input billed at the cache-read price',
    },
    {
      label: 'Batch pricing',
      saving: line.savings.batch,
      detail: 'Delay-tolerant requests billed at batch prices',
    },
    {
      label: 'Routing',
      saving: line.savings.routing,
      detail: line.routingModelName
        ? `Route ${line.routingSharePct}% of easy requests to ${line.routingModelName}`
        : 'No routing applied for this quality requirement',
    },
    {
      label: 'Meterline committed capacity',
      saving: line.savings.committedCapacity,
      detail: 'Flat 20% committed-capacity discount (Meterline assumption)',
    },
  ];

  return (
    <article className="result-line">
      <h3>
        Line {line.index}: {line.modelDisplayName}
      </h3>
      <p className="shared-line-meta">
        {line.requestsPerMonth.toLocaleString('en-US')} requests/month ·{' '}
        {line.avgInputTokens.toLocaleString('en-US')} input /{' '}
        {line.avgOutputTokens.toLocaleString('en-US')} output tokens · {TASK_LABELS[line.taskType]}
      </p>
      <p className="recommendation-reason">{line.reason}</p>
      <p className="result-headline">
        {money.format(line.currentCost)}/month today →{' '}
        <strong>{money.format(line.optimisedCost)}/month</strong> optimised · saves{' '}
        <strong>{money.format(line.monthlySaving)}/month</strong> ({money.format(line.annualSaving)}
        /year)
      </p>
      <div
        className="table-wrap"
        role="region"
        aria-label={`Savings by lever for line ${line.index}`}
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
      {line.top3.length > 0 && (
        <>
          <h4>Top qualifying models for this line</h4>
          <div
            className="table-wrap"
            role="region"
            aria-label={`Top qualifying models for line ${line.index}`}
            tabIndex={0}
          >
            <table className="data-table top3-table">
              <thead>
                <tr>
                  <th scope="col">Model (provider)</th>
                  <th scope="col">Price for this line ($/month)</th>
                  <th scope="col">Quality tier</th>
                  <th scope="col">Trade-off</th>
                </tr>
              </thead>
              <tbody>
                {line.top3.map((entry) => (
                  <tr
                    key={`${entry.displayName}-${entry.provider}`}
                    className={entry.recommended ? 'recommended-row' : undefined}
                  >
                    <th scope="row">
                      {entry.displayName} <span className="provider-name">({entry.provider})</span>
                      {entry.recommended && <span className="recommended-badge">Recommended</span>}
                    </th>
                    <td className="money-cell">{money.format(entry.monthlyCost)}</td>
                    <td>{entry.qualityLevel}</td>
                    <td>{entry.tradeOff}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </article>
  );
}

export default function SharedReport({
  reportId,
  onRunOwn,
  transport = createHttpReportTransport(),
}: {
  reportId: string;
  onRunOwn: () => void;
  transport?: ReportTransport;
}) {
  const [state, setState] = useState<LoadState | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchSharedReport(reportId, transport).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setState({ kind: 'loaded', forId: reportId, report: result.report });
      } else {
        setState({ kind: 'error', forId: reportId, notFound: result.notFound, message: result.message });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [reportId, transport]);

  // A result for a previous id is stale: show loading until this id lands.
  if (state === null || state.forId !== reportId) {
    return (
      <section className="results" aria-labelledby="shared-heading">
        <h2 id="shared-heading">Shared report</h2>
        <p role="status">Loading the report…</p>
      </section>
    );
  }

  if (state.kind === 'error') {
    return (
      <section className="results" aria-labelledby="shared-heading">
        <h2 id="shared-heading">Shared report</h2>
        <p className="share-status share-status-error" role="alert">
          {state.message}
        </p>
        <button type="button" className="button button-primary" onClick={onRunOwn}>
          Run your own numbers
        </button>
      </section>
    );
  }

  const { report } = state;
  const { totals } = report;
  const showMeterlineCall = totals.totalMonthlySaving > 1000;
  const alreadyEfficient = totals.totalMonthlySaving < 50;

  return (
    <section className="results" aria-labelledby="shared-heading">
      <h2 id="shared-heading">Shared savings report</h2>
      <p className="section-intro">
        Saved {new Date(report.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.
        This public view shows workload numbers only. Estimates come from published provider prices,
        computed by deterministic code.
      </p>

      <div className="hero-summary">
        {totals.totalMonthlySaving > 0 ? (
          <p className="hero-line">
            From <strong>{money.format(totals.totalCurrentMonthly)}/mo</strong> today to{' '}
            <strong>{money.format(totals.totalOptimisedMonthly)}/mo</strong> optimised — saving{' '}
            <strong className="hero-saving">{money.format(totals.totalMonthlySaving)}/mo</strong>
          </p>
        ) : (
          <p className="hero-line">
            From <strong>{money.format(totals.totalCurrentMonthly)}/mo</strong> today to{' '}
            <strong>{money.format(totals.totalOptimisedMonthly)}/mo</strong> optimised — no saving
            is modelled at current prices
          </p>
        )}
        <p className="hero-sub">
          {totals.totalMonthlySaving > 0
            ? `That is ${money.format(totals.totalAnnualSaving)} a year. The breakdown below shows exactly which change earns each part of it.`
            : 'The line-by-line breakdown below shows why, and what would have to change for a saving to appear.'}
        </p>
      </div>

      <div className="summary-grid">
        <div className="summary-card">
          <span className="summary-label">Current spend</span>
          <span className="summary-value">{money.format(totals.totalCurrentMonthly)}/mo</span>
        </div>
        <div className="summary-card">
          <span className="summary-label">Optimised spend</span>
          <span className="summary-value">{money.format(totals.totalOptimisedMonthly)}/mo</span>
        </div>
        <div className="summary-card summary-card-saving">
          <span className="summary-label">Monthly saving</span>
          <span className="summary-value">{money.format(totals.totalMonthlySaving)}/mo</span>
        </div>
        <div className="summary-card summary-card-saving">
          <span className="summary-label">Annual saving</span>
          <span className="summary-value">{money.format(totals.totalAnnualSaving)}/yr</span>
        </div>
      </div>

      {showMeterlineCall ? (
        <section className="callout callout-meterline cta-block" aria-labelledby="shared-meterline-heading">
          <h3 id="shared-meterline-heading">You could save over $1,000 a month</h3>
          <p>
            This workload models a saving of {money.format(totals.totalMonthlySaving)}/month.
            Meterline sells discounted committed-use LLM capacity that can lock in part of that
            saving — run your own numbers and leave your email after the results to book a short
            call.
          </p>
          <button type="button" className="button button-primary cta-button" onClick={onRunOwn}>
            Run your own numbers
          </button>
        </section>
      ) : alreadyEfficient ? (
        <section className="callout" aria-labelledby="shared-efficient-heading">
          <h3 id="shared-efficient-heading">This workload already looks efficient</h3>
          <p>
            {totals.totalMonthlySaving > 0
              ? `The modelled saving is ${money.format(totals.totalMonthlySaving)}/month — under $50/month, so there is little to gain from switching today.`
              : 'No monthly saving is modelled for this workload at current published prices, so there is nothing worth switching for today.'}{' '}
            Prices change often, and a new model or price cut could change this picture.
          </p>
          <button type="button" className="button button-primary" onClick={onRunOwn}>
            Run your own numbers
          </button>
        </section>
      ) : (
        <p className="shared-run-own">
          <button type="button" className="button button-primary" onClick={onRunOwn}>
            Run your own numbers
          </button>
        </p>
      )}

      <LeverChart shares={report.leverShares} totalMonthlySaving={totals.totalMonthlySaving} />

      {report.lines.map((line) => (
        <SharedLine key={line.index} line={line} />
      ))}
    </section>
  );
}
