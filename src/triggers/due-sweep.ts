// Daily due sweep (PLAN: Scheduled trigger). Owner: 04.2. Scaffold stub: does nothing until built.
// Runs without a user (asApp), may run twice: idempotent through Store.insertReminderIfAbsent.
export async function dueSweep(): Promise<void> {
  console.log('[due-sweep] not built yet');
}
