import { sameBytes, utf8 } from './bytes.ts';
import { childrenOf, fixedText, isNode, NOT_JS, type N } from './parse.ts';
import type { Manifest, PackageSnapshot, Power, Unit } from './types.ts';

const CODE = /\.(?:js|cjs|mjs|ts|cts|mts)$/i;
export const TYPES = /\.d\.(?:[\w-]+\.)?[cm]?ts$/i;
/** Folders that normally never run in a user's app. They count anyway as soon as real code loads them. */
export const ASIDE = /(?:^|\/)(?:tests?|__tests__|__mocks__|spec|docs?|examples?|fixtures|benchmarks?|bench)\/|\.(?:test|spec|bench|stories)\.[cm]?[jt]s$/i;

/** What is kept of a file once it has been read. Its syntax tree is not: the trees of a large package would need gigabytes. */
export interface Facts {
  /** Set when the file could not be read completely. */
  why?: string;
  loads: string[]; texts: string[]; /** It can look at its own source, comments included. */ readsItself: boolean; powers: Power[]; units: Unit[]; shape: string;
}
export interface CodeFile extends Facts { path: string; bytes: Uint8Array; module: boolean; live: boolean }

/** Finds every file Node could run as code, and which of them real code can reach. Texts in live code are added to `said`. */
export function readCode(pkg: PackageSnapshot, read: (bytes: Uint8Array, path: string, module: boolean) => Facts, said: Set<string>, reuse?: Map<string, CodeFile>): Map<string, CodeFile> {
  const out = new Map<string, CodeFile>();
  // Windows and macOS find logo.png under the name LOGO.PNG as well.
  const byName = new Map([...pkg.files.keys()].map(p => [p.toLowerCase(), p]));
  /** Every file a path could mean. Loaders differ in which one they take first, so all of them count. */
  const find = (path: string) => candidates(path).flatMap(c => byName.get(c.toLowerCase()) ?? []);
  const kinds = new Map<string, unknown>();
  /** What the nearest package.json above a file says in a field. */
  const nearest = (path: string): boolean => {
    for (let dir = path; ;) {
      const cut = dir.lastIndexOf('/'); dir = cut < 0 ? '' : dir.slice(0, cut);
      const own = dir ? `${dir}/package.json` : 'package.json';
      if (pkg.files.has(own)) { if (!kinds.has(own)) kinds.set(own, field(pkg, own, 'type')); return kinds.get(own) === 'module'; }
      if (!dir) return pkg.manifest.type === 'module';
    }
  };
  const open = (path: string): CodeFile | undefined => {
    const known = out.get(path); if (known) return known;
    const f = pkg.files.get(path); if (!f) return undefined;
    const twin = reuse?.get(path), module = nearest(path);
    const code: CodeFile = { ...(twin && twin.module === module && sameBytes(twin.bytes, f.bytes) ? twin : read(f.bytes, path, module)), path, bytes: f.bytes, module, live: false };
    out.set(path, code);
    return code;
  };
  const queue: CodeFile[] = [];
  const reach = (path: string, command = false) => {
    const c = open(path); if (!c || c.live) return;
    // A web page or stylesheet can be an entry point too. If it is not JavaScript, Node cannot run it. A command can still be a shell script.
    if (!command && !CODE.test(path) && c.why === NOT_JS) { out.delete(path); return; }
    c.live = true; queue.push(c);
  };

  for (const path of pkg.files.keys()) if (CODE.test(path) && !TYPES.test(path)) { if (ASIDE.test(path)) open(path); else reach(path); }
  for (const { path, command } of declared(pkg)) for (const p of find(path)) if (!p.endsWith('.json')) reach(p, command);
  const aside = [...pkg.files.keys()].filter(p => ASIDE.test(p) && CODE.test(p) && !TYPES.test(p));
  for (;;) {
    while (queue.length) {
      const c = queue.pop()!;
      for (const t of c.texts) said.add(t);
      for (const spec of c.loads) {
        const base = resolve(c.path, spec);
        const inner = base ? byName.get(`${base}/package.json`.toLowerCase()) : undefined, main = inner && field(pkg, inner, 'main');
        // require('./data.txt') runs data.txt as code, whatever its name says.
        for (const hit of [...find(base), ...(typeof main === 'string' ? find(resolve(inner!, main)) : [])]) if (!/\.(?:json|node|wasm)$/i.test(hit)) reach(hit);
      }
    }
    // A path can also be put together, as in join(__dirname, 'test', 'x.js'). A folder and file named in live code count as loaded.
    for (const p of aside) {
      if (out.get(p)?.live) continue;
      const low = p.toLowerCase(), bare = low.replace(/\.[^./]+$/, ''), parts = low.split('/'), file = parts.pop()!;
      if ([low, bare].some(x => said.has(x) || said.has(`${pkg.name.toLowerCase()}/${x}`)) || (said.has(file) && parts.every(d => said.has(d)))) reach(p);
    }
    if (!queue.length) break;
  }
  return out;
}

