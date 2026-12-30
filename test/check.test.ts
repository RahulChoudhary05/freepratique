import { expect, test } from 'vitest';
import { checkUpdate } from '../src/check.ts';
import { lineDiff, nearEdits } from '../src/diff.ts';
import { safe } from '../src/format.ts';
import { main } from '../src/main.ts';
import type { Fetch } from '../src/registry.ts';
import { previousVersion } from '../src/semver.ts';
import { fakeNet } from './helpers.ts';

const f = { 'index.js': 'module.exports = 1;' };
const run = async (args: string[], fetch: Fetch) => { let out = '', err = ''; const code = await main(args, { out: s => { out += s; }, err: s => { err += s; }, color: false, version: '9', fetch }); return { code, out, err }; };

test('an axios-style attack: a day-old dependency means WAIT', async () => {
  const net = fakeNet({
    demo: { '1.0.0': { files: f, time: '2026-03-01T00:00:00Z' }, '1.0.1': { files: f, manifest: { dependencies: { 'plain-thing': '^4.2.1' } }, time: '2026-03-31T00:00:00Z' } },
    'plain-thing': { '4.2.0': { files: f, time: '2026-03-30T00:00:00Z' } },
  });
  const r = await run(['check', 'demo'], net.fetch);
  expect(r.code).toBe(1); expect(r.out).toContain('WAIT'); expect(r.out).toContain('only 1 day old');
});
test('an old dependency is only a note; a missing one is a stop', async () => {
  const v = (d: string) => ({ demo: { '1.0.0': { files: f }, '1.0.1': { files: f, manifest: { dependencies: { [d]: '1' } } } }, old: { '1.0.0': { files: f, time: '2020-01-01T00:00:00Z' } } });
  expect((await checkUpdate('demo', { fetch: fakeNet(v('old')).fetch })).findings[0]!.level).toBe('note');
  expect((await checkUpdate('demo', { fetch: fakeNet(v('ghost')).fetch })).findings[0]!.level).toBe('stop');
});
test('removed malware gives a clear answer and blocks', async () => {
  const r = await run(['check', 'demo', '1.0.0', '1.0.1'], fakeNet({ demo: { '1.0.0': { files: f } } }, { 'demo@1.0.1': [{ id: 'MAL-7', summary: 'm' }] }).fetch);
  expect(r).toMatchObject({ code: 1, out: '' }); expect(r.err).toContain('MAL-7');
});
test('a known fix means NOW, and JSON carries the proof', async () => {
  const net = fakeNet({ '@s/demo': { '1.0.0': { files: f }, '1.0.1': { files: { 'index.js': 'module.exports = 2;' } } } }, { '@s/demo@1.0.0': [{ id: 'GHSA-1', summary: 'hole' }] });
  const r = await run(['check', '@s/demo@1.0.1', '--json'], net.fetch), report = JSON.parse(r.out);
  expect(r.code).toBe(0); expect(report).toMatchObject({ verdict: 'NOW', from: '1.0.0', to: '1.0.1', advisories: { fixed: [{ id: 'GHSA-1' }] } });
});
test('a failed lookup is stated, never hidden', async () => {
  const r = await run(['check', 'demo'], fakeNet({ demo: { '1.0.0': { files: f }, '1.0.1': { files: f } } }, 'down').fetch);
  expect(r.out).toContain('osv.dev could not be reached');
});
test('tags work, ranges are explained, going back is pointed out', async () => {
  const net = fakeNet({ demo: { '1.0.0': { files: f }, '1.0.1': { files: f } } });
  expect((await checkUpdate('demo', { to: 'latest', fetch: net.fetch })).to).toBe('1.0.1');
  expect((await run(['check', 'demo', '^1.0.0'], net.fetch)).err).toContain('not one exact version');
  expect((await run(['check', 'demo', '1.0.1', '1.0.0'], net.fetch)).out).toContain('1.0.0 is older than 1.0.1');
});
test('malware listed as CWE-506 is recognised, withdrawn entries are ignored', async () => {
  const old = [{ id: 'GHSA-9', summary: 'm', database_specific: { cwe_ids: ['CWE-506'] } }];
  expect((await run(['check', 'demo', '1.0.0', '1.0.1'], fakeNet({ demo: { '1.0.0': { files: f } } }, { 'demo@1.0.1': old }).fetch)).code).toBe(1);
  expect((await run(['check', 'demo'], fakeNet({ demo: { '1.0.0': { files: f }, '1.0.1': { files: f } } }, { 'demo@1.0.1': [{ ...old[0]!, withdrawn: '2026-01-01' } as never] }).fetch)).code).toBe(0);
});
test('refuses changed downloads and other servers', async () => {
  const two = (x: object) => fakeNet({ demo: { '1.0.0': { files: f }, '1.0.1': { files: f, ...x } } }).fetch;
  expect((await run(['check', 'demo'], two({ corrupt: true }))).err).toContain('does not match the hash');
  const other = fakeNet({ demo: { '1.0.0': { files: f }, '1.0.1': { files: f, tarball: 'https://evil.example/x.tgz' } } });
  expect((await run(['check', 'demo'], other.fetch)).err).toContain('another server'); expect(other.asked).not.toContain('https://evil.example/x.tgz');
});
test.each([[['check']], [['check', '../etc']], [['check', 'demo', '1', '2', '3']], [['nope']], [['check', 'demo', '--what']], [['check', 'ghost']], [['check', 'demo', '1.0.0']], [['check', 'demo', '--registry', 'http://x.example']], [['check', 'demo', '--registry', 'nope']]])('explains bad input %j', async args => {
  const r = await run(args, fakeNet({ demo: { '1.0.0': { files: f } } }).fetch);
  expect(r.code).toBe(2); expect(r.err).toMatch(/^freepratique: /); expect(r.err).not.toContain('inside the tool');
});
test('package text cannot control the terminal', () => { expect(safe('a\u001b[2Jb\u202ec\r')).toBe('a�[2Jb�c�'); });
test('line differences', () => {
  expect(lineDiff('a\nb\nc', 'a\n  x\nc').map(l => l.sign + l.text.trim())).toEqual([' a', '-b', '+x', ' c']);
  expect(lineDiff('a', ' a').every(l => l.sign === ' ')).toBe(true);
});
test('only lines near an edit are kept, and gaps are marked', () => {
  expect(nearEdits(lineDiff('  a\n  b\n  c\n  d\n  e\n  f', '  A\n  b\n  c\n  d\n  e\n  F')).map(l => l.sign + l.text)).toEqual(['-a', '+A', ' b', ' …', ' e', '-f', '+F']);
});
test('previous version', () => {
  const all = ['1.9.0', '1.10.0', '2.0.0-beta.1', '2.0.0', '1.10.1'];
  expect(previousVersion(all, '2.0.0')).toBe('1.10.1'); expect(previousVersion(all, '1.10.0')).toBe('1.9.0'); expect(previousVersion(all, '1.9.0')).toBeUndefined();
});
