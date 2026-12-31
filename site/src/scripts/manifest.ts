import { readLock } from '../../../src/lock.ts';

/** Reads a pasted package.json or package-lock.json into packages that can be checked, and says why the rest cannot. */
export interface Wanted { name: string; from: string }
export function readDependencies(text: string): { wanted: Wanted[]; skipped: { name: string; why: string }[]; /** The versions come from a lockfile. */ installed?: true } {
  let m: Record<string, unknown>;
  try { m = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>; } catch { throw new Error('This is not valid JSON. Paste the whole package.json file.'); }
  if (m && typeof m === 'object' && typeof m.lockfileVersion === 'number') return readInstalled(text, m);
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('This is not a package.json file.');
  const wanted = new Map<string, Wanted>(), skipped: { name: string; why: string }[] = [];
  let any = false;
  for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const deps = m[group];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, range] of Object.entries(deps as Record<string, unknown>)) {
      any = true;
      const v = /^[\^~=]?\s*v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?:\+[\w.-]+)?$/.exec(String(range).trim())?.[1];
      if (v) wanted.set(name, { name, from: v }); else skipped.push({ name, why: `"${String(range)}" does not name one exact version` });
    }
  }
  for (const group of ['peerDependencies', 'workspaces']) if (m[group]) skipped.push({ name: group, why: group === 'workspaces' ? 'paste the package.json of each workspace on its own' : 'these are installed by the app that uses this package' });
  if (!any) throw new Error('This file lists no dependencies.');
  return { wanted: [...wanted.values()], skipped };
}

/** A lockfile knows the exact version that is installed. Only the project's own dependencies are taken, not everything they pull in. */
function readInstalled(text: string, m: Record<string, unknown>): { wanted: Wanted[]; skipped: { name: string; why: string }[]; installed: true } {
  const all = m.packages as Record<string, Record<string, unknown>> | undefined, root = all?.[''];
  if (!all || !root) throw new Error('This lockfile is from npm 6 or older. Paste the package.json instead.');
  const known = new Set(readLock(text).packages.filter(p => p.from === undefined || p.from.startsWith('https://registry.npmjs.org/')).map(p => `${p.name}@${p.version}`));
  const wanted: Wanted[] = [], skipped: { name: string; why: string }[] = [];
  for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) for (const key of Object.keys((root[group] ?? {}) as object)) {
    const p = all[`node_modules/${key}`], name = String(p?.name ?? key), from = String(p?.version ?? '');
    if (known.has(`${name}@${from}`)) wanted.push({ name, from }); else skipped.push({ name: key, why: p ? 'it does not come from the npm registry' : 'it is not installed' });
  }
  if (!wanted.length && !skipped.length) throw new Error('This file lists no dependencies.');
  return { wanted, skipped, installed: true };
}
