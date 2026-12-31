import { sameBytes } from './bytes.ts';
import { codeHints, logHints } from './hints.ts';
import { manifests, namedByManifest, readCode, relativeLoads, type CodeFile, type Facts } from './live.ts';
import { matchUnits } from './match.ts';
import { parseSource } from './parse.ts';
import { modulePower, readPowers } from './powers.ts';
import { compareCode, compareOtherFiles, comparePackage, describingFields } from './rules.ts';
import type { Comparison, Finding, PackageSnapshot, Power, Unit } from './types.ts';
import { makeIds, readUnits } from './units.ts';

/** Bytes of code read in one check. Unchanged files are only read once. */
const MAX_TOTAL = 150 * 1024 * 1024;
const targets = (v: unknown, depth = 0): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' && depth < 12 ? Object.values(v).flatMap(x => targets(x, depth + 1)) : []);

/** Compares two releases already in memory. Does not use the network. */
export function compareSnapshots(before: PackageSnapshot, after: PackageSnapshot): Comparison {
  // If a file is named after a version, a version in the code can decide which file is loaded. Then it has to count as a change.
  const versions = [before.version, after.version], named = [before, after].some(p => [...p.files.keys()].some(f => versions.some(v => v && f.includes(v))));
  const same = (path: string) => sameBytes(before.files.get(path)?.bytes, after.files.get(path)?.bytes);
  const ids = makeIds(), said = new Set<string>();
  // Code in unchanged files is only needed to recognise copies of it that turn up somewhere else.
  const kept = new Set<string>();

  let spent = 0;
  /** Reads one file completely and lets go of its syntax tree before the next one is opened. */
  const reader = (pkg: PackageSnapshot) => (bytes: Uint8Array, path: string, module: boolean): Facts => {
    const facts: Facts = { loads: [], texts: [], readsItself: false, powers: [], units: [], shape: 'unread' };
    // Reading is what takes time and memory. Past the limit, the rest is reported as not read.
    if ((spent += bytes.length) > MAX_TOTAL) return { ...facts, why: 'the package has more code than can be read in one check' };
    const parsed = parseSource(bytes, path, module);
    if (!parsed.ok) return { ...facts, why: parsed.why };
    try {
      Object.assign(facts, relativeLoads(parsed.tree));
      facts.powers = readPowers(parsed.tree, parsed.source, path);
      const { units, shape } = readUnits(parsed.tree, parsed.source, path, { name: pkg.name, version: named ? '' : pkg.version }, ids, same(path));
      if (same(path)) for (const u of units) kept.add(u.deep); else Object.assign(facts, { units, shape });
    } catch (e) { if (!(e instanceof RangeError)) throw e; facts.why = 'the code is nested too deeply'; }
    return facts;
  };
  const old = readCode(before, reader(before), said), now = readCode(after, reader(after), said, old);

  const unread: Comparison['unread'] = [], oldShapes = new Map<string, string>(), newShapes = new Map<string, string>();
  const collect = (files: Map<string, CodeFile>, shapes: Map<string, string>) => {
    const units: Unit[] = [];
    for (const f of files.values()) if (!same(f.path)) { shapes.set(f.path, f.why ? 'unread' : f.shape); if (!f.why) for (const u of f.units) units.push(u); }
    return units;
  };
  const oldUnits = collect(old, oldShapes), newUnits = collect(now, newShapes), changed = newShapes.size;
  for (const f of now.values()) if (f.why && !same(f.path)) unread.push({ file: f.path, why: f.why });

  const changes = matchUnits(oldUnits, newUnits, kept);
  const powersOf = (files: Map<string, CodeFile>) => { const out: Power[] = []; for (const f of files.values()) if (f.live) for (const p of f.powers) out.push(p); return out; };
  const can = powersOf(now), had = powersOf(old);
  // "imports" in package.json can give a powerful module another name.
  for (const [pkg, list] of [[before, had], [after, can]] as const) for (const m of manifests(pkg)) for (const t of targets(m.imports)) { const p = modulePower(t); if (p) list.push({ ...p, file: 'package.json', line: 1, text: t }); }
  const findings = [...comparePackage(before, after), ...compareCode(had, can)];
  const kinds = new Set(can.map(p => p.kind));
  for (const t of namedByManifest(after)) said.add(t);
  // Descriptions and comments are not code, unless the package reads them and runs text as code.
  if (kinds.has('dynamic-code')) {
    const fields = [...said].some(t => t.endsWith('package.json')) ? describingFields(before.manifest, after.manifest) : [];
    if (fields.length) findings.push({ rule: 'own-text', level: 'note', message: `changes ${fields.slice(0, 5).map(f => `"${f}"`).join(', ')} in package.json, which this code reads`, file: 'package.json' });
    for (const f of now.values()) if (f.live && f.readsItself && !same(f.path) && !f.why && oldShapes.get(f.path) === f.shape) findings.push({ rule: 'own-text', level: 'note', message: 'changes only comments or formatting, but in a file that can read its own text', file: f.path });
  }

  // Statements are matched wherever they are, so a different order or place shows no change. It can still change what happens.
  const told = new Set(changes.flatMap(c => c.places.map(p => p.file)));
  const moved = [...new Set([...oldShapes.keys(), ...newShapes.keys()])].filter(p => oldShapes.get(p) !== newShapes.get(p) && !told.has(p) && !unread.some(u => u.file === p));
  if (moved.length) findings.push({ rule: 'moved-code', level: 'note', message: moved.length === 1 ? 'has the same code in a different order or place' : `has the same code in a different order or place in ${moved.length} files`, file: moved[0]!, ...(moved.length > 1 ? { evidence: moved.slice(0, 8).join(', ') } : {}) } satisfies Finding);

  const other = compareOtherFiles(before, after, p => old.has(p) || now.has(p), said, kinds.has('process') || kinds.has('dynamic-code'));
  unread.push(...other.unread); findings.push(...other.findings);
  findings.sort((a, b) => Number(b.level === 'stop') - Number(a.level === 'stop'));
  // Code that arrives in one piece would match nearly every sign, and there is nothing it could have fixed.
  const firstCode = !old.size && now.size > 0, hints = firstCode ? [] : [...logHints(before, after), ...codeHints(changes)];
  return { changes, findings, unread, hints, ...(firstCode ? { firstCode } : {}), stats: { codeFiles: now.size, codeFilesChanged: changed, otherFilesChanged: other.count } };
}
