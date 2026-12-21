import { useEffect } from 'react';
import { EXAMPLE_WORKLOAD_LINE } from '../engine/costEngine';
import { getModelById, modelsByProvider } from '../engine/pricing';
import type { IntakeFieldName, QualityRequirement, TaskType, WorkloadLine } from '../engine/types';

/** Badge shown next to fields the intake guessed (text, not colour alone). */
function InferredBadge() {
  return <span className="inferred-badge">AI-guessed — please check</span>;
}

export const WORKLOAD_STORAGE_KEY = 'llm-cost-optimizer-workload-v1';

const TASK_OPTIONS: { value: TaskType; label: string }[] = [
  { value: 'chat', label: 'Chat' },
  { value: 'classification-extraction', label: 'Classification / extraction' },
  { value: 'summarisation', label: 'Summarisation' },
  { value: 'code-generation', label: 'Code generation' },
  { value: 'rag-qa', label: 'RAG / Q&A' },
  { value: 'agentic', label: 'Agentic / multi-step' },
];

const QUALITY_OPTIONS: { value: QualityRequirement; label: string }[] = [
  { value: 'must-stay-frontier', label: 'Must stay frontier' },
  { value: 'good-enough', label: 'Good enough is fine' },
  { value: 'cheapest-that-works', label: 'Cheapest that works' },
];

