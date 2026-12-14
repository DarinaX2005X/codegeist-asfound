// The one result shape between the UI and the resolvers (PLAN: UI ↔ backend).
import { ImpactInputError } from './impact';

export type ErrorCode =
  | 'invalid_input'
  | 'not_found'
  | 'stale'             // expected version did not match; `current` carries the record
  | 'forbidden'
  | 'not_configured'    // a setting is missing; message says where to set it
  | 'locked'
  | 'overdue'
  | 'out_of_service'
  | 'overlap'
  | 'invalid_time'
  | 'trigger_not_failing'
  | 'atlassian_error'
  | 'rate_limited'
  | 'not_built'         // the operation exists in the contract but its part is not built yet
  | 'internal';

export interface AppErrorShape {
  code: ErrorCode;
  message: string;      // ready to show to the person
  retryable: boolean;
  field?: string;
  ref?: string;         // log reference
  details?: unknown;    // e.g. { conflict } for overlap, { current } for stale
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: AppErrorShape };

export class AppError extends Error {
  code: ErrorCode;
  retryable: boolean;
  field?: string;
  details?: unknown;
  constructor(code: ErrorCode, message: string, opts: { retryable?: boolean; field?: string; details?: unknown } = {}) {
    super(message);
    this.code = code;
    this.retryable = opts.retryable ?? false;
    this.field = opts.field;
    this.details = opts.details;
  }
}

export const ok = <T>(data: T): Result<T> => ({ ok: true, data });

export function toResult(e: unknown, ref: string): Result<never> {
  if (e instanceof AppError) {
    return { ok: false, error: { code: e.code, message: e.message, retryable: e.retryable, field: e.field, details: e.details, ref } };
  }
  if (e instanceof ImpactInputError) {
    const code: ErrorCode = e.code === 'trigger_not_failing' ? 'trigger_not_failing' : e.code === 'invalid_time' ? 'invalid_time' : 'invalid_input';
    return { ok: false, error: { code, message: e.message, retryable: false, ref } };
  }
  return { ok: false, error: { code: 'internal', message: `Something went wrong on our side. Reference ${ref}.`, retryable: true, ref } };
}
