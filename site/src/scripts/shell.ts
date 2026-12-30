import { h } from './dom.ts';

const dialog = document.querySelector<HTMLDialogElement>('#palette')!, input = document.querySelector<HTMLInputElement>('#palette-input')!, list = document.querySelector<HTMLUListElement>('#palette-list')!;
interface Item { label: string; hint: string; go: string }
const PAGES: Item[] = [
  ['Check an update', '/check'], ['Check a package.json', '/check?new=manifest'], ['All my checks', '/check?view=all'], ['How it works', '/how-it-works'], ['Every rule', '/rules'],
  ['Research: how late npm audit hears of fixes', '/research'], ['The order of decisions', '/how-it-works#answer'], ['Docs', '/docs'], ['Command line', '/docs#command-line'], ['Exit codes', '/docs#exit-codes'], ['JSON result', '/docs#json'], ['Use as a library', '/docs#library'], ['Changelog', '/changelog'], ['Privacy', '/privacy'], ['About the author, Rahul Choudhary', '/about'], ['Home', '/'],
].map(([label, go]) => ({ label: label!, go: go!, hint: 'Page' }));

function saved(): Item[] {
  try { return (JSON.parse(localStorage.getItem('fp:checks') ?? '[]') as { name: string; from?: string; to?: string; verdict?: string }[]).filter(c => c.verdict && c.from && c.to).slice(0, 20)
    .map(c => ({ label: `${c.name} ${c.from} → ${c.to}`, hint: c.verdict!, go: `/check?p=${encodeURIComponent(c.name)}&from=${encodeURIComponent(c.from!)}&to=${encodeURIComponent(c.to!)}` })); } catch { return []; }
}
let items: Item[] = [], at = 0;
function render() {
  const q = input.value.trim().toLowerCase();
  items = [...PAGES, ...saved()].filter(i => q.split(/\s+/).every(w => i.label.toLowerCase().includes(w)));
  if (/^(?:@[\w.~-]+\/)?[\w.~-]+$/.test(q)) items.push({ label: `Check the latest update of ${q}`, hint: 'Package', go: `/check?p=${encodeURIComponent(q)}` });
  at = 0;
  list.replaceChildren(...items.map((i, n) => h('li', { role: 'option', id: `pal-${n}`, onclick: () => visit(i), onmousemove: () => { if (at !== n) { at = n; mark(); } } }, h('span', null, i.label), h('small', null, i.hint))), ...(items.length ? [] : [h('li', { role: 'option', 'aria-disabled': 'true' }, 'Nothing matches. Try a package name, such as axios.')]));
  mark();
}
function mark() { [...list.children].forEach((c, n) => c.setAttribute('aria-selected', String(n === at && items.length > 0))); input.setAttribute('aria-activedescendant', `pal-${at}`); list.children[at]?.scrollIntoView({ block: 'nearest' }); }
/** A link within the current page does not reload it, so the window has to be closed first. */
function visit(i: Item) { dialog.close(); location.href = i.go; }
/** A window grows out of the control that opened it: its transform origin is put at the middle of that control. */
function from(box: HTMLDialogElement, opener?: Element | null) {
  const o = opener?.getBoundingClientRect(), b = box.getBoundingClientRect();
  if (o?.width) { box.style.setProperty('--ox', `${o.left + o.width / 2 - b.left}px`); box.style.setProperty('--oy', `${o.top + o.height / 2 - b.top}px`); }
  else { box.style.removeProperty('--ox'); box.style.removeProperty('--oy'); }
}
function open(opener: Element | null = document.querySelector('.find')) { if (dialog.open) return; input.value = ''; render(); dialog.showModal(); from(dialog, opener); }

input.addEventListener('input', render);
input.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; mark(); } }
  if (e.key === 'Enter' && items[at]) { e.preventDefault(); visit(items[at]!); }
});
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (dialog.open) dialog.close(); else { sheet.close(); open(); } } });
if (/Mac|iPhone|iPad/.test(navigator.userAgent)) document.querySelector('.find kbd')!.textContent = '⌘ K';

