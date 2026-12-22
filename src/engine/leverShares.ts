import type { LeverSavings, LineResult } from './types.js';

/**
 * Lever contribution shares for the results-page chart (Day 3).
 *
 * Pure aggregation: each lever's saving across all lines, divided by the
 * total saving. The UI draws a CSS bar per lever with width = share, and
 * always shows the dollar value and percentage as text next to the bar, so
 * the chart is readable without seeing the bars.
 */

export interface LeverShare {
  /** Key into LeverSavings, also used as the React list key. */
  key: keyof LeverSavings;
  /** Visitor-facing lever name. */
  label: string;
  /** Total monthly saving from this lever, summed across lines. */
  saving: number;
  /** Share of the total saving, 0-100. 0 for every lever when total <= 0. */
  sharePct: number;
}

/** Lever order and labels, matching the engine's lever order. */
export const LEVER_ORDER: { key: keyof LeverSavings; label: string }[] = [
  { key: 'downgrade', label: 'Downgrade' },
  { key: 'caching', label: 'Prompt caching' },
  { key: 'batch', label: 'Batch pricing' },
  { key: 'routing', label: 'Routing' },
  { key: 'committedCapacity', label: 'Meterline committed capacity' },
];

/**
 * Shares for one LeverSavings set. When the total saving is zero or
 * negative every share is 0 (never NaN), so the chart can render an honest
 * "no savings to chart" state instead of dividing by zero.
 */
export function leverSharesFromSavings(savings: LeverSavings): LeverShare[] {
  const total =
    savings.downgrade +
    savings.caching +
    savings.batch +
    savings.routing +
    savings.committedCapacity;

  return LEVER_ORDER.map(({ key, label }) => {
    const saving = Number.isFinite(savings[key]) ? savings[key] : 0;
    return {
      key,
      label,
      saving,
      sharePct: total > 0 ? (saving / total) * 100 : 0,
    };
  });
}

/** Headline-chart shares: aggregate every line's levers, then share them out. */
export function aggregateLeverShares(lines: LineResult[]): LeverShare[] {
  const totals: LeverSavings = {
    downgrade: 0,
    caching: 0,
    batch: 0,
    routing: 0,
    committedCapacity: 0,
  };
  for (const line of lines) {
    for (const { key } of LEVER_ORDER) {
      const value = line.savings[key];
      totals[key] += Number.isFinite(value) ? value : 0;
    }
  }
  return leverSharesFromSavings(totals);
}
