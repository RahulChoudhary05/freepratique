import { versionPicker } from './versions.ts';
import { compareVersions, parseVersion, previousVersion } from '../../../src/semver.ts';
import type { Step, Verdict } from '../../../src/index.ts';
import { RULES_VERSION } from '../../../src/rules-version.ts';
import { VERDICTS } from '../flags.ts';
import type { Answer } from './checker.worker.ts';
import { debounce, flag, h } from './dom.ts';
import { readDependencies, type Wanted } from './manifest.ts';
import { answerHead, renderReport, toMarkdown } from './report.ts';
import { dropReport, getReport, KEY, loadChecks, MAX, putReport, saveChecks, tidyReports, type Check } from './store.ts';

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const main = $('#view'), recent = $('#recent'), toastBox = $('#toasts'), live = $('#live');
const form = $<HTMLFormElement>('#ask'), nameBox = $<HTMLInputElement>('#name'), fromBox = $<HTMLSelectElement>('#from'), toBox = $<HTMLSelectElement>('#to'), hints = $('#names');
versionPicker(fromBox, toBox, 'chosen as To'); versionPicker(toBox, fromBox, 'chosen as From');
let checks = loadChecks();
let open: string | undefined, view: 'start' | 'one' | 'all' | 'manifest' = 'start';
const selected = new Set<string>();
const steps = new Map<string, Step>();
const removed = new Set<string>(), undoable = new Set<string>();
const save = debounce(() => saveChecks(checks, removed), 120);
/** Advisories and malware listings appear later, so an answer is only good for a day. */
const stale = (c: Check) => c.rules !== RULES_VERSION || Date.now() - c.at > 86_400_000;
const uid = () => crypto.randomUUID();
const byId = (id?: string) => checks.find(c => c.id === id);
const link = (c: Pick<Check, 'name' | 'from' | 'to'>) => { const q = new URLSearchParams({ p: c.name }); if (c.from) q.set('from', c.from); if (c.to) q.set('to', c.to); return `/check?${q.toString().replaceAll('%2F', '/').replaceAll('%40', '@')}`; };

/* ---------- running checks: one at a time, off the main thread ---------- */
let worker: Worker | undefined, running: string | undefined, spoke = false;
function startWorker() {
  worker = new Worker(new URL('./checker.worker.ts', import.meta.url), { type: 'module' });
  spoke = false;
  worker.onmessage = (e: MessageEvent<Answer>) => { spoke = true; void receive(e.data); };
  worker.onerror = () => { const c = byId(running); if (c) finish(c, { state: 'failed', reason: spoke ? 'The checker stopped unexpectedly. The package may be too large for this browser.' : 'The checker could not be loaded. Reload the page and try again.' }); worker?.terminate(); worker = undefined; if (spoke) next(); };
}
function next() {
  if (running) return;
  const c = checks.find(x => x.id === open && x.state === 'queued') ?? checks.findLast(x => x.state === 'queued');
  if (!c) return;
  running = c.id; c.state = 'running'; steps.set(c.id, 'versions');
  if (!worker) startWorker();
  worker!.postMessage({ id: c.id, name: c.name, from: c.from, to: c.to });
  touched(c);
}
async function receive(a: Answer) {
  const c = byId(a.id);
  if ('step' in a) { steps.set(a.id, a.step); if (c && open === c.id && view === 'one') { drawSteps(c); drawButton(); live.textContent = `${c.name}: ${STEPS.find(([s]) => s === a.step)?.[1] ?? ''}`; } return; }
  if (c && 'report' in a) {
    const r = a.report;
    await putReport(c.id, r);
    // The same update checked twice stays one entry.
    dropTwins(c, x => x.name === r.name && x.from === r.from && x.to === r.to);
    finish(c, { state: 'done', from: r.from, to: r.to, verdict: r.verdict, reason: r.reasons.join(' '), stops: r.findings.filter(f => f.level === 'stop').length });
  } else if (c && 'same' in a) { dropTwins(c, x => x.state === 'same' && x.name === c.name && x.from === c.from); finish(c, { state: 'same', reason: 'Already the latest version.' }); }
  else if (c && 'error' in a) finish(c, { state: 'failed', reason: a.error, verdict: a.malware ? 'WAIT' : undefined });
  if (running === a.id) running = undefined;
  next();
}
function dropTwins(c: Check, same: (x: Check) => boolean) {
  for (const twin of checks.filter(x => x !== c && same(x))) { checks = checks.filter(x => x !== twin); removed.add(twin.id); void dropReport(twin.id); }
}
function finish(c: Check, result: Partial<Check>) {
  if (result.state === 'failed' && !result.verdict && c.old) {
    // Being offline must never wipe an answer that was already there.
    toast(`${c.name} was not checked again, so the earlier answer is kept. ${result.reason ?? ''}`);
    Object.assign(c, c.old);
  } else Object.assign(c, result, { at: Date.now(), rules: RULES_VERSION });
  c.old = undefined; c.cut = 0; steps.delete(c.id);
  if (running === c.id) running = undefined;
  live.textContent = `${c.name}: ${c.verdict ?? c.reason}`;
  if (open === c.id && view === 'one') { history.replaceState(null, '', link(c)); if (c.to && loaded === c.name && toBox.value !== c.to) { loaded = ''; void loadVersions(c); } }
  touched(c);
}
function touched(c: Check) { save(); drawRecent(); if (view === 'all') drawRows(); if (view === 'one' && open === c.id) void drawOne(); }

