/* The app's own bar inside the Jira page: the mark, the lab, its places. It sits on the bench,
   under Jira's chrome, and never imitates it. */
import { Logo, Mark } from '../components/Logo';
import { Tabs, Button } from '../components/controls';
import { Icon } from '../components/Icon';

export function AppBar({ value = 'board', onChange = () => {}, sample = true, empty = false }: { value?: string; onChange?: (v: string) => void; sample?: boolean; empty?: boolean }) {
  return (
    <header className="bt-appbar">
      <div className="bt-appbar__brand">
        <span className="bt-appbar__logo"><Logo height={22} /></span>
        <span className="bt-appbar__mark"><Mark size={24} /></span>
        {sample && !empty ? (
          <span className="bt-sample" title="Sample lab: kept apart from your own instruments">
            <Icon name="bench" size={16} />
            Sample lab
          </span>
        ) : null}
      </div>
      {!empty ? (
        <nav className="bt-appbar__nav" aria-label="Benchtrace">
          <Tabs
            label="Benchtrace"
            value={value}
            onChange={onChange}
            tabs={[
              { value: 'board', label: 'Instruments' },
              { value: 'calendar', label: 'Bookings' },
              { value: 'deviations', label: 'Deviations', count: 1 },
              { value: 'maintenance', label: 'Maintenance' },
              { value: 'audit', label: 'Audit pack' },
            ]}
          />
        </nav>
      ) : <span />}
      <div className="bt-appbar__end">
        <Button variant="quiet" icon="info" className="bt-appbar__ask" aria-label="Ask Lab desk in Rovo">Ask Lab desk</Button>
      </div>
    </header>
  );
}
