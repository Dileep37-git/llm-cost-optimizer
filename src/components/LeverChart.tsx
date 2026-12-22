import type { LeverShare } from '../engine/leverShares';

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Lever contribution chart (Day 3, extracted to a component on Day 5 so
 * the live results page and the shared-report page render the exact
 * same chart). One pure-CSS bar per lever; every value is also written
 * as text (lever name, $/month, %), and the bar itself is aria-hidden
 * decoration, so the chart reads correctly without the bars.
 */
export default function LeverChart({
  shares,
  totalMonthlySaving,
}: {
  shares: LeverShare[];
  totalMonthlySaving: number;
}) {
  return (
    <section className="lever-chart-section" aria-labelledby="lever-chart-heading">
      <h3 id="lever-chart-heading">Where the saving comes from</h3>
      <p className="section-intro">
        Each lever&apos;s share of the total monthly saving, added up across all lines. The levers
        are applied in this order, each on the cost left by the one before, so the shares add up to
        100% with no double-counting.
      </p>
      {totalMonthlySaving <= 0 ? (
        <p className="chart-empty">
          No savings to chart — at current prices this workload has no modelled saving to split
          across levers.
        </p>
      ) : (
        <ul className="lever-chart">
          {shares.map((share) => {
            const barWidthPct = Math.min(100, Math.max(0, share.sharePct));
            return (
              <li className="lever-chart-row" key={share.key}>
                <div className="lever-chart-label">
                  <span className="lever-chart-name">{share.label}</span>
                  <span className="lever-chart-value">
                    {money.format(share.saving)}/month · {share.sharePct.toFixed(1)}%
                  </span>
                </div>
                <div className="lever-bar-track" aria-hidden="true">
                  <div className="lever-bar" style={{ width: `${barWidthPct.toFixed(2)}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
