import type { PublicReport } from '../engine/reportTypes.js';
import { isValidReportId, toPublicReport, type ReportStore } from './report.js';
import type { AsyncDailyCounter, AsyncRateLimiter } from './store.js';

/**
 * Lead capture (Day 5, brief requirement 6): after seeing results, a
 * visitor may leave an email (company optional) to receive their
 * report link. The lead is stored against the report server-side and
 * never appears in the public report view (see report.ts).
 *
 * Email honesty rules:
 * - Two emails exist. The visitor's report email is sent via Resend
 *   ONLY when RESEND_API_KEY and LEAD_FROM_EMAIL are configured.
 *   Without them the lead is still saved and the response says so
 *   plainly ("email not configured yet") — a send is never faked.
 * - When LEAD_NOTIFY_EMAIL is set, Meterline also gets a lead
 *   notification (lead email/company, modelled saving, report link).
 *   This matters with Resend's test sender (onboarding@resend.dev),
 *   which can only deliver to the Resend account owner's inbox: the
 *   notification always lands, while a visitor copy to any other
 *   address needs a verified sending domain. The response reports
 *   ownerNotified separately so neither send is overstated.
 * - A failed send returns emailStatus "send_failed" with the lead
 *   saved, so the UI can tell the visitor to copy their share link.
 * - Validation is strict and boring: email shape + length caps,
 *   company length cap, control characters rejected, report id must
 *   match the unguessable-id format and exist.
 * - Per-IP rate limit (5/min) plus a daily ceiling (200/day) share
 *   the Day 5 store with the intake and report limiters.
 */

export const LEAD_RATE_LIMIT = { windowMs: 60_000, maxRequests: 5 };
export const LEAD_DAILY_MAX = 200;
export const LEAD_MAX_EMAIL_CHARS = 254;
export const LEAD_MAX_COMPANY_CHARS = 120;

export interface LeadInput {
  reportId: string;
  email: string;
  company?: string;
}

export interface LeadValidationResult {
  ok: boolean;
  errors: string[];
  value?: LeadInput;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Control characters (incl. CR/LF) have no place in an email or company
// field; rejecting them also keeps header-injection out of the email build.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function validateLeadInput(body: unknown): LeadValidationResult {
  const errors: string[] = [];
  if (!isRecord(body)) {
    return { ok: false, errors: ['body: must be an object like {"reportId": "...", "email": "..."}'] };
  }

  let reportId: string | null = null;
  if (isValidReportId(body.reportId)) {
    reportId = body.reportId;
  } else {
    errors.push('reportId: must be a valid report id');
  }

  let email: string | null = null;
  if (typeof body.email !== 'string') {
    errors.push('email: must be a string');
  } else {
    const trimmed = body.email.trim();
    if (trimmed.length === 0) {
      errors.push('email: must not be empty');
    } else if (trimmed.length > LEAD_MAX_EMAIL_CHARS) {
      errors.push(`email: must be ${LEAD_MAX_EMAIL_CHARS} characters or less`);
    } else if (CONTROL_CHARS.test(trimmed) || !EMAIL_PATTERN.test(trimmed)) {
      errors.push('email: must look like an email address');
    } else {
      email = trimmed;
    }
  }

  let company: string | undefined;
  if (body.company !== undefined && body.company !== null && body.company !== '') {
    if (typeof body.company !== 'string') {
      errors.push('company: must be a string when provided');
    } else {
      const trimmed = body.company.trim();
      if (trimmed.length > LEAD_MAX_COMPANY_CHARS) {
        errors.push(`company: must be ${LEAD_MAX_COMPANY_CHARS} characters or less`);
      } else if (CONTROL_CHARS.test(trimmed)) {
        errors.push('company: contains invalid characters');
      } else if (trimmed !== '') {
        company = trimmed;
      }
    }
  }

  if (errors.length > 0 || reportId === null || email === null) {
    return { ok: false, errors };
  }
  return { ok: true, errors: [], value: { reportId, email, ...(company ? { company } : {}) } };
}

// ---------------------------------------------------------------------------
// Email build + transport
// ---------------------------------------------------------------------------

export interface LeadEmailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(value: number): string {
  return `$${value.toFixed(2)}`;
}

/**
 * Build the report email from the PUBLIC report only — the payload
 * builder never receives lead fields beyond the recipient address it
 * is sending to, and the numbers come from the server-recomputed
 * report, not from anything the browser claimed.
 */
