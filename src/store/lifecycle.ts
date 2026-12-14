// Schema lifecycle: install/upgrade event -> queue -> consumer with 15 minutes to run migrations; hourly retry for
// minor deploys (the upgraded event fires on major versions only). Resolvers also call ensureSchema lazily.
import { Queue } from '@forge/events';
import { runMigrations } from './sql-store';

const queue = new Queue({ key: 'schema-migrations' });

export async function enqueueMigration(): Promise<void> {
  await queue.push({ body: { reason: 'installed-or-upgraded' } });
}

export async function runMigration(): Promise<void> {
  const deadline = Date.now() + 60_000;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const applied = await runMigrations();
      console.log('[schema] applied', JSON.stringify(applied));
      return;
    } catch (e) {
      last = e; // DDL rate limit (25/min) is transient
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw last; // the async events API retries the event
}

export async function schemaRetry(): Promise<void> {
  const applied = await runMigrations();
  if (applied.length) console.log('[schema] retry applied', JSON.stringify(applied));
}
