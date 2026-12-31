import { expect, test } from 'vitest';
import { compareLocks, readLock, type Lock } from '../src/lock.ts';
import { main } from '../src/main.ts';
import { checkLocks } from '../src/project.ts';
import { fakeNet, type FakeVersion } from './helpers.ts';

type Entry = { v: string; from?: string; hash?: string; more?: object };
const tgz = (n: string, v: string) => `https://registry.npmjs.org/${n}/-/${n.replace(/^@.*\//, '')}-${v}.tgz`;
const npm = (deps: Record<string, string | Entry>) => JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' }, ...Object.fromEntries(Object.entries(deps).map(([path, d]) => {
  const e = typeof d === 'string' ? { v: d } : d, name = path.split('node_modules/').at(-1)!;
  return [`node_modules/${path}`, { version: e.v, resolved: e.from ?? tgz(name, e.v), integrity: e.hash ?? `sha512-${name}${e.v}`, ...e.more }];
})) } });
const list = (l: Lock) => l.packages.map(p => `${p.name}@${p.version}`);
const diff = (a: string, b: string) => compareLocks(readLock(a), readLock(b));
const signs = (a: string, b: string) => diff(a, b).findings.map(f => `${f.rule}:${f.level}`);

test('reads every kind of lockfile', () => {
  expect(list(readLock(npm({ a: '1.0.0', 'a/node_modules/@s/b': '2.0.0', own: { v: '1.0.0', more: { link: true } }, inner: { v: '1.0.0', more: { inBundle: true } }, alias: { v: '3.0.0', more: { name: 'real' } } })))).toEqual(['a@1.0.0', '@s/b@2.0.0', 'real@3.0.0']);
  expect(list(readLock(JSON.stringify({ lockfileVersion: 1, dependencies: { a: { version: '1.0.0', dependencies: { b: { version: '2.0.0' } } }, c: { version: 'npm:d@1.0.0' }, e: { version: 'github:x/y#1' } } })))).toEqual(['a@1.0.0', 'b@2.0.0', 'd@1.0.0', 'e@github:x/y#1']);
  expect(readLock('# yarn lockfile v1\n\n\n"@s/a@^1.0.0", "@s/a@^1.1.0":\n  version "1.2.0"\n  resolved "https://registry.yarnpkg.com/@s/a/-/a-1.2.0.tgz#abc"\n  integrity sha512-x\n\nz@npm:real@^1:\n  version "1.0.0"\n')).toEqual({ kind: 'yarn', packages: [{ name: '@s/a', version: '1.2.0', from: 'https://registry.yarnpkg.com/@s/a/-/a-1.2.0.tgz#abc', integrity: 'sha512-x' }, { name: 'real', version: '1.0.0' }] });
  expect(readLock('# generated\n\n__metadata:\n  version: 8\n\n"a@npm:^1.0.0":\n  version: 1.0.1\n  resolution: "a@npm:1.0.1"\n  checksum: 10c0/ff\n  languageName: node\n\n"app@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "app@workspace:."\n').packages).toEqual([{ name: 'a', version: '1.0.1', integrity: '10c0/ff' }]);
  const pnpm = (keys: string) => `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies: {}\n\npackages:\n\n${keys}\nsnapshots:\n\n  ghost@9.9.9: {}\n`;
  expect(readLock(pnpm("  a@1.0.0:\n    resolution: {integrity: sha512-x==}\n\n  '@s/b@2.0.0(a@1.0.0)':\n    resolution: {integrity: sha512-y, tarball: https://npm.corp.example/b.tgz}\n"))).toEqual({ kind: 'pnpm', packages: [{ name: 'a', version: '1.0.0', integrity: 'sha512-x==' }, { name: '@s/b', version: '2.0.0', from: 'https://npm.corp.example/b.tgz', integrity: 'sha512-y' }] });
  expect(list(readLock(pnpm('  /a/1.0.0:\n    dev: true\n  /@s/b/2.0.0_a@1.0.0:\n    dev: true\n')))).toEqual(['a@1.0.0', '@s/b@2.0.0']);
  expect(readLock('{\n "lockfileVersion": 1,\n "workspaces": { "": { "name": "app", }, },\n "packages": {\n  "a": ["a@1.0.0", "", { "bin": "x,}", }, "sha512-x"],\n  "w": ["w@workspace:w"],\n }\n}')).toEqual({ kind: 'bun', packages: [{ name: 'a', version: '1.0.0', integrity: 'sha512-x' }] });
});
test('pnpm files with two documents are read to the end', () => {
  const two = "---\nlockfileVersion: '9.0'\n\npackages:\n\n  tool@1.0.0:\n    resolution: {integrity: sha512-t}\n\n---\n{\n\t\"lockfileVersion\": \"13.0\",\n\t\"projects\": {},\n\t\"packages\": {\n\t\t\"a@1.0.0\": {\n\t\t\t\"integrity\": \"sha512-x\",\n\t\t},\n\t},\n}\n";
  expect(readLock(two)).toEqual({ kind: 'pnpm', packages: [{ name: 'tool', version: '1.0.0', integrity: 'sha512-t' }, { name: 'a', version: '1.0.0', integrity: 'sha512-x' }] });
});
test.each(['', 'hello', '{}', '{"name":"x","dependencies":{"a":"1"}}', '{"lockfileVersion":3,'])('says so when a file is no lockfile: %j', s => { expect(() => readLock(s)).toThrow(/lockfile/); });

