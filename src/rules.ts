import { sameBytes, utf8 } from './bytes.ts';
import { ASIDE, installFiles, installScripts, manifests, TYPES } from './live.ts';
import type { Comparison, Finding, Manifest, PackageSnapshot, Power, PowerKind } from './types.ts';

/** Variables that hold keys worth stealing. */
const SECRET_ENV = /^(?:NPM_TOKEN|NODE_AUTH_TOKEN|GITHUB_TOKEN|GH_TOKEN|ACTIONS_ID_TOKEN_REQUEST_\w+|AWS_(?:ACCESS|SECRET|SESSION)\w*|AZURE_\w*SECRET|GOOGLE_APPLICATION_CREDENTIALS|(?:OPENAI|ANTHROPIC|GEMINI)_API_KEY|VAULT_TOKEN)$/;
const PROGRAM = /\.(?:node|exe|dll|so|dylib|wasm|bin|sh|bash|bat|cmd|ps1|py|rb|pl|gypi?|c|cc|cpp|cxx|h|hpp|m|mm|rs|go|jar)$/i;
const OTHER_CODE = /\.(?:jsx|tsx|vue|svelte|astro|coffee)$/i;
/** Files that cannot change what an app does, unless code asks for them by name. Everything else is at least mentioned. */
const PASSIVE = /\.(?:md|markdown|rst|map|flow|png|jpe?g|gif|webp|avif|ico|tsbuildinfo)$/i;
const PAPERS = /^(?:licen[cs]e|copying|notice|authors|contributors|changelog|changes|history|readme|patents|security|third[-_]?party)/i;
const DOTFILES = /^\.(?:npmignore|gitignore|gitattributes|editorconfig|prettierrc|prettierignore|eslintignore|nvmrc|DS_Store)$/;
/** Text that is clearly a command, whoever runs it. */
const SHELL = /^(?:(?:ba|z|da)?sh|node|bun|deno|python\d?|perl|ruby|cmd|powershell|pwsh|source|\.|cat|type)(?:\.exe)?\s/;
function harmless(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1), dot = name.lastIndexOf('.');
  if (PASSIVE.test(name) || DOTFILES.test(name)) return true;
  // LICENSE, LICENSE-MIT, LICENSE.txt and LICENSE.MIT are papers. license.wasm and history.exe are not.
  return PAPERS.test(name) && (dot < 0 || /^\.(?:txt|mit|bsd|isc|apache\d*|docs)$/i.test(name.slice(dot)));
}
/** Text that AI coding tools read and may act on. */
const AGENTS = /(?:^|\/)(?:CLAUDE(?:\.local)?|AGENTS|GEMINI|SKILL|copilot-instructions)\.md$|\.mdc$|(?:^|\/)\.(?:claude|cursor|codex|windsurf|clinerules|cursorrules|windsurfrules)(?:\/|$)/i;
/** Fields that name files. A version in them can choose which file is loaded. */
const LOADS = new Set(['main', 'module', 'browser', 'exports', 'imports', 'bin', 'directories']);
/** package.json fields that only describe the package, or only matter to the people who develop it. */
const DESCRIBES = new Set(['version', 'description', 'keywords', 'author', 'contributors', 'maintainers', 'homepage', 'repository', 'bugs', 'license', 'licenses', 'funding', 'readme', 'readmeFilename', 'gitHead', 'dist', 'deprecated', 'devDependencies', 'devEngines', 'files', 'publishConfig', 'packageManager', 'types', 'typings', 'typesVersions', 'prettier', 'eslintConfig', 'eslintIgnore', 'jest', 'ava', 'mocha', 'nyc', 'c8', 'tap', 'xo', 'babel', 'browserslist', 'husky', 'lint-staged', 'commitlint', 'release', 'standard', 'size-limit', 'volta', 'nx', 'turbo', 'wireit', 'tsup', 'tshy', 'pnpm', 'resolutions', 'overrides', 'workspaces', 'private', 'hasInstallScript', 'icon', 'collective', 'typesPublisherContentHash', 'typeScriptVersion', 'nonNpm', 'nonNpmDescription',
  'scripts', 'dependencies', 'optionalDependencies', 'peerDependencies', 'peerDependenciesMeta', 'name']); // the dependency fields and scripts are compared on their own