function add(name: string, from?: string, to?: string): Check {
  const known = checks.find(c => c.name === name && c.from === from && c.to === to && (c.state === 'queued' || c.state === 'running' || (from && to && c.state !== 'failed')));
  if (known) { if (known.state === 'done' && stale(known)) again(known); return known; }
  const c: Check = { id: uid(), name, from, to, state: 'queued', at: Date.now() };
  checks.unshift(c); save(); drawRecent();
  return c;
}
function again(c: Check) {
  if (c.state === 'running' || c.state === 'queued') return;
  const { id: _i, name: _n, old: _o, ...now } = c;
  Object.assign(c, { old: c.verdict ? now : undefined, state: 'queued', verdict: undefined, reason: undefined, stops: undefined }); touched(c); next();
}
function cancel(c: Check) { if (running === c.id) { worker?.terminate(); worker = undefined; running = undefined; } finish(c, { state: 'failed', reason: 'You stopped this check.' }); next(); }

/** Removing is instant and can be undone; the reports are only deleted once the undo time is over. */
function remove(ids: string[]) {
  const gone = checks.map((c, i) => ({ c, i })).filter(x => ids.includes(x.c.id));
  if (!gone.length) return;
  if (gone.some(x => x.c.id === running)) { worker?.terminate(); worker = undefined; running = undefined; for (const x of gone) if (x.c.state === 'running') x.c.state = 'queued'; }
  checks = checks.filter(c => !ids.includes(c.id)); for (const id of ids) { selected.delete(id); removed.add(id); undoable.add(id); }
  save(); drawRecent();
  if (view === 'one' && ids.includes(open ?? '')) go('/check?view=all'); else if (view === 'all') void drawAll();
  toast(gone.length === 1 ? `Removed ${gone[0]!.c.name}` : `Removed ${gone.length} checks`, () => { for (const { c, i } of gone) { removed.delete(c.id); undoable.delete(c.id); checks.splice(Math.min(i, checks.length), 0, c); } save(); drawRecent(); if (view === 'all') void drawAll(); next(); }, () => { for (const { c } of gone) { undoable.delete(c.id); void dropReport(c.id); } });
  next();
}
function toast(text: string, undo?: () => void, after?: () => void) {
  const end = (undone: boolean) => { clearTimeout(t); el.remove(); if (undone) undo?.(); else after?.(); };
  const el = h('div', { class: 'toast', role: 'status' }, text, undo && h('button', { type: 'button', onclick: () => end(true) }, 'Undo'));
  const t = setTimeout(() => end(false), undo ? 8000 : 3500);
  toastBox.append(el);
}

/* ---------- sidebar ---------- */
const STATE: Record<Check['state'], string> = { queued: 'Waiting', running: 'Checking', done: '', same: 'Up to date', failed: 'No answer' };
const label = (c: Check) => c.verdict ?? STATE[c.state];
function drawRecent() {
  const focus = recent.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.open : undefined;
  $('#count').textContent = String(checks.length || '');
  // The four answers, counted from the visitor's own saved checks. Each one opens the list with that filter.
  $('#tally').replaceChildren(...VERDICTS.map(v => { const n = checks.filter(c => c.verdict === v).length; return h('li', null, h('button', { type: 'button', 'data-zero': n === 0, 'aria-label': `${v}: ${n}. Show in all checks`, onclick: () => { filters.verdict = v; go('/check?view=all'); } }, flag(v), v, h('b', null, n))); }));
  drawMine();
  recent.replaceChildren(...checks.slice(0, 30).map(c => h('li', null, h('a', { href: `${link(c)}#${c.id}`, 'data-open': c.id, 'aria-current': view === 'one' && open === c.id ? 'page' : false },
    c.verdict ? flag(c.verdict) : h('i', { class: `dot ${c.state}` }), h('span', null, h('b', null, c.name), h('small', null, `${label(c)}${c.to ? `, ${c.from ? `${c.from} → ` : ''}${c.to}` : ''}`))))));
  if (!checks.length) recent.append(h('li', { class: 'none' }, 'Your checks are kept here, in this browser only.'));
  for (const a of document.querySelectorAll<HTMLElement>('[data-view]')) a.toggleAttribute('data-on', a.dataset.view === view);
  drawButton();
  if (focus) recent.querySelector<HTMLElement>(`[data-open="${focus}"]`)?.focus({ preventScroll: true });
}

/* ---------- the Check button doubles as the progress bar ---------- */
const send = form.querySelector<HTMLButtonElement>('button.main')!, sendText = send.textContent!;
/** True once the form no longer describes the check on screen, so the button must offer a new check again. */
let edited = false;
function drawButton() {
  const c = view === 'one' ? byId(open) : undefined;
  if (!c || edited || (c.state !== 'queued' && c.state !== 'running')) {
    if (send.hasAttribute('data-busy')) { send.removeAttribute('data-busy'); send.removeAttribute('aria-disabled'); send.style.minWidth = ''; send.replaceChildren(sendText); }
    return;
  }
  // The worker reports four real steps. Before it starts there is nothing to count, so the bar only shows that it waits.
  const at = c.state === 'running' ? STEPS.findIndex(([s]) => s === steps.get(c.id)) + 1 : 0, text = at ? `Step ${at} of ${STEPS.length}` : 'Waiting';
  if (!send.hasAttribute('data-busy')) { send.style.minWidth = `${send.offsetWidth}px`; send.replaceChildren(h('span', null), h('i', { class: 'fill', 'aria-hidden': 'true' })); send.setAttribute('aria-disabled', 'true'); }
  send.dataset.busy = at ? 'steps' : 'wait'; send.style.setProperty('--p', `${(at / STEPS.length) * 100}%`);
  for (const el of send.children) if (el.textContent !== text) el.textContent = text;
}
form.addEventListener('input', () => { edited = true; drawButton(); });