test('pairs each new version with the one it replaces', () => {
  expect(diff(npm({ a: '1.0.0', b: '1.0.0', 'x/node_modules/b': '2.0.0', gone: '1.0.0' }), npm({ a: '1.1.0', b: '1.0.1', 'x/node_modules/b': '2.1.0', fresh: '1.0.0' }))).toMatchObject({
    changes: [{ name: 'a', from: '1.0.0', to: '1.1.0' }, { name: 'b', from: '1.0.0', to: '1.0.1' }, { name: 'b', from: '2.0.0', to: '2.1.0' }, { name: 'fresh', to: '1.0.0' }], removed: ['gone'], findings: [] });
  expect(diff(npm({ a: '1.0.0' }), npm({ a: '1.0.0', 'x/node_modules/a': '1.0.0' })).changes).toEqual([]);
});

const corp = 'https://npm.corp.example/a/-/a-1.0.0.tgz', base = npm({ a: '1.0.0', b: '1.0.0' });
test.each<[string, string, string, string[]]>([
  ['another hash for the same version', base, npm({ a: { v: '1.0.0', hash: 'sha512-evil' }, b: '1.0.0' }), ['lock-hash:stop']],
  ['another server', base, npm({ a: { v: '1.0.1', from: 'https://evil.example/a/-/a-1.0.1.tgz' }, b: '1.0.0' }), ['lock-address:stop']],
  ['npm without encryption', base, npm({ a: { v: '1.0.1', from: 'http://registry.npmjs.org/a/-/a-1.0.1.tgz' }, b: '1.0.0' }), ['lock-address:stop']],
  ['a git address', base, npm({ a: { v: '1.0.1', from: 'git+ssh://git@github.com/x/a.git#1' }, b: '1.0.0' }), ['lock-address:stop']],
  ['an npm package that moves to a server used for others', npm({ a: '1.0.0', c: { v: '1.0.0', from: corp } }), npm({ a: { v: '1.0.1', from: corp }, c: { v: '1.0.0', from: corp } }), ['lock-address:stop']],
  ['the archive of another package', base, npm({ a: { v: '1.0.1', from: tgz('evil', '1.0.1') }, b: '1.0.0' }), ['lock-other:stop']],
  ['the archive of another version', base, npm({ a: { v: '1.0.1', from: tgz('a', '0.0.1') }, b: '1.0.0' }), ['lock-other:stop']],
  ['a hash that disappears', base, npm({ a: { v: '1.0.0', more: { integrity: undefined } }, b: '1.0.0' }), ['lock-no-hash:note']],
  ['nothing for a new hash kind', npm({ a: { v: '1.0.0', hash: 'sha1-x' } }), npm({ a: { v: '1.0.0', hash: 'sha512-y' } }), []],
  ['nothing for a company server used before', npm({ c: { v: '1.0.0', from: corp } }), npm({ c: { v: '1.0.0', from: corp }, d: { v: '1.0.0', from: corp } }), []],
  ['nothing for a folder of the project', base, npm({ a: '1.0.0', b: '1.0.0', own: { v: '1.0.0', from: 'file:packages/own' } }), []],
])('the lockfile itself: %s', (_, a, b, expected) => { expect(signs(a, b)).toEqual(expected); });

