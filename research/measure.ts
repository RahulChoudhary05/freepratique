// Runs the engine on a fixed list of ordinary releases and saves every answer, so the numbers on the site can be checked.
// Use: node research/measure.ts <part> <parts>, then: node research/measure.ts join
// Advisory lookups are off here: the question is how the code rules behave on their own.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { checkUpdate } from '../src/index.ts';

const here = new URL('.', import.meta.url), file = (n: string) => new URL(n, here);
const sample = JSON.parse(readFileSync(file('sample.json'), 'utf8')) as { name: string; from: string; to: string }[];
/** Seen while the signs of a quiet fix were written, so they say nothing about how good those signs are. */
const design = new Set((JSON.parse(readFileSync(file('design-set.json'), 'utf8')) as { ordinary: string[] }).ordinary);
const [part, parts] = process.argv.slice(2);
if (part === 'join') {
  const all = [0, 1, 2, 3, 4, 5, 6, 7].flatMap(i => (existsSync(file(`part-${i}.json`)) ? JSON.parse(readFileSync(file(`part-${i}.json`), 'utf8')) as { answer: string }[] : []));
  const count: Record<string, number> = {};
  for (const r of all) count[r.answer] = (count[r.answer] ?? 0) + 1;
  writeFileSync(file('../site/public/data/ordinary-releases.json'), JSON.stringify({ measured: new Date().toISOString().slice(0, 10), about: 'Ordinary npm releases, picked at random. Advisory lookups were off.', count, releases: all }, null, 1));
  console.log(all.length, 'of', sample.length, count);
} else {
  const mine = sample.filter((_, i) => i % Number(parts) === Number(part)), out: unknown[] = [];
  const offline = ((url: string, init?: RequestInit) => (url.includes('osv.dev') ? Promise.reject(new TypeError('off')) : fetch(url, init))) as typeof fetch;
  await Promise.all([0, 1].map(async () => {
    for (let r = mine.shift(); r; r = mine.shift()) {
      const t = performance.now();
      try {
        const x = await checkUpdate(r.name, { from: r.from, to: r.to, fetch: offline });
        out.push({ ...r, ...(design.has(`${r.name}-${r.to}`) ? { designSet: true } : {}), answer: x.verdict, seconds: Math.round((performance.now() - t) / 100) / 10, changes: x.changes.length, hints: x.hints.length, unread: x.unread.length, warnings: x.findings.filter(f => f.level === 'stop').map(f => f.message), notes: [...new Set(x.findings.filter(f => f.level === 'note').map(f => f.rule))] });
      } catch (e) { out.push({ ...r, answer: 'no answer', why: (e as Error).message }); }
      writeFileSync(file(`part-${part}.json`), JSON.stringify(out));
    }
  }));
  console.log('part', part, 'finished', out.length);
}
