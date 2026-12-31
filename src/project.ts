import { checkUpdate, YOUNG_DAYS, type CheckOptions } from './check.ts';
import { FirstError, PratiqueError } from './errors.ts';
import { compareLocks, readLock, type LockChange, type LockKind } from './lock.ts';
import { NPM } from './registry.ts';
import type { Finding, Report, Verdict } from './types.ts';

const DAY = 86_400_000;
/** One package of the project. `changes` is only a number here: the code of hundreds of packages would not fit in memory. */
export interface ProjectRow extends LockChange {
  /** Missing when the check could not run. */
  verdict?: Verdict; reasons: string[];
  /** The project did not have this package before. It was compared with its own release before this one. */
  isNew?: true; comparedWith?: string;
  report?: Omit<Report, 'changes'> & { changes: number };
}
export interface ProjectReport { verdict: Verdict; reasons: string[]; kind: LockKind; rows: ProjectRow[]; findings: Finding[]; removed: string[]; notChecked: string[] }
export interface ProjectOptions extends Pick<CheckOptions, 'registry' | 'fetch'> { /** Checks that run side by side. */ parallel?: number; now?: number; onRow?: (row: ProjectRow, done: number, all: number) => void }

/** Checks every package that an update of a lockfile brings in, also the ones that other packages pull in. */
export async function checkLocks(before: string, after: string, options: ProjectOptions = {}): Promise<ProjectReport> {
  const old = readLock(before), now = readLock(after);
  if (old.kind !== now.kind) throw new PratiqueError(`The two lockfiles are from different tools (${old.kind} and ${now.kind}).`);
  const { changes, removed, findings, elsewhere } = compareLocks(old, now, (options.registry ?? NPM).replace(/\/+$/, ''));
  const rows: ProjectRow[] = new Array<ProjectRow>(changes.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.max(1, options.parallel ?? 4) }, async () => {
    while (next < changes.length) { const i = next++; rows[i] = await checkRow(changes[i]!, options); options.onRow?.(rows[i]!, ++done, changes.length); }
  }));
  const rank: Record<Verdict, number> = { WAIT: 0, NOW: 1, UNSURE: 2, ROUTINE: 3 };
  rows.sort((a, b) => (a.verdict ? rank[a.verdict] : -1) - (b.verdict ? rank[b.verdict] : -1));
  const notChecked = elsewhere.map(p => `${p.name}, because it does not come from the registry.`);
  return { ...decideProject(rows, findings, notChecked.length), kind: now.kind, rows, findings, removed, notChecked };
}

async function checkRow(change: LockChange, options: ProjectOptions): Promise<ProjectRow> {
  const { name, from, to } = change, isNew = from === undefined, row: ProjectRow = { ...change, reasons: [], ...(isNew ? { isNew } : {}) };
  const age = (first: string | undefined) => { const at = Date.parse(first ?? ''); return Number.isNaN(at) ? undefined : Math.max(0, Math.floor(((options.now ?? Date.now()) - at) / DAY)); };
  const young = (days: number | undefined) => { if (days !== undefined && days < YOUNG_DAYS) { row.verdict = 'WAIT'; row.reasons.unshift(`It is new in this project, and npm has only known it for ${days} ${days === 1 ? 'day' : 'days'}.`); } };
  const brings = (open: number) => { if (open && row.verdict !== 'WAIT') { row.verdict = 'WAIT'; row.reasons = [`It is new in this project and has ${open} published security ${open === 1 ? 'problem' : 'problems'}.`]; } };
  try {
    const { changes, ...rest } = await checkUpdate(name, { to, ...(from ? { from } : {}), ...(options.registry ? { registry: options.registry } : {}), ...(options.fetch ? { fetch: options.fetch } : {}) });
    Object.assign(row, { verdict: rest.verdict, reasons: [...rest.reasons], report: { ...rest, changes: changes.length } });
    if (!isNew) return row;
    row.comparedWith = rest.from;
    // For a project that never had the package, a problem it "still" has is a new one, and a fix is nothing to hurry for.
    const open = rest.advisories?.remaining.length ?? 0;
    if (row.verdict === 'NOW') { row.verdict = 'UNSURE'; row.reasons = ['It is new in this project. No warning signs were found.']; }
    brings(open);
    young(age(rest.released?.first));
  } catch (e) {
    if (!(e instanceof PratiqueError)) throw e;
    row.reasons = [e.message];
    if (e.exitCode === 1) row.verdict = 'WAIT';
    else if (isNew && e instanceof FirstError) { row.verdict = 'UNSURE'; row.reasons = ['It is new in this project, and there is no earlier version to compare it with.']; brings(e.open); young(age(e.first)); }
  }
  return row;
}

function decideProject(rows: ProjectRow[], findings: Finding[], skipped: number): { verdict: Verdict; reasons: string[] } {
  const count = (v: Verdict | undefined) => rows.filter(r => r.verdict === v).length, many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
  // Also those that need reading first: the hole they close is open until then.
  const fixing = rows.filter(r => !r.isNew && r.report?.advisories?.fixed.length).length;
  const wait = count('WAIT'), now = count('NOW'), failed = count(undefined), edits = findings.filter(f => f.level === 'stop').length, reasons: string[] = [];
  if (edits) reasons.push(`The lockfile itself has ${many(edits, 'warning sign')}.`);
  if (wait) reasons.push(`${many(wait, 'package')} should be checked by a person first.`);
  if (fixing) reasons.push(`${many(fixing, 'package')} ${fixing === 1 ? 'fixes' : 'fix'} a published security problem.`);
  if (failed) reasons.push(`${many(failed, 'package')} could not be checked.`);
  if (skipped) reasons.push(`${many(skipped, 'package')} from another place ${skipped === 1 ? 'was' : 'were'} not checked.`);
  if (!rows.length && !findings.length && !skipped) return { verdict: 'ROUTINE', reasons: ['No package version changed.'] };
  if (wait || edits) return { verdict: 'WAIT', reasons };
  if (failed || skipped || findings.length || count('UNSURE')) return { verdict: 'UNSURE', reasons: reasons.length ? reasons : ['No warning signs were found, but code did change.'] };
  return now ? { verdict: 'NOW', reasons } : { verdict: 'ROUTINE', reasons: ['No code that runs has changed.'] };
}