export function buildLeadEmail(input: {
  from: string;
  to: string;
  report: PublicReport;
  reportUrl: string;
}): LeadEmailMessage {
  const { totals } = input.report;
  const subject = `Your TokenTrim report: ${formatMoney(totals.totalMonthlySaving)}/month modelled saving`;
  const lines = input.report.lines
    .map(
      (line) =>
        `- Line ${line.index} (${line.modelDisplayName}): ${formatMoney(line.currentCost)}/mo -> ${formatMoney(line.optimisedCost)}/mo. ${line.reason}`,
    )
    .join('\n');
  const text = [
    'Here is your TokenTrim report from Meterline.',
    '',
    `Current spend: ${formatMoney(totals.totalCurrentMonthly)}/month`,
    `Optimised spend: ${formatMoney(totals.totalOptimisedMonthly)}/month`,
    `Modelled saving: ${formatMoney(totals.totalMonthlySaving)}/month (${formatMoney(totals.totalAnnualSaving)}/year)`,
    '',
    'Line by line:',
    lines,
    '',
    `View and share your report: ${input.reportUrl}`,
    '',
    'Estimates come from published provider prices and deterministic code, never from an LLM. The public link shows workload numbers only — your email address is not on it.',
  ].join('\n');
  const htmlLines = input.report.lines
    .map(
      (line) =>
        `<li>Line ${line.index} (${escapeHtml(line.modelDisplayName)}): ${formatMoney(line.currentCost)}/mo &rarr; ${formatMoney(line.optimisedCost)}/mo. ${escapeHtml(line.reason)}</li>`,
    )
    .join('');
  const html = [
    '<p>Here is your TokenTrim report from Meterline.</p>',
    `<p><strong>Current spend:</strong> ${formatMoney(totals.totalCurrentMonthly)}/month<br>`,
    `<strong>Optimised spend:</strong> ${formatMoney(totals.totalOptimisedMonthly)}/month<br>`,
    `<strong>Modelled saving:</strong> ${formatMoney(totals.totalMonthlySaving)}/month (${formatMoney(totals.totalAnnualSaving)}/year)</p>`,
    `<ul>${htmlLines}</ul>`,
    `<p><a href="${escapeHtml(input.reportUrl)}">View and share your report</a></p>`,
    '<p>Estimates come from published provider prices and deterministic code, never from an LLM. The public link shows workload numbers only — your email address is not on it.</p>',
  ].join('\n');
  return { from: input.from, to: input.to, subject, text, html };
}

/** Modelled monthly saving above which a lead is flagged for a Meterline call. */
export const HIGH_SAVING_MONTHLY_USD = 1000;

/**
 * Build the Meterline lead notification. Unlike the visitor email,
 * this one is addressed to the operator, so it may carry the lead's
 * own email/company — that is the point of a lead notification. The
 * numbers still come from the server-recomputed public report.
 */
export function buildOwnerNotificationEmail(input: {
  from: string;
  to: string;
  lead: LeadInput;
  report: PublicReport;
  reportUrl: string;
}): LeadEmailMessage {
  const { totals } = input.report;
  const highSaving = totals.totalMonthlySaving > HIGH_SAVING_MONTHLY_USD;
  const subject = highSaving
    ? `New TokenTrim lead (high saving): ${formatMoney(totals.totalMonthlySaving)}/month`
    : `New TokenTrim lead: ${formatMoney(totals.totalMonthlySaving)}/month modelled saving`;
  const text = [
    'A visitor asked for their TokenTrim report by email.',
    '',
    `Lead email: ${input.lead.email}`,
    ...(input.lead.company ? [`Company: ${input.lead.company}`] : []),
    `Current spend: ${formatMoney(totals.totalCurrentMonthly)}/month`,
    `Optimised spend: ${formatMoney(totals.totalOptimisedMonthly)}/month`,
    `Modelled saving: ${formatMoney(totals.totalMonthlySaving)}/month (${formatMoney(totals.totalAnnualSaving)}/year)`,
    ...(highSaving ? ['This saving is above $1,000/month — worth offering a Meterline call.'] : []),
    '',
    `Report: ${input.reportUrl}`,
    '',
    'The lead is stored against the report server-side; the public link shows workload numbers only.',
  ].join('\n');
  const html = [
    '<p>A visitor asked for their TokenTrim report by email.</p>',
    `<p><strong>Lead email:</strong> ${escapeHtml(input.lead.email)}<br>`,
    ...(input.lead.company ? [`<strong>Company:</strong> ${escapeHtml(input.lead.company)}<br>`] : []),
    `<strong>Current spend:</strong> ${formatMoney(totals.totalCurrentMonthly)}/month<br>`,
    `<strong>Optimised spend:</strong> ${formatMoney(totals.totalOptimisedMonthly)}/month<br>`,
    `<strong>Modelled saving:</strong> ${formatMoney(totals.totalMonthlySaving)}/month (${formatMoney(totals.totalAnnualSaving)}/year)</p>`,
    ...(highSaving ? ['<p>This saving is above $1,000/month — worth offering a Meterline call.</p>'] : []),
    `<p><a href="${escapeHtml(input.reportUrl)}">Open the report</a></p>`,
    '<p>The lead is stored against the report server-side; the public link shows workload numbers only.</p>',
  ].join('\n');
  return { from: input.from, to: input.to, subject, text, html };
}

