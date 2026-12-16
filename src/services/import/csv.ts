import { AppError } from '../../domain/result';
import { resolveLocal } from '../lab/tz';

export interface Issue { file: string; line: number; column: string; message: string }
export interface Row { file: string; line: number; fields: Record<string, string> }
export function readCsv(file: string, raw: unknown, required: string[], errors: Issue[]): Row[] {
  if (typeof raw !== 'string' || !raw.trim()) {
    errors.push({ file, line: 1, column: 'file', message: 'Add the CSV header and at least one row.' });
    return [];
  }
  if (Buffer.byteLength(raw) > 256 * 1024) throw new AppError('invalid_input', 'Split files larger than 256 KB before importing.');
  const src = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') + '\n';
  const rows: Row[] = [];
  let header: string[] = [], fields: string[] = [], text = '', quoted = false, closed = false, line = 1, start = 1;
  function error(column: string, message: string) { errors.push({ file, line: start, column, message }); }
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { text += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else { text += ch; if (ch === '\n') line++; }
    } else if (ch === ',' || ch === '\n') {
      fields.push(text.trim());
      if (fields.length > 64) throw new AppError('invalid_input', 'A file can have up to 64 columns.');
      text = ''; closed = false;
      if (ch !== '\n') continue;
      if (fields.length > 1 || fields[0]) {
        if (!header.length) {
          header = fields;
          if (new Set(header).size !== header.length || header.includes('')) error('header', 'Each column needs a distinct name.');
          for (const name of required) if (!header.includes(name)) error(name, 'Add this column to the header.');
          if (errors.some(e => e.file === file)) return [];
        } else if (header.length !== fields.length) error('row', 'Expected ' + header.length + ' columns. Found ' + fields.length + '.');
        else {
          if (rows.length >= 1000) throw new AppError('invalid_input', 'Split the file into batches of 1,000 rows or less.');
          rows.push({ file, line: start, fields: Object.fromEntries(header.map((key, j) => [key, fields[j]])) });
        }
      }
      fields = []; start = ++line;
    } else if (ch === '"' && !text && !closed) quoted = true;
    else if (closed && /\s/.test(ch)) continue;
    else if (closed || ch === '"') { error(header[fields.length] || 'row', 'Check the quotes around this field.'); return []; }
    else text += ch;
  }
  if (quoted) error(header[fields.length] || 'row', 'Close the quoted field.');
  if (!rows.length && !errors.length) error('file', 'Add at least one data row.');
  return rows;
}

export const decimal = (s: string) => /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s) ? Number(s) : NaN;
export function day(s: string) {
  return /^[1-9]\d{3}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
}
export function instant(s: string, zone: string): string | null {
  if (!day(s.slice(0,10)) || !/^[^T ]+[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(s)) return null;
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const t = Date.parse(s.replace(' ', 'T'));
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  const t = resolveLocal(s, zone);
  return t.kind === 'ok' ? new Date(t.ms + Math.round(Number('0.' + (s.split('.')[1] || '0')) * 1000)).toISOString() : null;
}