/* The phone menu is a modal dialog: the browser keeps the focus inside it, closes it on Escape and hands the focus back. */
const sheet = document.querySelector<HTMLDialogElement>('#menu')!, openers = [...document.querySelectorAll<HTMLElement>('[data-menu]')];
const told = () => { for (const o of openers) o.setAttribute('aria-expanded', String(sheet.open)); };
sheet.addEventListener('close', told);
sheet.addEventListener('click', e => { const t = e.target as Element; if (t === sheet || t.closest('[data-shut], a')) sheet.close(); });
matchMedia('(min-width: 56.01rem)').addEventListener('change', e => { if (e.matches) sheet.close(); });
document.addEventListener('click', e => {
  const t = (e.target as Element).closest<HTMLElement>('[data-menu], [data-palette]');
  if (!t) return;
  e.preventDefault();
  if (t.matches('[data-palette]')) { const inside = sheet.contains(t); sheet.close(); open(inside ? null : t); }
  else if (sheet.open) sheet.close(); else { sheet.showModal(); from(sheet, t); told(); }
});

/* ---------- one marker that glides ---------- */
const calm = matchMedia('(prefers-reduced-motion: reduce)');
interface Box { left: number; top: number; width: number; height: number }
/** Moves a marker to a new place. The edge that leads goes first and the other one catches up. Only its transform changes. */
function glide(mark: HTMLElement, to: (home: Box) => Box, move = true) {
  const was = mark.getBoundingClientRect();
  for (const a of mark.getAnimations()) a.cancel();
  mark.style.transform = 'none';
  const home = mark.getBoundingClientRect(), goal = to(home);
  if (!home.width || !home.height) return;
  const at = (b: Box) => `translate(${b.left - home.left}px, ${b.top - home.top}px) scale(${b.width / home.width}, ${b.height / home.height})`;
  mark.style.transform = at(goal);
  if (!move || calm.matches || !was.width || !was.height) return;
  const left = Math.min(was.left, goal.left), top = Math.min(was.top, goal.top);
  const both = { left, top, width: Math.max(was.left + was.width, goal.left + goal.width) - left, height: Math.max(was.top + was.height, goal.top + goal.height) - top };
  mark.animate([{ transform: at(was) }, { transform: at(both), offset: .45 }, { transform: at(goal) }], { duration: 280, easing: 'cubic-bezier(.3, .7, .2, 1)' });
}
const under = (a: Element) => (home: Box): Box => { const r = a.getBoundingClientRect(); return { left: r.left, width: r.width, top: home.top, height: home.height }; };
const beside = (a: Element) => (home: Box): Box => { const r = a.getBoundingClientRect(); return { left: home.left, width: home.width, top: r.top, height: r.height }; };

/* Main navigation: the marker follows the pointer and the keyboard focus, then goes back to the page you are on. */
const bar = document.querySelector<HTMLElement>('.bar nav')!;
const own = bar.querySelector<HTMLElement>('.mark'), marker = own ?? bar.appendChild(h('i', { class: 'mark' }));
const back = () => { if (own) glide(own, home => home); else marker.removeAttribute('data-on'); };
for (const a of bar.querySelectorAll('a')) {
  const go = () => { const shown = !!own || marker.hasAttribute('data-on'); marker.setAttribute('data-on', ''); glide(marker, under(a), shown); };
  a.addEventListener('pointerenter', go); a.addEventListener('focus', go);
}
bar.addEventListener('pointerleave', back);
bar.addEventListener('focusout', e => { if (!bar.contains(e.relatedTarget as Node | null)) back(); });
addEventListener('pageshow', e => { if (e.persisted) back(); });

/* The yellow button opens a small panel with one field. On the checker, where the form is already on the page, it puts the focus there. Any modified click is a normal link. */
const quick = document.querySelector<HTMLDialogElement>('#quick')!;
document.addEventListener('click', e => {
  const t = (e.target as Element).closest<HTMLElement>('[data-quick]');
  if (!t || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || (e as MouseEvent).button) return;
  const own = document.querySelector<HTMLInputElement>('#ask #name');
  if (own) { if (!own.offsetParent) return; e.preventDefault(); own.focus(); own.scrollIntoView({ block: 'center' }); return; }
  e.preventDefault();
  // The panel hangs under the bar and shares its right edge.
  const r = (t.closest('.bar') ?? t).getBoundingClientRect();
  quick.style.setProperty('--qy', `${r.bottom + 8}px`); quick.style.setProperty('--qx', `${Math.max(8, document.documentElement.clientWidth - r.right)}px`);
  quick.querySelector('input')!.value = ''; quick.showModal(); from(quick, t); t.setAttribute('aria-expanded', 'true');
});
quick.addEventListener('click', e => { if (e.target === quick) quick.close(); });
quick.addEventListener('close', () => document.querySelector('[data-quick]')?.setAttribute('aria-expanded', 'false'));
quick.querySelector('form')!.addEventListener('submit', e => { const box = quick.querySelector('input')!; box.value = box.value.trim(); if (!box.value) { e.preventDefault(); box.focus(); } });