/** For actions that remove several things at once: the button must be held for a moment, and letting go early puts everything back. Pressing it twice does the same without holding. */
function holdButton(text: string, act: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined, armed: ReturnType<typeof setTimeout> | undefined, done = false;
  const label = h('span', null, text), b = h('button', { class: 'btn small hold', type: 'button', title: 'Hold to confirm, or press twice' }, h('i', { 'aria-hidden': 'true' }), label);
  const start = () => { if (timer) return; done = false; b.setAttribute('data-holding', ''); timer = setTimeout(() => { timer = undefined; done = true; b.removeAttribute('data-holding'); act(); }, 700); };
  const stop = () => { clearTimeout(timer); timer = undefined; b.removeAttribute('data-holding'); };
  b.addEventListener('pointerdown', e => { if (e.button === 0) start(); });
  for (const t of ['pointerup', 'pointerleave', 'pointercancel', 'blur'] as const) b.addEventListener(t, stop);
  b.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) start(); });
  b.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') stop(); });
  b.addEventListener('contextmenu', e => e.preventDefault());
  // A plain press, as a screen reader or a quick tap sends it, arms the button. A second press within four seconds confirms.
  b.addEventListener('click', () => {
    if (done) { done = false; return; }
    if (armed) { clearTimeout(armed); armed = undefined; act(); return; }
    label.textContent = 'Press again to confirm'; live.textContent = `${text}: press again to confirm.`;
    armed = setTimeout(() => { armed = undefined; label.textContent = text; }, 4000);
  });
  return b;
}

/** On small screens the side panel is gone, so the newest checks are shown on the start page itself. They are the visitor's own. */
function drawMine() {
  const box = document.querySelector('#mine'); if (!box) return;
  if (!checks.length) { box.replaceChildren(); return; }
  box.replaceChildren(h('section', { class: 'mine' }, h('p', { class: 'kicker' }, 'Your checks'), h('h2', null, 'Recent'),
    h('ul', { class: 'examples' }, checks.slice(0, 5).map(c => h('li', null, h('a', { href: `${link(c)}#${c.id}`, 'data-open': c.id }, c.verdict ? flag(c.verdict) : h('i', { class: `dot ${c.state}` }), h('span', null, h('b', null, c.name), ' ', h('span', { class: 'num' }, c.to ? `${c.from ?? ''} → ${c.to}` : ''), h('small', null, label(c) || 'Done')))))),
    checks.length > 5 ? h('p', { class: 'tools' }, h('a', { class: 'btn small', href: '/check?view=all', 'data-go': '' }, `All ${checks.length} checks`)) : null));
}
/** What to do when there is no answer. Short steps, in the order to try them. */
const notice = (title: string, steps: string[]) => h('section', { class: 'notice' }, h('h2', null, title), h('ol', null, steps.map(s => h('li', null, s))));

/* ---------- one result ---------- */
/** The check whose loading view is on screen. When its result replaces that view, the change is shown as one pass of light. */
let waiting: string | undefined;
const STEPS: [Step, string][] = [['versions', 'Reading the version list from npm'], ['download', 'Downloading both versions and checking their hashes'], ['compare', 'Comparing the code'], ['dependencies', 'Checking the age of new dependencies']];
function drawSteps(c: Check) {
  const at = STEPS.findIndex(([s]) => s === steps.get(c.id)), box = $('#steps'); if (!box) return;
  box.replaceChildren(...STEPS.map(([, text], i) => h('li', { class: i < at ? 'past' : i === at ? 'now' : '' }, text)));
}
async function drawOne(moved = false) {
  // Redrawing replaces what had the keyboard focus, so it is handed to the new heading.
  const held = moved || (main.contains(document.activeElement) && document.activeElement !== main);
  await paintOne();
  if (held && view === 'one' && !main.contains(document.activeElement)) main.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
}
async function paintOne() {
  const c = byId(open); if (!c) { go('/check'); return; }
  document.title = `${c.name}${c.to ? ` ${c.from ?? ''} → ${c.to}` : ''} | FreePratique`;
  if (c.state === 'queued' || c.state === 'running') {
    // The same blocks in the same places as a result: flag, word, subject, two lines, the row of buttons. So nothing jumps when the answer arrives.
    main.replaceChildren(h('div', { class: 'working', 'aria-busy': 'true' },
      h('div', { class: 'answer' }, h('div', { class: 'hoist empty' }), h('div', null, h('p', { class: 'word soft' }, c.state === 'running' ? 'Checking' : 'Waiting'), h('h1', { class: 'subject', tabindex: '-1' }, `${c.name}${c.to ? `  ${c.from ?? 'previous'} → ${c.to}` : ''}`), h('p', { class: 'reasons' }, 'Both versions are read in memory. Nothing from them is installed or run.'))),
      h('p', { class: 'soft checked' }, c.state === 'running' ? 'The check is running in this browser.' : 'Another check is running. This one is next in line.'),
      h('div', { class: 'tools' }, h('button', { class: 'btn small', type: 'button', onclick: () => cancel(c) }, 'Stop')),
      h('ol', { id: 'steps' }),
      h('div', { class: 'bones', 'aria-hidden': 'true' }, [62, 88, 74, 40].map(w => h('i', { style: `width:${w}%` })))));
    waiting = c.id; drawSteps(c); return;
  }
  const arrived = waiting === c.id; waiting = undefined;
  const report = c.state === 'done' ? await getReport(c.id) : undefined;
  if (view !== 'one' || open !== c.id) return;
  if (c.state === 'done' && !report) { again(c); return; }
  const tools = h('div', { class: 'tools' },
    report && h('button', { class: 'btn small', type: 'button', 'data-copy': new URL(link(c), location.origin).href }, 'Copy link'),
    report && h('button', { class: 'btn small', type: 'button', 'data-copy': toMarkdown([c]) }, 'Copy as Markdown'),
    report && h('button', { class: 'btn small', type: 'button', onclick: () => saveFile(`${c.name.replace(/\W+/g, '-')}-${c.to}.json`, report) }, 'Download JSON'),
    h('button', { class: 'btn small', type: 'button', onclick: () => again(c) }, c.state === 'failed' ? 'Try again' : 'Check again'),
    h('button', { class: 'btn small', type: 'button', onclick: () => remove([c.id]) }, 'Remove'));
  if (report) {
    const [head, ...rest] = renderReport(report, tools);
    main.replaceChildren(head!, h('p', { class: 'soft checked' }, `Checked ${new Date(c.at).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })}.`, stale(c) ? ' New problems may have been published since, or the rules have improved. Check again for a current answer.' : ''), ...rest);
    if (arrived) { main.classList.remove('handoff'); void main.offsetWidth; main.classList.add('handoff'); setTimeout(() => main.classList.remove('handoff'), 700); }
  }
  // Known malware that npm has already deleted: there is nothing to compare, but the answer is still clear.
  else if (c.verdict) main.replaceChildren(answerHead(c.verdict, `${c.name}  ${c.to ?? ''}`, [c.reason ?? ''], 'Do not install this version.'), tools,
    notice('What to do now', ['Do not install this version.', 'To look at another release of this package, choose it under “To version” above.', 'The public record of this problem is on osv.dev, under the id named above.']));
  else main.replaceChildren(h('div', { class: 'answer' }, h('div', { class: 'hoist empty' }), h('div', null, h('p', { class: 'word soft' }, STATE[c.state]), h('h1', { class: 'subject', tabindex: '-1' }, `${c.name}${c.to ? `  ${c.from ? `${c.from} → ` : ''}${c.to}` : ''}`), h('p', { class: 'reasons' }, c.reason ?? ''))), tools,
    c.state === 'same' ? notice('Nothing to compare', ['Both versions are the same.', 'To compare with an older release, choose it under “From version” above.'])
      : notice('There is no answer, and nothing was assumed', [...(navigator.onLine ? [] : ['You are offline. Connect to the internet first.']), 'Check the spelling of the package name and the two version numbers.', 'Press “Try again”. npm or osv.dev may have been out of reach for a moment.', 'A failed check is never treated as good news. Until it runs, this update has not been looked at.']));
}
function saveFile(name: string, data: unknown) { const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }

