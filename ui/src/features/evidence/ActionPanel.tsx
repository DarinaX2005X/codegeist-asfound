// The one decision beside the figure. Before the click it lists exactly what one press creates (from the same
// assessment the screen shows), and the confirmation repeats it item by item. After `deviation.open` the deviation
// screen drives the creation and shows each item turning into a link.
import {chainRuns, type ChainResult} from '@domain/chain';
import { useState } from 'react';
import type { Booking, ImpactAssessment } from '@domain/impact';
import { Button } from '../../kit/components/controls';
import { Notice, Person, StateSign } from '../../kit/components/display';
import { Icon } from '../../kit/components/Icon';
import { Dialog } from '../../kit/components/overlay';
import { clock, day, weekday } from '../../kit/object/time';
import { personName, projectName, type Scene } from './view';
import { toLocal } from './time';

export interface Plan {
  issues: { ownerId: string; projectKey: string; runs: number; samples: number }[];
  upcoming: Booking[];
}

export function planFor(scene: Scene, a: ImpactAssessment): Plan {
  const issues = a.byOwnerProject.filter((g) => g.affected.length).map((g) => {
    const runs = a.runs.filter((r) => g.affected.includes(r.bookingId));
    return { ownerId: g.ownerId, projectKey: g.projectKey, runs: runs.length, samples: new Set(runs.flatMap((r) => r.samples)).size };
  });
  const upcoming = a.upcomingBookingIds.map((id) => scene.bookings.find((b) => b.id === id)).filter((b): b is Booking => !!b);
  return { issues, upcoming };
}

function PlanList({ scene, plan, instrumentId, detail }: { scene: Scene; plan: Plan; instrumentId: string; detail?: boolean }) {
  return (
    <ul className="bt-act__list">
      <li>
        <StateSign kind="locked" size={20} />
        <div>
          <p className="bt-strong">Lock {instrumentId}</p>
          <p className="bt-label">New bookings are refused until a passing result is recorded</p>
          {plan.upcoming.length ? (
            <div className="bt-act__sub">
              <p className="bt-label">{plan.upcoming.length === 1 ? '1 upcoming booking loses its slot' : `${plan.upcoming.length} upcoming bookings lose their slots`}</p>
              {plan.upcoming.slice(0, detail ? 20 : 3).map((b) => {
                const s = toLocal(b.start, scene.tz);
                return <Person key={b.id} size="s" name={personName(scene, b.ownerId)} detail={`${weekday(s)}, ${clock(s)}–${clock(toLocal(b.end, scene.tz))}`} />;
              })}
              {!detail && plan.upcoming.length > 3 ? <p className="bt-label">and {plan.upcoming.length - 3} more</p> : null}
            </div>
          ) : null}
        </div>
      </li>
      <li>
        <Icon name="issue" size={20} />
        <div>
          <p className="bt-strong">{plan.issues.length === 1 ? '1 Jira issue for its owner' : `${plan.issues.length} Jira issues`}</p>
          <div className="bt-act__people">
            {plan.issues.map((i) => (
              <Person
                key={`${i.ownerId}${i.projectKey}`}
                size="s"
                name={personName(scene, i.ownerId)}
                detail={`${i.projectKey}, ${i.runs === 1 ? '1 run' : `${i.runs} runs`}, ${i.samples === 1 ? '1 sample' : `${i.samples} samples`}${detail && projectName(scene, i.projectKey) ? `, ${projectName(scene, i.projectKey)}` : ''}`}
              />
            ))}
          </div>
        </div>
      </li>
      <li>
        <Icon name="wrench" size={20} />
        <div>
          <p className="bt-strong">Jira Service Management request</p>
          <p className="bt-label">Repair and recalibrate {instrumentId}</p>
        </div>
      </li>
      <li>
        <Icon name="page" size={20} />
        <div>
          <p className="bt-strong">Impact assessment in Confluence</p>
          <p className="bt-label">Evidence and reasons for every run</p>
        </div>
      </li>
    </ul>
  );
}

