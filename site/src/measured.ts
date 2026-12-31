// Every test result on the site comes from the two measurement files, so the text can never differ from the data.
import ages from '../public/data/fix-ages.json';
import fixes from '../public/data/fix-releases.json';
import ordinary from '../public/data/ordinary-releases.json';

type Answer = 'NOW' | 'WAIT' | 'ROUTINE' | 'UNSURE';
const count = (list: { answer: string }[], a: Answer) => list.filter(r => r.answer === a).length;
const all = ordinary.releases, unsure = all.filter(r => r.answer === 'UNSURE'), still = unsure.filter(r => r.changes === 0 && r.unread === 0);
/** Ordinary releases picked at random, checked without advisories. */
export const ORDINARY = {
  total: all.length, unsure: unsure.length, routine: count(all, 'ROUTINE'), wait: count(all, 'WAIT'),
  ownCodeSame: still.length, onlyRanges: still.filter(r => r.notes.length > 0 && r.notes.every(n => n === 'dependency-range')).length,
};
const answered = fixes.releases.filter(r => r.answer !== 'no answer');
/** Releases that are known to fix a published problem, one per package. `named` says how many answers name that very problem. */
export const FIXES = { picked: fixes.releases.length, total: answered.length, now: count(answered, 'NOW'), unsure: count(answered, 'UNSURE'), wait: count(answered, 'WAIT'), named: answered.filter(r => r.namesTheFix).length };
/** Signs of a quiet fix, counted only on releases that were not looked at while the signs were written. */
const unseen = <T extends { designSet?: boolean }>(list: T[]) => list.filter(r => !r.designSet), hinted = (list: { hints?: number }[]) => list.filter(r => (r.hints ?? 0) > 0).length;
const unseenFixes = unseen<{ designSet?: boolean; hints?: number }>(answered), unseenOrdinary = unseen<{ designSet?: boolean; hints?: number }>(all.filter(r => r.answer !== 'no answer'));
export const HINTS = { fixes: unseenFixes.length, found: hinted(unseenFixes), ordinary: unseenOrdinary.length, alarms: hinted(unseenOrdinary) };
const median = (list: number[]) => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const STEPS: [string, number][] = [['Under 1 week', 7], ['1 to 2 weeks', 14], ['2 weeks to 1 month', 30], ['1 to 2 months', 60], ['2 to 3 months', 90], ['Over 3 months', Infinity]];
const inStep = (list: number[], i: number) => list.filter(d => d < STEPS[i]![1] && (i === 0 || d >= STEPS[i - 1]![1])).length;
const listed = ages.rows.map(r => r.days), first = ages.rows.map(r => r.firstWarningDays);
/** How long after a fix it was listed in GitHub's database, and how long until anybody at all gave a public warning. */
export const AGES = {
  total: listed.length, packages: new Set(ages.rows.map(r => r.package)).size, listed: median(listed), first: median(first),
  withinDay: first.filter(d => d <= 1).length, twoWeeks: first.filter(d => d >= 14).length,
  bins: STEPS.map(([name], i): [string, number, number] => [name, inStep(listed, i), inStep(first, i)]),
};
export const share = (n: number, of: number) => `${Math.round((n / of) * 100)}%`;