/* The top bar gets its shadow once the page has moved under it. A watcher, not a scroll listener. */
const top = document.querySelector<HTMLElement>('.top')!, sky = document.querySelector('#sky');
if (sky) new IntersectionObserver(([e]) => top.toggleAttribute('data-scrolled', !e!.isIntersecting)).observe(sky);

/* A sticky index marks the section that is being read, with the same gliding marker. */
for (const rail of document.querySelectorAll<HTMLElement>('[data-spy]')) {
  const links = new Map([...rail.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')].map(a => [a.hash.slice(1), a] as const));
  const seen = new Set<string>(), order = [...links.keys()], list = rail.querySelector<HTMLElement>('ol, ul')!, line = list.appendChild(h('i', { class: 'mark', 'aria-hidden': 'true' }));
  let now: HTMLAnchorElement | undefined;
  // Beside the text the index is a column; on a phone it is one scrolling strip.
  const place = (move: boolean) => { if (now) glide(line, getComputedStyle(list).display === 'flex' ? under(now) : beside(now), move); };
  const mark = () => {
    const id = order.find(i => seen.has(i)), a = id ? links.get(id) : undefined;
    if (!a || a === now) return;
    now?.removeAttribute('aria-current'); a.setAttribute('aria-current', 'location');
    const first = !now; now = a; rail.setAttribute('data-glide', ''); place(!first);
    if (rail.scrollWidth > rail.clientWidth) rail.scrollTo({ left: a.offsetLeft - rail.clientWidth / 2 + a.offsetWidth / 2, behavior: calm.matches ? 'auto' : 'smooth' });
  };
  const watch = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) seen.add(e.target.id); else seen.delete(e.target.id); mark(); }, { rootMargin: '-18% 0px -55% 0px' });
  for (const id of order) { const el = document.getElementById(id); if (el) watch.observe(el); }
  new ResizeObserver(() => place(false)).observe(rail);
}

/* A quick filter over rows that are already on the page. Without JavaScript every row simply stays visible. */
for (const box of document.querySelectorAll<HTMLElement>('[data-filter]')) {
  const scope = document.querySelector<HTMLElement>(box.dataset.filter!)!, input = box.querySelector<HTMLInputElement>('input')!, count = box.querySelector<HTMLElement>('[data-count]'), kinds = [...box.querySelectorAll<HTMLButtonElement>('[data-kind]')];
  const rows = [...scope.querySelectorAll<HTMLElement>('[data-row]')], none = scope.querySelector<HTMLElement>('[data-empty]');
  let kind = 'all';
  const draw = () => {
    const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let n = 0;
    for (const r of rows) { const on = (kind === 'all' || r.dataset.row === kind) && words.every(w => r.textContent!.toLowerCase().includes(w)); r.hidden = !on; if (on) n++; }
    for (const g of scope.querySelectorAll<HTMLElement>('[data-group]')) g.hidden = !g.querySelector('[data-row]:not([hidden])');
    if (none) none.hidden = n > 0;
    if (count) count.textContent = n === rows.length ? `All ${n} shown` : `${n} of ${rows.length} shown`;
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', e => { if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = ''; draw(); } });
  for (const b of kinds) b.addEventListener('click', () => { kind = b.dataset.kind!; for (const k of kinds) k.setAttribute('aria-pressed', String(k === b)); draw(); });
  scope.querySelector('[data-clear]')?.addEventListener('click', () => { input.value = ''; kind = 'all'; for (const k of kinds) k.setAttribute('aria-pressed', String(k.dataset.kind === 'all')); draw(); input.focus(); });
  box.hidden = false; draw();
}

document.addEventListener('click', async e => {
  const b = (e.target as Element).closest<HTMLButtonElement>('[data-copy]');
  if (!b) return;
  const was = b.textContent;
  try { await navigator.clipboard.writeText(b.dataset.copy!); b.textContent = 'Copied'; } catch { b.textContent = 'Copy failed'; }
  setTimeout(() => { b.textContent = was; }, 1600);
});
