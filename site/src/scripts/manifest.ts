/** Reads a pasted package.json into packages that can be checked, and says why the rest cannot. */
export interface Wanted { name: string; from: string }
export function readDependencies(text: string): { wanted: Wanted[]; skipped: { name: string; why: string }[] } {
  let m: Record<string, unknown>;
  try { m = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>; } catch { throw new Error('This is not valid JSON. Paste the whole package.json file.'); }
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
