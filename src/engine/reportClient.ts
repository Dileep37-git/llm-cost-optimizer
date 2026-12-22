import type { PublicReport } from './reportTypes.js';
import type { WorkloadLine } from './types.js';

/**
 * Browser client for the Day 5 report/lead endpoints, kept pure and
 * transport-injected like intakeClient.ts so every failure mode is
 * unit-testable without a network.
 *
 * Honesty rules mirrored from the server:
 * - Saving sends workload lines only; the server recomputes all
 *   numbers, so this client never sends (or trusts) savings figures.
 * - Responses are shape-checked before use; anything unexpected
 *   becomes a clear error message, never a half-rendered report.
 * - Lead results carry the server's emailStatus through untouched, so
 *   the UI can say "email not switched on yet" instead of pretending
 *   a message was sent.
 */

export interface ReportTransportResponse {
  status: number;
  body: unknown;
}

export interface ReportTransport {
  post(path: string, payload: unknown): Promise<ReportTransportResponse>;
  get(path: string): Promise<ReportTransportResponse>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

const REPORT_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function isValidReportIdClient(id: unknown): id is string {
  return typeof id === 'string' && REPORT_ID_PATTERN.test(id);
}

/** Read the shared-report id from a query string like "?r=abc123...". */
export function parseSharedReportId(search: string): string | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const id = params.get('r');
  return isValidReportIdClient(id) ? id : null;
}

export function buildShareUrl(origin: string, id: string): string {
  return `${origin.replace(/\/+$/, '')}/r/${encodeURIComponent(id)}`;
}

/**
 * Defensive shape check for a public report payload. The server builds
 * these from the engine, but the browser still refuses to render a
 * payload whose totals or lines are not finite numbers — a truncated
 * or tampered response must fail loudly, not show NaN money.
 */
export function isPublicReportShape(value: unknown): value is PublicReport {
  if (!isRecord(value) || !isValidReportIdClient(value.id)) return false;
  if (typeof value.createdAt !== 'string') return false;
  if (!isRecord(value.totals)) return false;
  const totals = value.totals;
  if (
    !isFiniteNumber(totals.totalCurrentMonthly) ||
    !isFiniteNumber(totals.totalOptimisedMonthly) ||
    !isFiniteNumber(totals.totalMonthlySaving) ||
    !isFiniteNumber(totals.totalAnnualSaving)
  ) {
    return false;
  }
  if (!Array.isArray(value.lines) || !Array.isArray(value.leverShares)) return false;
  return value.lines.every(
    (line) =>
      isRecord(line) &&
      typeof line.modelDisplayName === 'string' &&
      typeof line.reason === 'string' &&
      isFiniteNumber(line.currentCost) &&
      isFiniteNumber(line.optimisedCost) &&
      isFiniteNumber(line.monthlySaving) &&
      isRecord(line.savings),
  );
}

function serverErrorMessage(body: unknown, fallback: string): string {
  if (isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string') {
    return body.error.message;
  }
  return fallback;
}

export type SaveReportResult =
  | { ok: true; id: string; url: string; persistentStorage: boolean; report: PublicReport }
  | { ok: false; message: string };

/** POST the workload lines; the server validates + recomputes + stores. */
export async function saveReport(
  lines: WorkloadLine[],
  transport: ReportTransport,
): Promise<SaveReportResult> {
  let response: ReportTransportResponse;
  try {
    response = await transport.post('/api/report', { lines });
  } catch {
    return { ok: false, message: 'The report could not be saved — check your connection and try again.' };
  }
  if (response.status !== 201 || !isRecord(response.body)) {
    return {
      ok: false,
      message: serverErrorMessage(response.body, 'The report could not be saved. Your results above are unaffected.'),
    };
  }
  const { id, url, persistentStorage, report } = response.body;
  if (!isValidReportIdClient(id) || typeof url !== 'string' || !isPublicReportShape(report)) {
    return { ok: false, message: 'The server returned an unexpected response, so nothing was shared.' };
  }
  return { ok: true, id, url, persistentStorage: persistentStorage === true, report };
}

export type FetchReportResult =
  | { ok: true; report: PublicReport }
  | { ok: false; notFound: boolean; message: string };

export async function fetchSharedReport(
  id: string,
  transport: ReportTransport,
): Promise<FetchReportResult> {
  let response: ReportTransportResponse;
  try {
    response = await transport.get(`/api/report?id=${encodeURIComponent(id)}`);
  } catch {
    return { ok: false, notFound: false, message: 'The report could not be loaded — check your connection and try again.' };
  }
  if (response.status === 404) {
    return { ok: false, notFound: true, message: 'This report could not be found. It may have expired.' };
  }
  if (response.status !== 200 || !isRecord(response.body) || !isPublicReportShape(response.body.report)) {
    return {
      ok: false,
      notFound: false,
      message: serverErrorMessage(response.body, 'The report could not be loaded.'),
    };
  }
  return { ok: true, report: response.body.report };
}

export type LeadEmailStatus = 'sent' | 'not_configured' | 'send_failed';

export type SubmitLeadResult =
  | { ok: true; emailStatus: LeadEmailStatus; message: string }
  | { ok: false; message: string };

export async function submitLead(
  input: { reportId: string; email: string; company?: string },
  transport: ReportTransport,
): Promise<SubmitLeadResult> {
  let response: ReportTransportResponse;
  try {
    response = await transport.post('/api/lead', {
      reportId: input.reportId,
      email: input.email,
      ...(input.company && input.company.trim() !== '' ? { company: input.company.trim() } : {}),
    });
  } catch {
    return { ok: false, message: 'Your email could not be saved — check your connection and try again.' };
  }
  if (response.status !== 200 || !isRecord(response.body) || response.body.ok !== true) {
    return {
      ok: false,
      message: serverErrorMessage(response.body, 'Your email could not be saved. Your share link still works.'),
    };
  }
  const status = response.body.emailStatus;
  const emailStatus: LeadEmailStatus =
    status === 'sent' || status === 'send_failed' ? status : 'not_configured';
  const message =
    typeof response.body.message === 'string'
      ? response.body.message
      : 'Saved. Please copy your share link above.';
  return { ok: true, emailStatus, message };
}

// ---------------------------------------------------------------------------
// Production HTTP transport
// ---------------------------------------------------------------------------

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

export function createHttpReportTransport(fetchImpl: typeof fetch = fetch): ReportTransport {
  return {
    async post(path, payload) {
      const response = await fetchImpl(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return { status: response.status, body: await readJson(response) };
    },
    async get(path) {
      const response = await fetchImpl(path, { method: 'GET' });
      return { status: response.status, body: await readJson(response) };
    },
  };
}
