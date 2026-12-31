import type { AdvisoryResult, Comparison, Verdict } from './types.ts';

/** The only notes that may stand next to NOW. Anything else has not been read or judged by anybody, so a listed fix is not enough. */
const CALM = new Set(['dependency-range', 'dropped-dependency', 'install-removed', 'moved-code', 'env', 'runs-install', 'own-text']);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Turns the evidence into one answer. ROUTINE is only given when nothing that runs has changed: a quiet
 * security fix looks like ordinary code, and this version has no way to recognise one.
 */
export function decide(c: Comparison, advisories: AdvisoryResult | undefined): { verdict: Verdict; reasons: string[] } {
  const stops = c.findings.filter(f => f.level === 'stop');
  const malware = advisories ? [...advisories.introduced, ...advisories.remaining].filter(a => a.malware) : [];
  const fixes = advisories?.fixed.filter(a => !a.malware) ?? [];
  const fixText = `It fixes ${plural(fixes.length, 'published security problem')}`;

  if (malware.length) return { verdict: 'WAIT', reasons: ['This version is listed as malware. Do not install it.'] };
  const added = advisories?.introduced ?? [];
  if (added.length) return { verdict: 'WAIT', reasons: [`It adds ${plural(added.length, 'published security problem')} that the other version does not have.`, ...(fixes.length ? [`${fixText.replace('It fixes', 'It also fixes')}.`] : [])] };
  // Against an empty placeholder everything is new, which says little about what this release changed.
  const gains = c.firstCode ? `The older version has no code, so this lists everything the package can do. ${plural(stops.length, 'warning sign')} should be checked by a person first.` : `It gains ${plural(stops.length, 'ability', 'abilities')} that a person should check first.`;
  if (stops.length) return { verdict: 'WAIT', reasons: [gains, ...(fixes.length ? [`${fixText}, so check it soon.`] : [])] };
  if (c.unread.length) return { verdict: 'UNSURE', reasons: [`${plural(c.unread.length, 'changed code file')} could not be read.`, ...(fixes.length ? [`${fixText}.`] : [])] };
  if (advisories?.wasMalware?.length) return { verdict: 'UNSURE', reasons: ['The older version is listed as malware, so looking like it proves nothing. Compare with an earlier version instead.', ...(fixes.length ? [`${fixText}.`] : [])] };
  const open = c.findings.filter(f => !CALM.has(f.rule));
  if (fixes.length && open.length) return { verdict: 'UNSURE', reasons: [`${fixText}, but it also brings ${plural(open.length, 'thing')} this tool cannot judge. Read ${open.length === 1 ? 'it' : 'them'} below, then update soon.`] };
  if (fixes.length) return { verdict: 'NOW', reasons: [`${fixText}, and no warning signs were found.`] };
  if (!c.changes.length && !c.findings.length) return { verdict: 'ROUTINE', reasons: ['No code that runs has changed.', ...(advisories ? [] : ['Published security problems could not be looked up.'])] };
  // Only ever a reason to look sooner. A release can fake every hint, so they never lead to NOW.
  const places = new Set(c.hints.map(h => `${h.name}\0${h.file}`)).size;
  const quiet = places ? [`${plural(places, 'place')} in it ${places === 1 ? 'looks' : 'look'} like a security fix${advisories ? ' that is not listed yet' : ''}. Read ${places === 1 ? 'it' : 'them'} soon.`] : [];
  const ranges = c.findings.filter(f => f.rule === 'dependency-range').length;
  if (!c.changes.length && ranges === c.findings.length) return { verdict: 'UNSURE', reasons: [`Its own code did not change. It asks for ${ranges === 1 ? 'another version of one dependency' : `other versions of ${ranges} dependencies`}, so anything new comes from there.`, ...quiet] };
  if (!c.changes.length) return { verdict: 'UNSURE', reasons: ['No warning signs were found and its own code reads the same, but there is something here it cannot judge. It is listed below.', ...quiet] };
  return { verdict: 'UNSURE', reasons: ['No warning signs were found, but the code did change.', ...(places ? quiet : ['Nothing in it has the usual shape of a security fix, but that does not rule one out.'])] };
}
