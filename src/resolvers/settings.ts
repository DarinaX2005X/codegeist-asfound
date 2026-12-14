import type { Definitions } from './index';
import { getStore } from '../store';
import { saveSettings, settingsOptions } from '../services/lab/settings';

export const definitions: Definitions = {
  /** { projectId?, serviceDeskId? } → { projects, issueTypes, serviceDesks, requestTypes, spaces, suggested, missing, problems } */
  'settings.options': async ({ labId, payload }) => settingsOptions(await getStore(), labId, payload),
  /** { settings, expectedVersion, timeZone?, name? } → { settings, lab } */
  'settings.save': async ({ labId, payload }) => saveSettings(await getStore(), labId, payload),
};
