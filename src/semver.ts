export interface Version { nums: [number, number, number]; pre: string[] }

export function parseVersion(v: string): Version | undefined {
  const m = /^(\d{1,15})\.(\d{1,15})\.(\d{1,15})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(v);
  return m ? { nums: [+m[1]!, +m[2]!, +m[3]!], pre: m[4] ? m[4].split('.') : [] } : undefined;
}

export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) { const d = a.nums[i]! - b.nums[i]!; if (d) return d; }
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length; // 1.0.0-beta comes before 1.0.0
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) return +x - +y;
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** The release just below `version`. Skips pre-releases unless `version` is one itself or there is nothing else. */
export function previousVersion(all: string[], version: string, times: Record<string, string> = {}): string | undefined {
  const target = parseVersion(version);
  if (!target) return undefined;
  // 0.0.0-canary-<hash> builds have no order of their own, so the publishing time decides.
  const kind = (v: Version) => (/^0,0,0$/.test(v.nums.join()) && v.pre.length ? /^[a-z]{4,}(?=-|$)/i.exec(v.pre[0]!)?.[0] ?? '' : undefined);
  const own = kind(target), at = Date.parse(times[version] ?? '');
  if (own !== undefined && at) {
    const older = all.filter(s => { const v = parseVersion(s); return v && kind(v) === own && Date.parse(times[s] ?? '') < at; });
    if (older.length) return older.reduce((a, b) => (Date.parse(times[b]!) > Date.parse(times[a]!) ? b : a));
  }
  let best: { v: Version; s: string } | undefined;
  for (const s of all) {
    const v = parseVersion(s);
    if (!v || (v.pre.length && !target.pre.length) || compareVersions(v, target) >= 0) continue;
    if (!best || compareVersions(v, best.v) > 0) best = { v, s };
  }
  return best?.s ?? (target.pre.length ? undefined : all.filter(s => { const v = parseVersion(s); return v?.pre.length && compareVersions(v, target) < 0; }).sort((a, b) => compareVersions(parseVersion(b)!, parseVersion(a)!))[0]);
}
