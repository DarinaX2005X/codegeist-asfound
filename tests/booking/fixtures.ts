import { MemoryStore } from '../../src/store';
import type { Booking, Instrument, Lab, Person } from '../../src/domain/types';
import { recordingClient } from '../../src/adapters/atlassian/client';

export const lab: Lab = { id: 'sample', name: 'Northgate', timeZone: 'America/New_York', isSample: true, settings: { reminderLeadDays: 14 }, rowVersion: 1 };

export const people: Person[] = [
  { id: 'priya', labId: 'sample', name: 'Priya Raman', role: 'analyst', accountId: null, isSample: true },
  { id: 'daniel', labId: 'sample', name: 'Daniel Okoye', role: 'analyst', accountId: null, isSample: true },
];

export const instrument = (id: string, over: Partial<Instrument> = {}): Instrument => ({
  id, labId: 'sample', name: id, model: 'Agilent 1260', serial: 'X1', location: 'QC lab', kind: 'hplc', status: 'in_service', lockReason: null,
  lockedByDeviationId: null, calibrationIntervalDays: 180, calibrationDue: '2027-06-01', maintenanceDue: null, assetsObjectKey: null,
  parameters: [{ key: 'column_oven_temp', label: 'Column oven temperature', unit: '°C', points: [25, 40, 60], acceptanceLimit: 1 }], checks: [], rowVersion: 1, ...over,
});

export const booking = (id: string, start: string, end: string, over: Partial<Booking> = {}): Booking => ({
  id, labId: 'sample', instrumentId: 'HPLC-1', ownerId: 'priya', projectKey: 'STAB', methodId: null, samples: [], setPoints: {},
  start, end, status: 'booked', source: 'calendar', notes: '', displacedByDeviationId: null, createdByAccountId: null, rowVersion: 1, ...over,
});

/** Two weeks before Christmas 2026, 09:00 in New York. */
export const NOW = new Date('2026-12-14T14:00:00Z');

export async function seeded() {
  const store = new MemoryStore();
  await store.upsertLab(lab);
  await store.insertPeople(people);
  await store.insertInstruments([
    instrument('HPLC-1'),
    instrument('HPLC-2'),
    instrument('HPLC-3', { status: 'locked', lockReason: 'Column oven +1.4 °C at 40 °C', lockedByDeviationId: 'dev-1' }),
    instrument('BAL-2', { kind: 'balance', calibrationDue: '2026-12-02' }),
    instrument('CENT-1', { kind: 'centrifuge', status: 'out_of_service', lockReason: 'Rotor sent for repair' }),
  ]);
  return store;
}

export const noAtlassian = recordingClient().client;
export const ctx = { accountId: 'acc-1', now: NOW, client: noAtlassian };
