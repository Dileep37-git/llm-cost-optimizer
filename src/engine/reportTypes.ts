import type { LeverShare } from './leverShares.js';
import type { LeverSavings, QualityLevel, QualityRequirement, TaskType } from './types.js';

/**
 * Public report shapes (Day 5), shared by the server (which builds
 * them) and the browser (which renders shared reports).
 *
 * Privacy by construction: these types have no email, company, or any
 * other lead field. The server's toPublicReport() builds a value of
 * this type field by field from the stored record, so lead data
 * cannot leak into a public response by accident — a unit test pins
 * this down (see src/server/report.test.ts).
 */

export interface PublicReportTotals {
  totalCurrentMonthly: number;
  totalOptimisedMonthly: number;
  totalMonthlySaving: number;
  totalAnnualSaving: number;
}

export interface PublicTopModel {
  displayName: string;
  provider: string;
  monthlyCost: number;
  qualityLevel: QualityLevel;
  tradeOff: string;
  recommended: boolean;
}

export interface PublicLineSummary {
  /** 1-based position, for "Line 1" headings. */
  index: number;
  provider: string;
  modelId: string;
  modelDisplayName: string;
  requestsPerMonth: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  taskType: TaskType;
  qualityRequirement: QualityRequirement;
  repeatedPrefixPct: number;
  delayTolerantPct: number;
  currentCost: number;
  optimisedCost: number;
  monthlySaving: number;
  annualSaving: number;
  savings: LeverSavings;
  /** Cheapest qualifying model name, null when none was found. */
  downgradeModelName: string | null;
  downgradeProvider: string | null;
  routingModelName: string | null;
  routingSharePct: number;
  /** One-sentence deterministic reason (recommendationText.ts). */
  reason: string;
  top3: PublicTopModel[];
  error?: string;
}

export interface PublicReport {
  id: string;
  /** ISO timestamp of when the report was saved. */
  createdAt: string;
  totals: PublicReportTotals;
  leverShares: LeverShare[];
  lines: PublicLineSummary[];
}
