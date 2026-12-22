import { analyseWorkload } from '../engine/costEngine.js';
import { validateIntakePayload } from '../engine/intakeValidation.js';
import { aggregateLeverShares } from '../engine/leverShares.js';
import { buildRecommendationReason } from '../engine/recommendationText.js';
import type { PublicLineSummary, PublicReport } from '../engine/reportTypes.js';
import type { WorkloadLine } from '../engine/types.js';
import type { AsyncDailyCounter, AsyncRateLimiter, KeyValueStore } from './store.js';

/**
 * Report storage + shareable URLs (Day 5, brief requirement 5).
 *
 * Trust model: the client sends workload lines only. The server
 * re-validates them with the same validator the intake uses and
 * recomputes every number with the deterministic cost engine — client
 * savings figures are never read, let alone trusted. A tampered
 * request can therefore only produce a report whose numbers the engine
 * itself computed from valid lines.
 *
 * Privacy: the stored record may carry lead fields (email/company)
 * once a visitor asks for the report by email. toPublicReport() is
 * the only way data leaves this module for a public response, and it
 * builds the public object field by field — lead fields are absent
 * by construction, not filtered out afterwards. A unit test asserts
 * no email/company string appears anywhere in the public JSON.
 *
 * Storage: one JSON record per report under report:<id> in the shared
 * store (Upstash Redis in production with a 90-day TTL; the in-memory
 * local/demo fallback otherwise). Ids are 18 random bytes in
 * base64url (24 characters), so share URLs are unguessable.
 */

export const REPORT_TTL_SECONDS = 90 * 24 * 60 * 60;
export const REPORT_CREATE_RATE_LIMIT = { windowMs: 60_000, maxRequests: 10 };
export const REPORT_READ_RATE_LIMIT = { windowMs: 60_000, maxRequests: 60 };
export const REPORT_CREATE_DAILY_MAX = 500;

/** Lead details captured against a report. Never part of any public view. */
export interface StoredLead {
  email: string;
  company?: string;
  capturedAt: string;
}

export interface StoredReport {
  id: string;
  createdAt: string;
  lines: WorkloadLine[];
  /** The public view, computed once at save time by the engine. */
  public: PublicReport;
  /** Private: set when the visitor requests the report by email. */
  lead?: StoredLead;
}

// ---------------------------------------------------------------------------
// Report ids
// ---------------------------------------------------------------------------

const REPORT_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function isValidReportId(id: unknown): id is string {
  return typeof id === 'string' && REPORT_ID_PATTERN.test(id);
}

/**
 * Unguessable report id: 18 bytes (144 bits) from the platform CSPRNG,
 * base64url-encoded to 24 characters. The byte source is injectable
 * for tests; the default uses globalThis.crypto (Node 19+, browsers,
 * and Vercel edge all provide it).
 */