/** An address that is only a number, such as 45.61.150.83, on the open internet. */
function publicNumber(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host); if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number) as [number, number, number, number];
  if (Math.max(a, b, c, d) > 255 || a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if ((a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))) return false;
  // Kept for examples in documentation, and the public name servers.
  return !/^(?:192\.0\.[02]|198\.51\.100|203\.0\.113)\./.test(host) && !/^(?:1\.[01]\.[01]\.1|1\.2\.3\.4|8\.8\.[48]\.[48]|9\.9\.9\.9|208\.67\.22[02]\.22[02])$/.test(host);
}

/** Compares what the two releases are able to do. A power counts as new only if the old release had none like it. */
export function compareCode(before: Power[], after: Power[]): Finding[] {
  const key = (p: Power) => `${p.kind}\0${p.detail}`;
  const had = new Set(before.map(key)), hadKind = new Set(before.map(p => p.kind));
  const fresh: Power[] = [], seen = new Set<string>();
  for (const p of after) if (!had.has(key(p)) && !seen.has(key(p))) { seen.add(key(p)); fresh.push(p); }
  const kinds = new Set(fresh.map(p => p.kind));
  const sendsOut = kinds.has('network') || kinds.has('host') || kinds.has('drop-host') || kinds.has('process');

  const online = kinds.has('network') || hadKind.has('network');

  const level = (p: Power): Finding['level'] => {
    switch (p.kind) {
      case 'process': case 'network': return hadKind.has(p.kind) ? 'note' : 'stop';
      case 'dynamic-code': return /^(?:hidden|scrambled)/.test(p.detail) || !hadKind.has('dynamic-code') ? 'stop' : 'note';
      // Reading secrets is common; reading them in the same release that gains a way to send them is not.
      case 'env-all': case 'secret-path': return sendsOut || kinds.has('dynamic-code') ? 'stop' : 'note';
      // Tables of characters look packed too, so a new address alone is not enough here.
      case 'encoded-blob': return kinds.has('network') || kinds.has('process') || kinds.has('dynamic-code') ? 'stop' : 'note';
      case 'env': return SECRET_ENV.test(p.detail) && sendsOut ? 'stop' : 'note';
      case 'drop-host': case 'hidden-text': return 'stop';
      // Honest services have a name. Private addresses and the well-known name servers are normal.
      case 'host': return online && publicNumber(p.detail) ? 'stop' : 'note';
      case 'startup-path': return kinds.has('file-write') || sendsOut ? 'stop' : 'note';
      default: return 'note';
    }
  };
  const say: Record<PowerKind, (d: string) => string> = {
    network: d => `can now use the network (${d})`,
    process: d => `can now start other programs (${d})`,
    'file-write': d => `can now change files (${d})`,
    env: d => `now reads ${d === 'a variable chosen at run time' ? 'an environment variable chosen at run time' : `the environment variable ${d}`}`,
    'env-all': d => `now touches ${d === 'process module' ? 'the process module' : 'all environment variables at once'}`,
    'dynamic-code': d => (d.startsWith('scrambled') ? 'now contains code with scrambled names, which hides what it does' : d.startsWith('hidden') ? `now makes a ${d}` : `now runs text as code (${d})`),
    'dynamic-load': d => (d.startsWith('require handed') ? 'now hands require to other code, which can load anything with it' : `now loads code by a name made at run time (${d.split(' ')[0]})`),
    'secret-path': d => `now mentions a place where secrets are kept (${d})`,
    'ai-folder': d => `now mentions a folder with instructions for AI coding tools (${d})`,
    host: d => `now contains the web address ${d}`,
    'drop-host': d => `now contains an address where anybody can collect data without a name (${d})`,
    'hidden-text': d => `now contains ${d}`,
    'startup-path': d => `now mentions a place that can make code run again later (${d})`,
    'encoded-blob': d => `now contains ${d}`,
  };
  return fresh.map(p => ({ rule: p.kind === 'env' && (SECRET_ENV.test(p.detail) || p.detail === 'a variable chosen at run time') ? 'secret-env' : p.kind, level: level(p), message: say[p.kind](p.detail), file: p.file, line: p.line, evidence: p.text }));
}

