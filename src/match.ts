import type { CodeChange, Unit } from './types.ts';

const totals = new WeakMap<Unit, number>();
const length = (u: Unit) => { let n = totals.get(u); if (n === undefined) { n = 0; for (const c of u.words.values()) n += c; totals.set(u, n); } return n; };
/** How alike two units are, from 0 to 1, by the words they share (Dice coefficient). */
export function similarity(a: Unit, b: Unit): number {
  const total = length(a) + length(b);
  let shared = 0;
  for (const [w, n] of b.words) shared += Math.min(n, a.words.get(w) ?? 0);
  return total ? (2 * shared) / total : 1;
}

const push = <K>(m: Map<K, Unit[]>, k: K, u: Unit) => { const l = m.get(k); if (l) l.push(u); else m.set(k, [u]); };
const place = (u: Unit) => `${u.file}\0${u.name}`;

/**
 * Pairs every unit of the old release with the new one, across the whole package, so moved and renamed files
 * do not look like new code. Exact matches first, then same place, then most alike.
 * `kept` holds the fingerprints of code in files that did not change at all.
 */
export function matchUnits(before: Unit[], after: Unit[], kept: ReadonlySet<string> = new Set()): CodeChange[] {
  const oldHashes = new Set(kept), newHashes = new Set(kept);
  for (const u of before) oldHashes.add(u.deep);
  for (const u of after) newHashes.add(u.deep);
  const used = new Set<Unit>(), same = new Set<Unit>();

  // Exact matches: prefer the same place, then the same file, then anywhere.
  for (const key of [place, (u: Unit) => u.file, () => '']) {
    const index = new Map<string, Unit[]>();
    for (let i = before.length - 1; i >= 0; i--) { const o = before[i]!; if (!used.has(o)) push(index, `${o.deep}\0${key(o)}`, o); }
    for (const u of after) {
      if (same.has(u)) continue;
      const hit = index.get(`${u.deep}\0${key(u)}`)?.pop();
      if (hit) { used.add(hit); same.add(u); }
    }
  }

  // An extra copy of code that already shipped is not new code, but it can still replace something at its place.
  let left = after.filter(u => !same.has(u));
  const free = before.filter(u => !used.has(u));
  const pairs = new Map<Unit, Unit>(), taken = new Set<Unit>();
  const pair = (o: Unit, n: Unit) => { pairs.set(n, o); taken.add(o); };

  const byPlace = new Map<string, Unit[]>(), byName = new Map<string, Unit[]>(), byFile = new Map<string, Unit[]>();
  for (const o of free) { push(byPlace, place(o), o); push(byName, o.name, o); push(byFile, o.file, o); }
  // Comparing everything with everything takes minutes on generated code. Past the budget, code is listed as added and removed instead.
  let budget = 12_000_000;
  const heads = new Map<Unit[], number>();
  const open = (list: Unit[] | undefined, max: number, n: Unit): Unit[] => {
    if (!list || budget <= 0) return [];
    let i = heads.get(list) ?? 0; while (i < list.length && taken.has(list[i]!)) i++; heads.set(list, i);
    const pool: Unit[] = [];
    for (; i < list.length && pool.length < max; i++) if (!taken.has(list[i]!)) pool.push(list[i]!);
    budget -= pool.length * (n.words.size + 1); // the work it takes to compare them
    return pool;
  };
  for (const n of left) {
    const pool = open(byPlace.get(place(n)), 60, n);
    const best = pool.length > 1 ? closest(pool, n, 0) : pool[0];
    if (best) pair(best, n);
  }
  left = left.filter(n => !oldHashes.has(n.deep) || pairs.has(n));
  for (const [index, key, least] of [[byName, (u: Unit) => u.name, 0.5], [byFile, (u: Unit) => u.file, 0.6]] as const) {
    for (const n of left) {
      if (pairs.has(n)) continue;
      const best = closest(open(index.get(key(n)), 400, n), n, least);
      if (best) pair(best, n);
    }
  }

  const news = new Set(left);
  const goneSet = new Set(free.filter(o => !taken.has(o) && !newHashes.has(o.deep)));
  const inside = (u: Unit, set: Set<Unit>): boolean => u.children.some(c => set.has(c) || inside(c, set));
  const out: CodeChange[] = [];
  const at = (u: Unit) => [{ file: u.file, line: u.line }];
  for (const n of left) {
    const o = pairs.get(n);
    if (!o) out.push({ type: 'added', name: n.name, places: at(n), after: n.text });
    else if (o.own !== n.own) out.push({ type: 'changed', name: n.name, places: at(n), before: o.text, after: n.text });
    // Same outside, different inside: an inner function already reports it, unless they only swapped places.
    else if (o.deep !== n.deep && !inside(n, news) && !inside(o, goneSet)) out.push({ type: 'rearranged', name: n.name, places: at(n), before: o.text, after: n.text });
  }
  for (const o of goneSet) out.push({ type: 'removed', name: o.name, places: at(o), before: o.text });
  // Logic first; import and export lines last.
  const rank = (c: CodeChange) => (/^(?:import |exports?\b)/.test(c.name) ? 4 : 0) + ['changed', 'rearranged', 'added', 'removed'].indexOf(c.type);
  return group(out).sort((a, b) => rank(a) - rank(b));
}

function closest(pool: Unit[], n: Unit, least: number): Unit | undefined {
  let best: Unit | undefined, score = least;
  for (const o of pool) {
    // Two units of very different length cannot be alike, whatever words they hold.
    const a = length(o), b = length(n); if (a + b > 0 && (2 * Math.min(a, b)) / (a + b) < score) continue;
    const s = similarity(o, n); if (s > score || (!best && s === score)) { best = o; score = s; }
  }
  return best;
}

/** The same edit often ships several times (CommonJS, ESM, source). Show it once, with every place. */
function group(changes: CodeChange[]): CodeChange[] {
  const seen = new Map<string, CodeChange>();
  const plain = (s?: string) => (s ?? '').replace(/\s+/g, ' ');
  for (const c of changes) {
    const key = [c.type, plain(c.before), plain(c.after)].join('\0');
    const first = seen.get(key);
    if (first) { for (const p of c.places) first.places.push(p); } else seen.set(key, c);
  }
  return [...seen.values()];
}
