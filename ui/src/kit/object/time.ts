// Dates are already in the lab's time zone; format them without shifting.
const TZ = 'UTC';
const asUtc = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso.length <= 16 ? `${iso}:00Z` : iso.endsWith('Z') ? iso : `${iso}Z`);
export const t = (iso: string) => asUtc(iso).getTime();

const dayF = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: TZ });
const dayYF = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ });
const timeF = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ });
const wdF = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });

export const day = (iso: string) => dayF.format(asUtc(iso));
export const dayYear = (iso: string) => dayYF.format(asUtc(iso));
export const clock = (iso: string) => timeF.format(asUtc(iso));
export const dayTime = (iso: string) => `${day(iso)}, ${clock(iso)}`;
export const weekday = (iso: string) => wdF.format(asUtc(iso));
export const days = (a: string, b: string) => Math.round((t(b) - t(a)) / 86400000);
export const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 16);