/** Compares package.json, install behaviour, shipped programs and who published the release. */
export function comparePackage(before: PackageSnapshot, after: PackageSnapshot): Finding[] {
  const out: Finding[] = [];
  const old = manifests(before), now = manifests(after);

  const oldScripts = old.map(installScripts), shown = new Set<string>();
  for (const m of now) for (const [k, s] of Object.entries(installScripts(m))) {
    if (oldScripts.some(o => o[k] === s) || shown.has(k + s)) continue;
    shown.add(k + s);
    out.push({ rule: 'install-script', level: 'stop', message: `${oldScripts.some(o => o[k]) ? 'changes the' : 'adds a'} "${k}" script, which can run by itself during install`, file: 'package.json', evidence: s });
  }
  for (const k of new Set(oldScripts.flatMap(o => Object.keys(o)))) if (!now.some(m => installScripts(m)[k])) out.push({ rule: 'install-removed', level: 'note', message: `no longer runs a "${k}" script during install`, file: 'package.json' });
  const oldGyp = before.files.get('binding.gyp'), gyp = after.files.get('binding.gyp');
  // With binding.gyp and no install script of its own, npm runs "node-gyp rebuild" by itself.
  const builds = (p: PackageSnapshot) => { const m = p.manifest, set = m.scripts?.install; return p.files.has('binding.gyp') && (set === 'node-gyp rebuild' || (m.gypfile !== false && !set && !m.scripts?.preinstall)); };
  if (gyp && !oldGyp) out.push({ rule: 'install-script', level: 'stop', message: 'adds binding.gyp, which can make npm run a build during install', file: 'binding.gyp' });
  else {
    if (builds(after) && !builds(before)) out.push({ rule: 'install-script', level: 'stop', message: 'turns on a build that can run by itself during install', file: 'package.json', evidence: 'node-gyp rebuild' });
    if (gyp && oldGyp && !sameBytes(gyp.bytes, oldGyp.bytes)) out.push({ rule: 'install-script', level: 'note', message: 'changes binding.gyp, which controls a build that can run during install', file: 'binding.gyp' });
  }
  // Files an install script names run on the user's machine at once, whatever their type.
  const run = now.flatMap(m => Object.values(installScripts(m))).join(' '), started = installFiles(after);
  // A script that did not change can still fetch something else today, and some tools take the address from "repository".
  if (run || builds(after)) {
    if (!out.some(f => f.rule === 'install-script' && f.level === 'stop')) out.push({ rule: 'runs-install', level: 'note', message: 'can run something during install. What that downloads or builds is not in the package, so it was not read', file: 'package.json', evidence: run || 'node-gyp rebuild' });
    if (now.some((m, i) => JSON.stringify(m.repository) !== JSON.stringify((old[i] ?? old[0]!).repository))) out.push({ rule: 'package-field', level: 'note', message: 'changes "repository" in package.json, which some install tools use as a download address', file: 'package.json', evidence: JSON.stringify(after.manifest.repository ?? null) });
  }
  // npm also runs the install scripts of packages that are shipped inside this one.
  for (const [path, f] of after.files) if (/(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(path)) {
    const had = installScripts(json(before.files.get(path)?.bytes));
    for (const [k, s] of Object.entries(installScripts(json(f.bytes)))) if (had[k] !== s) out.push({ rule: 'install-script', level: 'stop', message: `${had[k] ? 'changes the' : 'adds a'} "${k}" script of a package it ships inside, which can run by itself during install`, file: path, evidence: s });
  }
  for (const [path, f] of after.files) {
    if (!(run.includes(path) || started.has(path)) || sameBytes(before.files.get(path)?.bytes, f.bytes)) continue;
    out.push({ rule: 'install-file', level: 'note', message: 'changes a file that can run during install', file: path });
  }

  out.push(...comparedDependencies(before, after), ...compareFields(before, after));

  const a = before.registry, b = after.registry;
  if (a && b) {
    if (a.dist.attestations && !b.dist.attestations) out.push({ rule: 'lost-provenance', level: 'stop', message: 'was published without the public build record that the older version had' });
    if (b.deprecated && !a.deprecated) out.push({ rule: 'deprecated', level: 'note', message: 'is marked as deprecated by its own maintainers, and the older version is not', evidence: String(b.deprecated).slice(0, 300) });
    const from = a._npmUser?.name, to = b._npmUser?.name;
    if (from && to && from !== to) out.push({ rule: 'new-publisher', level: 'note', message: `was published by a different account ("${from}" before, "${to}" now)` });
  }
  return out;
}

interface Want { ranges: Set<string>; groups: string; installed: boolean }
const GROUPS = ['dependencies', 'optionalDependencies', 'peerDependencies'] as const;
function wanted(m: Manifest): Map<string, Want> {
  const all = new Map<string, Want>();
  for (const g of GROUPS) for (const [name, range] of Object.entries(m[g] ?? {})) {
    const w = all.get(name) ?? { ranges: new Set<string>(), groups: '', installed: false };
    // npm installs a peer dependency by itself, unless it is marked as optional.
    const optional = g === 'peerDependencies' && m.peerDependenciesMeta?.[name]?.optional === true;
    w.ranges.add(String(range)); w.groups += `${g}${optional ? ' (optional)' : ''} `; w.installed ||= !optional;
    all.set(name, w);
  }
  return all;
}
/** `npm:other@1` installs "other", whatever the dependency is called. */
const target = (name: string, range: string) => /^npm:(@?[^@]+)/.exec(range)?.[1] ?? name;

/** The lowest version a simple range such as ^1.2.3 allows. */
const lowest = (range: string) => /^(?:npm:@?[^@]+@)?[\^~=]?\s*v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/.exec(range)?.[1];

/** The archive and the registry's copy are compared separately, so neither can cover for the other. */
function comparedDependencies(before: PackageSnapshot, after: PackageSnapshot): Finding[] {
  const out = new Map<string, Finding>();
  const pairs: [Manifest, Manifest][] = [[before.manifest, after.manifest]];
  if (after.registry) pairs.push([before.registry ?? before.manifest, after.registry]);
  for (const [a, b] of pairs) for (const f of compareDependencies(wanted(a), wanted(b))) if (!out.has(f.message)) out.set(f.message, f);
  return [...out.values()];
}

function compareDependencies(before: Map<string, Want>, all: Map<string, Want>): Finding[] {
  const out: Finding[] = [], file = 'package.json';
  for (const [name, now] of all) {
    const known = before.get(name);
    for (const range of now.ranges) {
      const installs = target(name, range), alias = installs === name ? '' : `, which is really "${installs}"`, starts = now.installed && known && !known.installed;
      if (known?.ranges.has(range) && !starts) continue;
      // A normal range or tag has none of these characters; an address, a path or a git host always does.
      if (/[:/\\]|^\.|\.(?:tgz|tar|tar\.gz)$/i.test(range) && !/^(?:npm|workspace|catalog):/.test(range)) out.push({ rule: 'outside-dependency', level: 'stop', message: `installs "${name}" from outside the npm registry`, file, evidence: range });
      else if (!known || starts) out.push({ rule: 'new-dependency', level: 'note', message: `${starts ? 'now installs the' : now.installed ? 'adds the' : 'adds the optional'} dependency "${name}"${alias}${starts ? ', which was optional before' : ''}`, file, evidence: `${name}@${range}`, ...(now.installed ? { installs } : {}) });
      else if (![...known.ranges].some(r => target(name, r) === installs)) out.push({ rule: 'swapped-dependency', level: 'stop', message: `now installs a different package as "${name}": "${installs}"`, file, evidence: range });
      else {
        const from = known.ranges.size === 1 ? lowest([...known.ranges][0]!) : undefined, to = lowest(range);
        out.push({ rule: 'dependency-range', level: 'note', message: `asks for another version of "${name}"`, file, evidence: `${[...known.ranges].join(' or ')} → ${range}`, ...(from && to && from !== to ? { next: { name: installs, from, to } } : {}) });
      }
    }
    if (known && known.groups !== now.groups && (known.installed || !now.installed)) out.push({ rule: now.installed ? 'dependency-kind' : 'dropped-dependency', level: 'note', message: now.installed ? `changes how "${name}" is installed` : `no longer installs "${name}" by itself`, file, evidence: `${known.groups.trim()} → ${now.groups.trim()}` });
  }
  for (const name of before.keys()) if (!all.has(name)) out.push({ rule: 'dropped-dependency', level: 'note', message: `no longer depends on "${name}"`, file });
  return out;
}

/** Any other field that decides what gets loaded or how, such as exports, main, type or bin. */
function compareFields(before: PackageSnapshot, after: PackageSnapshot): Finding[] {
  const out = new Map<string, Finding>();
  const pairs: [Manifest | undefined, Manifest | undefined][] = [[before.manifest, after.manifest], [before.registry, after.registry]];
  for (const [a, b] of pairs) {
    if (!a || !b) continue;
    const show = (m: Manifest, k: string) => { const s = JSON.stringify(m[k]); return typeof m.version === 'string' && !LOADS.has(k) ? s?.replaceAll(`"${m.version}"`, '"<version>"') : s; };
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (DESCRIBES.has(k) || k.startsWith('_') || out.has(k) || show(a, k) === show(b, k)) continue;
      out.set(k, { rule: 'package-field', level: 'note', message: `${a[k] === undefined ? 'adds' : b[k] === undefined ? 'removes' : 'changes'} "${k}" in package.json`, file: 'package.json', ...(b[k] === undefined ? {} : { evidence: JSON.stringify(b[k]).slice(0, 300) }) });
    }
  }
  return [...out.values()];
}

