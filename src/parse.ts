import { parse, type Options } from 'acorn';
import { utf8 } from './bytes.ts';

/** acorn's tree, loosely typed: the walkers below visit every kind of node. */
export interface N { type: string; start: number; end: number; [key: string]: unknown }

export const isNode = (v: unknown): v is N => typeof v === 'object' && v !== null && typeof (v as N).type === 'string';
const SKIP = new Set(['type', 'start', 'end', 'loc', 'range', 'sourceFile']);

export function childrenOf(node: N): N[] {
  const out: N[] = [];
  for (const key in node) {
    if (SKIP.has(key)) continue;
    const v = node[key];
    if (Array.isArray(v)) { for (const x of v) if (isNode(x)) out.push(x); }
    else if (isNode(v)) out.push(v);
  }
  return out;
}

/** Finds line numbers from positions. Asking the parser to store them on every node would double the memory a check needs. */
export function lineFinder(source: string): (at: number) => number {
  const starts = [0];
  for (const m of source.matchAll(/\r\n?|[\n\u2028\u2029]/g)) starts.push(m.index + m[0].length);
  return at => { let lo = 0, hi = starts.length; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (starts[mid]! <= at) lo = mid; else hi = mid; } return lo + 1; };
}

export const NOT_JS = 'the code is not valid JavaScript';
export const MAX_SOURCE = 12 * 1024 * 1024;
export type Parsed = { ok: true; tree: N; source: string } | { ok: false; why: string };

// Node.js can blank out TypeScript types by itself. Browsers cannot, so there such files are reported as unread.
const host = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
const strip = (host?.getBuiltinModule?.('node:module') as { stripTypeScriptTypes?: (code: string) => string } | undefined)?.stripTypeScriptTypes;

/**
 * Parses JavaScript, or TypeScript after blanking out its types. Never runs anything.
 * The same text can mean two things: Node reads a .js file as CommonJS unless package.json says "type": "module", and there `<!--` starts a comment.
 */
export function parseSource(bytes: Uint8Array, path: string, module = false): Parsed {
  if (bytes.length > MAX_SOURCE) return { ok: false, why: 'the file is too large' };
  let source = utf8(bytes).replace(/^\uFEFF/, '');
  if (/\.[cm]?ts$/.test(path)) {
    if (!strip) return { ok: false, why: 'TypeScript needs the command-line version' };
    try { source = strip(source); } catch { return { ok: false, why: 'it uses TypeScript features that need a compiler' }; }
  }
  const base: Options = { ecmaVersion: 'latest', allowHashBang: true };
  const asModule: Options = { ...base, sourceType: 'module' };
  const asScript: Options = { ...base, sourceType: 'commonjs' };
  const order = /\.c[jt]s$/.test(path) ? [asScript] : /\.m[jt]s$/.test(path) ? [asModule] : module ? [asModule, asScript] : [asScript, asModule];
  let why = '';
  for (const options of order) {
    try { return { ok: true, tree: parse(source, options) as unknown as N, source }; }
    catch (e) { why = e instanceof RangeError ? 'the code is nested too deeply' : NOT_JS; }
  }
  return { ok: false, why };
}

/** The text of an expression that is already fixed in the source, such as 'child' + '_process'. */
export function fixedText(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (node.type === 'Literal') return typeof node.value === 'string' ? node.value : undefined;
  if (node.type === 'TemplateLiteral') {
    let out = '';
    const quasis = node.quasis as { value: { cooked: string | null } }[], expressions = node.expressions as N[];
    for (let i = 0; i < quasis.length; i++) {
      out += quasis[i]!.value.cooked ?? '';
      if (i < expressions.length) { const t = fixedText(expressions[i]); if (t === undefined) return undefined; out += t; }
    }
    return out;
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const a = fixedText(node.left); if (a === undefined) return undefined;
    const b = fixedText(node.right); return b === undefined ? undefined : a + b;
  }
  return undefined;
}

/** The name of `a.b` or `a['b']`, or undefined when it is only known while running. */
export function memberName(node: N): string | undefined {
  const p = node.property as N;
  return node.computed ? fixedText(p) : p.type === 'PrivateIdentifier' ? `#${p.name as string}` : (p.name as string);
}