/* ---------- all checks ---------- */
type Sort = 'at' | 'name' | 'verdict' | 'stops';
interface Filters { verdict: Verdict | 'all' | 'other'; q: string; sort: Sort; down: boolean }
let filters: Filters = { verdict: 'all', q: '', sort: 'at', down: true };
try { filters = { ...filters, ...JSON.parse(localStorage.getItem('fp:filters') ?? '{}') as Partial<Filters> }; } catch { /* defaults */ }
const URGENCY = ['WAIT', 'NOW', 'UNSURE', 'ROUTINE'];
const group = (c: Check) => c.verdict ?? 'other';
function rows(): Check[] {
  const q = filters.q.trim().toLowerCase(), rank = (c: Check) => { const i = URGENCY.indexOf(c.verdict ?? ''); return i < 0 ? 9 : i; };
  const by: Record<Sort, (a: Check, b: Check) => number> = { at: (a, b) => a.at - b.at, name: (a, b) => a.name.localeCompare(b.name), verdict: (a, b) => rank(b) - rank(a), stops: (a, b) => (a.stops ?? 0) - (b.stops ?? 0) };
  return checks.filter(c => (filters.verdict === 'all' || group(c) === filters.verdict) && (!q || `${c.name} ${c.from ?? ''} ${c.to ?? ''} ${c.reason ?? ''}`.toLowerCase().includes(q))).sort((a, b) => (filters.down ? -1 : 1) * by[filters.sort](a, b));
}
async function drawAll() {
  document.title = 'All checks | FreePratique';
  if (!checks.length) { main.replaceChildren(h('div', { class: 'empty' }, h('i', { class: 'dot', 'aria-hidden': 'true' }), h('h1', { class: 'title', tabindex: '-1' }, 'No checks yet'), h('p', { class: 'soft' }, 'Every update you check is listed here, with its answer. The list is kept in this browser only.'), h('div', { class: 'tools' }, h('button', { class: 'btn main', type: 'button', onclick: () => { nameBox.focus(); } }, 'Type a package name'), h('a', { class: 'btn', href: '/check?new=manifest', 'data-go': '' }, 'Check a package.json')))); return; }
  const search = h('input', { class: 'field', type: 'search', value: filters.q, placeholder: 'Filter by package, version or reason', 'aria-label': 'Filter checks', oninput: debounce(() => { filters.q = search.value; drawRows(); }, 150) });
  const head = (text: string, sort?: Sort) => h('th', { scope: 'col', 'data-sort': sort }, sort ? h('button', { type: 'button', onclick: () => { filters = { ...filters, down: filters.sort === sort ? !filters.down : sort !== 'name', sort }; drawRows(); } }, text) : text);
  const all = h('input', { type: 'checkbox', id: 'pick-all', 'aria-label': 'Select every check shown', onchange: () => { for (const c of rows()) if (all.checked) selected.add(c.id); else selected.delete(c.id); drawRows(); } });
  const SORTS: [string, Sort, boolean][] = [['Newest first', 'at', true], ['Needs action first', 'verdict', true], ['Name, A to Z', 'name', false], ['Most warning signs', 'stops', true]];
  const sort = h('select', { class: 'field', id: 'sort', 'aria-label': 'Sort the list', onchange: () => { const [, by, down] = SORTS[Number(sort.value)]!; filters = { ...filters, sort: by, down }; drawRows(); } }, SORTS.map(([text], i) => h('option', { value: i }, text)), h('option', { value: '-1', hidden: true }, 'Custom order'));
  main.replaceChildren(h('h1', { class: 'title', tabindex: '-1' }, 'All checks'), h('div', { id: 'run' }), h('div', { class: 'sum', id: 'sum', role: 'group', 'aria-label': 'Show one answer' }),
    h('div', { class: 'list-tools' }, search, sort, h('div', { class: 'chips', id: 'chips', role: 'group', 'aria-label': 'More filters' })),
    h('table', { class: 'checks' }, h('thead', null, h('tr', null, h('th', { scope: 'col', class: 'pick' }, all), head('Answer', 'verdict'), head('Package', 'name'), head('Versions'), head('Warning signs', 'stops'), head('Checked', 'at'))), h('tbody', { id: 'rows' })), h('div', { id: 'bulk', class: 'bulk', role: 'toolbar', 'aria-label': 'Actions for selected checks' }));
  drawRows();
}
const ago = (t: number) => { const s = (Date.now() - t) / 1000, f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' }); return s < 45 ? 'just now' : s < 3600 ? f.format(-Math.round(s / 60), 'minute') : s < 86_400 ? f.format(-Math.round(s / 3600), 'hour') : f.format(-Math.round(s / 86_400), 'day'); };
function drawRows() {
  const body = $('#rows'); if (!body) return;
  try { localStorage.setItem('fp:filters', JSON.stringify(filters)); } catch { /* not saved */ }
  const had = body.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : {}, focus = had.pick, list = rows();
  for (const id of selected) if (!byId(id)) selected.delete(id);
  const pick = (v: Filters['verdict']) => { filters.verdict = filters.verdict === v && v !== 'all' ? 'all' : v; drawRows(); document.querySelector<HTMLElement>(`[data-v="${filters.verdict}"]`)?.focus(); };
  const chip = (v: Filters['verdict'], text: string, n: number) => h('button', { type: 'button', 'data-v': v, 'aria-pressed': String(filters.verdict === v), onclick: () => pick(v) }, `${text} `, h('span', null, n));
  $('#chips').replaceChildren(chip('all', 'All', checks.length), chip('other', 'No answer', checks.filter(c => !c.verdict).length));
  // The summary: how many of each answer, with the ones that need action first.
  $('#sum').replaceChildren(...URGENCY.map(u => { const v = u as Verdict, n = checks.filter(c => c.verdict === v).length; return h('button', { type: 'button', 'data-v': v, 'data-zero': n === 0, 'aria-pressed': String(filters.verdict === v), onclick: () => pick(v) }, flag(v), h('b', null, v), h('strong', null, n)); }));
  drawRun();
  const order = document.querySelector<HTMLSelectElement>('#sort'); if (order) order.value = String([['at', true], ['verdict', true], ['name', false], ['stops', true]].findIndex(([s, d]) => s === filters.sort && d === filters.down));
  for (const th of document.querySelectorAll<HTMLElement>('th[data-sort]')) th.setAttribute('aria-sort', th.dataset.sort !== filters.sort ? 'none' : filters.down ? 'descending' : 'ascending');
  body.replaceChildren(...list.map(c => h('tr', { 'data-picked': selected.has(c.id) },
    h('td', { class: 'pick' }, h('label', null, h('input', { type: 'checkbox', checked: selected.has(c.id), 'data-pick': c.id, 'aria-label': `Select ${c.name}`, onchange: () => { if (!selected.delete(c.id)) selected.add(c.id); drawRows(); } }))),
    h('td', { class: 'ans' }, h('span', { class: 'tag' }, c.verdict ? flag(c.verdict) : h('i', { class: `dot ${c.state}` }), label(c))), h('td', { class: 'pkg' }, h('a', { href: `${link(c)}#${c.id}`, 'data-open': c.id }, c.name), c.reason && c.state !== 'done' ? h('small', null, c.reason) : null),
    h('td', { class: 'num ver' }, c.to ? `${c.from ?? ''} → ${c.to}` : c.from ?? 'latest'), h('td', { class: 'num warn' }, c.state === 'done' ? c.stops ?? 0 : '', c.state === 'done' ? h('span', { class: 'only-small' }, c.stops === 1 ? ' warning sign' : ' warning signs') : null), h('td', { class: 'when' }, c.state === 'done' || c.state === 'failed' || c.state === 'same' ? ago(c.at) : ''))));
  if (!list.length) body.append(h('tr', null, h('td', { colspan: '6', class: 'soft' }, 'No check matches these filters. ', h('button', { class: 'btn small', type: 'button', onclick: () => { filters = { ...filters, verdict: 'all', q: '' }; void drawAll(); } }, 'Clear filters'))));
  const all = $<HTMLInputElement>('#pick-all'), n = list.filter(c => selected.has(c.id)).length;
  all.checked = n > 0 && n === list.length; all.indeterminate = n > 0 && n < list.length;
  const picked = checks.filter(c => selected.has(c.id)), bulk = $('#bulk');
  bulk.replaceChildren(...(picked.length ? [h('strong', null, `${picked.length} selected`),
    h('button', { class: 'btn small', type: 'button', onclick: () => { for (const c of picked) again(c); selected.clear(); drawRows(); } }, 'Check again'),
    h('button', { class: 'btn small', type: 'button', 'data-copy': toMarkdown(picked) }, 'Copy as Markdown'),
    h('button', { class: 'btn small', type: 'button', onclick: async () => saveFile('freepratique-checks.json', (await Promise.all(picked.map(c => getReport(c.id)))).filter(Boolean)) }, 'Download JSON'),
    picked.length > 1 ? holdButton(`Hold to remove ${picked.length}`, () => remove(picked.map(c => c.id))) : h('button', { class: 'btn small', type: 'button', onclick: () => remove(picked.map(c => c.id)) }, 'Remove')] : []));
  if (focus ?? had.open) body.querySelector<HTMLElement>(focus ? `[data-pick="${focus}"]` : `[data-open="${had.open}"]`)?.focus({ preventScroll: true });
}

/** The checks started together from one package.json. While any of them is still waiting, the list shows how far the run is. */
let run = new Set<string>();
function drawRun() {
  const box = document.querySelector('#run'); if (!box) return;
  const mine = checks.filter(c => run.has(c.id)), busy = (c: Check) => c.state === 'queued' || c.state === 'running';
  const left = checks.filter(busy).length, total = mine.length, done = mine.filter(c => !busy(c)).length;
  if (!total && !left) { box.replaceChildren(); return; }
  const going = left > 0, stop = going ? h('button', { class: 'btn small', type: 'button', onclick: () => { for (const c of checks.filter(busy)) cancel(c); } }, 'Stop the rest') : null;
  // Counted, never estimated: finished checks out of the ones that were started together. The line stays when the run ends, so the list below does not jump.
  box.replaceChildren(h('div', { class: 'run' }, h('p', null, total ? (going ? `Checked ${done} of ${total}` : `All ${total} checked`) : `${left} still to check`), stop,
    total ? h('div', { class: 'track', role: 'progressbar', 'aria-label': 'Checks finished', 'aria-valuemin': '0', 'aria-valuemax': total, 'aria-valuenow': done }, h('i', { style: `transform:scaleX(${done / total})` })) : null));
}

/* ---------- package.json ---------- */
function drawManifest() {
  document.title = 'Check a package.json | FreePratique';
  const area = h('textarea', { class: 'field', id: 'manifest', rows: '12', spellcheck: 'false', placeholder: '{\n  "dependencies": { "axios": "^1.13.0" }\n}', 'aria-describedby': 'found' }), found = h('div', { id: 'found', 'aria-live': 'polite' });
  let wanted: Wanted[] = [];
  const start = () => { run = new Set([...wanted].reverse().map(w => add(w.name, w.from).id)); area.value = ''; try { sessionStorage.removeItem('fp:draft'); } catch { /* nothing kept */ } filters = { ...filters, verdict: 'all', q: '', sort: 'verdict', down: true }; go('/check?view=all'); next(); };
  const SHOW = 12;
  const read = () => {
    try { sessionStorage.setItem('fp:draft', area.value); } catch { /* not kept */ }
    wanted = []; area.removeAttribute('aria-invalid'); found.replaceChildren();
    if (!area.value.trim()) { found.append(h('h2', null, 'What will be checked'), h('p', { class: 'soft' }, 'Nothing yet. The list of packages appears here as soon as the file is in the box. No check starts until you press the button.')); return; }
    try {
      const r = readDependencies(area.value); wanted = r.wanted;
      const row = (w: Wanted) => h('li', null, h('b', null, w.name), h('span', null, `${w.from} → latest`));
      const list = h('ul', { class: 'preview' }, wanted.slice(0, SHOW).map(row));
      found.append(h('h2', null, `${wanted.length} ${wanted.length === 1 ? 'package' : 'packages'} will be checked`), h('p', { class: 'soft' }, `Each one from the ${r.installed ? 'version you have installed' : 'lowest version its range allows'} to the latest. They run one after another.`), list);
      if (wanted.length > SHOW) { const more = h('button', { class: 'btn small', type: 'button', onclick: () => { list.append(...wanted.slice(SHOW).map(row)); more.remove(); } }, `Show ${wanted.length - SHOW} more`); found.append(h('p', { class: 'tools' }, more)); }
      if (wanted.length + checks.length > MAX) found.append(h('p', { class: 'bad' }, `Only the newest ${MAX} checks are kept, so older ones will be dropped.`));
      if (r.skipped.length) found.append(h('details', null, h('summary', null, `${r.skipped.length} will be skipped`), h('ul', { class: 'bullets' }, r.skipped.map(s => h('li', null, `${s.name}: ${s.why}`)))));
      if (wanted.length) found.append(h('button', { class: 'btn main', type: 'button', onclick: start }, `Check ${wanted.length} ${wanted.length === 1 ? 'update' : 'updates'}`));
    } catch (e) { area.setAttribute('aria-invalid', 'true'); found.append(h('h2', null, 'This file cannot be read'), h('p', { class: 'bad' }, (e as Error).message)); }
  };
  area.addEventListener('input', debounce(read, 200));
  const take = async (f?: File | null) => { if (!f) return; if (f.size >= 20_000_000) { toast('That file is too large to be a package.json or a lockfile.'); return; } area.value = await f.text(); read(); };
  const file = h('input', { type: 'file', accept: '.json,application/json', class: 'sr', id: 'file', onchange: () => void take(file.files?.[0]) });
  const drop = h('div', { class: 'drop' }, h('label', { for: 'manifest' }, 'Paste the file, or drop it here'), area, h('div', { class: 'tools' }, file, h('label', { class: 'btn', for: 'file' }, 'Choose a file'), h('button', { class: 'btn', type: 'button', onclick: () => { area.value = ''; read(); area.focus(); } }, 'Clear')));
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.setAttribute('data-over', ''); });
  drop.addEventListener('dragleave', () => drop.removeAttribute('data-over'));
  drop.addEventListener('drop', e => { e.preventDefault(); drop.removeAttribute('data-over'); void take(e.dataTransfer?.files[0]); });
  try { area.value = sessionStorage.getItem('fp:draft') ?? ''; } catch { /* empty */ }
  main.replaceChildren(h('div', { class: 'paste' }, h('header', null, h('h1', { class: 'title', tabindex: '-1' }, 'Check a whole package.json'), h('p', { class: 'soft' }, 'You can also paste a package-lock.json, which knows the exact versions you have. The file stays in this browser. Only package names and versions are sent, to npm and osv.dev. If you use private packages, delete their names first.')), drop, found));
  read();
}

