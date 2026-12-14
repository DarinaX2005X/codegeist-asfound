export type { Store, BookingRefusal, CreateBookingResult, InstrumentStatusPatch, ArtifactPatch } from './store';
export { MemoryStore } from './memory-store';
import type { Store } from './store';

let current: Store | null = null;

/** The store used by resolvers, actions and triggers. Forge entry points get SqlStore; tests and the judge path set MemoryStore. */
export async function getStore(): Promise<Store> {
  if (!current) {
    const { SqlStore } = await import('./sql-store');
    current = new SqlStore();
  }
  await current.ensureSchema();
  return current;
}

export function setStore(store: Store) {
  current = store;
}
