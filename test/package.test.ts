import { expect, test } from 'vitest';
import { compareSnapshots } from '../src/compare.ts';
import { decide } from '../src/verdict.ts';
import { compare, rules, snapshot } from './helpers.ts';

const f = { 'index.js': 'module.exports = 1;' };
test('install scripts', () => {
  expect(rules(compare(f, f, {}, { scripts: { postinstall: 'node x.js' } }))).toEqual(['install-script:stop']);
  expect(rules(compare(f, f, { scripts: { install: 'a' } }, { scripts: { install: 'b' } }))).toEqual(['install-script:stop']);
  expect(rules(compare(f, f, {}, { scripts: { test: 'x', prepare: 'y' } }))).toEqual([]);
  expect(rules(compare(f, { ...f, 'binding.gyp': '{}' }))).toEqual(['install-script:stop']);
});
test('a file started by an install script is read as code even in a test folder', () => {
  const c = compare(f, { ...f, 'test/setup.js': "require('child_process')" }, {}, { scripts: { postinstall: 'node ./test/setup.js' } });
  expect(rules(c)).toEqual(expect.arrayContaining(['install-script:stop', 'process:stop', 'install-file:note']));
});
test('dependencies', () => {
  expect(rules(compare(f, f, {}, { dependencies: { a: '^1.0.0' } }))).toEqual(['new-dependency:note']);
  expect(rules(compare(f, f, { dependencies: { a: '^1.0.0' } }, { dependencies: { a: '^2.0.0' } }))).toEqual(['dependency-range:note']);
  expect(rules(compare(f, f, { dependencies: { a: '^1.0.0' } }, { dependencies: { a: 'github:x/y' } }))).toEqual(['outside-dependency:stop']);
  expect(rules(compare(f, f, {}, { optionalDependencies: { a: 'https://x.example/a.tgz' } }))).toEqual(['outside-dependency:stop']);
});
test('registry record and archive are both looked at', () => {
  const a = snapshot(f, {}, '1.0.0', {}), b = snapshot(f, {}, '1.0.1', { scripts: { postinstall: 'hidden' } });
  expect(rules(compareSnapshots(a, b))).toEqual(['install-script:stop']);
});
test('publisher and build record', () => {
  const a = snapshot(f, {}, '1.0.0', { dist: { tarball: '', attestations: {} }, _npmUser: { name: 'ann' } });
  const b = snapshot(f, {}, '1.0.1', { dist: { tarball: '' }, _npmUser: { name: 'bob' } });
  expect(rules(compareSnapshots(a, b))).toEqual(['lost-provenance:stop', 'new-publisher:note']);
});
test('answers', () => {
  const none = { fixed: [], remaining: [], introduced: [] };
  const vuln = { id: 'GHSA-1', summary: 's', malware: false }, bad = { id: 'MAL-1', summary: 's', malware: true };
  const same = compare(f, f), edit = compare(f, { 'index.js': 'module.exports = 2;' }), stop = compare(f, { 'index.js': "require('net')" }), broken = compare(f, { 'index.js': '((' });
  expect(decide(same, none).verdict).toBe('ROUTINE');
  expect(decide(edit, none).verdict).toBe('UNSURE');
  expect(decide(edit, { ...none, fixed: [vuln] }).verdict).toBe('NOW');
  expect(decide(stop, { ...none, fixed: [vuln] }).verdict).toBe('WAIT');
  expect(decide(broken, { ...none, fixed: [vuln] }).verdict).toBe('UNSURE');
  expect(decide(same, { ...none, introduced: [bad] }).verdict).toBe('WAIT');
  expect(decide(same, { ...none, introduced: [vuln] }).verdict).toBe('WAIT');
  expect(decide(same, { ...none, introduced: [vuln], fixed: [vuln] }).reasons.join(' ')).toContain('also fixes');
  expect(decide(same, undefined).reasons.join()).toContain('could not be looked up');
});