/* ---------- the form: names from npm, then real versions ---------- */
const NPM = 'https://registry.npmjs.org';
let looking: AbortController | undefined, loaded = '', picks: string[] = [], at = -1;
const order = (a: string, b: string) => compareVersions(parseVersion(a)!, parseVersion(b)!);
const validName = (s: string) => s.length <= 214 && /^(?:@[a-z0-9~_-][a-z0-9._~-]*\/)?[a-z0-9~_-][a-z0-9._~-]*$/i.test(s);
function problem(text: string) { const p = $('#problem'); p.textContent = text; p.hidden = !text; if (text) nameBox.setAttribute('aria-invalid', 'true'); else nameBox.removeAttribute('aria-invalid'); }
function showHints(list: string[]) {
  picks = list; at = -1; hints.hidden = !list.length; nameBox.setAttribute('aria-expanded', String(list.length > 0)); nameBox.removeAttribute('aria-activedescendant');
  hints.replaceChildren(...list.map((n, i) => h('li', { role: 'option', id: `hint-${i}`, 'aria-selected': 'false', onmousedown: (e: Event) => { e.preventDefault(); choose(n); } }, n)));
}
function choose(n: string) { nameBox.value = n; showHints([]); void loadVersions(); }
/** npm's search matches whole words, so half-typed names of common packages are completed from this list first. */
const COMMON = 'react react-dom next vue nuxt svelte astro angular express fastify koa hono @nestjs/core axios got node-fetch undici ws socket.io lodash underscore ramda dayjs moment date-fns uuid nanoid zod joi yup ajv typescript tslib esbuild vite webpack rollup parcel babel-loader @babel/core eslint prettier jest vitest mocha chai cypress playwright puppeteer tailwindcss postcss autoprefixer sass styled-components @emotion/react redux @reduxjs/toolkit zustand mobx jotai @tanstack/react-query react-router-dom react-hook-form framer-motion three d3 chart.js prisma @prisma/client drizzle-orm mongoose mongodb pg mysql2 redis ioredis sequelize typeorm knex dotenv cors helmet body-parser cookie-parser jsonwebtoken bcrypt passport multer nodemailer sharp chalk commander yargs inquirer ora debug rimraf glob minimist semver fs-extra cross-env concurrently nodemon pm2 winston pino openai @anthropic-ai/sdk langchain ai @google/genai stripe aws-sdk @aws-sdk/client-s3 firebase @supabase/supabase-js graphql @apollo/client @trpc/server cheerio marked dompurify immer rxjs classnames clsx swr lucide-react @sentry/nextjs @sentry/node'.split(' ');
const suggest = debounce(async () => {
  const q = nameBox.value.trim(); looking?.abort();
  if (q.length < 2 || document.activeElement !== nameBox) { showHints([]); return; }
  const near = COMMON.filter(n => n !== q && n.startsWith(q.toLowerCase())).slice(0, 5);
  showHints(near);
  looking = new AbortController();
  try { const r = await fetch(`${NPM}/-/v1/search?text=${encodeURIComponent(q)}&size=7`, { signal: looking.signal }); const d = await r.json() as { objects: { package: { name: string } }[] }; if (nameBox.value.trim() === q && document.activeElement === nameBox) showHints([...new Set([...near, ...d.objects.map(o => o.package.name).filter(n => n !== q && n.includes(q.toLowerCase()))])].slice(0, 7)); } catch { /* suggestions are optional */ }
}, 250);
/** Every normal release and the newest previews. Some packages have thousands of previews, which would hide the rest. */
function fill(box: HTMLSelectElement, all: string[], keep: (string | undefined)[], latest: string) {
  const must = new Set(keep.filter(v => v !== undefined && parseVersion(v)) as string[]), here = new Set(all);
  const plain = all.filter(v => !v.includes('-')), pre = all.filter(v => v.includes('-')).filter((v, i) => i < 100 || must.has(v));
  const option = (v: string) => h('option', { value: v }, v === latest ? `${v} (latest)` : v);
  const gone = [...must].filter(v => !here.has(v));
  box.replaceChildren(...gone.map(v => h('option', { value: v }, v)), ...plain.map(option), ...(pre.length ? [h('optgroup', { label: 'Previews' }, pre.map(option))] : []));
}
async function loadVersions(want: { from?: string | undefined; to?: string | undefined } = {}) {
  const name = nameBox.value.trim();
  if (!validName(name) || (name === loaded && !want.to)) return;
  loaded = name; problem('');
  for (const s of [fromBox, toBox]) { s.disabled = true; s.replaceChildren(h('option', { value: '' }, 'Loading…')); }
  const plain = () => { fromBox.replaceChildren(h('option', { value: '' }, 'Previous')); toBox.replaceChildren(h('option', { value: '' }, 'Latest')); };
  try {
    const r = await fetch(`${NPM}/${name.replace('/', '%2f')}`, { headers: { accept: 'application/vnd.npm.install-v1+json' } });
    if (loaded !== name) return;
    if (r.status === 404) { plain(); problem(`npm has no package called "${name}". Check the spelling.`); loaded = ''; return; }
    if (!r.ok) throw new Error();
    const d = await r.json() as { versions: Record<string, unknown>; 'dist-tags': Record<string, string> };
    if (loaded !== name) return;
    const all = Object.keys(d.versions).filter(v => parseVersion(v)).sort((a, b) => order(b, a)), latest = d['dist-tags'].latest ?? all[0]!;
    fill(toBox, all, [latest, want.to], latest); toBox.value = want.to && parseVersion(want.to) ? want.to : latest;
    const olds = (from?: string) => {
      const old = previousVersion(Object.keys(d.versions), toBox.value), pick = from && parseVersion(from) ? from : old;
      fill(fromBox, all.filter(v => order(v, toBox.value) < 0), [old, pick], latest); if (pick) fromBox.value = pick; fromBox.disabled = !pick;
    };
    olds(toBox.value === want.to ? want.from : undefined);
    toBox.onchange = () => olds(); toBox.disabled = false;
  } catch { if (loaded === name) { loaded = ''; plain(); } }
}
nameBox.addEventListener('input', () => { problem(''); if (loaded && nameBox.value.trim() !== loaded) { loaded = ''; for (const [s, t] of [[fromBox, 'Previous'], [toBox, 'Latest']] as const) { s.disabled = true; s.replaceChildren(h('option', { value: '' }, t)); } } suggest(); });
nameBox.addEventListener('change', () => void loadVersions());
nameBox.addEventListener('blur', () => showHints([]));
nameBox.addEventListener('keydown', e => {
  if (hints.hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + picks.length) % picks.length; [...hints.children].forEach((c, i) => c.setAttribute('aria-selected', String(i === at))); nameBox.setAttribute('aria-activedescendant', `hint-${at}`); }
  else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); choose(picks[at]!); }
  else if (e.key === 'Escape') { e.stopPropagation(); showHints([]); }
});
form.addEventListener('submit', e => {
  e.preventDefault(); showHints([]);
  if (send.hasAttribute('data-busy')) return;
  let name = nameBox.value.trim(), to = toBox.value || undefined, from = fromBox.value || undefined;
  const i = name.indexOf('@', 1); if (i > 0) { to = name.slice(i + 1); from = undefined; name = name.slice(0, i); }
  if (!name) { problem('Type a package name first, such as axios.'); nameBox.focus(); return; }
  if (!validName(name)) { problem(`"${name}" is not a valid npm package name.`); nameBox.focus(); return; }
  if (loaded !== name) { if (i < 0) from = to = undefined; }
  const c = add(name, from, to); go(`${link(c)}#${c.id}`); next();
});