function json(b: Uint8Array | undefined): Manifest {
  try { const m: unknown = b && JSON.parse(utf8(b).replace(/^\uFEFF/, '')); if (m && typeof m === 'object') return m as Manifest; } catch { /* not readable, so npm cannot use it either */ }
  return {};
}

/** Fields nobody compares, because they only describe the package. That is no longer true if the package runs text as code and reads package.json. */
export function describingFields(a: Manifest, b: Manifest): string[] {
  return [...DESCRIBES].filter(k => !['version', 'gitHead', 'dist', 'dependencies', 'optionalDependencies', 'peerDependencies'].includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/** Packages often keep a second package.json in a build folder. If only the release's own version number differs, nothing changed. */
function onlyVersion(a: Uint8Array, b: Uint8Array, from: string, to: string): boolean {
  try {
    const x = JSON.parse(utf8(a)) as Manifest, y = JSON.parse(utf8(b)) as Manifest;
    return x.version === from && y.version === to && JSON.stringify({ ...x, version: '' }) === JSON.stringify({ ...y, version: '' });
  } catch { return false; }
}

/** Everything in the archive that is not JavaScript. `seen` holds the files that were compared as code, `said` the texts in live code. */
export function compareOtherFiles(before: PackageSnapshot, after: PackageSnapshot, seen: (path: string) => boolean, said: Set<string>, commands: boolean): { findings: Finding[]; unread: Comparison['unread']; count: number } {
  const findings: Finding[] = [], unread: Comparison['unread'] = [], rest: string[] = [];
  // Code can read any file and run what is in it, so a file that code names is never harmless.
  const base = (t: string) => t.slice(t.lastIndexOf('/') + 1), asked = new Set([...said].map(base));
  // In a package that can start programs or run text, a file can be named inside a command, as in "sh README.md".
  for (const t of said) if (/[\s"']/.test(t) && (commands || SHELL.test(t))) for (const w of t.split(/[\s"']+/)) asked.add(base(w));
  let count = 0;
  for (const path of new Set([...after.files.keys(), ...before.files.keys()])) {
    const a = before.files.get(path), b = after.files.get(path);
    if (seen(path) || (a && b && sameBytes(a.bytes, b.bytes))) continue;
    count++;
    const verb = !a ? 'adds' : !b ? 'removes' : 'changes';
    const quiet = !asked.has(base(path).toLowerCase());
    if (path === 'package.json' || (TYPES.test(path) && quiet) || (path === 'binding.gyp' && b)) continue; // compared field by field; types never run
    if (path.endsWith('/package.json') && a && b && onlyVersion(a.bytes, b.bytes, before.version, after.version)) continue;
    if (AGENTS.test(path)) findings.push({ rule: 'agent-file', level: 'note', message: `${verb} instructions that AI coding tools may follow`, file: path });
    else if (harmless(path) && quiet) continue;
    else if (OTHER_CODE.test(path) && !ASIDE.test(path) && b) unread.push({ file: path, why: 'this kind of code file is not supported yet' });
    else if (PROGRAM.test(path) && b) findings.push({ rule: 'new-program', level: 'note', message: `${verb} a program or script file this tool does not read`, file: path });
    else rest.push(`${verb} ${path}`);
  }
  if (rest.length) findings.push({ rule: 'other-files', level: 'note', message: rest.length === 1 ? `${rest[0]}, which this tool does not read` : `changes ${rest.length} other files this tool does not read`, ...(rest.length > 1 ? { evidence: `${rest.slice(0, 8).join(', ')}${rest.length > 8 ? ` and ${rest.length - 8} more` : ''}` } : {}) });
  return { findings, unread, count };
}