const f = { 'index.js': 'module.exports = 1;' }, evil = { 'index.js': "require('child_process').exec('id')" }, old = '2020-01-01T00:00:00Z', now = Date.parse('2026-06-10T00:00:00Z');
const world = (more: Record<string, Record<string, FakeVersion>> = {}) => ({ a: { '1.0.0': { files: f, time: old }, '1.0.1': { files: { 'index.js': 'module.exports = 2;' } } }, b: { '1.0.0': { files: f, time: old }, '1.0.1': { files: evil } }, ...more });
test('checks every package an update brings in, also the hidden ones', async () => {
  const net = fakeNet(world());
  const r = await checkLocks(npm({ a: '1.0.0', 'a/node_modules/b': '1.0.0' }), npm({ a: '1.0.1', 'a/node_modules/b': '1.0.1' }), { fetch: net.fetch, now });
  expect(r.verdict).toBe('WAIT'); expect(r.rows.map(x => `${x.name}:${x.verdict}`)).toEqual(['b:WAIT', 'a:UNSURE']);
});
test('a package that is new to the project', async () => {
  const lib = (time: string) => world({ n: { '1.0.0': { files: f, time }, '1.0.1': { files: f } }, only: { '1.0.0': { files: f, time } } });
  const row = async (time: string, name: string, v: string, vulns = {}) => (await checkLocks(npm({ a: '1.0.0' }), npm({ a: '1.0.0', [name]: v }), { fetch: fakeNet(lib(time), vulns).fetch, now })).rows[0]!;
  expect(await row(old, 'n', '1.0.1')).toMatchObject({ isNew: true, comparedWith: '1.0.0', verdict: 'ROUTINE' });
  expect(await row('2026-06-08T00:00:00Z', 'n', '1.0.1')).toMatchObject({ verdict: 'WAIT', reasons: [expect.stringContaining('2 days'), expect.anything()] });
  expect((await row(old, 'only', '1.0.0')).verdict).toBe('UNSURE');
  expect((await row('2026-06-08T00:00:00Z', 'only', '1.0.0')).verdict).toBe('WAIT');
  expect((await row(old, 'only', '1.0.0', { 'only@1.0.0': [{ id: 'MAL-1', summary: 'm' }] })).reasons.join()).toContain('MAL-1');
  expect(await row(old, 'only', '1.0.0', { 'only@1.0.0': [{ id: 'GHSA-1', summary: 'h' }] })).toMatchObject({ verdict: 'WAIT', reasons: [expect.stringContaining('1 published security problem')] });
  // A hole that was already in the version before is still new for this project.
  expect((await row(old, 'n', '1.0.1', { 'n@1.0.0': [{ id: 'GHSA-1', summary: 'h' }], 'n@1.0.1': [{ id: 'GHSA-1', summary: 'h' }] })).verdict).toBe('WAIT');
  expect((await row(old, 'n', '1.0.1', { 'n@1.0.0': [{ id: 'GHSA-1', summary: 'h' }] })).verdict).toBe('UNSURE');
});
test('names from another registry are not sent to anybody', async () => {
  const net = fakeNet(world()), secret = { v: '1.0.0', from: 'https://npm.corp.example/secret/-/secret-1.0.0.tgz' };
  const r = await checkLocks(npm({ s0: secret }), npm({ s0: secret, secret }), { fetch: net.fetch });
  expect(net.asked).toEqual([]); expect(r.verdict).toBe('UNSURE'); expect(r.notChecked[0]).toContain('secret');
});

const run = async (files: Record<string, string | Uint8Array>, net: { fetch: unknown }, ...args: string[]) => {
  let out = '', err = '';
  const code = await main(['lock', ...args], { out: s => { out += s; }, err: s => { err += s; }, color: false, version: '9', fetch: net.fetch as typeof fetch, read: p => { const v = files[p]; if (v === undefined) throw new Error('no such file'); return typeof v === 'string' ? Buffer.from(v) : v; } });
  return { code, out, err };
};
test('the lock command: exit codes, pipes and PowerShell files', async () => {
  const one = npm({ a: '1.0.0', b: '1.0.0' }), files = { '-': one, same: one, up: npm({ a: '1.0.1', b: '1.0.0' }), bad: npm({ a: '1.0.0', b: '1.0.1' }), ghost: npm({ a: '1.0.0', b: '1.0.0', ghost: '1.0.0' }), wide: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(one, 'utf16le')]), pnpm: "lockfileVersion: '9.0'\n" };
  const net = () => fakeNet(world());
  expect(await run(files, net(), '-', 'same')).toMatchObject({ code: 0, out: expect.stringContaining('ROUTINE') });
  expect(await run(files, net(), 'wide', 'up')).toMatchObject({ code: 0, out: expect.stringMatching(/UNSURE[^]*a 1\.0\.0 → 1\.0\.1/) });
  expect(await run(files, net(), 'same', 'bad')).toMatchObject({ code: 1, out: expect.stringMatching(/WAIT\s+b\s+1\.0\.0 → 1\.0\.1/) });
  // No answer is not a pass.
  expect(await run(files, net(), 'same', 'ghost')).toMatchObject({ code: 2, out: expect.stringContaining('Could not be checked') });
  for (const args of [['same'], ['same', 'nofile'], ['same', 'pnpm'], ['same', 'up', '--json', '--markdown']]) expect(await run(files, net(), ...args)).toMatchObject({ code: 2, out: '', err: expect.stringMatching(/^freepratique: /) });
  expect(JSON.parse((await run(files, net(), 'same', 'bad', '--json')).out)).toMatchObject({ verdict: 'WAIT', rows: [{ name: 'b', report: { changes: 2 } }] });
});
test('package text cannot break out of the Markdown summary', async () => {
  const sneaky = '](https://evil.example) <img src=x> @somebody | `code`';
  const net = fakeNet(world({ n: { '1.0.0': { files: f, time: old }, '1.0.1': { files: f } } }), { 'n@1.0.1': [{ id: 'GHSA-1', summary: sneaky }] });
  const { out } = await run({ x: npm({ n: '1.0.0', b: '1.0.0' }), y: npm({ n: '1.0.1', b: '1.0.1' }) }, net, 'x', 'y', '--markdown');
  expect(out).toMatch(/^### FreePratique: WAIT/); expect(out).toMatch(/\| WAIT \| `b` \|/);
  let single = ''; await main(['check', 'n', '--markdown'], { out: s => { single += s; }, err: () => {}, color: false, version: '9', fetch: net.fetch });
  expect(single).toContain('GHSA-1'); for (const bad of ['](https://evil', '<img', '@somebody', ' | `code`']) expect(single).not.toContain(bad);
});