/* ---------- moving between views without reloading ---------- */
const start = $<HTMLTemplateElement>('#start').content;
function go(url: string) { history.pushState(null, '', url); route(true); }
function route(moved = false) {
  const q = new URLSearchParams(location.search), p = q.get('p');
  open = undefined; edited = false;
  if (p) {
    view = 'one';
    const from = q.get('from') ?? undefined, to = q.get('to') ?? undefined;
    // An address without a version means "the latest", so an older saved answer must not be shown for it.
    const c = byId(location.hash.slice(1)) ?? (validName(p) ? add(p, from, to) : undefined);
    if (!c) { view = 'start'; main.replaceChildren(start.cloneNode(true)); problem(`"${p}" is not a valid npm package name.`); }
    else { open = c.id; if (location.hash) history.replaceState(null, '', link(c)); if (nameBox.value !== p || (c.to && toBox.value !== c.to)) { nameBox.value = p; loaded = ''; void loadVersions(c); } void drawOne(moved); next(); }
  } else if (q.get('view') === 'all') { view = 'all'; void drawAll(); }
  else if (q.get('new') === 'manifest') { view = 'manifest'; drawManifest(); }
  else { view = 'start'; document.title = $('#start').dataset.title!; main.replaceChildren(start.cloneNode(true)); }
  $('.work').dataset.view = view;
  if (view !== 'all') run = new Set();
  drawRecent();
  if (moved) { scrollTo(0, 0); if (view !== 'one') main.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }); }
}
document.addEventListener('click', e => {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-open], a[data-go], a[data-view]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  e.preventDefault(); go(a.getAttribute('href')!);
});
addEventListener('popstate', () => route(true));
addEventListener('pagehide', () => { saveChecks(checks, removed); for (const id of undoable) void dropReport(id); });
// Another tab changed the list: take over what it finished and what it removed.
addEventListener('storage', e => {
  if (e.key !== KEY) return;
  try {
    const was = JSON.parse(e.oldValue ?? '[]') as Check[], now = JSON.parse(e.newValue ?? '[]') as Check[], ids = new Set(now.map(c => c.id));
    const dropped = new Set(was.filter(c => !ids.has(c.id)).map(c => c.id));
    checks = checks.filter(c => c.id === running || !dropped.has(c.id));
    checks.push(...now.filter(c => !byId(c.id) && !removed.has(c.id) && c.state !== 'queued' && c.state !== 'running')); checks.sort((a, b) => b.at - a.at);
    drawRecent(); if (view === 'all') drawRows();
  } catch { /* unreadable: ignore */ }
});
setTimeout(() => void tidyReports(() => [...checks, ...loadChecks()].map(c => c.id).concat([...undoable])), 4000);
const keys = $<HTMLInputElement>('#keys');
try { keys.checked = localStorage.getItem('fp:keys') !== 'off'; } catch { /* stays on */ }
keys.addEventListener('change', () => { try { localStorage.setItem('fp:keys', keys.checked ? 'on' : 'off'); } catch { /* for this visit only */ } });
addEventListener('keydown', e => {
  if (!keys.checked || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || (e.target as Element).closest('input:not([type=checkbox]), textarea, select')) return;
  if (e.key === '/') { e.preventDefault(); nameBox.focus(); nameBox.select(); }
  else if (e.key === 'a') go('/check?view=all');
  else if (e.key === 'm') go('/check?new=manifest');
  else if ((e.key === 'j' || e.key === 'k') && view === 'one') {
    const all = [...document.querySelectorAll<HTMLElement>('.change > summary')], i = all.indexOf(document.activeElement as HTMLElement), n = all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'j' ? 1 : -1)))];
    n?.focus({ preventScroll: true }); n?.scrollIntoView({ block: 'center' });
  }
});
// Being offline is said once, calmly, at the top. Saved results keep working.
const offline = () => { $('#offline').hidden = navigator.onLine; };
addEventListener('online', () => { offline(); next(); }); addEventListener('offline', offline); offline();
document.addEventListener('click', e => { if ((e.target as Element).closest('[data-focus]')) { nameBox.focus(); nameBox.scrollIntoView({ block: 'center' }); } });
route(); next();
