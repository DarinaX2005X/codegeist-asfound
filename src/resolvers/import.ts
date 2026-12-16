import type { Definitions } from './index';
import { getStore } from '../store';
import { importCsv, findAssets } from '../services/import';

export const definitions: Definitions = {
  'import.csv': async ({ labId, accountId, payload }) => importCsv(await getStore(), labId, accountId, payload),
  'import.assets': async ({ payload }) => findAssets(payload.aql),
};
