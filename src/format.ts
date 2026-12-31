import { styleText } from 'node:util';
import { lineDiff, nearEdits, type Line } from './diff.ts';
import { age, placesOf } from './words.ts';
import type { ProjectReport, ProjectRow } from './project.ts';
import type { CodeChange, Finding, Report, Verdict } from './types.ts';

/** Package text is untrusted: control and direction-changing characters could rewrite what the terminal shows. */
export const safe = (s: string): string => s.replace(/\t/g, '  ').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '�');
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const colors: Record<Verdict, 'green' | 'red' | 'blue' | 'yellow'> = { NOW: 'blue', WAIT: 'red', ROUTINE: 'green', UNSURE: 'yellow' };

export function format(r: Report, options: { color: boolean; all: boolean }): string {
  const paint = (style: Parameters<typeof styleText>[0], s: string) => (options.color ? styleText(style, s, { validateStream: false }) : s);
  const out: string[] = ['', `${paint(['bold', 'inverse', colors[r.verdict]], ` ${r.verdict} `)}  ${paint('bold', safe(`${r.name}  ${r.from} → ${r.to}`))}`];
  for (const reason of r.reasons) out.push(`  ${reason}`);
  const when = age(r.released?.to); if (when) out.push(paint('dim', `  ${safe(r.to)} was published ${when}.`));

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
  list(adv?.fixed.length ? 'Looks like part of a security fix' : 'May quietly fix a security problem', placesOf(r.hints).map(h => ({ rule: h.sign, level: 'note', message: h.name ? `${h.name} ${h.message}` : h.message, file: h.file, line: h.line, evidence: h.evidence })), '◆', options.all ? Infinity : 4);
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

const ORDER: [Verdict | undefined, string][] = [['WAIT', 'Check these first'], [undefined, 'Could not be checked'], ['NOW', 'Fix a published security problem'], ['UNSURE', 'Changed, with no warning sign'], ['ROUTINE', 'Nothing that runs has changed']];
const versions = (r: ProjectRow) => (r.from ? `${r.from} → ${r.to}` : `${r.to} (new)`);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** What a person needs to know about one package, in a few short lines. */
function proof(r: ProjectRow): string[] {
  const at = (f: { file?: string | undefined; line?: number | undefined }) => (f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : '');
  const fixes = r.report?.advisories?.fixed ?? [];
  return [...(r.report?.findings ?? []).filter(f => f.level === 'stop').map(f => upper(f.message) + at(f)), ...(r.isNew ? [] : fixes.map(a => `${a.id}${a.severity ? ` (${a.severity})` : ''} ${a.summary}`)),
    ...(r.verdict === 'UNSURE' && !fixes.length ? placesOf(r.report?.hints ?? []).slice(0, 3).map(h => `May be a quiet security fix: ${h.name ? `${h.name} ` : ''}${h.message}${at(h)}`) : [])];
}

export function formatProject(p: ProjectReport, options: { color: boolean; all: boolean }): string {
  const paint = (style: Parameters<typeof styleText>[0], s: string) => (options.color ? styleText(style, s, { validateStream: false }) : s);
  const out = ['', `${paint(['bold', 'inverse', colors[p.verdict]], ` ${p.verdict} `)}  ${paint('bold', `${p.rows.length} ${p.rows.length === 1 ? 'package' : 'packages'} to check in this ${p.kind} lockfile`)}`, ...p.reasons.map(r => `  ${r}`)];
  if (p.findings.length) { out.push('', paint('bold', '  The lockfile itself')); for (const f of p.findings) { out.push(`  ${f.level === 'stop' ? paint('red', '✗') : '•'} ${safe(upper(f.message))}`); if (f.evidence) out.push(`      ${cut(safe(f.evidence), 160)}`); } }
  for (const [verdict, title] of ORDER) {
    const rows = p.rows.filter(r => r.verdict === verdict); if (!rows.length) continue;
    out.push('', paint('bold', `  ${title} (${rows.length})`));
    // Quiet packages are only named: the ones that need reading must not drown among them.
    const loud = verdict !== 'ROUTINE' && (verdict !== 'UNSURE' || options.all) ? rows : rows.filter(r => proof(r).length);
    for (const r of loud) { out.push(`  ${paint(['bold', verdict ? colors[verdict] : 'yellow'], (verdict ?? '?').padEnd(7))} ${safe(`${r.name}  ${versions(r)}`)}`); for (const l of [...(verdict === 'NOW' ? [] : r.reasons), ...proof(r)].slice(0, options.all ? Infinity : 6)) out.push(`          ${cut(safe(l), 200)}`); }
    const rest = rows.filter(r => !loud.includes(r)); if (rest.length) out.push(paint('dim', `  ${cut(rest.map(r => safe(`${r.name} ${versions(r)}`)).join(', '), options.all ? Infinity : 600)}`));
  }
  if (p.notChecked.length) { out.push('', paint('bold', '  Not checked')); for (const n of p.notChecked) out.push(`  ? ${safe(n)}`); }
  if (p.removed.length) out.push('', paint('dim', `  No longer installed: ${cut(safe(p.removed.join(', ')), options.all ? Infinity : 300)}`));
  out.push('', paint('dim', '  To read one: npx freepratique check <package> <old> <new>'), '');
  return out.join('\n');
}

/** Package text is written by strangers, so nothing in it may become a link, a picture, a table cell or a mention of somebody. */
const md = (s: string) => safe(s).replace(/&/g, '&amp;').replace(/[\\`*_{}[\]|#!~]/g, '\\$&').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/@/g, '&#64;').replace(/:\/\//g, ':&#47;&#47;');
const code = (s: string) => `\`${safe(s).replace(/`/g, "'").replace(/\|/g, '\\|')}\``;
const link = (name: string, from: string, to: string) => `https://freepratique.pages.dev/check?${new URLSearchParams({ p: name, from, to }).toString()}`;

/** For a pull request or the summary page of a build. */
export function markdown(r: Report): string {
  const items = (title: string, list: string[]) => (list.length ? ['', `**${title}**`, '', ...list.slice(0, 20).map(x => `- ${x}`), ...(list.length > 20 ? [`- and ${list.length - 20} more`] : [])] : []);
  const found = (f: Finding) => `${md(upper(f.message))}${f.file ? ` in ${code(`${f.file}${f.line ? `:${f.line}` : ''}`)}` : ''}`, a = r.advisories, when = age(r.released?.to);
  return [`### ${r.verdict}: ${code(r.name)} ${md(r.from)} → ${md(r.to)}`, '', r.reasons.map(md).join(' ') + (when ? ` Published ${when}.` : ''),
    ...items('Check these first', r.findings.filter(f => f.level === 'stop').map(found)),
    ...items('Security problems this version fixes', (a?.fixed ?? []).map(x => `${md(x.id)}${x.severity ? ` (${md(x.severity)})` : ''} ${md(x.summary)}`)),
    ...items('Security problems it adds', (a?.introduced ?? []).map(x => `${md(x.id)} ${md(x.summary)}`)),
    ...items(a?.fixed.length ? 'Looks like part of a security fix' : 'May quietly fix a security problem', placesOf(r.hints).map(h => `${h.name ? `${code(h.name)} ` : ''}${md(h.message)} in ${code(`${h.file}:${h.line}`)}`)),
    ...items('Also changed', r.findings.filter(f => f.level === 'note').map(found)),
    ...items('Not covered', [...r.unread.map(u => `${code(u.file)} ${md(u.why)}`), ...r.notChecked.map(md)]), ''].join('\n');
}
export function markdownProject(p: ProjectReport): string {
  const row = (r: ProjectRow) => `| ${r.verdict ?? 'no answer'} | ${code(r.name)} | ${md(r.from ?? 'new')} | ${md(r.to)} | ${[...r.reasons.map(md), ...proof(r).slice(0, 3).map(l => md(cut(l, 200)))].join('<br>')}${r.report?.advisories ? ` [Open](${link(r.name, r.report.from, r.to)})` : ''} |`;
  const table = (rows: ProjectRow[]) => ['| Answer | Package | From | To | Why |', '|---|---|---|---|---|', ...rows.map(row)];
  const first = p.rows.filter(r => r.verdict === 'WAIT' || r.verdict === 'NOW' || !r.verdict || proof(r).length), rest = p.rows.filter(r => !first.includes(r)).slice(0, 500);
  return [`### FreePratique: ${p.verdict}`, '', p.reasons.map(md).join(' '), ...(p.findings.length ? ['', '**The lockfile itself**', '', ...p.findings.slice(0, 50).map(f => `- ${md(upper(f.message))}${f.evidence ? `: ${code(cut(f.evidence, 160))}` : ''}`)] : []),
    ...(first.length ? ['', ...table(first)] : []), ...(rest.length ? ['', `<details><summary>${rest.length} more with no warning sign</summary>`, '', ...table(rest), '', '</details>'] : []),
    ...(p.notChecked.length ? ['', '**Not checked**', '', ...p.notChecked.slice(0, 50).map(n => `- ${md(n)}`)] : []), ''].join('\n');
}
