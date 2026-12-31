import type { Hint } from './types.ts';

// Shared by the command line and the site, so nothing here may need Node.js.
/** "3 hours ago". Most hacked releases are found and removed within days, so a very young one deserves a second thought. */
export function age(iso: string | undefined, now = Date.now()): string | undefined {
  const at = Date.parse(iso ?? ''); if (Number.isNaN(at)) return undefined;
  const hours = Math.max(0, Math.floor((now - at) / 3_600_000)), days = Math.floor(hours / 24);
  const [n, unit] = hours < 1 ? [0, ''] : days < 2 ? [hours, 'hour'] : days < 60 ? [days, 'day'] : days < 730 ? [Math.floor(days / 30.4), 'month'] : [Math.floor(days / 365.25), 'year'];
  return n ? `${n} ${unit}${n === 1 ? '' : 's'} ago` : 'less than an hour ago';
}
/** The same place often shows several signs. One line for each place is enough. */
export function placesOf(hints: Hint[]): Hint[] { const seen = new Map<string, Hint>(); for (const h of hints) { const k = `${h.name}\0${h.file}`; if (!seen.has(k)) seen.set(k, h); } return [...seen.values()]; }
