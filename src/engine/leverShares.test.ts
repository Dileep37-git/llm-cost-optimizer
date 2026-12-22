import { describe, expect, it } from 'vitest';
import { EXAMPLE_WORKLOAD_LINE, analyseLine, analyseWorkload } from './costEngine.js';
import { aggregateLeverShares, leverSharesFromSavings } from './leverShares.js';
import type { WorkloadLine } from './types.js';

/**
 * Day 3: lever contribution shares drive the results-page bar chart
 * (bar width = share), so the percentages must be exact and safe.
 */
describe('lever contribution shares', () => {
  it('worked example: downgrade is about 94.9% of the saving', () => {
    const result = analyseLine({ ...EXAMPLE_WORKLOAD_LINE });
    const shares = leverSharesFromSavings(result.savings);
    const downgrade = shares.find((share) => share.key === 'downgrade');
    // $2,984 of the $3,144.02 total saving.
    expect(downgrade?.sharePct).toBeCloseTo(94.9, 1);
    expect(downgrade?.saving).toBeCloseTo(2984, 2);
  });

  it('shares sum to 100% within rounding', () => {
    const result = analyseLine({ ...EXAMPLE_WORKLOAD_LINE });
    const shares = leverSharesFromSavings(result.savings);
    const total = shares.reduce((sum, share) => sum + share.sharePct, 0);
    expect(total).toBeCloseTo(100, 6);
  });

  it('lists all five levers in engine order with the engine savings', () => {
    const result = analyseLine({ ...EXAMPLE_WORKLOAD_LINE });
    const shares = leverSharesFromSavings(result.savings);
    expect(shares.map((share) => share.key)).toEqual([
      'downgrade',
      'caching',
      'batch',
      'routing',
      'committedCapacity',
    ]);
    for (const share of shares) {
      expect(share.saving).toBeCloseTo(result.savings[share.key], 6);
    }
  });

  it('zero savings produce 0% shares, never NaN', () => {
    const shares = leverSharesFromSavings({
      downgrade: 0,
      caching: 0,
      batch: 0,
      routing: 0,
      committedCapacity: 0,
    });
    for (const share of shares) {
      expect(share.sharePct).toBe(0);
      expect(Number.isNaN(share.sharePct)).toBe(false);
    }
  });

  it('a non-positive total is safe (no negative or NaN shares)', () => {
    const shares = leverSharesFromSavings({
      downgrade: -25,
      caching: 0,
      batch: 0,
      routing: 0,
      committedCapacity: 0,
    });
    for (const share of shares) {
      expect(share.sharePct).toBe(0);
      expect(Number.isFinite(share.sharePct)).toBe(true);
    }
  });

  it('aggregates savings across lines before sharing them out', () => {
    const secondLine: WorkloadLine = {
      ...EXAMPLE_WORKLOAD_LINE,
      id: 'second-line',
      requestsPerMonth: 50_000,
    };
    const workload = analyseWorkload([{ ...EXAMPLE_WORKLOAD_LINE }, secondLine]);
    const shares = aggregateLeverShares(workload.lines);

    const expectedDowngrade =
      workload.lines[0].savings.downgrade + workload.lines[1].savings.downgrade;
    expect(shares.find((share) => share.key === 'downgrade')?.saving).toBeCloseTo(
      expectedDowngrade,
      6,
    );
    const total = shares.reduce((sum, share) => sum + share.sharePct, 0);
    expect(total).toBeCloseTo(100, 6);
  });
});
