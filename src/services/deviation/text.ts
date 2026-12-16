// Words that go into Jira issues, the JSM request and lock reasons. Reason sentences come from the report's one
// implementation (src/report/text.ts) so the issue, the page and the app say the same thing.
import type { ParameterFailure, RunVerdict } from '../../domain/impact';
import type { ChainResult } from '../../domain/chain';
import type { Instrument } from '../../domain/types';
import { dateTime, plainU, plusMinusU, signedU } from '../../report/format';
import { paramInfo, reasonSentence } from '../../report/text';

/** "column oven temperature +1.4 °C at 40 °C (limit ±1.0 °C)" for each failing parameter. */
export function failureHeadline(instrument: Instrument, failures: ParameterFailure[]): string {
  return failures.map((f) => {
    const p = instrument.parameters.find((x) => x.key === f.parameterKey);
    const pu = p?.setPointUnit ?? f.unit;
    const pts = f.failingPoints.map((w) => `${w.error === null ? 'failed' : signedU(w.error, f.unit)}${w.point === null ? '' : ` at ${plainU(w.point, pu)}`}`).join(', ');
    return `${f.label.toLowerCase()} ${pts} (limit ${plusMinusU(f.acceptanceLimit, f.unit)})`;
  }).join('; ');
}

/** Short form for titles: "column oven +1.4 °C". */
export function failureShort(failures: ParameterFailure[]): string {
  const f = failures[0];
  if (!f) return 'failure';
  const worst = f.failingPoints.reduce((a, w) => (w.error !== null && (a === null || Math.abs(w.error) > Math.abs(a)) ? w.error : a), null as number | null);
  return `${f.label.toLowerCase()} ${worst === null ? 'failed' : signedU(worst, f.unit)}`;
}

export function runLine(r: RunVerdict, instruments: Map<string, Instrument>, instrumentId: string, tz: string, methodName: (id: string | null) => string): string {
  const ins = instruments.get(instrumentId);
  const reasons = r.reasons.map((x) => reasonSentence(x, paramInfo(ins?.parameters.find((p) => p.key === x.parameterKey), x.unit))).join(' ');
  const samples = r.samples.length ? `, samples ${r.samples.join(', ')}` : '';
  return `${r.bookingId} on ${ins?.name ?? instrumentId}, ${dateTime(r.start, tz)} to ${dateTime(r.end, tz)}, ${methodName(r.methodId)}${samples}. ${reasons}`;
}

export function lockReason(number: string, instrument: Instrument, failures: ParameterFailure[]): string {
  return `${number}: ${failureHeadline(instrument, failures)}`;
}

export function chainLockReason(number: string, chain: ChainResult, instrumentId: string): string {
  const l = chain.levels.find((x) => x.instrumentId === instrumentId);
  return `${number}: in question through ${l?.questionedBy ?? 'a failed reference'}. ${l?.note ?? ''}`.trim();
}
