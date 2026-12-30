import { h } from './dom.ts';

/**
 * A version picker drawn in the site's own style, on top of a real <select>.
 * The select stays in the page and keeps the value, so the form works the same with or without this.
 * Touch devices keep the native select: the system picker is better on a phone than anything drawn here.
 */
export function versionPicker(select: HTMLSelectElement, other: HTMLSelectElement, otherName: string) {
  if (!('showPopover' in HTMLElement.prototype) || matchMedia('(pointer: coarse)').matches) return;
  const label = document.querySelector<HTMLElement>(`label[for="${select.id}"]`);
  const id = `${select.id}-pick`;
  if (label) label.id = `${select.id}-label`;
  const button = h('button', { type: 'button', class: 'field num vbtn', id: `${id}-btn`, 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': `${id}-list`, 'aria-labelledby': `${select.id}-label ${id}-btn` });
  const filter = h('input', { class: 'field num', type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': `${id}-list`, 'aria-autocomplete': 'list', 'aria-label': `Filter versions for ${label?.textContent ?? 'this field'}`, placeholder: 'Type to filter, e.g. 2.1', autocomplete: 'off', spellcheck: 'false' });
  const list = h('div', { class: 'vlist', id: `${id}-list`, role: 'listbox', 'aria-labelledby': `${select.id}-label`, tabindex: '-1' });
  const count = h('p', { class: 'vcount', role: 'status' });
  const pop = h('div', { class: 'vp', id, popover: 'auto' }, filter, list, count);
  select.classList.add('sr'); select.tabIndex = -1; select.setAttribute('aria-hidden', 'true');
  select.after(button); document.body.append(pop);
  label?.addEventListener('click', e => { e.preventDefault(); button.focus(); });

  /** The button always says what the select holds. */
  const sync = () => { button.textContent = select.selectedOptions[0]?.textContent ?? ''; button.disabled = select.disabled; if (select.disabled && pop.matches(':popover-open')) pop.hidePopover(); };
  new MutationObserver(sync).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  select.addEventListener('change', sync); sync();

  let rows: HTMLElement[] = [], at = -1;
  const shown = () => rows.filter(r => !r.hidden);
  const mark = (row: HTMLElement | undefined, scroll = true) => {
    for (const r of rows) r.removeAttribute('data-at');
    at = row ? rows.indexOf(row) : -1;
    if (row) { row.setAttribute('data-at', ''); filter.setAttribute('aria-activedescendant', row.id); if (scroll) row.scrollIntoView({ block: 'nearest' }); } else filter.removeAttribute('aria-activedescendant');
  };
  const choose = (row: HTMLElement) => {
    const changed = select.value !== row.dataset.v; select.value = row.dataset.v!;
    pop.hidePopover();
    if (changed) { select.dispatchEvent(new Event('input', { bubbles: true })); select.dispatchEvent(new Event('change', { bubbles: true })); }
  };
  /** Rows are built from the select each time, grouped by major version. A thousand rows are built in a few milliseconds. */
  const build = () => {
    const groups = new Map<string, HTMLElement>(); rows = [];
    list.replaceChildren();
    for (const o of select.options) {
      const v = o.value; if (!v) continue;
      const major = /^\d+/.exec(v)?.[0] ?? '', pre = v.includes('-'), latest = (o.textContent ?? '').endsWith('(latest)'), there = other.value === v, mine = select.value === v;
      let g = groups.get(major);
      if (!g) { g = h('div', { role: 'group', 'aria-label': `Version ${major}` }, h('p', { class: 'vhead', 'aria-hidden': 'true' }, `Version ${major}`)); groups.set(major, g); list.append(g); }
      const row = h('div', { role: 'option', id: `${id}-${rows.length}`, 'aria-selected': String(mine), 'data-v': v }, h('span', { class: 'vnum' }, v),
        latest ? h('span', { class: 'vtag latest' }, 'latest') : null, pre ? h('span', { class: 'vtag' }, 'pre-release') : null, there ? h('span', { class: 'vtag there' }, otherName) : null);
      rows.push(row); g.append(row);
    }
    // Newest major first, also when a major has only pre-releases.
    list.append(...[...groups].sort((x, y) => Number(y[0]) - Number(x[0])).map(g => g[1]));
    rows = [...list.querySelectorAll<HTMLElement>('[role=option]')]; rows.forEach((r, i) => { r.id = `${id}-${i}`; });
  };
  const narrow = () => {
    const q = filter.value.trim().toLowerCase().replace(/^v/, '');
    for (const r of rows) r.hidden = q !== '' && !(r.dataset.v!.startsWith(q) || (q.length > 1 && r.dataset.v!.includes(q)));
    for (const g of list.children) (g as HTMLElement).hidden = !g.querySelector('[role=option]:not([hidden])');
    const left = shown();
    count.textContent = left.length ? (q ? `${left.length} of ${rows.length} versions` : `${rows.length} versions`) : 'No version matches. Try fewer characters.';
    mark(q ? left[0] : (rows.find(r => r.getAttribute('aria-selected') === 'true') ?? left[0]));
  };
  /** Under the field if there is room, above it if not, and never past the window edge. */
  const place = () => {
    const r = button.getBoundingClientRect(), gap = 6, edge = 8, width = Math.max(r.width, 336);
    const below = innerHeight - r.bottom - gap - edge, above = r.top - gap - edge, up = below < 280 && above > below;
    pop.style.width = `${width}px`; pop.style.left = `${Math.max(edge, Math.min(r.left, document.documentElement.clientWidth - width - edge))}px`;
    pop.style.top = up ? 'auto' : `${r.bottom + gap}px`; pop.style.bottom = up ? `${innerHeight - r.top + gap}px` : 'auto';
    pop.style.maxHeight = `${Math.min(432, up ? above : below)}px`; pop.toggleAttribute('data-up', up);
  };
  const open = (typed = '') => { if (button.disabled || pop.matches(':popover-open')) return; build(); filter.value = typed; place(); pop.showPopover(); filter.focus({ preventScroll: true }); narrow(); };

  button.addEventListener('click', () => open());
  button.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
    // Type-ahead: a digit typed on the closed field opens the list already filtered.
    else if (/^[\dv.]$/i.test(e.key)) { e.preventDefault(); open(e.key); }
  });
  pop.addEventListener('toggle', e => {
    const is = (e as ToggleEvent).newState === 'open'; button.setAttribute('aria-expanded', String(is));
    if (!is && (document.activeElement === filter || document.activeElement === document.body)) button.focus();
  });
  filter.addEventListener('input', narrow);
  filter.addEventListener('keydown', e => {
    const left = shown(), i = left.indexOf(rows[at]!), go = (n: number) => { e.preventDefault(); mark(left[Math.max(0, Math.min(left.length - 1, n))]); };
    if (e.key === 'ArrowDown') go(i + 1); else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'PageDown') go(i + 8); else if (e.key === 'PageUp') go(i - 8);
    else if (e.key === 'Home' && e.ctrlKey) go(0); else if (e.key === 'End' && e.ctrlKey) go(left.length - 1);
    else if (e.key === 'Home' && !filter.value) go(0); else if (e.key === 'End' && !filter.value) go(left.length - 1);
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[at] && !rows[at]!.hidden) choose(rows[at]!); }
    else if (e.key === 'Tab') pop.hidePopover();
  });
  list.addEventListener('click', e => { const row = (e.target as Element).closest<HTMLElement>('[role=option]'); if (row) choose(row); });
  list.addEventListener('pointermove', e => { const row = (e.target as Element).closest<HTMLElement>('[role=option]'); if (row && rows[at] !== row) mark(row, false); });
  // The list belongs to its field: it moves along with it, and closes only when the field leaves the window.
  const follow = () => {
    if (!pop.matches(':popover-open')) return;
    const r = button.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) pop.hidePopover(); else place();
  };
  addEventListener('resize', follow); addEventListener('scroll', follow, { passive: true });
}
