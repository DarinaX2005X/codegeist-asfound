// Typed call into the resolvers. Every resolver answers with the Result shape from src/domain/result.ts;
// network or bridge failures become the same shape, so screens handle one kind of failure.
import type { AppErrorShape, Result } from '@domain/result';

type Invoke = (key: string, payload?: unknown) => Promise<unknown>;

let invokeImpl: Invoke | null = null;

async function bridgeInvoke(): Promise<Invoke> {
  if (invokeImpl) return invokeImpl;
  const bridge = await import('@forge/bridge');
  invokeImpl = (key, payload) => bridge.invoke(key, payload as Record<string, unknown>);
  return invokeImpl;
}

/** Tests and the standalone dev page can replace the transport. */
export function setInvoke(fn: Invoke) {
  invokeImpl = fn;
}

export async function call<T>(key: string, payload: Record<string, unknown> = {}): Promise<Result<T>> {
  try {
    const invoke = await bridgeInvoke();
    const res = (await invoke(key, payload)) as Result<T> | undefined;
    if (res && typeof res === 'object' && 'ok' in res) return res;
    return { ok: false, error: { code: 'internal', message: 'Benchtrace answered in an unexpected way. Try again.', retryable: true } };
  } catch (e) {
    const message = e instanceof Error && /network|fetch|timeout/i.test(e.message)
      ? 'Benchtrace could not be reached. Check the connection and try again.'
      : 'Benchtrace could not finish this request. Try again.';
    return { ok: false, error: { code: 'internal', message, retryable: true } };
  }
}

export type { AppErrorShape, Result };
