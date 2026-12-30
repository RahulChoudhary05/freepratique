import { gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { utf8 } from '../src/bytes.ts';
import { LIMITS, readArchive } from '../src/tar.ts';
import { pax, tar } from './helpers.ts';

const names = async (b: Buffer) => [...(await readArchive(b)).keys()];

test('reads files and drops the first folder, whatever it is called', async () => {
  const files = await readArchive(tar([{ path: 'package/a.js', body: 'one' }, { path: 'other/lib/b.js', body: 'x'.repeat(513) }]));
  expect([...files.keys()]).toEqual(['a.js', 'lib/b.js']);
  expect(files.get('lib/b.js')!.bytes.length).toBe(513);
});
test('reads long names in both formats', async () => {
  const long = `package/${'d/'.repeat(80)}f.js`;
  expect(await names(tar([{ path: 'x', type: 'x', body: pax('path', long) }, { path: 'package/short', body: '1' }]))).toEqual([long.slice(8)]);
  expect(await names(tar([{ path: 'x', type: 'L', body: `${long}\0` }, { path: 'package/short', body: '1' }]))).toEqual([long.slice(8)]);
});
test('a long name applies to one file only', async () => {
  expect(await names(tar([{ path: 'x', type: 'x', body: pax('path', 'package/long.js') }, { path: 'package/a' }, { path: 'package/b' }]))).toEqual(['long.js', 'b']);
});
test('the last copy of a repeated path wins, as on disk', async () => {
  expect(utf8((await readArchive(tar([{ path: 'package/a.js', body: 'safe' }, { path: 'package/a.js', body: 'evil' }]))).get('a.js')!.bytes)).toBe('evil');
});
test('links are not treated as files', async () => {
  expect(await names(tar([{ path: 'package/link', type: '2' }, { path: 'package/a' }]))).toEqual(['a']);
});
test.each([
  ['escaping paths', tar([{ path: 'package/../../evil.js' }]), 'outside its own folder'],
  ['escaping paths with backslashes', tar([{ path: 'package\\..\\..\\evil.js' }]), 'outside its own folder'],
  ['bad checksums', tar([{ path: 'package/a', badSum: true }]), 'checksum'],
  ['sizes past the end', tar([{ path: 'package/a', size: 9_000_000 }]), 'cut short'],
  ['non-archives', Buffer.from('hello'), 'damaged'],
  ['empty archives', gzipSync(Buffer.alloc(1024)), 'no files'],
])('refuses %s', async (_n, data, message) => { await expect(readArchive(data)).rejects.toThrow(message); });
test('refuses archives that unpack past the limit', async () => {
  const bomb = tar([{ path: 'package/a', body: Buffer.alloc(2_000_000) }]);
  expect(bomb.length).toBeLessThan(10_000);
  await expect(readArchive(bomb, { ...LIMITS, unpacked: 1_000_000 })).rejects.toThrow('safe limit');
  await expect(readArchive(tar([{ path: 'p/a' }, { path: 'p/b' }]), { ...LIMITS, files: 1 })).rejects.toThrow('more files');
});
