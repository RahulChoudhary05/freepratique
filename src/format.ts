import { styleText } from 'node:util';
import { lineDiff, nearEdits, type Line } from './diff.ts';
import type { CodeChange, Finding, Report, Verdict } from './types.ts';

/** Package text is untrusted: control and direction-changing characters could rewrite what the terminal shows. */
export const safe = (s: string): string => s.replace(/\t/g, '  ').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '�');
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function format(r: Report, options: { color: boolean; all: boolean }): string {
  const paint = (style: Parameters<typeof styleText>[0], s: string) => (options.color ? styleText(style, s, { validateStream: false }) : s);
  const colors: Record<Verdict, 'green' | 'red' | 'blue' | 'yellow'> = { NOW: 'blue', WAIT: 'red', ROUTINE: 'green', UNSURE: 'yellow' };
  const out: string[] = ['', `${paint(['bold', 'inverse', colors[r.verdict]], ` ${r.verdict} `)}  ${paint('bold', safe(`${r.name}  ${r.from} → ${r.to}`))}`];
  for (const reason of r.reasons) out.push(`  ${reason}`);

  const list = (title: string, items: Finding[], mark: string, limit: number) => {
    if (!items.length) return;
    out.push('', paint('bold', `  ${title}`));
    for (const f of items.slice(0, limit)) {
      out.push(`  ${mark} ${safe(f.message)}`);
      if (f.file) out.push(paint('dim', `      ${safe(f.file)}${f.line ? `:${f.line}` : ''}`));
      if (f.evidence) out.push(`      ${cut(safe(f.evidence), 160)}`);
    }
    if (items.length > limit) out.push(paint('dim', `    and ${items.length - limit} more; use --all to see them`));
  };
  const stops = r.findings.filter(f => f.level === 'stop'), notes = r.findings.filter(f => f.level === 'note');
  list('Check these first', stops, paint('red', '✗'), Infinity);

  const adv = r.advisories;
  if (adv) {
    const show = (title: string, items: typeof adv.fixed) => { if (items.length) { out.push('', paint('bold', `  ${title}`)); for (const a of items) out.push(`  • ${safe(a.id)}${a.severity ? ` (${safe(a.severity)})` : ''}  ${cut(safe(a.summary), 110)}`); } };
    show('Security problems this version fixes', adv.fixed);
    show('Still present in this version', adv.remaining);
    show('New in this version', adv.introduced);
  }
  list('Also changed', notes, '•', options.all ? Infinity : 6);

  const { stats } = r;
  out.push('', paint('bold', '  Code'), `  ${stats.codeFilesChanged} of ${stats.codeFiles} code files changed; ${r.changes.length} separate ${r.changes.length === 1 ? 'change' : 'changes'} after ignoring comments, formatting and moved code.`);
  const limit = options.all ? Infinity : 3;
  for (const c of r.changes.slice(0, limit)) out.push('', ...showChange(c, paint, options.all ? Infinity : 14));
  if (r.changes.length > limit) out.push('', paint('dim', `  and ${r.changes.length - limit} more; use --all to see them`));

  if (r.unread.length) { out.push('', paint('bold', '  Could not read')); for (const u of r.unread.slice(0, options.all ? Infinity : 6)) out.push(`  ? ${safe(u.file)}: ${u.why}`); }
  if (r.notChecked.length) { out.push('', paint('bold', '  Not checked')); for (const n of r.notChecked) out.push(`  ? ${safe(n)}`); }
  out.push('');
  return out.join('\n');
}

function showChange(c: CodeChange, paint: (s: 'dim' | 'red' | 'green' | 'bold', t: string) => string, max: number): string[] {
  const p = c.places[0]!, more = c.places.length - 1;
  const out = [`  ${c.type} ${paint('bold', safe(c.name))}  ${paint('dim', safe(`${p.file}:${p.line}`) + (more ? ` and ${more} more ${more === 1 ? 'place' : 'places'}` : ''))}`];
  const lines = c.before !== undefined && c.after !== undefined ? lineDiff(c.before, c.after) : (c.after ?? c.before ?? '').split(/\r?\n/).map((text): Line => ({ sign: c.after !== undefined ? '+' : '-', text }));
  const near = nearEdits(lines);
  for (const l of near.slice(0, max)) { const t = `    ${l.sign} ${cut(safe(l.text), 150)}`; out.push(l.sign === '+' ? paint('green', t) : l.sign === '-' ? paint('red', t) : paint('dim', t)); }
  if (near.length > max) out.push(paint('dim', `      … ${near.length - max} more lines`));
  return out;
}