export function OpenDeviationPanel({ scene, assessment, instrumentId, onOpen, existing, onShowExisting }: {
  scene: Scene; assessment: ImpactAssessment; instrumentId: string;
  onOpen: () => Promise<{ ok: true } | { ok: false; message: string }>;
  existing: { id: string; number: string; status: string } | null;
  onShowExisting: (id: string) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chain=(assessment as ImpactAssessment & {chain?:ChainResult}).chain;
  if(chain){
    const runs=chainRuns(chain);
    const byOwnerProject: ImpactAssessment['byOwnerProject']=[];
    for (const r of runs) {
      let pair=byOwnerProject.find(p=>p.projectKey===r.projectKey && p.ownerId===r.ownerId);
      if(!pair){pair={ownerId:r.ownerId,projectKey:r.projectKey,affected:[],cleared:[]};byOwnerProject.push(pair);}
      pair[r.verdict==='affected'?'affected':'cleared'].push(r.bookingId);
    }
    assessment={...assessment,runs,byOwnerProject,summary:{...assessment.summary,...chain.totals},upcomingBookingIds:chain.levels.flatMap(l=>l.lock?l.assessment?.upcomingBookingIds??[]:[])};
  }
  const plan = planFor(scene, assessment);
  const locks=chain?.totals.locked.join(', ') || instrumentId;
  const people = new Set(plan.issues.map((i) => i.ownerId)).size;
  const count = plan.issues.length + 2;

  if (existing) {
    return (
      <aside className="bt-act" aria-label="Deviation">
        <h2 className="bt-heading">{existing.number} is {existing.status === 'closed' ? 'closed' : 'open'}</h2>
        <Button variant="primary" size="l" block onClick={() => onShowExisting(existing.id)}>Open {existing.number}</Button>
      </aside>
    );
  }
  if (assessment.summary.affected === 0) {
    return (
      <aside className="bt-act" aria-label="No runs flagged">
        <h2 className="bt-heading">No runs flagged</h2>
        <p className="bt-body bt-quiet">No recorded run was flagged. Review coverage and missing records with QA before making a decision.</p>
      </aside>
    );
  }

  const run = async () => {
    setPending(true);
    setError(null);
    const r = await onOpen();
    if (!r.ok) { setPending(false); setError(r.message); }
  };

  return (
    <aside className="bt-act" aria-label="Open a deviation">
      <span className="bt-label">{import.meta.env.DEV?'Local preview. Simulated destinations.':'Confirmation creates real work, even for sample data.'}</span>
      <Button variant="primary" size="l" block onClick={() => setConfirm(true)}>
        {people === 1 ? 'Review deviation for 1 owner' : `Review deviation for ${people} owners`}
      </Button>
      {confirm ? (
        <Dialog
          title={`Open a deviation for ${instrumentId}`}
          onClose={() => { if (!pending) setConfirm(false); }}
          footer={(
            <>
              <Button variant="quiet" onClick={() => setConfirm(false)} disabled={pending}>Cancel</Button>
              <Button variant="primary" onClick={run} pending={pending} pendingLabel="Opening the deviation">{`Open deviation and request ${count} items`}</Button>
            </>
          )}
        >
          <p className="bt-body">{import.meta.env.DEV?'Local preview. Destinations are simulated.':'This creates real work on your connected site, even for sample data. Check destinations in Settings.'}</p>
          <PlanList scene={scene} plan={plan} instrumentId={locks} detail />
          {error ? <Notice tone="signal" title="The deviation was not opened">{error} Nothing was created; you can try again.</Notice> : null}
        </Dialog>
      ) : null}
    </aside>
  );
}

export function SavePanel({ passing, ready, reason, pending, onSave, error }: {
  passing: boolean; ready: boolean; reason: string | null; pending: boolean; onSave: () => void; error: string | null;
}) {
  return (
    <aside className="bt-act" aria-label="Save the result">
      <span className="bt-label">{passing?'Applies only to the points measured.':'QA decides on release. Saving sends nothing.'}</span>
      {error ? <Notice tone="signal" title="The result was not saved">{error} What you typed is still here.</Notice> : null}
      <Button variant="primary" size="l" block disabled={!ready} onClick={onSave} pending={pending} pendingLabel="Saving and assessing">
        {passing ? 'Save as passing evidence' : 'Save result'}
      </Button>
      {!ready && reason ? <p className="bt-label">{reason}</p> : null}
    </aside>
  );
}

export { day };
