import { isNode, lineFinder, type N } from './parse.ts';
import type { Unit } from './types.ts';

/** Gives equal text the same short id. Exact, so two different pieces of code can never be mistaken for each other. */
export type Ids = (text: string) => string;
export function makeIds(): Ids { const seen = new Map<string, string>(); return t => { let id = seen.get(t); if (!id) seen.set(t, id = String(seen.size)); return id; }; }
const IGNORED = new Set(['type', 'start', 'end', 'loc', 'range', 'sourceFile', 'raw']);
const isFunction = (n: N) => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';

/**
 * Splits a file into units: each top-level statement, and each function with a body, at any depth.
 * Comments and formatting never affect a fingerprint. A text that is only the package's own version is masked, because every release changes it.
 * With `brief`, only the fingerprints are made, which is all that is needed of a file that did not change.
 * `shape` is the fingerprint of the whole file: the same statements in the same order.
 */
export function readUnits(tree: N, source: string, file: string, pkg: { name: string; version: string }, id: Ids, brief = false): { units: Unit[]; shape: string } {
  const all: Unit[] = [], lineOf = lineFinder(source);
  const labels = new Set(['', 'v', ...[pkg.name, pkg.name.replace(/^@.*\//, '')].flatMap(n => ['@', '/', ' ', '-', '/v', ' v'].map(s => n + s))]);
  // Only a whole text such as "1.2.3" or "demo@1.2.3". Inside a longer one, such as an address, the version can matter.
  const mask = (s: string) => (pkg.version && s.endsWith(pkg.version) && labels.has(s.slice(0, -pkg.version.length)) ? `${s.slice(0, -pkg.version.length)}<version>` : s);

  const make = (node: N, name: string): Unit => {
    const unit: Unit = { file, name, line: lineOf(node.start), text: '', own: '', deep: '', words: new Map(), children: [] };
    all.push(unit);
    const parts: string[] = [];
    const cuts: { start: number; end: number }[] = [];

    const write = (value: unknown, hint: string): void => {
      if (Array.isArray(value)) { parts.push('['); for (const v of value) { write(v, hint); parts.push(','); } parts.push(']'); return; }
      if (value instanceof RegExp) return; // `regex` holds the pattern and flags
      if (typeof value === 'bigint') { parts.push(`${value}n`); return; }
      if (typeof value === 'string') { parts.push(JSON.stringify(mask(value))); return; }
      if (value === null || typeof value !== 'object') { parts.push(String(value)); return; }
      if (!isNode(value)) { // regex {pattern, flags} and template {raw, cooked}
        parts.push('{'); for (const [k, v] of Object.entries(value)) { parts.push(k, ':'); write(v, hint); } parts.push('}'); return;
      }
      if (value !== node && isFunction(value) && (value.body as N).type === 'BlockStatement') {
        const own = (value.id as N | null)?.name as string | undefined;
        const child = make(value, own ?? (hint || `callback in ${name}`));
        unit.children.push(child);
        parts.push('ƒ');
        cuts.push({ start: (value.body as N).start, end: (value.body as N).end });
        return;
      }
      parts.push('(', value.type);
      const inner = nameFor(value, hint, name);
      for (const key in value) {
        if (IGNORED.has(key)) continue;
        parts.push(' ', key, '=');
        write(value[key], inner);
      }
      parts.push(')');
    };
    write(node, name);

    const own = parts.join('');
    unit.own = id(own);
    unit.deep = id(`#${unit.own}\n${unit.children.map(c => c.deep).join('\n')}`);
    if (brief) return unit;
    for (const w of own.match(/[\p{L}\p{N}_$]+/gu) ?? []) unit.words.set(w, (unit.words.get(w) ?? 0) + 1);
    let text = '', from = node.start;
    for (const c of cuts) { text += `${source.slice(from, c.start)}{ … }`; from = c.end; }
    unit.text = text + source.slice(from, node.end);
    return unit;
  };

  const top: string[] = [], bang = /^#!.*/.exec(source)?.[0];
  if (bang) {
    const deep = id(bang);
    all.push({ file, name: 'the #! line', line: 1, text: bang, own: deep, deep, words: new Map(), children: [] }); top.push(deep);
  }
  for (const statement of tree.body as N[]) top.push(make(statement, statementName(statement)).deep);
  return { units: all, shape: id(`shape ${top.join(' ')}`) };
}

/** The name a function gets from where it sits: `x = function`, `{ x() {} }`, `class { x() {} }`. */
function nameFor(node: N, hint: string, unitName: string): string {
  const key = (n: N) => { const k = n.key as N; return k.type === 'Identifier' ? k.name as string : k.type === 'PrivateIdentifier' ? `#${k.name as string}` : k.type === 'Literal' ? String(k.value) : ''; };
  switch (node.type) {
    case 'VariableDeclarator': return (node.id as N).type === 'Identifier' ? (node.id as N).name as string : '';
    case 'Property': return key(node);
    case 'MethodDefinition': case 'PropertyDefinition': return `${hint}.${key(node)}`;
    case 'ClassDeclaration': case 'ClassExpression': return ((node.id as N | null)?.name as string | undefined) ?? (hint || 'class');
    case 'ClassBody': return hint;
    case 'AssignmentExpression': return leftName(node.left as N);
    case 'CallExpression': case 'NewExpression': return '';
    case 'ReturnStatement': return `function returned by ${unitName}`;
    default: return hint === unitName ? '' : hint;
  }
}

function leftName(n: N): string {
  if (n.type === 'Identifier') return n.name as string;
  if (n.type === 'MemberExpression' && !n.computed) { const left = leftName(n.object as N); return `${left ? `${left}.` : ''}${(n.property as N).name as string}`; }
  return n.type === 'ThisExpression' ? 'this' : '';
}

function statementName(s: N): string {
  const id = (n: unknown) => (isNode(n) && typeof n.name === 'string' ? n.name : undefined);
  switch (s.type) {
    case 'FunctionDeclaration': case 'ClassDeclaration': return id(s.id) ?? 'default export';
    case 'VariableDeclaration': return (s.declarations as N[]).map(d => id(d.id) ?? 'values').slice(0, 3).join(', ');
    case 'ImportDeclaration': return `import ${String((s.source as N).value)}`;
    case 'ExportNamedDeclaration': return isNode(s.declaration) ? statementName(s.declaration) : 'exports';
    case 'ExportDefaultDeclaration': return id((s.declaration as N).id) ?? 'default export';
    case 'ExpressionStatement': {
      const e = s.expression as N;
      return (e.type === 'AssignmentExpression' && leftName(e.left as N)) || 'top-level code';
    }
    default: return 'top-level code';
  }
}
