// Import. Owner: 03.5. Scaffold placeholder: replaced by the owner's screen.
import { Notice } from '../../kit/components/display';
import type { ScreenProps } from '../../app/App';

export default function Screen(_props: ScreenProps) {
  return (
    <section className="bt-empty">
      <h1 className="bt-title">Import</h1>
      <Notice title="Not built yet">Import of instruments, runs and evidence from CSV comes in a later part.</Notice>
    </section>
  );
}
