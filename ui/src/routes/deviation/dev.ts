// In `vite dev` outside Jira there is no Forge bridge: the deviation screens then talk to devFake.ts, and keys it does
// not know go on to the impact screens' dev backend (which hands its own unknown keys back to devFake), so the two
// dev transports work together whichever screen loads first. False in a production build, so neither ships.
import { setInvoke } from '../../app/api';

export const ready: Promise<void> =
  import.meta.env.VITE_FIXTURE_PREVIEW === "1" && import.meta.env.DEV && typeof window !== 'undefined' && window.self === window.top
    ? Promise.all([import('./devFake'), import('../../features/evidence/dev/backend')]).then(([mine, theirs]) => {
      setInvoke(async (key, payload) => {
        const r = (await mine.fakeInvoke(key, payload)) as { ok: boolean; error?: { code?: string } };
        if (r.ok || r.error?.code !== 'not_built') return r;
        return theirs.devInvoke(key, payload, (k: string, p: unknown) => mine.fakeInvoke(k, p));
      });
    })
    : Promise.resolve();