/** The path a relative import points to, inside the package. */
function resolve(from: string, spec: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const p of spec.split(/[\\/]/)) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p); }
  return parts.join('/');
}

const candidates = (p: string) => {
  const whole = p.replace(/^\.\//, '').replace(/\/$/, ''), out: string[] = [];
  // An import can carry a query, as in './x.js?v=1'. The file is x.js.
  for (const b of new Set([whole, whole.replace(/[?#].*$/, '')])) out.push(b, `${b}.js`, `${b}.cjs`, `${b}.mjs`, `${b}.json`, `${b}.node`, `${b}/index.js`, `${b}/index.cjs`, `${b}/index.mjs`);
  return out;
};

function field(pkg: PackageSnapshot, path: string, name: string): unknown {
  try { return (JSON.parse(utf8(pkg.files.get(path)!.bytes).replace(/^\uFEFF/, '')) as Record<string, unknown> | null)?.[name]; } catch { return undefined; }
}

/** Files that package.json asks for by their own name, in lower case. */
export const namedByManifest = (pkg: PackageSnapshot): string[] => declared(pkg).filter(d => !d.star).map(d => d.path.toLowerCase());
/** Files that install scripts start, also when a script leaves out the ending. */
export function installFiles(pkg: PackageSnapshot): Set<string> {
  const byName = new Map([...pkg.files.keys()].map(p => [p.toLowerCase(), p]));
  return new Set(declared(pkg).filter(d => d.install).flatMap(d => candidates(d.path.replace(/\\/g, '/')).flatMap(c => byName.get(c.toLowerCase()) ?? [])));
}

/** Files named by package.json: entry points, commands, and files that install scripts start. */
interface Declared { path: string; command: boolean; star?: boolean; install?: boolean }
function declared(pkg: PackageSnapshot): Declared[] {
  const out: Declared[] = [], names = [...pkg.files.keys()];
  const add = (v: string, command: boolean) => {
    const star = v.indexOf('*');
    if (star < 0) { out.push({ path: v, command }); return; }
    const head = v.slice(0, star).replace(/^\.\//, ''), tail = v.slice(star + 1);
    for (const n of names) if (n.length >= head.length + tail.length && n.startsWith(head) && n.endsWith(tail) && !TYPES.test(n)) out.push({ path: n, command, star: true });
  };
  const walk = (v: unknown, command: boolean, depth = 0): void => { if (typeof v === 'string') add(v, command); else if (v && typeof v === 'object' && depth < 12) for (const [k, x] of Object.entries(v)) if (command || !/^types(?:@|$)/.test(k)) walk(x, command, depth + 1); };
  for (const m of manifests(pkg)) {
    for (const v of [m.main, m.exports, m.imports, m.browser, m.module]) walk(v, false);
    walk(m.bin, true);
    const folder = (m.directories as { bin?: unknown } | undefined)?.bin;
    if (typeof folder === 'string') add(`${folder.replace(/\/$/, '')}/*`, true);
    for (const s of Object.values(installScripts(m))) for (const w of s.split(/[\s;&|"'=]+/)) if (/[./\\]/.test(w)) out.push({ path: w, command: true, install: true });
  }
  return out;
}

/** The archive's package.json and the registry's copy can disagree, so both are always looked at. */
export const manifests = (pkg: PackageSnapshot): Manifest[] => (pkg.registry ? [pkg.manifest, pkg.registry] : [pkg.manifest]);

export function installScripts(m: Manifest): Record<string, string> {
  const out: Record<string, string> = {};
  // "npm run setup" only names another script, so that one is followed as well.
  const wire = m.wireit as Record<string, unknown> | undefined;
  /** A script's text. wireit keeps the real command in a field of its own. */
  const text1 = (k: string): string | undefined => {
    const s = Object.hasOwn(m.scripts ?? {}, k) ? m.scripts![k] : undefined;
    return typeof s === 'string' && /\bwireit\b/.test(s) && wire && typeof wire === 'object' && Object.hasOwn(wire, k) ? `${s} ${JSON.stringify(wire[k])}` : s;
  };
  const follow = (s: string, seen: Set<string>): string => {
    let text = s;
    if (!/\b(?:npm|npx|pnpm|yarn|bun|run-[sp]|npm-run-all\d?|wireit|nr|ni)\b|--run\b/.test(s)) return text;
    // Whatever flags come first, the script's own name has to be a word in the command. "build:*" can name several.
    const names = Object.keys(m.scripts ?? {});
    // concurrently writes "npm:setup" for the script called setup.
    for (const raw of s.split(/[\s;&|"'=(),[\]{}]+/)) { const word = raw.replace(/^(?:npm|yarn|pnpm|bun|node):(?=.)/, ''); for (const name of word.endsWith('*') ? names.filter(n => n.startsWith(word.replace(/\*+$/, ''))) : [word]) for (const k of [`pre${name}`, name, `post${name}`]) {
      const next = text1(k);
      if (typeof next === 'string' && !seen.has(k)) { seen.add(k); text += ` | ${k}: ${follow(next, seen)}`; }
    } }
    return text;
  };
  for (const k of ['preinstall', 'install', 'postinstall']) { const s = text1(k); if (typeof s === 'string') out[k] = follow(s, new Set([k])); }
  return out;
}

/** `__dirname + '/x'` and `join(__dirname, 'x')` as the relative path './x'. */
function besideFile(n: unknown): string | undefined {
  const here = (x: unknown) => isNode(x) && x.type === 'Identifier' && x.name === '__dirname';
  if (!isNode(n)) return undefined;
  let parts: (string | undefined)[] | undefined;
  if (n.type === 'BinaryExpression' && n.operator === '+') { if (here(n.left)) parts = [fixedText(n.right)]; else { const l = besideFile(n.left), r = fixedText(n.right); return l === undefined || r === undefined ? undefined : l + r; } }
  else if (n.type === 'TemplateLiteral' && (n.expressions as N[]).length === 1 && here((n.expressions as N[])[0])) { const q = (n.quasis as { value: { cooked: string | null } }[]).map(x => x.value.cooked ?? ''); if (!q[0]) parts = [q[1]]; }
  else if (n.type === 'CallExpression' && here((n.arguments as N[])[0])) parts = (n.arguments as N[]).slice(1).map(fixedText);
  return parts?.length && parts.every(p => p !== undefined) ? `./${parts.join('/')}` : undefined;
}

/** Relative paths this code loads, and every short text in it. */
export function relativeLoads(tree: N): { loads: string[]; texts: string[]; readsItself: boolean } {
  const out: string[] = [], said = new Set<string>();
  let readsItself = false;
  const take = (n: unknown) => { const t = fixedText(n) ?? besideFile(n); if (t !== undefined && /^\.{1,2}(?:[\\/]|$)/.test(t)) out.push(t); };
  const visit = (n: N): void => {
    const text = n.type === 'Literal' ? n.value : n.type === 'TemplateElement' ? (n.value as { cooked: string | null }).cooked : undefined;
    if (typeof text === 'string' && text.length < 200) said.add(text.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/$/, '').toLowerCase());
    if (n.type === 'Identifier' && (n.name === 'toString' || n.name === '__filename')) readsItself = true;
    if (n.type === 'ImportDeclaration' || n.type === 'ExportNamedDeclaration' || n.type === 'ExportAllDeclaration' || n.type === 'ImportExpression') take(n.source);
    // Any call given a relative path counts: require, fork, new Worker, path joins and home-made loaders.
    else if (n.type === 'CallExpression' || n.type === 'NewExpression') for (const a of n.arguments as N[]) take(a);
    for (const c of childrenOf(n)) visit(c);
  };
  visit(tree);
  return { loads: out, texts: [...said], readsItself };
}
