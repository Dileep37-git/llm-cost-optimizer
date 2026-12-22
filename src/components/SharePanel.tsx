import { useRef, useState, type FormEvent } from 'react';
import {
  buildShareUrl,
  createHttpReportTransport,
  saveReport,
  submitLead,
  type ReportTransport,
} from '../engine/reportClient';
import type { WorkloadLine } from '../engine/types';

/**
 * Save/share + lead capture panel (Day 5), shown only after results —
 * the brief asks for email only once the visitor has seen their
 * numbers, never before.
 *
 * Flow: "Save this report & get a share link" POSTs the workload
 * lines (the server recomputes every number; nothing is priced from
 * browser-sent savings). The share URL can be copied immediately. The
 * optional email form then attaches a lead to that saved report and
 * asks the server to email the link; the server's emailStatus is
 * shown honestly — sent, not switched on yet, or send failed — and a
 * send is never claimed that did not happen.
 *
 * Privacy copy is part of the UI: the public link shows workload
 * numbers only; the email address is stored server-side against the
 * report and is never on the public page.
 */

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; id: string; url: string; persistentStorage: boolean }
  | { kind: 'error'; message: string };

type LeadState =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'done'; message: string }
  | { kind: 'error'; message: string };

export default function SharePanel({
  lines,
  transport = createHttpReportTransport(),
}: {
  lines: WorkloadLine[];
  transport?: ReportTransport;
}) {
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' });
  const [leadState, setLeadState] = useState<LeadState>({ kind: 'idle' });
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [copied, setCopied] = useState(false);
  const shareInputRef = useRef<HTMLInputElement>(null);

  const shareUrl =
    saveState.kind === 'saved' ? buildShareUrl(window.location.origin, saveState.id) : '';

  const handleSave = async () => {
    setSaveState({ kind: 'saving' });
    setCopied(false);
    const result = await saveReport(lines, transport);
    if (result.ok) {
      setSaveState({
        kind: 'saved',
        id: result.id,
        url: result.url,
        persistentStorage: result.persistentStorage,
      });
    } else {
      setSaveState({ kind: 'error', message: result.message });
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
    } catch {
      // Clipboard can be unavailable (permissions, insecure context):
      // select the text so the visitor can copy it manually.
      shareInputRef.current?.select();
      setCopied(false);
    }
  };

  const handleLeadSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLeadState({ kind: 'sending' });

    // The lead attaches to a saved report; save first if needed.
    let reportId = saveState.kind === 'saved' ? saveState.id : null;
    if (!reportId) {
      const saved = await saveReport(lines, transport);
      if (!saved.ok) {
        setLeadState({ kind: 'error', message: saved.message });
        return;
      }
      reportId = saved.id;
      setSaveState({
        kind: 'saved',
        id: saved.id,
        url: saved.url,
        persistentStorage: saved.persistentStorage,
      });
    }

    const result = await submitLead(
      { reportId, email: email.trim(), company: company.trim() },
      transport,
    );
    if (result.ok) {
      setLeadState({ kind: 'done', message: result.message });
    } else {
      setLeadState({ kind: 'error', message: result.message });
    }
  };

  return (
    <section className="share-panel" id="save-share" aria-labelledby="share-heading">
      <h3 id="share-heading">Save &amp; share this report</h3>
      <p className="section-intro">
        Save these results to get a public share link with the savings breakdown. The link shows
        workload numbers only — your email address is never on the public page.
      </p>

      {saveState.kind !== 'saved' && (
        <button
          type="button"
          className="button button-primary"
          onClick={() => void handleSave()}
          disabled={saveState.kind === 'saving'}
        >
          {saveState.kind === 'saving' ? 'Saving…' : 'Save this report & get a share link'}
        </button>
      )}
      {saveState.kind === 'error' && (
        <p className="share-status share-status-error" role="alert">
          {saveState.message}
        </p>
      )}

      {saveState.kind === 'saved' && (
        <div className="share-link-block">
          <label htmlFor="share-link">Your share link</label>
          <div className="share-link-row">
            <input
              id="share-link"
              ref={shareInputRef}
              type="text"
              readOnly
              value={shareUrl}
              onFocus={(event) => event.target.select()}
            />
            <button type="button" className="button" onClick={() => void handleCopy()}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
          <p className="field-hint" role="status">
            {copied
              ? 'Link copied. Anyone with the link can view the public report.'
              : 'Anyone with this link can view the public report. It shows workload numbers only.'}
          </p>
          {!saveState.persistentStorage && (
            <p className="field-hint">
              Demo storage is active on this deployment, so this link may stop working when the
              server restarts. Production storage is configured at deploy time.
            </p>
          )}
        </div>
      )}

      <form className="lead-form" onSubmit={(event) => void handleLeadSubmit(event)}>
        <h4>Email me this report</h4>
        <p className="field-hint">
          Optional. We store your email against this report so Meterline can follow up, and send
          you the share link. The public page never shows your email or company.
        </p>
        <div className="lead-fields">
          <div className="field">
            <label htmlFor="lead-email">Email address</label>
            <input
              id="lead-email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@company.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="lead-company">Company (optional)</label>
            <input
              id="lead-company"
              name="company"
              type="text"
              autoComplete="organization"
              maxLength={120}
              value={company}
              onChange={(event) => setCompany(event.target.value)}
            />
          </div>
        </div>
        <button
          type="submit"
          className="button button-primary"
          disabled={leadState.kind === 'sending'}
        >
          {leadState.kind === 'sending' ? 'Sending…' : 'Email me the report'}
        </button>
        {leadState.kind === 'done' && (
          <p className="share-status share-status-success" role="status">
            {leadState.message}
          </p>
        )}
        {leadState.kind === 'error' && (
          <p className="share-status share-status-error" role="alert">
            {leadState.message}
          </p>
        )}
      </form>
    </section>
  );
}
