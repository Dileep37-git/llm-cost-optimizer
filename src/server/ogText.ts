import type { PublicReport } from '../engine/reportTypes.js';

/**
 * Text for the dynamic Open Graph image (Day 5). Pure helpers only:
 * api/og.tsx renders these strings with @vercel/og, and the unit
 * tests pin the formatting here so the image can never show a number
 * the engine did not compute. Pixel rendering itself is only
 * verifiable on Vercel (the edge runtime is not available locally) —
 * stated honestly in ARCHITECTURE.md and the Day 5 notes.
 */

/**
 * OG-friendly money: whole dollars at $1,000+, cents below that, so
 * "$3,200" and "$55.98" both read cleanly at card size. Thousands
 * separators are added manually to keep the output identical in
 * every runtime (no ICU variance between Node and edge).
 */
export function formatOgMoney(value: number): string {
  if (!Number.isFinite(value)) return '$0';
  const negative = value < 0;
  const abs = Math.abs(value);
  const rounded = abs >= 1000 ? Math.round(abs) : Math.round(abs * 100) / 100;
  const [whole, fraction] = rounded.toFixed(abs >= 1000 ? 0 : 2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = fraction && fraction !== '00' ? `${grouped}.${fraction}` : grouped;
  return `${negative ? '-' : ''}$${body}`;
}

export interface OgText {
  brand: string;
  headline: string;
  subline: string;
  annualLine: string;
  footer: string;
}

const BRAND = 'TokenTrim by Meterline';
const FOOTER = 'Estimates from published prices — run your own numbers';

/** Card text for one report; null gives the generic TokenTrim card. */
export function buildOgText(report: PublicReport | null): OgText {
  if (!report) {
    return {
      brand: BRAND,
      headline: 'What does your LLM workload really cost?',
      subline: 'Cheaper models, caching, batch pricing and routing — priced line by line.',
      annualLine: '',
      footer: FOOTER,
    };
  }
  const { totals } = report;
  if (totals.totalMonthlySaving > 0) {
    return {
      brand: BRAND,
      headline: `Save ${formatOgMoney(totals.totalMonthlySaving)}/month`,
      subline: `${formatOgMoney(totals.totalCurrentMonthly)}/mo today → ${formatOgMoney(totals.totalOptimisedMonthly)}/mo optimised`,
      annualLine: `That is ${formatOgMoney(totals.totalAnnualSaving)} a year`,
      footer: FOOTER,
    };
  }
  return {
    brand: BRAND,
    headline: 'Already running lean',
    subline: `${formatOgMoney(totals.totalCurrentMonthly)}/mo today — no modelled saving at current prices`,
    annualLine: 'Prices change often; the breakdown shows what would have to move',
    footer: FOOTER,
  };
}
