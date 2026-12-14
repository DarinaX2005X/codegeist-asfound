import type { Definitions } from './index';
import { getStore } from '../store';
import { boardList, instrumentDetail } from '../services/board/board';

export const definitions: Definitions = {
  /** {} → { instruments: (Instrument & { health, lastGoodEvidence, openDeviation, recentEvidence, ... })[], counts, today, timeZone } */
  'board.list': async ({ labId }) => boardList(await getStore(), labId, new Date()),
  /** { id } → { instrument, evidence, bookings, people, projects, methods, deviations, timeZone, today } */
  'instrument.get': async ({ labId, payload }) => instrumentDetail(await getStore(), labId, payload.id, new Date()),
};
