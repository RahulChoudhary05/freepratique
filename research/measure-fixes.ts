// Checks releases that are known to fix a published security problem, each against the release before it.
// Use: node research/measure-fixes.ts. The list was drawn once at random (one release per package) from fix-ages.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { checkUpdate } from '../src/index.ts';

const list = JSON.parse(readFileSync(new URL('fixes.json', import.meta.url), 'utf8')) as { name: string; to: string; advisory: string }[];
/** Seen while the signs of a quiet fix were written, so they say nothing about how good those signs are. */
const design = new Set((JSON.parse(readFileSync(new URL('design-set.json', import.meta.url), 'utf8')) as { fixes: string[] }).fixes);
const out: Record<string, unknown>[] = [], count: Record<string, number> = {};
await Promise.all([0, 1].map(async () => {
  for (let r = list.shift(); r; r = list.shift()) {
    let row: Record<string, unknown>;
    try {
      const x = await checkUpdate(r.name, { to: r.to });
      row = { ...r, ...(design.has(`${r.name}-${r.to}`) ? { designSet: true } : {}), from: x.from, answer: x.verdict, namesTheFix: x.advisories?.fixed.some(a => a.id === r.advisory) ?? false, fixed: x.advisories?.fixed.length ?? null, unread: x.unread.length, hints: x.hints.length, warnings: x.findings.filter(f => f.level === 'stop').map(f => f.message), notes: [...new Set(x.findings.filter(f => f.level === 'note').map(f => f.rule))] };
    } catch (e) { row = { ...r, answer: 'no answer', why: (e as Error).message }; }
    out.push(row); count[row.answer as string] = (count[row.answer as string] ?? 0) + 1;
    writeFileSync(new URL('../site/public/data/fix-releases.json', import.meta.url), JSON.stringify({ measured: new Date().toISOString().slice(0, 10), about: 'Releases known to fix a published security problem, one per package, picked at random.', count, releases: out }, null, 1));
  }
}));
console.log(out.length, count);
