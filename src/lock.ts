import { PratiqueError } from './errors.ts';
import { NPM } from './registry.ts';
import { compareVersions, parseVersion } from './semver.ts';
import type { Finding } from './types.ts';

/** One package as a lockfile pins it. */
export interface Locked { name: string; version: string; /** Where it is downloaded from, if the file says so. */ from?: string; integrity?: string }
export type LockKind = 'npm' | 'yarn' | 'pnpm' | 'bun';
export interface Lock { kind: LockKind; packages: Locked[] }
export interface LockChange { name: string; to: string; /** Missing when the project did not have this package before. */ from?: string }
export interface LockComparison {
  changes: LockChange[]; removed: string[];
  /** Signs that the lockfile itself was edited by hand. */
  findings: Finding[];
  /** Packages from somewhere else than the registry. Their names are not sent to anybody. */
  elsewhere: Locked[];
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : undefined);
const locked = (name: string, version: string, from?: string, integrity?: string): Locked => ({ name, version, ...(from ? { from } : {}), ...(integrity ? { integrity } : {}) });
/** "foo@^1.0.0" and "@s/foo@npm:1.0.0" as name and the rest. */
function split(spec: string): [string, string] { const at = spec.indexOf('@', 1); return at < 0 ? [spec, ''] : [spec.slice(0, at), spec.slice(at + 1)]; }

