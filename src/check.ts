import { compareSnapshots } from './compare.ts';
import { FirstError, MissingError, PratiqueError } from './errors.ts';
import { checkName, compareAdvisories, getAdvisories, getRecord, getSnapshot, NPM, type Fetch, type PackageRecord } from './registry.ts';
import { compareVersions, parseVersion, previousVersion } from './semver.ts';
import type { Advisory, Finding, Report } from './types.ts';
import { decide } from './verdict.ts';

const DAY = 86_400_000;
/** A dependency this new, at the time of the release, is how several 2026 attacks delivered their code. */
export const YOUNG_DAYS = 30;

export type Step = 'versions' | 'download' | 'compare' | 'dependencies';
export interface CheckOptions { from?: string; to?: string; registry?: string; fetch?: Fetch; onStep?: (step: Step) => void }

export async function checkUpdate(name: string, options: CheckOptions = {}): Promise<Report> {
  const fetcher = options.fetch ?? fetch, registry = (options.registry ?? NPM).replace(/\/+$/, '');
  if (!URL.canParse(registry)) throw new PratiqueError(`"${registry}" is not a web address. Use something like https://registry.npmjs.org`);
  const { protocol, hostname } = new URL(registry);
  if (protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname)) throw new PratiqueError('The registry address must start with https://');

  options.onStep?.('versions');
  const record = await getRecord(name, registry, fetcher);
  const pick = (v: string | undefined) => {
    if (v === undefined) return undefined;
    const tags = record['dist-tags'] ?? {}, exact = Object.hasOwn(tags, v) ? tags[v]! : v;
    if (!parseVersion(exact)) throw new PratiqueError(`"${v}" is not one exact version. Use a version such as 1.2.3, or a tag such as latest.`);
    return exact;
  };
  const to = pick(options.to) ?? record['dist-tags']?.latest;
  if (!to) throw new PratiqueError(`npm does not say which version of "${name}" is the latest.`);
  // Another registry can hold private packages, and their names are nobody else's business.
  const known = registry === NPM, asked = new Map<string, Promise<Advisory[]>>();
  const advisoriesOf = (v: string) => { let p = asked.get(v); if (!p) { asked.set(v, p = getAdvisories(name, v, fetcher)); p.catch(() => {}); } return p; };
  let from = pick(options.from);
  if (!from) {
    // Comparing with a hacked release would make the next hacked one look unchanged, so those are passed over.
    let rest = Object.keys(record.versions);
    for (let i = 0; i < 10; i++) {
      from = previousVersion(rest, to, record.time);
      if (!from || !known || !(await advisoriesOf(from).catch(() => [])).some(a => a.malware)) break;
      rest = rest.filter(v => v !== from);
    }
  }
  if (!from) {
    // Without a comparison, the public record is all there is, so it still has to be asked.
    const listed = known ? await advisoriesOf(to).catch(() => []) : [], bad = listed.find(a => a.malware);
    if (bad) throw new PratiqueError(`${name}@${to} is listed as malware (${bad.id}). Do not use it.`, 1);
    throw new FirstError(`There is no version of "${name}" before ${to} to compare with.`, record.time?.created, listed.length);
  }
  if (from === to) throw new PratiqueError('Both versions are the same.');

  const lookup = !known ? Promise.resolve(undefined) : Promise.all([advisoriesOf(from), advisoriesOf(to)]).then(([a, b]) => compareAdvisories(a, b), () => undefined);
  if (!Object.hasOwn(record.versions, to)) {
    // npm deletes malware, so the public record may be all that is left.
    const bad = (await lookup)?.introduced.find(a => a.malware);
    throw new PratiqueError(bad ? `${name}@${to} is gone from npm and is listed as malware (${bad.id}). Do not use it.` : `npm does not have ${name}@${to}. It may never have existed, or it was removed.`, bad ? 1 : 2);
  }
  options.onStep?.('download');
  const [before, after, advisories] = await Promise.all([getSnapshot(record, from, registry, fetcher), getSnapshot(record, to, registry, fetcher), lookup]);
  options.onStep?.('compare');
  const comparison = compareSnapshots(before, after);
  const notChecked: string[] = [];
  if (!advisories) notChecked.push(known ? 'Published security problems: osv.dev could not be reached.' : 'Published security problems: names from another registry are not sent to osv.dev.');
  options.onStep?.('dependencies');
  await judgeNewDependencies(comparison.findings, record, to, registry, fetcher, notChecked);
  comparison.findings.sort((a, b) => Number(b.level === 'stop') - Number(a.level === 'stop'));
  const at = (v: string) => record.time?.[v], released = { ...(at(from) ? { from: at(from)! } : {}), ...(at(to) ? { to: at(to)! } : {}), ...(at('created') ? { first: at('created')! } : {}) };
  const answer = decide(comparison, advisories), [a, b] = [parseVersion(from), parseVersion(to)];
  if (a && b && compareVersions(b, a) < 0) answer.reasons.push(`Note that ${to} is older than ${from}.`);
  return { name, from, to, ...answer, ...comparison, ...(advisories ? { advisories } : {}), released, notChecked };
}

async function judgeNewDependencies(findings: Finding[], record: PackageRecord, to: string, registry: string, fetcher: Fetch, notChecked: string[]): Promise<void> {
  const released = Date.parse(record.time?.[to] ?? '');
  const fresh = findings.filter(f => f.rule === 'new-dependency' && f.installs);
  if (fresh.length > 100) notChecked.push(`Age of ${fresh.length - 100} more new dependencies.`);
  const queue = fresh.slice(0, 100);
  const judge = async (f: Finding) => {
    const dep = f.installs!;
    try {
      const created = Date.parse((await getRecord(dep, registry, fetcher)).time?.created ?? '');
      if (Number.isNaN(created) || Number.isNaN(released)) { notChecked.push(`Age of the new dependency "${dep}".`); return; }
      const days = Math.max(0, Math.floor((released - created) / DAY));
      if (days < YOUNG_DAYS) { f.level = 'stop'; f.message += `, which was only ${days} ${days === 1 ? 'day' : 'days'} old at the time`; }
    } catch (e) {
      // A busy or unreachable registry says nothing about the package. A name that npm does not have does.
      let named = true; try { checkName(dep); } catch { named = false; }
      if (named && !(e instanceof MissingError)) { notChecked.push(`Age of the new dependency "${dep}".`); return; }
      f.level = 'stop'; f.message += ', which could not be found on npm';
    }
  };
  await Promise.all(Array.from({ length: 8 }, async () => { for (let f = queue.shift(); f; f = queue.shift()) await judge(f); }));
}
