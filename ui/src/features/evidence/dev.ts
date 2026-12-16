// In `vite dev` outside Jira there is no Forge bridge: the impact screens then talk to dev/backend.ts, which hands
// every key it does not own to the deviation screens' dev transport. False in a production build, so neither ships.
import { setInvoke } from '../../app/api';

export const ready: Promise<void> =
  import.meta.env.VITE_FIXTURE_PREVIEW === "1" && import.meta.env.DEV && typeof window !== 'undefined' && window.self === window.top
    ? Promise.all([import('./dev/backend'), import('../../routes/deviation/devFake')]).then(([mine, theirs]) => {
      setInvoke((key, payload) => mine.devInvoke(key, payload, (k, p) => theirs.fakeInvoke(k, p)));
    })
    : Promise.resolve();