/** Reads package-lock.json, npm-shrinkwrap.json, yarn.lock, pnpm-lock.yaml or bun.lock. The format is told by the contents, not the name. */
export function readLock(text: string): Lock {
  const s = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  // Newer versions of pnpm keep two documents in one file: its own tools first, then the project, which can be written as JSON.
  const parts = s.split(/^---[ \t]*$/m).filter(d => d.trim());
  if (parts.length > 1) {
    const locks = parts.map(readLock);
    if (locks.some(l => l.kind !== 'pnpm')) throw new PratiqueError('The lockfile holds several documents of different kinds.');
    return { kind: 'pnpm', packages: locks.flatMap(l => l.packages) };
  }
  if (/^\s*\{/.test(s)) {
    let data: unknown;
    // bun writes a comma after the last item, which plain JSON does not allow.
    try { data = JSON.parse(s.replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, m => (m === ',' ? '' : m))); } catch { throw new PratiqueError('The lockfile is not valid JSON.'); }
    // pnpm writes its lockfile version as text, npm and bun as a number.
    if (isObject(data) && typeof data.lockfileVersion === 'string') return { kind: 'pnpm', packages: pnpmJson(isObject(data.packages) ? data.packages : {}) };
    if (isObject(data) && isObject(data.packages) && Object.values(data.packages).some(Array.isArray)) return { kind: 'bun', packages: bun(data.packages) };
    if (isObject(data) && isObject(data.packages) && data.lockfileVersion !== undefined) return { kind: data.workspaces === undefined ? 'npm' : 'bun', packages: npm(data.packages) };
    if (isObject(data) && data.lockfileVersion !== undefined) return { kind: 'npm', packages: isObject(data.dependencies) ? npmOld(data.dependencies) : [] };
  } else if (/^lockfileVersion:/m.test(s)) return { kind: 'pnpm', packages: pnpm(s) };
  else if (/^# yarn lockfile v1$/m.test(s) || /^__metadata:/m.test(s)) return { kind: 'yarn', packages: yarn(s) };
  throw new PratiqueError('This is not a lockfile this tool knows. It reads package-lock.json, yarn.lock, pnpm-lock.yaml and bun.lock.');
}

function npm(packages: Json): Locked[] {
  const out: Locked[] = [];
  for (const [path, p] of Object.entries(packages)) {
    const at = path.lastIndexOf('node_modules/');
    // Links are the project's own folders, and a bundled package arrives inside the one that ships it.
    if (at < 0 || !isObject(p) || p.link === true || p.inBundle === true) continue;
    out.push(locked(str(p.name) ?? path.slice(at + 13), str(p.version) ?? '', str(p.resolved), str(p.integrity)));
  }
  return out;
}
/** npm 6 and older. */
function npmOld(deps: Json, depth = 0): Locked[] {
  if (depth > 200) throw new PratiqueError('The lockfile is nested too deeply.');
  return Object.entries(deps).flatMap(([key, p]) => {
    if (!isObject(p)) return [];
    const inner = isObject(p.dependencies) ? npmOld(p.dependencies, depth + 1) : [], v = str(p.version) ?? '';
    if (p.bundled === true) return inner;
    const [name, version] = v.startsWith('npm:') ? split(v.slice(4)) : [key, v];
    return [parseVersion(version) ? locked(name, version, str(p.resolved), str(p.integrity)) : locked(name, version, version), ...inner];
  });
}
function bun(packages: Json): Locked[] {
  return Object.values(packages).flatMap(p => {
    if (!Array.isArray(p) || typeof p[0] !== 'string') return [];
    const [name, version] = split(p[0]);
    if (/^(?:workspace|link|root):/.test(version)) return [];
    return [parseVersion(version) ? locked(name, version, str(p[1]), str(p[3])) : locked(name, version, version)];
  });
}

const bare = (s: string) => s.trim().replace(/^(['"])(.*)\1$/, '$2');
/** Written as foo@1.0.0, /foo@1.0.0(peer@2.0.0) or, by old versions, /foo/1.0.0_peer@2.0.0. */
function pnpmKey(key: string): Locked | undefined {
  const id = key.replace(/\(.*$/, ''), old = /^\/((?:@[^/]+\/)?[^/@]+)\/(\d[^_/]*)/.exec(id);
  const [name, version] = old ? [old[1]!, old[2]!] : split(id.replace(/^\//, ''));
  if (/^(?:link|workspace):/.test(version)) return undefined;
  return parseVersion(version) ? locked(name, version) : locked(name, version || id, version || id);
}
function pnpmJson(packages: Json): Locked[] {
  return Object.entries(packages).flatMap(([key, p]) => {
    const l = pnpmKey(key), r = { ...(isObject(p) ? p : {}), ...(isObject(p) && isObject(p.resolution) ? p.resolution : {}) } as Json; if (!l) return [];
    const from = str(r.tarball) ?? str(r.repo) ?? l.from;
    return [locked(l.name, l.version, from, str(r.integrity))];
  });
}
function pnpm(s: string): Locked[] {
  const out: Locked[] = [];
  let inside = false, last: Locked | undefined;
  for (const line of s.split('\n')) {
    if (/^\S/.test(line)) { inside = line.startsWith('packages:'); last = undefined; continue; }
    if (!inside) continue;
    const key = /^ {2}(\S.*):(?: \{\})?$/.exec(line)?.[1];
    if (key) {
      last = pnpmKey(bare(key)); if (last) out.push(last);
    } else if (last && /^ {4}resolution:/.test(line)) {
      const part = (k: string) => bare(new RegExp(`\\b${k}: ('[^']*'|"[^"]*"|[^,}\\s]+)`).exec(line)?.[1] ?? '');
      if (part('integrity')) last.integrity = part('integrity');
      const from = part('tarball') || part('repo'); if (from) last.from = from;
    }
  }
  return out;
}
function yarn(s: string): Locked[] {
  const out: Locked[] = [];
  for (const block of s.split(/\n(?=\S)/)) {
    const [head = '', ...body] = block.split('\n');
    if (!head.endsWith(':') || head.startsWith('#') || head.startsWith('__metadata')) continue;
    const value = (k: string) => { const l = body.find(x => new RegExp(`^ {2}${k}:? `).test(x)); return l === undefined ? undefined : bare(l.replace(/^ {2}\w+:? /, '')); };
    const version = value('version') ?? '', resolution = value('resolution');
    if (resolution !== undefined) { // yarn 2 and later
      const [name, how] = split(resolution);
      if (/^(?:workspace|link|portal|patch):/.test(how)) continue; // the project's own code; a patched package is also listed as itself
      const clean = /^npm:([^:]+)(?:::.*)?$/.exec(how)?.[1];
      out.push(clean && parseVersion(clean) ? locked(name, clean, /::.*__archiveUrl=([^&]+)/.exec(how)?.[1]?.replace(/%([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))), value('checksum')) : locked(name, version, how));
      continue;
    }
    const [key, range] = split(bare(head.slice(0, -1).split(/,\s*/)[0]!)), name = range.startsWith('npm:') ? split(range.slice(4))[0] : key;
    if (/^(?:link|file):/.test(range) && !value('resolved')) { if (range.startsWith('file:')) out.push(locked(name, version, range)); continue; }
    out.push(locked(name, version, value('resolved'), value('integrity')));
  }
  return out;
}

/** Yarn's own address for npm serves the same packages. */
const MIRRORS = ['https://registry.npmjs.org', 'https://registry.yarnpkg.com'];
function origin(address: string): string | undefined { try { const u = new URL(address); return u.origin === 'null' ? undefined : u.origin; } catch { return undefined; } }
/** A hash list such as "sha512-abc sha1-def", by kind. yarn writes "10c0/abc", where the front part names its own settings. */
const hashes = (s = '') => new Map(s.split(/\s+/).filter(Boolean).map(h => { const i = h.search(/[-/]/); return i < 0 ? ['', h] as const : [h.slice(0, i), h.slice(i + 1).replace(/\?.*$/, '')] as const; }));

/** A folder of the project itself. Its code is in the same repository, so it is reviewed there. */
const local = (p: Locked) => /^(?:file|link|portal):/.test(p.from ?? p.version) && !/\.(?:tgz|tar|tar\.gz)$/i.test(p.from ?? p.version);

/** Says what an update of a lockfile really changes, and whether the file itself looks edited by hand. Does not use the network. */
export function compareLocks(a: Lock, b: Lock, registry = NPM): LockComparison {
  const [before, after] = [a, b].map(l => ({ ...l, packages: l.packages.filter(p => !local(p)) })) as [Lock, Lock];
  const own = new Set(registry === NPM ? MIRRORS : [origin(registry) ?? registry]);
  const outside = (p: Locked) => (p.from !== undefined && !own.has(origin(p.from) ?? '')) || !parseVersion(p.version);
  const place = (p: Locked) => (p.from === undefined ? '' : origin(p.from) ?? 'a folder or a git address');
  const id = (p: Locked) => `${p.name}@${p.version}`;
  const old = new Map<string, Locked[]>(), usual = new Set(before.packages.filter(outside).map(p => `${p.name}\0${place(p)}`)), hosts = new Set(before.packages.map(place));
  for (const p of before.packages) { const l = old.get(id(p)); if (l) l.push(p); else old.set(id(p), [p]); }

  const findings = new Map<string, Finding>(), elsewhere = new Map<string, Locked>(), fresh = new Map<string, Set<string>>();
  const fromNpm = new Set(before.packages.filter(p => !outside(p)).map(p => p.name));
  const report = (rule: string, level: Finding['level'], p: Locked, message: string, evidence?: string) => { findings.set(`${rule}\0${id(p)}`, { rule, level, message, file: 'lockfile', ...(evidence ? { evidence } : {}) }); };
  for (const p of after.packages) {
    const twins = old.get(id(p)) ?? [];
    if (twins.some(o => o.from === p.from && o.integrity === p.integrity)) continue;
    // The same version is the same archive for ever, so its hash can never change.
    const now = hashes(p.integrity), clash = twins.length > 0 && twins.every(o => [...hashes(o.integrity)].some(([k, h]) => now.has(k) && now.get(k) !== h));
    if (clash) report('lock-hash', 'stop', p, `gives ${id(p)} another hash than before, although the version is the same`, p.integrity);
    else if (twins.some(o => o.integrity) && !p.integrity) report('lock-no-hash', 'note', p, `no longer has a hash for ${id(p)}, so a changed download would not be noticed`);
    if (outside(p)) {
      const where = place(p);
      // A company registry that was in use before is normal. A new place is not, and neither is a package that moves away from npm.
      if (!usual.has(`${p.name}\0${where}`) && (fromNpm.has(p.name) || !origin(p.from ?? '') || !hosts.has(where))) report('lock-address', 'stop', p, `takes ${p.name} from a place this project did not use before`, p.from ?? p.version);
      if (!twins.length || clash) elsewhere.set(id(p), p);
      continue;
    }
    if (p.from) {
      const path = decodeURIComponent(new URL(p.from).pathname), base = p.name.replace(/^@[^/]+\//, '');
      if (!path.endsWith(`/${p.name}/-/${base}-${p.version.replace(/\+.*$/, '')}.tgz`)) report('lock-other', 'stop', p, `says ${id(p)}, but downloads something else`, p.from);
    }
    if (!twins.length) fresh.set(p.name, (fresh.get(p.name) ?? new Set()).add(p.version));
  }

  const has = (l: Lock) => { const m = new Map<string, Set<string>>(); for (const p of l.packages) if (parseVersion(p.version)) m.set(p.name, (m.get(p.name) ?? new Set()).add(p.version)); return m; };
  const was = has(before), is = has(after), order = (x: string, y: string) => compareVersions(parseVersion(x)!, parseVersion(y)!);
  const changes: LockChange[] = [];
  for (const [name, versions] of fresh) for (const to of [...versions].sort(order)) {
    const all = [...was.get(name) ?? []].sort(order), gone = all.filter(v => !is.get(name)!.has(v)), pool = gone.length ? gone : all;
    // The version it most likely replaces: the closest one below, or else the closest one above.
    const from = pool.filter(v => order(v, to) < 0).at(-1) ?? pool[0];
    changes.push({ name, to, ...(from ? { from } : {}) });
  }
  return { changes: changes.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)), removed: [...was.keys()].filter(n => !is.has(n)).sort(), findings: [...findings.values()].sort((a, b) => Number(b.level === 'stop') - Number(a.level === 'stop')), elsewhere: [...elsewhere.values()] };
}
