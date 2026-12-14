// Rovo actions = MCP tools (PLAN: Rovo actions). Owner: 04.1. Initial stubs from the scaffold: each answers honestly
// that it is not built yet; replace each with a call into the same services the UI resolvers use.
// Identity: context.principal.accountId, never the inputs.
type ActionPayload = Record<string, unknown>;
type ActionContext = { principal?: { accountId?: string } } & Record<string, unknown>;
type ActionResult = { ok: boolean; message: string; data?: unknown; link?: string };

const notBuilt = (name: string) => async (_payload: ActionPayload, _context: ActionContext): Promise<ActionResult> =>
  ({ ok: false, message: `${name} is not available yet in this version of Benchtrace.` });

export const instrumentStatus = notBuilt('Instrument status');
export const whatsDue = notBuilt('What is due');
export const bookInstrument = notBuilt('Booking from chat');
export const reportResult = notBuilt('Reporting a result from chat');
export const showImpact = notBuilt('Showing impact');
export const openDeviation = notBuilt('Opening a deviation from chat');
export const recordDisposition = notBuilt('Recording a disposition from chat');
