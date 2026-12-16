// Background artifact work for a deviation (asApp), used when the person is not on the page (Rovo open-deviation):
// queue `deviation-work`, body { labId, deviationId }. Same advance as the UI, one artifact per step, within the
// consumer's time budget; whatever is left stays pending for the next advance from the app.
import { getStore } from '../../store';
import { advance } from './advance';

const BUDGET_MS = 240_000;

export async function runDeviationWork(event: { body?: unknown }): Promise<void> {
  const body = (event?.body ?? {}) as { labId?: string; deviationId?: string };
  if (!body.deviationId || (body.labId !== 'main' && body.labId !== 'sample')) {
    console.error('[deviation-work] bad event', JSON.stringify(body));
    return;
  }
  const store = await getStore();
  const started = Date.now();
  for (let i = 0; i < 50 && Date.now() - started < BUDGET_MS; i++) {
    const r = await advance(store, body.labId, body.deviationId, { as: 'app', accountId: null }, new Date().toISOString());
    if (r.done) {
      console.log('[deviation-work] done', body.deviationId, r.artifacts.map((a) => `${a.kind}:${a.status}`).join(','));
      return;
    }
  }
  console.log('[deviation-work] budget used, the rest stays pending', body.deviationId);
}
