// The mark: a tolerance bracket (the I-beam of an error bar) and a measurement that has
// left it. It is also the "out of tolerance" sign of the state grammar.
// Full colour: bracket in ink, dot in signal. One colour: everything currentColor.
// The name is "as found", the reading before adjustment: the dot outside the bracket is that reading.
import wordmarkSvg from '../brand/asfound-logo-mono.svg?raw';

export function Mark({ size = 24, mono = false, title = 'Asfound' }: { size?: number; mono?: boolean; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={title} style={{ flex: 'none' }}>
      <g fill="currentColor">
        <rect x="3" y="9" width="12" height="3" rx="0.5" />
        <rect x="7.5" y="9" width="3" height="12" />
        <rect x="3" y="18" width="12" height="3" rx="0.5" />
      </g>
      <circle cx="19.2" cy="4.6" r="2.9" fill={mono ? 'currentColor' : 'var(--bt-signal)'} />
    </svg>
  );
}

const inner = wordmarkSvg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const viewBox = /viewBox="([^"]+)"/.exec(wordmarkSvg)?.[1] ?? '0 0 100 10';

/* Horizontal lockup, outlined Archivo 600 at wdth 112. The dot group is the second <g>. */
export function Logo({ height = 24, mono = false }: { height?: number; mono?: boolean }) {
  const [, , w, h] = viewBox.split(' ').map(Number);
  const html = mono ? inner : inner.replace(/<g fill="currentColor"><circle/, '<g fill="var(--bt-signal)"><circle');
  return (
    <svg
      height={height}
      width={(height * w) / h}
      viewBox={viewBox}
      role="img"
      aria-label="Asfound"
      style={{ flex: 'none', display: 'block', maxWidth: '100%', height: 'auto' }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
