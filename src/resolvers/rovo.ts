import type { Definitions } from './index';
import { getStore } from '../store';
import { requireLab } from '../services/lab/labs';
import { dueList } from '../triggers/due-sweep';

export const definitions: Definitions = {
  'rovo.due': async ({ labId, payload }) => {
    const store = await getStore();
    const lab = await requireLab(store, labId);
    const instruments = (await store.listInstruments(labId)).filter(i => !payload.instrument || i.id === payload.instrument);
    return { due: await dueList(store, lab, instruments, new Date(), lab.settings.reminderLeadDays) };
  },
};