export function generateReportId(
  randomBytes: (length: number) => Uint8Array = (length) =>
    globalThis.crypto.getRandomValues(new Uint8Array(length)),
): string {
  const bytes = randomBytes(18);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ---------------------------------------------------------------------------
// Building + projecting reports
// ---------------------------------------------------------------------------

function toPublicLineSummary(line: WorkloadLine, index: number, result: ReturnType<typeof analyseWorkload>['lines'][number]): PublicLineSummary {
  return {
    index: index + 1,
    provider: line.provider,
    modelId: line.modelId,
    modelDisplayName: result.currentModel?.displayName ?? line.modelId,
    requestsPerMonth: line.requestsPerMonth,
    avgInputTokens: line.avgInputTokens,
    avgOutputTokens: line.avgOutputTokens,
    taskType: line.taskType,
    qualityRequirement: line.qualityRequirement,
    repeatedPrefixPct: line.repeatedPrefixPct,
    delayTolerantPct: line.delayTolerantPct,
    currentCost: result.currentCost,
    optimisedCost: result.optimisedCost,
    monthlySaving: result.monthlySaving,
    annualSaving: result.annualSaving,
    savings: { ...result.savings },
    downgradeModelName: result.downgradeModel?.displayName ?? null,
    downgradeProvider: result.downgradeModel?.provider ?? null,
    routingModelName: result.routingModel?.displayName ?? null,
    routingSharePct: result.routingSharePct,
    reason: buildRecommendationReason(result, line.taskType),
    top3: result.top3.map((entry) => ({
      displayName: entry.model.displayName,
      provider: entry.model.provider,
      monthlyCost: entry.monthlyCost,
      qualityLevel: entry.qualityLevel,
      tradeOff: entry.tradeOff,
      recommended: entry.model.modelId === result.downgradeModel?.modelId,
    })),
    ...(result.error ? { error: result.error } : {}),
  };
}

/**
 * Recompute a report from validated lines. Pure and synchronous: the
 * same lines always produce the same public report.
 */
export function buildPublicReport(id: string, lines: WorkloadLine[], createdAtIso: string): PublicReport {
  const result = analyseWorkload(lines);
  return {
    id,
    createdAt: createdAtIso,
    totals: {
      totalCurrentMonthly: result.totalCurrentMonthly,
      totalOptimisedMonthly: result.totalOptimisedMonthly,
      totalMonthlySaving: result.totalMonthlySaving,
      totalAnnualSaving: result.totalAnnualSaving,
    },
    leverShares: aggregateLeverShares(result.lines),
    lines: lines.map((line, index) => toPublicLineSummary(line, index, result.lines[index])),
  };
}

/**
 * The public projection. Builds a fresh object containing only public
 * fields; the stored lead (email/company) is never copied across.
 * This is the single exit point for public report data — GET
 * /api/report, the share page meta, the OG image and the lead email
 * all read through it.
 */
export function toPublicReport(stored: StoredReport): PublicReport {
  const pub = stored.public;
  return {
    id: pub.id,
    createdAt: pub.createdAt,
    totals: { ...pub.totals },
    leverShares: pub.leverShares.map((share) => ({ ...share })),
    lines: pub.lines.map((line) => ({
      ...line,
      savings: { ...line.savings },
      top3: line.top3.map((entry) => ({ ...entry })),
    })),
  };
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export interface ReportStore {
  save(report: StoredReport): Promise<void>;
  get(id: string): Promise<StoredReport | null>;
  /** Attach (or replace) the private lead on a stored report. */
  attachLead(id: string, lead: StoredLead): Promise<boolean>;
}

function isStoredReport(value: unknown): value is StoredReport {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    isValidReportId(record.id) &&
    typeof record.createdAt === 'string' &&
    Array.isArray(record.lines) &&
    typeof record.public === 'object' &&
    record.public !== null
  );
}

/** ReportStore over any KeyValueStore (Upstash in production, memory locally). */
export function createReportStore(kv: KeyValueStore): ReportStore {
  const keyFor = (id: string) => `report:${id}`;

  const save = async (report: StoredReport): Promise<void> => {
    await kv.set(keyFor(report.id), JSON.stringify(report), REPORT_TTL_SECONDS);
  };

  const get = async (id: string): Promise<StoredReport | null> => {
    const raw = await kv.get(keyFor(id));
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      return isStoredReport(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };

  return {
    save,
    get,
    async attachLead(id, lead) {
      const existing = await get(id);
      if (!existing) return false;
      await save({ ...existing, lead });
      return true;
    },
  };
}

// ---------------------------------------------------------------------------
// HTTP handler (framework-free; api/report.ts is the thin wrapper)
// ---------------------------------------------------------------------------

export interface ReportHttpRequest {
  method: string;
  body: unknown;
  /** Value of ?id= for GET requests. */
  id?: string | null;
  ip: string;
}

export interface ReportHttpResponse {
  status: number;
  json: Record<string, unknown>;
}

export interface ReportDeps {
  reportStore: ReportStore;
  createLimiter: AsyncRateLimiter;
  readLimiter: AsyncRateLimiter;
  createDailyCounter: AsyncDailyCounter;
  /** True when backed by Upstash; surfaced so the UI can label demo storage. */
  persistentStorage: boolean;
  now?: () => number;
  idGen?: () => string;
}

function errorResponse(status: number, code: string, message: string): ReportHttpResponse {
  return { status, json: { error: { code, message } } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function handleReportRequest(
  request: ReportHttpRequest,
  deps: ReportDeps,
): Promise<ReportHttpResponse> {
  const now = deps.now ?? Date.now;

  if (request.method === 'GET') {
    if (!(await deps.readLimiter.tryAcquire(request.ip, now()))) {
      return errorResponse(429, 'rate_limited', 'Too many requests — please wait a minute.');
    }
    if (!isValidReportId(request.id)) {
      return errorResponse(400, 'invalid_id', 'That report link is not valid.');
    }
    const stored = await deps.reportStore.get(request.id);
    if (!stored) {
      return errorResponse(404, 'report_not_found', 'This report could not be found. It may have expired.');
    }
    return { status: 200, json: { report: toPublicReport(stored) } };
  }

  if (request.method !== 'POST') {
    return errorResponse(405, 'method_not_allowed', 'Use GET or POST.');
  }

  if (!(await deps.createLimiter.tryAcquire(request.ip, now()))) {
    return errorResponse(429, 'rate_limited', 'Too many reports saved — please wait a minute.');
  }
  if (!(await deps.createDailyCounter.tryAcquire(now()))) {
    return errorResponse(429, 'daily_cap_reached', 'Report saving has reached its daily limit. Your results above still work.');
  }
  if (!isRecord(request.body) || !('lines' in request.body)) {
    return errorResponse(400, 'invalid_body', 'Send JSON like {"lines": [...]}.');
  }

  // Server-side validation + recompute: client totals are never read.
  const validated = validateIntakePayload(request.body);
  if (!validated.ok || !validated.lines) {
    return errorResponse(400, 'invalid_lines', `Those workload lines could not be validated: ${validated.errors[0] ?? 'unknown problem'}`);
  }

  const lines: WorkloadLine[] = validated.lines.map((line) => ({
    id: line.id,
    provider: line.provider,
    modelId: line.modelId,
    requestsPerMonth: line.requestsPerMonth,
    avgInputTokens: line.avgInputTokens,
    avgOutputTokens: line.avgOutputTokens,
    taskType: line.taskType,
    qualityRequirement: line.qualityRequirement,
    repeatedPrefixPct: line.repeatedPrefixPct,
    delayTolerantPct: line.delayTolerantPct,
  }));

  const id = (deps.idGen ?? generateReportId)();
  const createdAt = new Date(now()).toISOString();
  const stored: StoredReport = {
    id,
    createdAt,
    lines,
    public: buildPublicReport(id, lines, createdAt),
  };
  await deps.reportStore.save(stored);

  return {
    status: 201,
    json: {
      id,
      url: `/r/${id}`,
      persistentStorage: deps.persistentStorage,
      report: toPublicReport(stored),
    },
  };
}