export interface EmailTransport {
  /** Throws on any provider failure; error detail stays server-side. */
  send(message: LeadEmailMessage): Promise<void>;
}

type FetchImpl = typeof fetch;

/** Resend transactional email via plain fetch (no SDK dependency). */
export function createResendTransport(apiKey: string, fetchImpl: FetchImpl = fetch): EmailTransport {
  return {
    async send(message) {
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: message.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
      });
      if (!res.ok) {
        throw new Error(`Resend request failed with status ${res.status}`);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// HTTP handler (framework-free; api/lead.ts is the thin wrapper)
// ---------------------------------------------------------------------------

export type LeadEmailStatus = 'sent' | 'not_configured' | 'send_failed';

export interface LeadHttpRequest {
  method: string;
  body: unknown;
  ip: string;
}

export interface LeadHttpResponse {
  status: number;
  json: Record<string, unknown>;
}

export interface LeadDeps {
  reportStore: ReportStore;
  limiter: AsyncRateLimiter;
  dailyCounter: AsyncDailyCounter;
  /** Null when RESEND_API_KEY / LEAD_FROM_EMAIL are not configured. */
  emailTransport: EmailTransport | null;
  fromEmail?: string;
  /**
   * Operator inbox for lead notifications (LEAD_NOTIFY_EMAIL). When
   * set, every saved lead also emails this address; with Resend's
   * test sender this must be the Resend account owner's email.
   */
  notifyEmail?: string;
  /** Base for the report link in the email, e.g. https://tokentrim.example */
  publicBaseUrl: string;
  now?: () => number;
}

function errorResponse(status: number, code: string, message: string): LeadHttpResponse {
  return { status, json: { error: { code, message } } };
}

export async function handleLeadRequest(
  request: LeadHttpRequest,
  deps: LeadDeps,
): Promise<LeadHttpResponse> {
  const now = deps.now ?? Date.now;

  if (request.method !== 'POST') {
    return errorResponse(405, 'method_not_allowed', 'Use POST.');
  }

  const validated = validateLeadInput(request.body);
  if (!validated.ok || !validated.value) {
    return errorResponse(400, 'invalid_lead', validated.errors[0] ?? 'Check the email address and try again.');
  }
  const lead = validated.value;

  if (!(await deps.limiter.tryAcquire(request.ip, now()))) {
    return errorResponse(429, 'rate_limited', 'Too many requests — please wait a minute.');
  }
  if (!(await deps.dailyCounter.tryAcquire(now()))) {
    return errorResponse(429, 'daily_cap_reached', 'Email requests have reached their daily limit. Your share link still works.');
  }

  const stored = await deps.reportStore.get(lead.reportId);
  if (!stored) {
    return errorResponse(404, 'report_not_found', 'That report could not be found. Save the report again, then request the email.');
  }

  const attached = await deps.reportStore.attachLead(lead.reportId, {
    email: lead.email,
    ...(lead.company ? { company: lead.company } : {}),
    capturedAt: new Date(now()).toISOString(),
  });
  if (!attached) {
    return errorResponse(404, 'report_not_found', 'That report could not be found. Save the report again, then request the email.');
  }

  const report = toPublicReport(stored);
  const reportUrl = `${deps.publicBaseUrl.replace(/\/+$/, '')}/r/${lead.reportId}`;

  let emailStatus: LeadEmailStatus = 'not_configured';
  if (deps.emailTransport && deps.fromEmail) {
    try {
      await deps.emailTransport.send(
        buildLeadEmail({ from: deps.fromEmail, to: lead.email, report, reportUrl }),
      );
      emailStatus = 'sent';
    } catch {
      // Provider detail stays server-side; the lead is saved either way.
      emailStatus = 'send_failed';
    }
  }

  // Operator notification: independent of the visitor copy, so a
  // test-sender refusal on the visitor address never hides the lead.
  // When the visitor IS the operator, the visitor send already counts.
  let ownerNotified = false;
  if (deps.emailTransport && deps.fromEmail && deps.notifyEmail) {
    if (deps.notifyEmail === lead.email) {
      ownerNotified = emailStatus === 'sent';
    } else {
      try {
        await deps.emailTransport.send(
          buildOwnerNotificationEmail({
            from: deps.fromEmail,
            to: deps.notifyEmail,
            lead,
            report,
            reportUrl,
          }),
        );
        ownerNotified = true;
      } catch {
        ownerNotified = false;
      }
    }
  }

  const message =
    emailStatus === 'sent'
      ? 'Saved — your report link is on its way to your inbox.'
      : emailStatus === 'send_failed'
        ? 'Saved, but the email could not be sent just now. Copy your share link above instead.'
        : 'Saved. Email sending is not switched on yet, so please copy your share link above.';

  return { status: 200, json: { ok: true, emailStatus, ownerNotified, message } };
}
