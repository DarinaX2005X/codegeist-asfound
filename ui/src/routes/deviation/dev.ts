// In `vite dev` outside Jira there is no Forge bridge: the deviation screens then talk to devFake.ts.
// The branch is false in a production build, so the fake never ships.
import { setInvoke } from '../../app/api';

export const ready: Promise<void> =
  import.meta.env.DEV && typeof window !== 'undefined' && window.self === window.top
    ? import('./devFake').then((m) => setInvoke(m.fakeInvoke))
    : Promise.resolve();
