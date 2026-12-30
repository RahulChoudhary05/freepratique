import { expect, test } from 'vitest';
import { compare, js } from './helpers.ts';

const types = (c: ReturnType<typeof js>) => c.changes.map(x => `${x.type} ${x.name}`);
const BODY = `function check(user) {\n  if (!user) return false;\n  return user.role === 'admin' && user.active;\n}\nmodule.exports = check;`;

test('comments, spacing and quote style are not changes', () => {
  expect(js(BODY, `/* new */ function check( user ){ if(!user) return false // x\n return user.role==="admin"&&user.active }\nmodule.exports=check`).changes).toEqual([]);
});
test('one changed condition is one change, with both versions as proof', () => {
  const c = js(BODY, BODY.replace("=== 'admin'", "!== 'guest'"));
  expect(types(c)).toEqual(['changed check']);
  expect(c.changes[0]!.before).toContain("'admin'"); expect(c.changes[0]!.after).toContain("'guest'");
});
test('only the inner function is reported when only it changed', () => {
  const wrap = (x: string) => `const api = { open() { return function inner() { return ${x}; }; } };`;
  expect(types(js(wrap('1'), wrap('2')))).toEqual(['changed inner']);
});
test('moving and renaming files is not a change', () => {
  expect(compare({ 'a-1x.js': BODY }, { 'b-2y.js': BODY }).changes).toEqual([]);
});
test('swapping two callbacks is seen, although each still exists', () => {
  const c = js('run(function () { a(); }, function () { b(); });', 'run(function () { b(); }, function () { a(); });');
  expect(types(c)).toEqual(['rearranged top-level code']);
});
test('replacing a function with a copy of another one is seen', () => {
  const ok = 'function ok() { return verify(); }', skip = 'function skip() { return true; }';
  expect(js(`${ok}${skip}`, `${ok.replace('return verify();', 'return true;')}${skip}`).changes).toHaveLength(1);
});
test('a copy of code taking over another place is seen even when it is identical', () => {
  const c = js('const a = { login: function () { return verify(); }, open: function () { return true; } };', 'const a = { login: function () { return true; }, open: function () { return true; } };');
  expect(types(c)).toContain('changed login');
});
test('the same edit in CommonJS and ESM files is shown once with both places', () => {
  const f = (n: number) => `function f() { return ${n}; }`;
  const c = compare({ 'a.cjs': f(1), 'a.mjs': f(1) }, { 'a.cjs': f(2), 'a.mjs': f(2) });
  expect(c.changes).toHaveLength(1); expect(c.changes[0]!.places.map(p => p.file)).toEqual(['a.cjs', 'a.mjs']);
});
test("the package's own version number is ignored, other numbers are not", () => {
  expect(js("exports.v = '1.0.0';", "exports.v = '1.0.1';").changes).toEqual([]);
  expect(js("exports.v = '1.0.0';", "exports.v = '7.7.7';").changes).toHaveLength(1);
});
test('an unchanged file that mentions the old version is not a change', () => {
  const kept = { 'old.js': "exports.since = '1.0.0';" };
  expect(compare({ ...kept, 'a.js': 'a()' }, { ...kept, 'a.js': 'a()' }).changes).toEqual([]);
});
test('copying code that already shipped in another file is not new code', () => {
  const fn = 'function helper(a) { return a.trim().toLowerCase(); }';
  expect(compare({ 'lib.js': fn, 'a.js': 'run()' }, { 'lib.js': fn, 'a.js': `run()\n${fn}` }).changes).toEqual([]);
});
test('added and removed functions', () => {
  expect(types(js('function a() { return 1; }', 'function a() { return 1; }\nfunction zed(q) { while (q) q--; }'))).toEqual(['added zed']);
  expect(types(js('function a() { return 1; }\nfunction zed(q) { while (q) q--; }', 'function a() { return 1; }'))).toEqual(['removed zed']);
});
test.each([['x = /a/g', 'x = /a/i'], ['x = 1n', 'x = 2n'], ['x = `a${b}`', 'x = `c${b}`'], ['x = a.b', 'x = a?.b'], ['x = [a,,b]', 'x = [a,b]'], ['async function f(){ return 1 }', 'function f(){ return 1 }'], ['x = a["b"]', 'x = a[b]'], ['let x = 1', 'const x = 1']])('sees the difference between %s and %s', (a, b) => {
  expect(js(a, b).changes).toHaveLength(1);
});
test('TypeScript is read; type-only edits are not changes', () => {
  const c = compare({ 'src/a.ts': 'export function f(a: string) { return a.trim(); }' }, { 'src/a.ts': 'export function f(a: string | null) { return a.trim(); }' });
  expect(c.unread).toEqual([]); expect(c.changes).toEqual([]);
  expect(compare({ 'src/a.ts': 'export const f = (a: string) => a;' }, { 'src/a.ts': 'export const f = (a: string) => a + 1;' }).changes).toHaveLength(1);
});
test('code that cannot be read is reported, not skipped', () => {
  expect(js('a()', 'this is not js').unread).toEqual([{ file: 'index.js', why: 'the code is not valid JavaScript' }]);
  expect(js('a()', `x = ${'['.repeat(50_000)}${']'.repeat(50_000)}`).unread).toHaveLength(1);
  expect(js('not js at all', 'not js at all').unread).toEqual([]);
});
