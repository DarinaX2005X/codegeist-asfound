// Resolvers of the 'lab' area. Keys and payloads: PLAN.md, Shared contracts, UI ↔ backend; `lab.setup` and `lab.setupStatus` are the
// "Set up Asfound on this site" button and its progress.
import type { Definitions } from './index';
import { getStore } from '../store';
import { publicSettings, requireLab, type StoredSettings } from '../services/lab/labs';
import { siteChecks } from '../services/lab/checks';
import { loadSample, resetSample } from '../services/lab/sample';
import { getSetupState, startSetup } from '../services/lab/site-setup';
import { settingsOptions } from '../services/lab/settings';

export const definitions: Definitions = {
  /** { labId? } → { lab, settings, health, sampleLoaded, setup, missing, me } */
  'lab.get': async ({ labId, accountId }) => {
    const store = await getStore();
    const lab = await requireLab(store, labId);
    const settings = publicSettings(lab.settings as StoredSettings);
    const [health, sampleLab, setup] = await Promise.all([siteChecks(settings, accountId), store.getLab('sample'), getSetupState(store)]);
    const missing = (['jiraProjectId', 'issueTypeId', 'serviceDeskId', 'requestTypeId', 'confluenceSpaceId'] as const).filter((f) => !settings[f]);
    return {
      lab: { id: lab.id, name: lab.name, timeZone: lab.timeZone, isSample: lab.isSample, rowVersion: lab.rowVersion },
      settings,
      health,
      sampleLoaded: !!sampleLab,
      setup,
      missing,
      me: { accountId },
    };
  },

  'lab.loadSample': async () => {
    const store = await getStore();
    return loadSample(store, new Date());
  },

  'lab.resetSample': async () => {
    const store = await getStore();
    return resetSample(store);
  },

  /** {} → { setup }. Starts the setup (or joins the one in progress) and returns at once. */
  'lab.setup': async ({ accountId }) => {
    const store = await getStore();
    return { setup: await startSetup(store, accountId) };
  },

  /** {} → { setup } for polling while the queue works. */
  'lab.setupStatus': async () => {
    const store = await getStore();
    return { setup: await getSetupState(store) };
  },

  /** What would be chosen for an empty lab, without saving it: used by the welcome page. */
  'lab.suggest': async ({ labId }) => {
    const store = await getStore();
    const o = await settingsOptions(store, labId, {});
    return { suggested: o.suggested, missing: o.missing };
  },
};
