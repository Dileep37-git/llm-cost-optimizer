import { useId, useRef, useState, type FormEvent } from 'react';
import {
  EXAMPLE_INTAKE_TEXT,
  INTAKE_MAX_CHARS,
  createHttpTransport,
  createStubTransport,
  runIntake,
  type IntakeClientResult,
} from '../engine/intakeClient';
import type { IntakeLine } from '../engine/types';

interface IntakePanelProps {
  /** Called with validated lines when an extraction succeeds. */
  onExtracted: (lines: IntakeLine[], demo: boolean) => void;
}

/**
 * Plain-English intake panel (Day 4).
 *
 * The visitor describes their workload in words; the panel sends it to
 * the serverless endpoint (or, in demo mode, to the local stub
 * extractor) and hands validated lines up for review in the workload
 * form. Every failure shows a clear fallback message and leaves the
 * manual form untouched — the app works fully with AI off.
 *
 * Demo mode: on a local dev server there is no /api/intake endpoint and
 * no API key yet, so demo mode defaults on in development and every
 * result is labelled as a sample extraction, never as a real AI result.
 * In production it defaults off and uses the real endpoint; the visitor
 * can still tick demo mode to try the flow without an AI call.
 */
export default function IntakePanel({ onExtracted }: IntakePanelProps) {
  const [text, setText] = useState('');
  const [aiEnabled, setAiEnabled] = useState(true);
  const [demoMode, setDemoMode] = useState<boolean>(import.meta.env.DEV);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<IntakeClientResult | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);

  const uid = useId().replace(/:/g, '');
  const textareaId = `intake-text-${uid}`;
  const counterId = `intake-counter-${uid}`;
  const aiToggleId = `intake-ai-${uid}`;
  const demoToggleId = `intake-demo-${uid}`;

  const overLimit = text.length > INTAKE_MAX_CHARS;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setResult(null);
    try {
      const transport = demoMode ? createStubTransport() : createHttpTransport();
      const outcome = await runIntake(text, transport, { aiEnabled, demo: demoMode });
      setResult(outcome);
      if (outcome.status === 'success' && outcome.lines) {
        onExtracted(outcome.lines, outcome.demo);
      }
    } finally {
      setSubmitting(false);
      // Move focus to the outcome so screen-reader and keyboard users
      // land on what happened, success or fallback alike.
      requestAnimationFrame(() => statusRef.current?.focus());
    }
  };

  return (
    <section className="intake-panel" aria-labelledby="intake-heading">
      <h2 id="intake-heading">Describe your workload in plain English</h2>
      <p className="section-intro">
        Optional shortcut: describe your LLM use in a sentence or two and the AI helper fills in
        the form below for you to review. Nothing is calculated until you check the filled-in
        fields — values the AI guessed are marked “AI-guessed”. Prefer to type the numbers
        yourself? The form below works fully with AI off.
      </p>

      <form onSubmit={handleSubmit}>
        <div className="intake-toggles">
          <label className="toggle-label" htmlFor={aiToggleId}>
            <input
              id={aiToggleId}
              type="checkbox"
              checked={aiEnabled}
              onChange={(event) => setAiEnabled(event.target.checked)}
            />
            Use the AI helper
          </label>
          <label className="toggle-label" htmlFor={demoToggleId}>
            <input
              id={demoToggleId}
              type="checkbox"
              checked={demoMode}
              disabled={!aiEnabled}
              onChange={(event) => setDemoMode(event.target.checked)}
            />
            Demo mode (sample extraction on this device — no AI call)
          </label>
        </div>

        <div className="field">
          <label htmlFor={textareaId}>Your workload, in your own words</label>
          <textarea
            id={textareaId}
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={5}
            maxLength={INTAKE_MAX_CHARS + 500}
            disabled={!aiEnabled}
            aria-describedby={counterId}
            aria-invalid={overLimit}
            placeholder="e.g. We run a support chatbot on GPT-6.2 Sol, about 200,000 requests a month, roughly 4,000 input tokens and 800 output tokens each…"
          />
          <p className={overLimit ? 'field-error' : 'field-hint'} id={counterId}>
            {text.length} / {INTAKE_MAX_CHARS} characters
            {overLimit ? ' — please shorten your description.' : ''}
          </p>
        </div>

        <div className="form-actions">
          <button
            type="submit"
            className="button button-primary"
            disabled={!aiEnabled || submitting || text.trim() === '' || overLimit}
          >
            {submitting ? 'Reading your description…' : 'Fill in the form for me'}
          </button>
          <button
            type="button"
            className="button"
            disabled={!aiEnabled}
            onClick={() => setText(EXAMPLE_INTAKE_TEXT)}
          >
            Use an example
          </button>
        </div>
      </form>

      {!aiEnabled && (
        <p className="intake-status" role="status">
          AI help is off. Fill in the workload form below by hand — it works fully without AI.
        </p>
      )}

      {result && (
        <p
          ref={statusRef}
          tabIndex={-1}
          className={result.status === 'success' ? 'intake-status intake-status-success' : 'intake-status intake-status-fallback'}
          role={result.status === 'success' ? 'status' : 'alert'}
        >
          {result.message}
        </p>
      )}

      <p className="field-hint">
        Your description is sent to our server only to fill in the form; the cost maths always
        runs in deterministic code from published prices, never in the AI model.
      </p>
    </section>
  );
}
