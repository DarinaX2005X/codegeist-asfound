// One icon family: 20 px grid, 1.75 stroke, square ends with mitred joins (instrument
// drawings, not rounded app glyphs). Colour comes from currentColor.
import type { SVGProps } from 'react';

const paths: Record<string, JSX.Element> = {
  lock: (<><rect x="4" y="9" width="12" height="8.5" /><path d="M6.75 9V6.5a3.25 3.25 0 0 1 6.5 0V9" /><path d="M10 12.25v2.5" /></>),
  unlock: (<><rect x="4" y="9" width="12" height="8.5" /><path d="M6.75 9V6.5a3.25 3.25 0 0 1 6.4-.8" /></>),
  calendar: (<><rect x="3" y="4.5" width="14" height="12.5" /><path d="M3 8.5h14M7 2.5v4M13 2.5v4" /></>),
  person: (<><circle cx="10" cy="6.75" r="3.25" /><path d="M3.75 17.5c.6-3.3 3.1-5.25 6.25-5.25s5.65 1.95 6.25 5.25" /></>),
  method: (<><path d="M7.5 2.75h5M8.5 2.75v5L4 15.75a1 1 0 0 0 .87 1.5h10.26a1 1 0 0 0 .87-1.5L11.5 7.75v-5" /><path d="M6 12.5h8" /></>),
  samples: (<><path d="M5 2.75h4M6 2.75v11.5a1 1 0 0 0 2 0V2.75" /><path d="M11 2.75h4M12 2.75v11.5a1 1 0 0 0 2 0V2.75" /><path d="M6 9h2M12 7h2" /></>),
  project: (<><path d="M2.75 5h5l1.5 2h8v9.25H2.75z" /></>),
  clock: (<><circle cx="10" cy="10" r="7.25" /><path d="M10 5.75V10l2.75 2" /></>),
  check: (<><path d="M4 10.5l3.75 3.75L16 6" /></>),
  close: (<><path d="M5 5l10 10M15 5L5 15" /></>),
  chevron: (<><path d="M5.5 8l4.5 4.5L14.5 8" /></>),
  issue: (<><rect x="3.5" y="3.5" width="13" height="13" /><path d="M6.5 10l2.5 2.5 4.5-5" /></>),
  wrench: (<><path d="M12.6 3.2a4 4 0 0 0-4.9 5.2L3 13.1 6.9 17l4.7-4.7a4 4 0 0 0 5.2-4.9l-2.4 2.4-2.6-.6-.6-2.6z" /></>),
  page: (<><path d="M5 2.75h6.5L15 6.25v11H5z" /><path d="M11.25 2.75v3.75H15M7.5 10.5h5M7.5 13.5h5" /></>),
  upload: (<><path d="M10 13V3.5M6 7.25l4-3.75 4 3.75M3.5 13.5v3.25h13V13.5" /></>),
  plus: (<><path d="M10 4v12M4 10h12" /></>),
  info: (<><circle cx="10" cy="10" r="7.25" /><path d="M10 9v5M10 6v.5" /></>),
  undo: (<><path d="M7.5 5L4 8.5 7.5 12" /><path d="M4 8.5h7.5a4.5 4.5 0 0 1 0 9H9" /></>),
  search: (<><circle cx="8.75" cy="8.75" r="5.25" /><path d="M12.75 12.75L17 17" /></>),
  external: (<><path d="M11 3.5h5.5V9M16.5 3.5L9 11" /><path d="M14 12v4.5H3.5V6H8" /></>),
  more: (<><path d="M5 10h.01M10 10h.01M15 10h.01" strokeWidth="2.5" /></>),
  bench: (<><path d="M2.5 11.5h15M4.5 11.5v6M15.5 11.5v6" /><rect x="6" y="4" width="5" height="7.5" /><path d="M12.5 7.5h3v4" /></>),
};

export type IconName = keyof typeof paths;

export function Icon({ name, size = 20, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {paths[name]}
    </svg>
  );
}
