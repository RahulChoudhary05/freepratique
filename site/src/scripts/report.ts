import { lineDiff, nearEdits } from '../../../src/diff.ts';
import { age, placesOf } from '../../../src/words.ts';
import type { CodeChange, Finding, Report } from '../../../src/index.ts';
import { FLAGS } from '../flags.ts';
import { flag, h, visible } from './dom.ts';

const LINES = 60, FIRST = 5;
const where = (file?: string, line?: number) => (file ? h('span', { class: 'where' }, visible(file) + (line ? `:${line}` : '')) : null);

/** The answer comes first: flag, word, what was checked, why, and what to do. */
export function answerHead(verdict: keyof typeof FLAGS, title: string, reasons: string[], act: string = FLAGS[verdict].do) {
  return h('div', { class: 'answer', 'data-verdict': verdict }, h('div', { class: 'hoist' }, flag(verdict)),
    h('div', null, h('p', { class: 'word' }, verdict), h('h1', { class: 'subject', tabindex: '-1' }, title), h('p', { class: 'reasons' }, reasons.join(' ')), h('p', { class: 'todo' }, act)));
}

export function renderReport(r: Report, tools: Node): Node[] {
  const stops = r.findings.filter(f => f.level === 'stop'), notes = r.findings.filter(f => f.level === 'note'), a = r.advisories;
  // Every number here is counted from this result.
  const fact = (n: string | number, label: string, hot = false, of?: string) => h('div', { 'data-hot': hot }, h('dt', null, label), h('dd', null, String(n), of ? h('small', null, ` ${of}`) : null));
  const facts = h('dl', { class: 'facts' }, fact(stops.length, stops.length === 1 ? 'warning sign' : 'warning signs', stops.length > 0),
    a ? fact(a.fixed.length, a.fixed.length === 1 ? 'published problem fixed' : 'published problems fixed') : fact('?', 'published problems: lookup failed', true),
    fact(r.stats.codeFilesChanged, 'code files changed', false, `of ${r.stats.codeFiles}`), fact(r.changes.length, r.changes.length === 1 ? 'separate change' : 'separate changes'), fact(notes.length, notes.length === 1 ? 'note' : 'notes'));
  const parts: { title: string; short: string; n?: number; hot?: boolean; el: HTMLElement }[] = [];
  const add = (title: string, short: string, n: number | undefined, hot: boolean, ...body: (Node | null)[]) => { parts.push({ title, short, ...(n === undefined ? {} : { n }), hot, el: section(title, ...body) }); };
  if (stops.length) add(`Check ${stops.length === 1 ? 'this' : 'these'} first`, 'Check first', stops.length, true, findings(stops, true));
  if (a) for (const [title, short, list, hot] of [['Security problems it fixes', 'Fixes', a.fixed, false], ['Security problems it still has', 'Still has', a.remaining, true], ['Security problems it adds', 'Adds', a.introduced, true]] as const) {
    if (list.length) add(title, short, list.length, hot, h('ul', { class: 'plain' }, list.map(v => h('li', null, h('p', null, visible(v.summary)), h('p', { class: 'where' }, h('a', { href: `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}`, rel: 'noreferrer', target: '_blank' }, v.id), v.malware ? ' malware' : v.severity ? ` ${v.severity}` : '')))));
  }
  // Results saved by an older version have no hints.
  const hints = placesOf(r.hints ?? []).map((x): Finding => ({ rule: x.sign, level: 'note', message: x.name ? `"${x.name}" ${x.message}` : x.message, file: x.file, line: x.line, evidence: x.evidence }));
  if (hints.length) add(a?.fixed.length ? 'Looks like part of a security fix' : 'May quietly fix a security problem', 'Looks like a fix', hints.length, false, findings(hints, false));
  if (notes.length) add('Also changed', 'Also changed', notes.length, false, findings(notes, false));
  parts.push({ title: 'Code changes', short: 'Code changes', n: r.changes.length, el: changes(r) });
  const gaps = [...r.unread.map(u => `${visible(u.file)} could not be read: ${u.why}.`), ...r.notChecked.map(visible)];
  add('What this answer does not cover', 'Not covered', gaps.length || undefined, gaps.length > 0, h('ul', { class: 'bullets' }, gaps.map(g => h('li', null, g)),
    h('li', null, 'Whether your own app uses the changed code.'), r.verdict === 'NOW' ? null : h('li', null, 'A quiet security fix that has none of the usual signs.'), h('li', null, `Packages that ${r.name} itself depends on, apart from newly added ones.`)));
  // The strip jumps to a part and hands it the focus. It does not change the address, so a shared link stays the same.
  const jump = h('nav', { class: 'jump', 'aria-label': 'Parts of this result' }, parts.map(p => h('button', { type: 'button', 'data-hot': p.hot, onclick: () => { p.el.scrollIntoView({ block: 'start' }); p.el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true }); } }, p.short, p.n === undefined ? null : h('span', null, p.n))));
  const when = age(r.released?.to);
  return [answerHead(r.verdict, `${r.name}  ${r.from} → ${r.to}`, when ? [...r.reasons, `${r.to} was published ${when}.`] : r.reasons), tools, facts, jump, ...parts.map(p => p.el)];
}

