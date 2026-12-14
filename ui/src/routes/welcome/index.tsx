// Welcome. Owner: 03.4. Scaffold placeholder: replaced by the owner's screen.
import { Notice } from '../../kit/components/display';
import type { ScreenProps } from '../../app/App';

export default function Screen(_props: ScreenProps) {
  return (
    <section className="bt-empty">
      <h1 className="bt-title">Welcome</h1>
      <Notice title="Not built yet">The first page for an empty site comes with the sample lab.</Notice>
    </section>
  );
}