function newLineId(): string {
  return `line-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createDefaultLine(): WorkloadLine {
  return {
    id: newLineId(),
    provider: 'OpenAI',
    modelId: 'gpt-6.2-sol',
    requestsPerMonth: 50_000,
    avgInputTokens: 2_000,
    avgOutputTokens: 500,
    taskType: 'chat',
    qualityRequirement: 'good-enough',
    repeatedPrefixPct: 30,
    delayTolerantPct: 10,
  };
}

type NumericField =
  | 'requestsPerMonth'
  | 'avgInputTokens'
  | 'avgOutputTokens'
  | 'repeatedPrefixPct'
  | 'delayTolerantPct';

function fieldError(line: WorkloadLine, field: NumericField): string | null {
  const value = line[field];
  if (!Number.isFinite(value)) return 'Enter a number.';
  if (value < 0) return 'Must be 0 or more.';
  if ((field === 'repeatedPrefixPct' || field === 'delayTolerantPct') && value > 100) {
    return 'Must be between 0 and 100.';
  }
  return null;
}

interface WorkloadFormProps {
  lines: WorkloadLine[];
  onChange: (lines: WorkloadLine[]) => void;
  /**
   * Fields the plain-English intake guessed, per line id (Day 4). Those
   * fields get an "AI-guessed — please check" badge until the visitor
   * edits them. Empty/absent for purely manual entry.
   */
  inferredByLineId?: Record<string, IntakeFieldName[]>;
  /** Called when the visitor edits a field, so its AI-guessed mark clears. */
  onFieldEdited?: (lineId: string, field: IntakeFieldName) => void;
}

export default function WorkloadForm({
  lines,
  onChange,
  inferredByLineId = {},
  onFieldEdited,
}: WorkloadFormProps) {
  // Persist on every change so a page reload keeps the visitor's workload.
  useEffect(() => {
    try {
      localStorage.setItem(WORKLOAD_STORAGE_KEY, JSON.stringify(lines));
    } catch {
      // Storage can be unavailable (private mode, quota); the form still works.
    }
  }, [lines]);

  const updateLine = (id: string, patch: Partial<WorkloadLine>) => {
    onChange(lines.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  };

  const updateNumber = (id: string, field: NumericField, raw: string) => {
    updateLine(id, { [field]: raw === '' ? Number.NaN : Number(raw) });
    onFieldEdited?.(id, field);
  };

  const isInferred = (lineId: string, field: IntakeFieldName): boolean =>
    (inferredByLineId[lineId] ?? []).includes(field);

  const addLine = () => onChange([...lines, createDefaultLine()]);

  const removeLine = (id: string) => {
    if (lines.length <= 1) return;
    onChange(lines.filter((line) => line.id !== id));
  };

  const loadExample = () => {
    onChange([{ ...EXAMPLE_WORKLOAD_LINE, id: newLineId() }]);
  };

  const numberField = (
    line: WorkloadLine,
    field: NumericField,
    label: string,
    hint?: string,
  ) => {
    const error = fieldError(line, field);
    const inputId = `${line.id}-${field}`;
    return (
      <div className="field">
        <label htmlFor={inputId}>
          {label}
          {isInferred(line.id, field) && <InferredBadge />}
        </label>
        <input
          id={inputId}
          type="number"
          min={0}
          inputMode="numeric"
          value={Number.isFinite(line[field]) ? line[field] : ''}
          onChange={(event) => updateNumber(line.id, field, event.target.value)}
          aria-invalid={error !== null}
          aria-describedby={error ? `${inputId}-error` : hint ? `${inputId}-hint` : undefined}
        />
        {hint && !error && (
          <p className="field-hint" id={`${inputId}-hint`}>
            {hint}
          </p>
        )}
        {error && (
          <p className="field-error" id={`${inputId}-error`} role="alert">
            {error}
          </p>
        )}
      </div>
    );
  };

  return (
    <section className="workload-form" aria-label="Your LLM workload">
      <div className="form-actions">
        <button type="button" className="button button-primary" onClick={loadExample}>
          Load example workload
        </button>
        <button type="button" className="button" onClick={addLine}>
          Add workload line
        </button>
      </div>
      <p className="form-note">
        Your entries are saved in this browser automatically, so a reload keeps them.
      </p>

      {lines.map((line, index) => {
        const model = getModelById(line.modelId);
        return (
          <fieldset className="workload-line" key={line.id}>
            <legend>Workload line {index + 1}</legend>
            <div className="line-header">
              <span className="line-summary">
                {model ? `${model.displayName} · ${model.provider}` : 'Pick a model'}
                {(inferredByLineId[line.id] ?? []).length > 0 && (
                  <span className="line-inferred-note">
                    {' '}
                    · filled in by the AI helper — fields marked “AI-guessed” were estimated, please
                    check them
                  </span>
                )}
              </span>
              <button
                type="button"
                className="button button-small button-danger"
                onClick={() => removeLine(line.id)}
                disabled={lines.length <= 1}
              >
                Remove line
              </button>
            </div>

            <div className="field-grid">
              <div className="field field-wide">
                <label htmlFor={`${line.id}-model`}>
                  Provider / model you use today
                  {(isInferred(line.id, 'modelId') || isInferred(line.id, 'provider')) && (
                    <InferredBadge />
                  )}
                </label>
                <select
                  id={`${line.id}-model`}
                  value={line.modelId}
                  onChange={(event) => {
                    const next = getModelById(event.target.value);
                    if (next) {
                      updateLine(line.id, { modelId: next.modelId, provider: next.provider });
                      onFieldEdited?.(line.id, 'modelId');
                      onFieldEdited?.(line.id, 'provider');
                    }
                  }}
                >
                  {modelsByProvider().map((group) => (
                    <optgroup key={group.provider} label={group.provider}>
                      {group.models.map((m) => (
                        <option key={m.modelId} value={m.modelId}>
                          {m.displayName} ({m.tier} · {m.qualityLevel})
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor={`${line.id}-task`}>
                  Task type
                  {isInferred(line.id, 'taskType') && <InferredBadge />}
                </label>
                <select
                  id={`${line.id}-task`}
                  value={line.taskType}
                  onChange={(event) => {
                    updateLine(line.id, { taskType: event.target.value as TaskType });
                    onFieldEdited?.(line.id, 'taskType');
                  }}
                >
                  {TASK_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor={`${line.id}-quality`}>
                  Quality requirement
                  {isInferred(line.id, 'qualityRequirement') && <InferredBadge />}
                </label>
                <select
                  id={`${line.id}-quality`}
                  value={line.qualityRequirement}
                  onChange={(event) => {
                    updateLine(line.id, {
                      qualityRequirement: event.target.value as QualityRequirement,
                    });
                    onFieldEdited?.(line.id, 'qualityRequirement');
                  }}
                >
                  {QUALITY_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              {numberField(line, 'requestsPerMonth', 'Requests per month')}
              {numberField(line, 'avgInputTokens', 'Average input tokens per request')}
              {numberField(line, 'avgOutputTokens', 'Average output tokens per request')}
              {numberField(
                line,
                'repeatedPrefixPct',
                'Repeated prefix %',
                'Share of input that repeats (system prompt, shared context) — used for caching.',
              )}
              {numberField(
                line,
                'delayTolerantPct',
                'Delay-tolerant %',
                'Share of requests that can wait for batch processing.',
              )}
            </div>
          </fieldset>
        );
      })}
    </section>
  );
}