const section = (title: string, ...body: (Node | null)[]) => h('section', { class: 'part' }, h('h2', { tabindex: '-1' }, title), body);
function findings(list: Finding[], strong: boolean) {
  const row = (f: Finding) => h('li', { class: strong ? 'stop' : '' }, h('p', null, visible(f.message[0]!.toUpperCase() + f.message.slice(1))), where(f.file, f.line), f.evidence ? h('code', { class: 'proof' }, visible(f.evidence)) : null,
    f.next ? h('a', { class: 'next', 'data-go': '', href: `/check?${new URLSearchParams({ p: f.next.name, from: f.next.from, to: f.next.to }).toString()}` }, `Check ${f.next.name} ${f.next.from} → ${f.next.to}`) : null);
  const ul = h('ul', { class: 'plain' }, list.slice(0, strong ? Infinity : FIRST).map(row));
  if (strong || list.length <= FIRST) return ul;
  const more = h('button', { class: 'btn small', type: 'button', onclick: () => { ul.append(...list.slice(FIRST).map(row)); more.remove(); } }, `Show ${list.length - FIRST} more`);
  return h('div', null, ul, more);
}

function changes(r: Report) {
  const { codeFiles, codeFilesChanged } = r.stats;
  const intro = `${codeFilesChanged} of ${codeFiles} code files changed. ${r.changes.length ? `That is ${r.changes.length} separate ${r.changes.length === 1 ? 'change' : 'changes'}` : 'Nothing is left'} after ignoring comments, formatting and moved code.`;
  if (!r.changes.length) return section('Code changes', h('p', { class: 'soft' }, intro));
  const types = [...new Set(r.changes.map(c => c.type))], list = h('div', { class: 'changes' }), status = h('p', { class: 'sr', role: 'status' });
  let type = 'all', query = '', shown = 20;
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Kind of change' }, ['all', ...types].map(t => h('button', { type: 'button', 'aria-pressed': String(t === 'all'), onclick: (e: Event) => { type = t; shown = 20; for (const b of chips.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); draw(); } }, `${t[0]!.toUpperCase()}${t.slice(1)} `, h('span', null, t === 'all' ? r.changes.length : r.changes.filter(c => c.type === t).length))));
  const search = h('input', { class: 'field', type: 'search', placeholder: 'Filter by name, file or code', 'aria-label': 'Filter changes', oninput: (e: Event) => { query = (e.currentTarget as HTMLInputElement).value.toLowerCase(); shown = 20; draw(); } });
  const draw = () => {
    const hits = r.changes.filter(c => (type === 'all' || c.type === type) && (!query || `${c.name}\n${c.places.map(p => p.file).join('\n')}\n${c.before ?? ''}\n${c.after ?? ''}`.toLowerCase().includes(query)));
    list.replaceChildren(...hits.slice(0, shown).map((c, i) => change(c, i < FIRST)));
    if (hits.length > shown) list.append(h('button', { class: 'btn small', type: 'button', onclick: () => { shown += 40; draw(); } }, `Show ${Math.min(40, hits.length - shown)} more`));
    if (!hits.length) list.append(h('p', { class: 'soft' }, 'No change matches this filter.'));
    status.textContent = `${hits.length} changes shown`;
  };
  draw();
  const all = (open: boolean) => h('button', { class: 'btn small', type: 'button', onclick: () => { for (const d of list.querySelectorAll('details')) d.open = open; } }, open ? 'Open all' : 'Close all');
  return section('Code changes', h('p', { class: 'soft' }, intro), r.changes.length > 3 ? h('div', { class: 'filters' }, search, h('div', { class: 'changes-tools' }, all(true), all(false)), chips) : null, status, list);
}

function change(c: CodeChange, open: boolean) {
  const d = h('details', { class: 'change', open }), p = c.places[0]!, more = c.places.length - 1;
  d.append(h('summary', null, h('span', { class: `kind ${c.type}` }, c.type), h('strong', null, visible(c.name)), h('span', { class: 'where' }, `${visible(p.file)}:${p.line}${more ? ` and ${more} more` : ''}`)));
  // Long diffs are only built when somebody opens them.
  const fill = () => { if (d.open && d.children.length === 1) d.append(diff(c)); };
  d.addEventListener('toggle', fill); fill();
  return d;
}

function diff(c: CodeChange) {
  const lines = c.before !== undefined && c.after !== undefined ? nearEdits(lineDiff(c.before, c.after), 2) : (c.after ?? c.before ?? '').split(/\r?\n/).map(text => ({ sign: c.after !== undefined ? '+' as const : '-' as const, text }));
  const box = h('div', null), view = h('div', { class: 'diff', role: 'region', tabindex: '0', 'aria-label': `Lines changed in ${c.name}` }, box);
  const line = (l: { sign: string; text: string }) => h('span', { class: l.sign === '-' ? 'gone' : l.sign === '+' ? 'new' : '' }, `${l.sign} ${visible(l.text.length > 2000 ? `${l.text.slice(0, 2000)}… (${l.text.length} characters)` : l.text)}`);
  box.append(...lines.slice(0, LINES).map(line));
  if (lines.length <= LINES) return view;
  const more = h('button', { class: 'btn small', type: 'button', onclick: () => { box.append(...lines.slice(LINES, 3000).map(line)); more.remove(); } }, `Show ${Math.min(lines.length, 3000) - LINES} more lines`);
  return h('div', null, view, more);
}

export function toMarkdown(rows: { name: string; from?: string | undefined; to?: string | undefined; verdict?: string | undefined; reason?: string | undefined }[]): string {
  const cell = (s = '') => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  return ['| Answer | Package | From | To | Why |', '|---|---|---|---|---|', ...rows.map(r => `| ${cell(r.verdict ?? 'none')} | ${cell(r.name)} | ${cell(r.from)} | ${cell(r.to)} | ${cell(r.reason)} |`)].join('\n');
}
