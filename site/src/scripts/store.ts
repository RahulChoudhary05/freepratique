import type { Report, Verdict } from '../../../src/index.ts';

export interface Check {
  id: string; name: string; from?: string | undefined; to?: string | undefined;
  state: 'queued' | 'running' | 'done' | 'same' | 'failed';
  verdict?: Verdict | undefined; reason?: string | undefined; stops?: number | undefined; at: number;
  /** The rules that gave this answer. */
  rules?: number | undefined;
  /** The earlier answer, kept until a new one has really arrived. */
  old?: Omit<Check, 'old' | 'id' | 'name'> | undefined;
  /** How often this check was cut off by the page closing or crashing. */
  cut?: number | undefined;
}
export const KEY = 'fp:checks', MAX = 1000;

/** Saved checks live in this browser only: the list in localStorage, full reports in IndexedDB. */
export function loadChecks(): Check[] {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Check[];
    return Array.isArray(all) ? all.filter(c => c && typeof c.name === 'string' && typeof c.id === 'string').map(resume) : [];
  } catch { return []; }
}
/** Interrupted work starts again once. A package that takes the page down twice must not do so on every visit. */
function resume(c: Check): Check {
  if (c.state !== 'running') return c;
  const cut = (c.cut ?? 0) + 1;
  if (cut < 2) return { ...c, state: 'queued', cut };
  return c.old ? { ...c, ...c.old, old: undefined, cut: 0 } : { ...c, state: 'failed', cut: 0, reason: 'This check was cut off twice. The package may be too large for this browser.' };
}
/** Another open tab may have saved checks of its own. They are kept, unless they were removed here. */
export function saveChecks(checks: Check[], removed: ReadonlySet<string>) {
  try {
    const mine = new Set(checks.map(c => c.id));
    const others = (JSON.parse(localStorage.getItem(KEY) ?? '[]') as Check[]).filter(c => !mine.has(c.id) && !removed.has(c.id));
    localStorage.setItem(KEY, JSON.stringify([...checks, ...others].slice(0, MAX)));
  } catch { /* private mode or full: the page still works */ }
}

const memory = new Map<string, Report>();
const db = new Promise<IDBDatabase | undefined>(done => {
  try { const r = indexedDB.open('freepratique', 1); r.onupgradeneeded = () => r.result.createObjectStore('reports'); r.onsuccess = () => done(r.result); r.onerror = r.onblocked = () => done(undefined); } catch { done(undefined); }
});
export async function putReport(id: string, report: Report) { memory.set(id, report); try { (await db)?.transaction('reports', 'readwrite').objectStore('reports').put(report, id); } catch { /* kept in memory */ } }
export async function getReport(id: string): Promise<Report | undefined> {
  const hit = memory.get(id); if (hit) return hit;
  const d = await db; if (!d) return undefined;
  return new Promise(done => { try { const r = d.transaction('reports').objectStore('reports').get(id); r.onsuccess = () => { if (r.result) memory.set(id, r.result as Report); done(r.result as Report | undefined); }; r.onerror = () => done(undefined); } catch { done(undefined); } });
}
export async function dropReport(id: string) { memory.delete(id); try { (await db)?.transaction('reports', 'readwrite').objectStore('reports').delete(id); } catch { /* nothing to remove */ } }
/** Deletes stored reports that no saved check points to any more. */
export async function tidyReports(keep: () => Iterable<string>) {
  const d = await db; if (!d) return;
  try {
    const box = d.transaction('reports', 'readwrite').objectStore('reports'), r = box.getAllKeys();
    r.onsuccess = () => { const live = new Set<unknown>(keep()); for (const k of r.result) if (!live.has(k)) box.delete(k); };
  } catch { /* tried again next time */ }
}
