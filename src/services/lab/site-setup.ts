// Site setup consumer (PLAN: Zero-setup on the judge's site): creates the Lab Quality project, the Lab Equipment Service desk
// and the Lab Quality space asApp. Owner: 03.1. Scaffold stub until built.
export async function runSiteSetup(event: { body?: unknown }): Promise<void> {
  console.log('[site-setup] not built yet', JSON.stringify(event?.body ?? null));
}
