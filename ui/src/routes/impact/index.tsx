// Impact. Owner: 02.2. Scaffold placeholder: replaced by the owner's screen.
import { Notice } from '../../kit/components/display';
import type { ScreenProps } from '../../app/App';

export default function Screen(_props: ScreenProps) {
  return (
    <section className="bt-empty">
      <h1 className="bt-title">Impact</h1>
      <Notice title="Not built yet">The impact view comes in a later part.</Notice>
    </section>
  );
}
