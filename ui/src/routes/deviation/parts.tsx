// Pieces of the deviation screens: an artifact read back (or on its way, or failed with its reason), one run with
// its disposition control, and the owner group header. Built from the kit's parts and classes; no values of their own.
import { useId, useState, type ReactNode } from 'react';
import type { Artifact, DeviationRun, Disposition, LabId } from '@domain/types';
import { Button } from '../../kit/components/controls';
import { Person, StateWord } from '../../kit/components/display';
import { Icon, type IconName } from '../../kit/components/Icon';
import { CreatedRow } from '../../kit/object/Deviation';
import { useRouter } from '../../app/router';
import type React from 'react';
import {
  accountName, artifactStage, artifactTitle, disposeRun, dispositionShort, dispositionWord, methodName, personName,
  projectName, reasonText, SETTINGS_CODES, shortWhen, timeOnly, dayOnly,
  type AppErrorShape, type DeviationFull, type RunLine,
} from './model';

/* ---------- links that leave the app iframe ---------- */

export async function openExternal(url: string) {
  try {
    const { router } = await import('@forge/bridge');
    await router.open(url);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}

export function ExternalKey({ url, children, label }: { url: string; children: ReactNode; label?: string }) {
  return (
    <a
      className="bt-key"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      onClick={(e) => { e.preventDefault(); void openExternal(url); }}
    >
      {children}
      <Icon name="external" size={14} />
    </a>
  );
}

/* ---------- one artifact ---------- */

const artifactIcon: Record<Artifact['kind'], IconName> = {
  owner_issue: 'issue', jsm_request: 'wrench', confluence_report: 'page', audit_page: 'page', reminder: 'calendar',
};

export function ArtifactRow({
  d, a, current, detail, onRetry, retrying,
}: { d: DeviationFull; a: Artifact; current: boolean; detail?: ReactNode; onRetry: () => void; retrying: boolean }) {
  const { navigate } = useRouter();
  const title = artifactTitle(d, a);
  const head = a.kind === 'owner_issue' ? (
    <Person name={title} detail={projectName(d, a.projectKey) ?? a.projectKey ?? undefined} size="s" />
  ) : title;

  // Queued behind the one being created: 'waiting' has no pen (the pen moves only while a real step runs).
  const state = a.status === 'created' ? 'created' : a.status === 'failed' ? 'failed' : current ? 'pending' : 'waiting';
  const isPage = a.kind === 'confluence_report' || a.kind === 'audit_page';
  return (
    <CreatedRow
      icon={artifactIcon[a.kind]}
      title={head}
      detail={detail}
      state={state}
      stage={state === 'waiting' ? 'Next' : artifactStage(a)}
      keyLabel={isPage ? 'Open page' : a.externalKey ?? 'Created'}
      href={a.url ?? undefined}
      reason={a.status === 'failed' ? `${a.errorMessage || 'It could not be created.'} The rest of the deviation is kept.` : undefined}
      onRetry={d.status === 'closed' ? undefined : onRetry}
      retryPending={retrying}
      action={d.status !== 'closed' && a.errorCode && SETTINGS_CODES.has(a.errorCode) ? <Button variant="quiet" onClick={() => navigate('/settings')}>Open Settings</Button> : undefined}
    />
  );
}

/** Links inside a list open outside the Forge iframe through the bridge (a plain target _blank may be blocked). */
export function onExternalClick(e: React.MouseEvent) {
  const a = (e.target as HTMLElement).closest?.('a[target="_blank"]') as HTMLAnchorElement | null;
  if (!a || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  void openExternal(a.href);
}

/* ---------- one run and its decision ---------- */

const dispIcon: Record<Disposition, IconName> = { retest: 'undo', accept: 'check', discard: 'close' };

interface Conflict { current: DeviationRun; name: string; wanted: Disposition; justification: string }

export function RunDecision({
  d, labId, tz, run, readOnly, onSaved, retest,
}: { d: DeviationFull; labId: LabId; tz: string; run: DeviationRun; readOnly: boolean; retest?:ReactNode; onSaved: (run: DeviationRun) => void }) {
  const [mode, setMode] = useState<'view' | 'choose' | Disposition>('view');
  const inputId = useId();
  const [text, setText] = useState(run.justification ?? '');
  const [pending, setPending] = useState<Disposition | null>(null);
  const [error, setError] = useState<AppErrorShape | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);

  const record = async (disposition: Disposition, justification: string, expectedVersion: number) => {
    if (pending || readOnly) return;
    if (disposition === 'accept' && justification.trim().length < 10) {
      setFieldError('Explain why this result can stand in at least 10 characters.');
      return;
    }
    setPending(disposition);
    setError(null);
    setFieldError(null);
    const r = await disposeRun(labId, {
      deviationId: d.id, bookingId: run.bookingId, disposition,
      justification: disposition === 'accept' ? justification.trim() : undefined, expectedVersion,
    });
    setPending(null);
    if (r.ok) {
      setConflict(null);
      setMode('view');
      onSaved({ ...run, ...r.data.run });
      return;
    }
    if (r.error.code === 'stale') {
      const det = r.error.details as { current?: DeviationRun & { decidedByName?: string }; decidedByName?: string } | undefined;
      if (det?.current) {
        const name = det.current.decidedByName || det.decidedByName || accountName(d, det.current.decidedBy) || 'Someone';
        setConflict({ current: det.current, name, wanted: disposition, justification });
        setMode('view');
        onSaved(det.current);
        return;
      }
    }
    if (r.error.field === 'justification') { setFieldError(r.error.message); return; }
    setError(r.error);
  };

  const decided = run.disposition;
  const who = accountName(d, run.decidedBy);

  if (conflict && !readOnly) {
    const theirs = conflict.current.disposition;
    return (
      <div className="bt-dv-decision bt-dv-conflict" role="alert">
        <p className="bt-strong">{conflict.name} just recorded this run{theirs ? `: ${dispositionWord[theirs]}` : ''}</p>
        {theirs === 'accept' && conflict.current.justification ? <p className="bt-label">“{conflict.current.justification}”</p> : null}
        <p className="bt-label">Your choice, {dispositionShort[conflict.wanted]}, was not saved.</p>
        <span className="bt-dv-actions">
          <Button variant="secondary" disabled={!!pending} onClick={() => setConflict(null)}>Keep {theirs ? dispositionShort[theirs] : 'theirs'}</Button>
          <Button
            variant="quiet"
            pending={pending !== null}
            pendingLabel="Recording"
            onClick={() => record(conflict.wanted, conflict.justification, conflict.current.rowVersion)}
          >
            Record {dispositionShort[conflict.wanted]} instead
          </Button>
        </span>
        {error && <p className="bt-label bt-signal-text">{error.message}</p>}
      </div>
    );
  }

  if (decided && (readOnly || mode === 'view')) {
    return (
      <div className="bt-dv-decision" role="status">
        <span className="bt-dv-decided">
          <Icon name={dispIcon[decided]} size={18} />
          <span className="bt-strong">{dispositionWord[decided]}</span>
        </span>
        {decided === 'accept' && run.justification ? <p className="bt-body bt-dv-quote">“{run.justification}”</p> : null}
        <p className="bt-label">
          {who ? `${who}` : 'Recorded'}{run.decidedAt ? `, ${shortWhen(run.decidedAt, tz)}` : ''}
        </p>
        {!readOnly ? (
          <span className="bt-dv-actions">{retest}<Button variant="quiet" onClick={() => { setMode('choose'); setText(run.justification ?? ''); }}>Change</Button></span>
        ) : null}
      </div>
    );
  }

  if (readOnly) {
    return <div className="bt-dv-decision"><StateWord kind="affected">No decision recorded</StateWord></div>;
  }

  if(mode==='view')return <Button className="af-decide" aria-label={`Decide ${run.bookingId}`} onClick={()=>setMode('choose')}>Decide</Button>;
  const chosen = mode === 'choose' ? null : mode;
  return (
    <div className="bt-dv-decision">
      <div className="bt-dv-choices" role="group" aria-label={`Decision for ${run.bookingId}`}>
        {(['retest', 'accept', 'discard'] as const).map(k => (
          <Button key={k} variant={mode === k ? 'primary' : 'quiet'} icon={dispIcon[k]}
            aria-pressed={mode === k} disabled={!!pending}
            onClick={() => { setMode(k); setFieldError(null); setError(null); }}>
            {dispositionShort[k]}
          </Button>
        ))}
      </div>
      {chosen ? (
        <form className="bt-dv-accept" onSubmit={e => { e.preventDefault(); void record(chosen, text, run.rowVersion); }}>
          {chosen === 'accept' ? (
            <>
              <label htmlFor={inputId} className="bt-strong">Why can this result stand?</label>
              <textarea id={inputId} value={text} onChange={e => { setText(e.target.value); setFieldError(null); }}
                rows={3} maxLength={2000} autoFocus disabled={!!pending}
                aria-invalid={!!fieldError} aria-describedby={inputId+'-hint'} />
              <p id={inputId+'-hint'} className={`bt-label ${fieldError ? 'bt-signal-text' : ''}`} role={fieldError ? 'alert' : undefined}>
                {fieldError ?? 'At least 10 characters.'}
              </p>
            </>
          ) : (
            <p className="bt-body">{chosen === 'discard'
              ? `Exclude the result for ${run.bookingId} from use? The original record stays in the log.`
              : `Mark ${run.bookingId} for a repeat test? Book a slot separately.`}</p>
          )}
          <span className="bt-dv-actions">
            <Button variant="primary" type="submit" disabled={!!pending} pending={!!pending} pendingLabel="Recording">
              {chosen === 'accept' ? 'Record acceptance' : chosen === 'discard' ? 'Record discard' : 'Record retest'}
            </Button>
            <Button variant="quiet" disabled={!!pending} onClick={() => { setMode('view'); setFieldError(null); setError(null); }}>Cancel</Button>
          </span>
        </form>
      ) : mode === 'choose' ? (
        <span className="bt-dv-actions"><Button variant="quiet" onClick={() => setMode('view')}>{decided?'Keep '+dispositionShort[decided]:'Cancel'}</Button></span>
      ) : null}
      {decided==='retest' && chosen && chosen!=='retest' && <p className="bt-label">Changing this decision leaves any retest bookings in place.</p>}
      {error && <p className="bt-label bt-signal-text" role="alert">{error.message}</p>}
    </div>
  );
}

export function RunItem({
  d, line, tz, children, id, showOwner = false, hidden = false, compact = false,
}: { d: DeviationFull; line: RunLine; tz: string; children?: ReactNode; id?: string; showOwner?: boolean; hidden?: boolean; compact?: boolean }) {
  const { run, detail } = line;
  const affected = run.verdict === 'affected';
  const full = reasonText(d, run.reasons, detail?.instrumentId);
  return (
    <li className={affected ? "bt-dv-run" : "bt-dv-run bt-dv-run--cleared"} id={id} tabIndex={-1} hidden={hidden}>
      <div className="bt-dv-run__when">
        <strong className="bt-tag">{run.bookingId}</strong>
        {detail && <>
          <span className="bt-label">{dayOnly(detail.start, tz)}</span>
          <span className="bt-label">{timeOnly(detail.start, tz)}–{timeOnly(detail.end, tz)}</span>
        </>}
      </div>
      <div className="bt-dv-run__what">
        {showOwner && !affected && <StateWord kind="cleared">Cleared</StateWord>}
        {(showOwner || !affected) && <span className="bt-strong">{personName(d, run.ownerId)}</span>}
        <div className="bt-dv-run__ids">
          {detail?.instrumentId && detail.instrumentId !== d.instrumentId && <span>{detail.instrumentId}</span>}
          {compact && detail?.samples.length ? <span>{detail.samples[0]}</span> :
            <span>{detail?.methodId ?? 'No method recorded'}</span>}
        </div>
        {!compact && <p className="bt-body">{full || 'No reason recorded.'}</p>}
        {detail && <details className="bt-dv-detail">
          <summary><Icon name="chevron" size={16} />{detail.samples.length === 1 ? '1 sample' : `${detail.samples.length} samples`}</summary>
          <p className="bt-label">{methodName(d, detail.methodId)}</p>
          {detail.samples.length > 0 && <ul aria-label="Samples">{detail.samples.map((s, i) => <li key={i}>{s}</li>)}</ul>}
        </details>}
      </div>
      {affected && <div className="bt-dv-run__decide">{children}</div>}
    </li>
  );
}
