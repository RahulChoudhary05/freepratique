import { childrenOf, fixedText, isNode, lineFinder, memberName, type N } from './parse.ts';
import type { Power, PowerKind } from './types.ts';

const NETWORK = new Set(['http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns', 'dns/promises', 'undici', 'node-fetch', 'axios', 'got', 'ws', 'request', 'superagent', 'needle', 'cross-fetch', 'ssh2', 'nodemailer', 'follow-redirects']);
const PROCESS = new Set(['child_process', 'cluster', 'execa', 'cross-spawn', 'shelljs', 'node-pty']);
const FILES = new Set(['fs', 'fs/promises', 'fs-extra', 'graceful-fs']);
const WRITES = new Set(['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'createWriteStream', 'rename', 'renameSync', 'copyFile', 'copyFileSync', 'cp', 'cpSync', 'chmod', 'chmodSync', 'symlink', 'symlinkSync', 'outputFile', 'outputFileSync', 'writeJson', 'writeJsonSync', 'rm', 'rmSync', 'unlink', 'unlinkSync']);
const NET_GLOBALS = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'RTCPeerConnection', 'WebTransport']);
const GLOBAL = new Set(['globalThis', 'global', 'window', 'self']);
const WATCHED = new Set([...NET_GLOBALS, ...GLOBAL, 'process', 'require', 'eval', 'Function', 'navigator', 'module']);
const SECRET_PATH = /(^|[\\/~\s"'])\.(npmrc|pypirc|netrc|aws|ssh|kube|docker[\\/]config\.json|git-credentials|gnupg|env(\.\w+)?|claude|codex|cursor)([\\/\s"']|$)|\bid_(rsa|ed25519|ecdsa)\b|\b(Login Data|wallet\.dat|Local State)\b|gcloud[\\/](credentials|application_default)/;
/** Folders where AI coding tools keep instructions, not keys. Many tools add files there on purpose. */
const AI_FOLDER = /\.(?:claude|codex|cursor)[\\/](?:skills|rules|commands|agents|prompts|plugins|hooks)\b/;
const PACKED = /^(?:[A-Za-z0-9+/_-]{400,}={0,2}|(?:[0-9a-fA-F]{2}){200,})$/;

/** Public inboxes and tunnels: anybody can read what arrives there without owning a server. Stolen data usually goes to one of these. */
const DROP_HOST = /(?:^|\.)(?:webhook\.site|requestbin\.(?:com|net)|pipedream\.net|requestcatcher\.com|hookbin\.com|beeceptor\.com|requestrepo\.com|interact\.sh|oast\.(?:pro|live|site|online|fun|me)|oastify\.com|burpcollaborator\.net|dnslog\.cn|ngrok\.io|ngrok\.app|ngrok-free\.(?:app|dev)|trycloudflare\.com|loca\.lt|localhost\.run|serveo\.net|lhr\.life|transfer\.sh)$/i;
/** On a chat or paste service, only an address with somebody's own key or paste in it is a drop point. */
const DROP_LINK = /\bdiscord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+|\bapi\.telegram\.org\/bot\d+:|\bhooks\.slack\.com\/services\/T\w+|\b(?:pastebin\.com\/raw|rentry\.co|paste\.ee\/r|dpaste\.com)\/\w+/i;
/** Cloud machines hand out their own keys at these addresses. */
const CLOUD_KEYS = /^(?:169\.254\.169\.254|169\.254\.170\.2|metadata\.google\.internal|100\.100\.100\.200)$/;
/** Files that make code run again later: at login, on a schedule, in a build, or on the next commit. */
const STARTUP = /(?:^|[\\/~\s"'])\.(?:bashrc|bash_profile|zshrc|zprofile|zshenv|profile)\b|\.github[\\/]workflows\b|\.git[\\/]hooks\b|\bLaunch(?:Agents|Daemons)\b|\/etc\/(?:cron|systemd|rc\.local)|\bcrontab\b|\.config[\\/](?:systemd|autostart)\b|CurrentVersion\\+Run\b|Start Menu\\+Programs\\+Startup|\bauthorized_keys\b|\.vscode[\\/]tasks\.json/;
/** Characters that nobody sees in an editor. One or two are normal in emoji and some languages; a long row of them is a message. */
const INVISIBLE = /[\u115f\u1160\u180b-\u180f\u200b-\u200d\u2060-\u2064\u3164\ufe00-\ufe0f\uffa0\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]{12,}/gu;
/** Characters that make text read in another order than it runs (CVE-2021-42574). */
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g;

/** Names that bundlers and loaders really use for require. Words such as checkRequired are not among them. */
const REQUIRE = /^(?:_+|node|native|custom|real|orig|original|__non_webpack_)?_?require_*\$?\d*$/i;
/** Looking a name up in a list does not load it. */
const LOOKUP = new Set(['includes', 'has', 'indexOf', 'startsWith', 'endsWith', 'add', 'delete', 'push', 'test', 'match', 'equal', 'equals', 'strictEqual', 'mock', 'unmock', 'doMock', 'external', 'log', 'warn', 'error', 'isBuiltin', 'debug', 'debuglog']);
/** Calls that look for something on a web page, where ".cursor" is a style and not a folder. */
const PAGE = /^(?:querySelector(?:All)?|closest|matches|find|\$)$/;
/** What a package is called when only one of its files is loaded: axios/dist/axios.js is axios. */
const packageOf = (spec: string) => /^(?:@[^/]+\/)?[^/]+/.exec(spec)?.[0] ?? spec;
const EXAMPLE = /(?:^|\.)example\.(?:com|org|net)$/i;
const HOST = /^(?:(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+|\d{1,3}(?:\.\d{1,3}){3}|\[?[0-9a-f]*:[0-9a-f:]+\]?)$/i;
const SCRAMBLED = /^_0x[0-9a-f]{4,}$/i;

/** False for names that only look like a variable: `x.fetch`, `{ fetch: 1 }`, labels and the names in import lists. */
function isReference(n: N, parent: N | undefined): boolean {
  if (!parent) return false;
  if (parent.type === 'MemberExpression') return parent.object === n || Boolean(parent.computed);
  if (parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') return parent.value === n || Boolean(parent.computed);
  return !/^(?:Import|Export)\w*Specifier$|^(?:Labeled|Break|Continue)Statement$|^MetaProperty$/.test(parent.type);
}

type Kind = 'global' | 'process' | 'env';
interface Scope { names: Set<string>; alias: Map<string, Kind>; up?: Scope }

/** What loading a module makes possible, if it is one of the powerful ones. */
export function modulePower(spec: string): { kind: PowerKind; detail: string } | undefined {
  const full = spec.replace(/^node:/, ''), m = [full, packageOf(full)].find(x => NETWORK.has(x) || PROCESS.has(x)) ?? full;
  if (NETWORK.has(m) || /^_(?:http|tls)_/.test(m)) return { kind: 'network', detail: m };
  if (PROCESS.has(m)) return { kind: 'process', detail: m };
  if (m === 'vm') return { kind: 'dynamic-code', detail: 'vm module' };
  if (m === 'process') return { kind: 'env-all', detail: 'process module' };
  if (/^data:/i.test(spec)) return { kind: 'dynamic-code', detail: 'code loaded from a data: address' };
  if (/^https?:/i.test(spec)) return { kind: 'network', detail: 'code loaded from a web address' };
  return undefined;
}

/** Lists what a file is able to do, from its syntax tree. Fixed rules only; no AI. */
export function readPowers(tree: N, source: string, file: string): Power[] {
  const out: Power[] = [], lineOf = lineFinder(source);
  const add = (kind: PowerKind, detail: string, node: N) => {
    out.push({ kind, detail, file, line: lineOf(node.start), text: snippet(source, node) });
  };
  const requires = new Set<string>(), scrambled = new Set<string>(), factories = new Set<string>(), { scopes, top, sites, kindOf } = readScopes(tree);
  /** Expressions that are only asked whether they exist, as in `process.env && …`. */
  const tested = new Set<N>();
  /** Where texts sit in the file. Outside of them, a direction-changing character has no honest use. */
  const quoted: [number, number][] = [];
  const addHost = (host: string, node: N) => {
    const h = host.toLowerCase();
    if (CLOUD_KEYS.test(h)) add('secret-path', `cloud keys at ${h}`, node); else add(DROP_HOST.test(h) ? 'drop-host' : 'host', h, node);
  };
  const usesFiles = { value: false }, writes: { name: string; node: N }[] = [];

  const loaded = (spec: string, node: N) => {
    const p = modulePower(spec);
    if (p) add(p.kind, p.detail, node);
    if (FILES.has(spec.replace(/^node:/, ''))) usesFiles.value = true;
  };
  const isProcess = (spec: string | undefined) => spec === 'process' || spec === 'node:process';
  /** An address given in parts, as in `{ hostname: 'x.dev' }`, is an address all the same. */
  const hostPart = (key: unknown, value: unknown, node: N) => {
    const t = key === 'host' || key === 'hostname' ? fixedText(value) : undefined;
    if (t !== undefined && HOST.test(t) && !EXAMPLE.test(t)) addHost(t, node);
  };

  const visit = (node: N, parent: N | undefined, scope: Scope): void => {
    const here = scopes.get(node) ?? scope;
    if (node.type === 'LogicalExpression') { if (tested.has(node) || node.operator === '&&') tested.add(node.left as N); if (tested.has(node)) tested.add(node.right as N); }
    else if (node.type === 'IfStatement' || node.type === 'ConditionalExpression') tested.add(node.test as N);
    const free = (name: string) => { for (let s: Scope | undefined = here; s; s = s.up) if (s.names.has(name)) return false; return true; };
    const isFree = (n: unknown, name: string) => isNode(n) && n.type === 'Identifier' && n.name === name && free(name);
    /** `x`, or `globalThis.x`, when x is the real global. */
    const globalName = (n: unknown): string | undefined => {
      if (!isNode(n)) return undefined;
      if (kindOf(n, here) === 'process') return 'process';
      if (n.type === 'Identifier') return free(n.name as string) ? n.name as string : undefined;
      if (n.type === 'MemberExpression' && isGlobalObject(n.object)) return memberName(n);
      return undefined;
    };

    /** require under any of its names: `require`, `(0, require)`, an alias, `require.call`, `createRequire(...)`, `Module._load`. */
    const requireLike = (n: N): boolean => {
      if (n.type === 'SequenceExpression') return requireLike((n.expressions as N[]).at(-1)!);
      if (n.type === 'Identifier') return globalName(n) === 'require' || requires.has(n.name as string) || REQUIRE.test(n.name as string);
      if (n.type === 'CallExpression') { const c = n.callee as N; return (c.type === 'Identifier' && factories.has(c.name as string)) || /^createRequire/.test((c.type === 'Identifier' ? c.name as string : c.type === 'MemberExpression' ? memberName(c) : undefined) ?? ''); }
      if (n.type !== 'MemberExpression') return false;
      const m = memberName(n);
      return (m === 'require' && !((n.object as N).type === 'Identifier' && !MODULE.test((n.object as N).name as string) && !isGlobalObject(n.object))) || m === '_load' || ((m === 'call' || m === 'apply' || m === 'bind') && requireLike(n.object as N));
    };
    const isGlobalObject = (n: unknown) => isNode(n) && kindOf(n, here) === 'global';
    /** A powerful global that is handed on or replaced instead of called, as in `real = fetch; fetch = mine`. */
    const taken = (n: N, up: N) => {
      const g = globalName(n);
      if (!g || tested.has(n) || (up.type === 'CallExpression' && (up.callee as N).name === 'Boolean') || up.type === 'UnaryExpression' || up.type === 'BinaryExpression' || ((up.type === 'IfStatement' || up.type === 'ConditionalExpression') && up.test === n)) return;
      if (NET_GLOBALS.has(g)) add('network', g, n);
      else if (g === 'eval') add('dynamic-code', 'eval', n);
      else if (g === 'require' && up.type !== 'MemberExpression' && up.type !== 'SequenceExpression' && !(up.type === 'VariableDeclarator' && up.init === n) && !((up.type === 'CallExpression') && up.callee === n)) add('dynamic-load', 'require handed to other code', n);
      else if (g === 'Function' && (up.type === 'SequenceExpression' || (up.type === 'VariableDeclarator' && up.init === n) || (up.type === 'AssignmentExpression' && up.right === n))) add('dynamic-code', 'new Function', n);
    };

    switch (node.type) {
      case 'ImportDeclaration': case 'ExportNamedDeclaration': case 'ExportAllDeclaration':
        if (isNode(node.source)) {
          const from = String(node.source.value);
          // The names it brings in are followed below, so importing process says nothing by itself.
          if (!(isProcess(from) && node.type === 'ImportDeclaration')) loaded(from, node);
          if (node.type === 'ImportDeclaration') for (const s of node.specifiers as N[]) if ((s.imported as N | undefined)?.name === 'createRequire') factories.add((s.local as N).name as string);
          for (const s of (node.specifiers as N[] | undefined) ?? []) { const n = (s.imported as N | undefined)?.name; if (typeof n === 'string' && WRITES.has(n)) writes.push({ name: n, node }); }
        }
        // Handing out the environment lets any other file read all of it.
        else if (node.type === 'ExportNamedDeclaration' && [...((node.specifiers as N[]) ?? []).map(s => s.local as N), ...declaredNames(node.declaration)].some(n => kindOf(n, here) === 'env')) add('env-all', 'all environment variables', node);
        break;
      case 'ImportExpression': { const t = fixedText(node.source); if (t === undefined) add('dynamic-load', 'import() of a name made at run time', node); else loaded(t, node); break; }
      case 'CallExpression': case 'NewExpression': {
        const callee = node.callee as N, args = node.arguments as N[], g = globalName(callee);
        const kept = parent?.type === 'VariableDeclarator' || (parent?.type === 'MemberExpression' && parent.object === node);
        const viaModule = callee.type === 'MemberExpression' && isFree(callee.object, 'module') && memberName(callee) === 'require';
        const texts = args.flatMap(a => (a.type === 'ArrayExpression' ? a.elements as (N | null)[] : [a])).map(fixedText).filter(t => t !== undefined);
        const other = requireLike(callee);
        // Nobody passes this exact name around for another reason.
        const how = callee.type === 'MemberExpression' ? memberName(callee) ?? '' : callee.type === 'Identifier' && LOOKUP.has(callee.name as string) ? callee.name as string : '', direct = how === 'apply' ? texts : args.map(fixedText);
        if (g !== 'require' && !other && node.type === 'CallExpression' && !LOOKUP.has(how) && direct.some(t => t !== undefined && /^(?:node:)?child_process$/.test(t))) add('process', 'child_process', node);
        if (node.type === 'NewExpression' && (callee.name === 'Worker' || how === 'Worker') && args.some(a => a.type === 'ObjectExpression' && (a.properties as N[]).some(p => isNode(p.key) && (p.key.name ?? p.key.value) === 'eval' && isNode(p.value) && p.value.value === true))) add('dynamic-code', 'worker started from text', node);
        if (callee.type === 'CallExpression' && isNode(callee.callee) && callee.callee.type === 'MemberExpression' && memberName(callee.callee) === 'constructor') add('dynamic-code', 'constructor used to build a function', node);
        if (g === 'require' || viaModule) { if (args.length) { const t = fixedText(args[0]); if (t === undefined) add('dynamic-load', 'require() of a name made at run time', node); else if (!(isProcess(t) && kept)) loaded(t, node); } }
        // The same thing under another name: `r = require`, a bundler's `__require`, `process.mainModule.require`.
        else if (other && texts.length) { for (const t of texts) loaded(t, node); }
        else if (g === 'eval') add('dynamic-code', 'eval', node);
        else if (g === 'Function') { if (!/^\s*return this;?\s*$/.test(fixedText(args.at(-1)) ?? '')) add('dynamic-code', 'new Function', node); }
        else if (g && NET_GLOBALS.has(g)) add('network', g, node);
        else if ((g === 'setTimeout' || g === 'setInterval') && fixedText(args[0]) !== undefined) add('dynamic-code', `${g} with text`, node);
        else if (callee.type === 'MemberExpression') {
          const m = memberName(callee), owner = globalName(callee.object);
          if (m === '_compile') add('dynamic-code', 'module._compile', node);
          if (((m === 'call' || m === 'apply') && owner === 'Function') || ((m === 'construct' || m === 'apply') && owner === 'Reflect' && globalName(args[0]) === 'Function')) add('dynamic-code', 'new Function', node);
          if (/^(?:connect|createConnection)$/.test(m ?? '')) hostPart('host', args[1], node);
          if (m === undefined && isGlobalObject(callee.object)) add('dynamic-code', 'hidden call of a global by a made-up name', node);
          if (m === 'get' && isFree(callee.object, 'Reflect') && isGlobalObject(args[0]) && WATCHED.has(fixedText(args[1]) ?? 'eval')) add('dynamic-code', `hidden use of ${fixedText(args[1]) ?? 'a global'}`, node);
          if (m && WRITES.has(m)) writes.push({ name: m, node });
          if (m === 'sendBeacon' && globalName(callee.object) === 'navigator') add('network', 'sendBeacon', node);
          if ((m === 'binding' || m === 'dlopen' || m === '_linkedBinding' || m === 'getBuiltinModule') && globalName(callee.object) === 'process') {
            const t = fixedText(args[0]);
            if (m === 'getBuiltinModule' && t !== undefined) loaded(t, node); else add('process', `process.${m}`, node);
          }
        } else if (callee.type === 'Identifier' && WRITES.has(callee.name as string)) writes.push({ name: callee.name as string, node });
        break;
      }
      case 'Identifier':
        if (SCRAMBLED.test(node.name as string) && scrambled.add(node.name as string).size === 10) add('dynamic-code', 'scrambled names', node);
        if (isReference(node, parent) && !sites.has(node)) { taken(node, parent!); if (kindOf(node, here) === 'env') envUse(node, parent); }
        break;
      case 'MemberExpression': {
        taken(node, parent!);
        // Every function's constructor is Function itself, which turns text into code.
        if (memberName(node) === 'constructor' && isNode(node.object) && parent?.type !== 'BinaryExpression') {
          const o = node.object, made = o.type === 'CallExpression' && (o.callee as N).type === 'MemberExpression' && memberName(o.callee as N) === 'getPrototypeOf' ? (o.arguments as N[])[0] : o.type === 'MemberExpression' && memberName(o) === '__proto__' ? o.object as N : o;
          if (made && /^(?:ArrowFunction|Function)Expression$/.test(made.type)) add('dynamic-code', 'constructor of a function', node);
          else if (o.type === 'MemberExpression' && memberName(o) === 'prototype' && globalName(o.object) === 'Function') add('dynamic-code', 'new Function', node);
          else if (o.type === 'MemberExpression' && memberName(o) === 'constructor') add('dynamic-code', 'constructor.constructor', node);
        }
        if (globalName(node.object) === 'process' && memberName(node) === 'env') envUse(node, parent);
        if (isGlobalObject(node.object) && node.computed) {
          const t = memberName(node);
          // A global spelled out in brackets, such as globalThis['ev' + 'al'], is a way to hide it.
          if (t !== undefined && (node.property as N).type !== 'Literal' && WATCHED.has(t)) add('dynamic-code', `hidden use of ${t}`, node);
        }
        break;
      }
      case 'Property': hostPart(isNode(node.key) && !node.computed ? node.key.name ?? node.key.value : undefined, node.value, node); break;
      case 'AssignmentExpression':
        if (isNode(node.left) && node.left.type === 'MemberExpression') hostPart(memberName(node.left), node.right, node);
        if (isNode(node.left) && node.left.type === 'Identifier' && globalName(node.right) === 'require') requires.add(node.left.name as string);
        break;
      case 'VariableDeclarator':
        if (isNode(node.id) && node.id.type === 'Identifier' && isNode(node.init) && requireLike(node.init)) requires.add(node.id.name as string);
        if (isNode(node.id) && node.id.type === 'ObjectPattern' && isNode(node.init)) {
          for (const p of node.id.properties as N[]) if (isNode(p.key) && p.key.name === 'createRequire' && isNode(p.value) && p.value.type === 'Identifier') factories.add(p.value.name as string);
          for (const p of node.id.properties as N[]) {
            const n = isNode(p.key) ? String(p.key.name ?? p.key.value) : '';
            if (isGlobalObject(node.init)) { if (NET_GLOBALS.has(n)) add('network', n, node); else if (n === 'eval' || n === 'Function') add('dynamic-code', n === 'eval' ? n : 'new Function', node); }
            else if (globalName(node.init) === 'process' && /^(?:binding|dlopen|_linkedBinding|getBuiltinModule)$/.test(n)) add('process', `process.${n}`, node);
          }
          for (const p of node.id.properties as N[]) { const n = isNode(p.key) ? p.key.name : undefined; if (typeof n === 'string' && WRITES.has(n)) writes.push({ name: n, node }); }
        }
        break;
      case 'Literal': case 'TemplateElement': {
        const s = node.type === 'Literal' ? node.value : (node.value as { cooked: string | null }).cooked;
        quoted.push([node.start, node.end]);
        if (typeof s !== 'string' || s.length < 4) break;
        const ai = s.length < 5000 ? AI_FOLDER.exec(s)?.[0] : undefined, rest = ai ? s.replaceAll(new RegExp(AI_FOLDER, 'g'), '') : s;
        if (ai) add('ai-folder', ai, node);
        const page = parent?.type === 'CallExpression' && PAGE.test(String((parent.callee as N).type === 'MemberExpression' ? memberName(parent.callee as N) : (parent.callee as N).name));
        if (s.length < 5000 && SECRET_PATH.test(rest) && !inProse(rest) && !page) add('secret-path', SECRET_PATH.exec(rest)![0].trim().replace(/^["'\\/~\s]+|["'\s\\/]+$/g, ''), node);
        for (const m of s.slice(0, 20_000).matchAll(/\b(?:https?|wss?|ftp):\/\/(?:[^\s/@"'<>]*@)?((?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])/gi)) if (!EXAMPLE.test(m[1]!)) addHost(m[1]!, node);
        const drop = DROP_LINK.exec(s.slice(0, 20_000))?.[0]; if (drop) add('drop-host', drop, node);
        if (s.length < 5000 && STARTUP.test(s)) add('startup-path', STARTUP.exec(s)![0].trim().replace(/^["'\\/~]+/, ''), node);
        if (s.length >= 400 && PACKED.test(s)) add('encoded-blob', `packed data (${s.length} characters)`, node);
        break;
      }
    }
    for (const c of childrenOf(node)) visit(c, node, here);
  };

  const envUse = (node: N, parent: N | undefined) => {
    if (parent?.type === 'MemberExpression' && parent.object === node) {
      const name = memberName(parent);
      add('env', name ?? 'a variable chosen at run time', parent);
    } else if (parent?.type === 'VariableDeclarator' && isNode(parent.id) && parent.id.type === 'ObjectPattern' && (parent.id.properties as N[]).every(p => p.type === 'Property' && !p.computed)) {
      for (const p of parent.id.properties as N[]) add('env', String((p.key as N).name ?? (p.key as N).value), parent);
    } else if (parent?.type === 'BinaryExpression' || parent?.type === 'UnaryExpression') return; // `'X' in process.env`, `typeof process.env`
    else if (tested.has(node)) return; // only asks whether it exists
    else add('env-all', 'all environment variables', node);
  };

  visit(tree, undefined, top);
  // These are looked for in the raw text, because a comment is where they do the most harm.
  for (const m of source.matchAll(INVISIBLE)) { add('hidden-text', 'a long row of invisible characters', { type: 'text', start: m.index, end: m.index + m[0].length }); break; }
  for (const m of source.matchAll(BIDI)) if (!quoted.some(([a, b]) => m.index >= a && m.index < b)) { add('hidden-text', 'characters outside of any text that make code read differently from how it runs', { type: 'text', start: m.index, end: m.index + 80 }); break; }
  if (usesFiles.value) for (const w of writes) add('file-write', w.name, w.node);
  return out;
}

/** "Add it to your .env file" is advice for a person. "cat ~/.npmrc" is not. */
const inProse = (s: string) => /\s/.test(s) && /^["'\s]*\.(?:env|claude|codex|cursor)/.test(SECRET_PATH.exec(s)![0]);

/** Objects whose .require really is require. */
const MODULE = /^(?:mod|module|main|parent|root|m|_?this|self|_?Module)\d*$/i;

function declaredNames(d: unknown): N[] {
  const out: N[] = [];
  if (isNode(d) && d.type === 'VariableDeclaration') for (const x of d.declarations as N[]) names(x.id as N, out);
  return out;
}
function names(p: N, out: N[]): void {
  if (p.type === 'Identifier') out.push(p);
  else if (p.type === 'ObjectPattern') for (const x of p.properties as N[]) names((x.type === 'RestElement' ? x.argument : x.value) as N, out);
  else if (p.type === 'ArrayPattern') { for (const x of p.elements as (N | null)[]) if (x) names(x, out); }
  else if (p.type === 'RestElement') names(p.argument as N, out);
  else if (p.type === 'AssignmentPattern') names(p.left as N, out);
}

/**
 * Every scope of a file, with other names for the global object, for process and for process.env:
 * `const g = globalThis`, `(function (root) { … })(window)`, `const { env } = process`.
 */
function readScopes(tree: N) {
  const scopes = new Map<N, Scope>(), sites = new Set<N>(), top: Scope = { names: new Set(), alias: new Map() };
  const notes: { to: N; at: Scope; from: N | Kind; seen: Scope }[] = [];
  const owner = (name: string, s: Scope): Scope => { let x = s; while (!x.names.has(name) && x.up) x = x.up; return x; };

  const kindOf = (n: unknown, s: Scope): Kind | undefined => {
    if (!isNode(n)) return undefined;
    switch (n.type) {
      case 'Identifier': {
        const name = n.name as string, o = owner(name, s), known = o.alias.get(name);
        return known ?? (o.names.has(name) ? undefined : GLOBAL.has(name) ? 'global' : name === 'process' ? 'process' : undefined);
      }
      case 'MemberExpression': {
        const k = kindOf(n.object, s); if (!k || k === 'env') return undefined;
        const m = memberName(n);
        return k === 'global' ? (m === 'process' ? 'process' : GLOBAL.has(m ?? '') ? 'global' : undefined) : m === 'env' ? 'env' : undefined;
      }
      case 'ConditionalExpression': return kindOf(n.consequent, s) ?? kindOf(n.alternate, s);
      case 'LogicalExpression': return (n.operator === '&&' ? undefined : kindOf(n.left, s)) ?? kindOf(n.right, s);
      case 'SequenceExpression': return kindOf((n.expressions as N[]).at(-1), s);
      case 'AssignmentExpression': return kindOf(n.right, s);
      case 'CallExpression': return (n.callee as N).name === 'require' && /^(?:node:)?process$/.test(fixedText((n.arguments as N[])[0]) ?? '') ? 'process' : undefined;
      default: return undefined;
    }
  };

  const visit = (n: N, scope: Scope): void => {
    let here = scope;
    if (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression') {
      here = { names: new Set(), alias: new Map(), up: scope };
      for (const p of n.params as N[]) { bind(p, here.names); const all: N[] = []; names(p, all); for (const x of all) sites.add(x); }
      if (n.type === 'FunctionExpression' && isNode(n.id)) bind(n.id, here.names);
      hoist(n.body as N, here.names);
    } else if (/^(BlockStatement|ForStatement|ForInStatement|ForOfStatement|SwitchStatement|CatchClause|StaticBlock)$/.test(n.type)) {
      here = { names: new Set(), alias: new Map(), up: scope };
      if (n.type === 'CatchClause' && isNode(n.param)) bind(n.param, here.names);
      for (const c of n.type === 'SwitchStatement' ? (n.cases as N[]).flatMap(k => k.consequent as N[]) : childrenOf(n)) declare(c, here.names);
    }
    if (here !== scope) scopes.set(n, here);
    if (n.type === 'VariableDeclarator') {
      const all: N[] = []; names(n.id as N, all); for (const x of all) sites.add(x);
      if (isNode(n.init)) notes.push({ to: n.id as N, at: here, from: n.init, seen: here });
    } else if (n.type === 'AssignmentExpression') {
      const all: N[] = []; if ((n.left as N).type !== 'MemberExpression') names(n.left as N, all); for (const x of all) sites.add(x);
      notes.push({ to: n.left as N, at: here, from: n.right as N, seen: here });
    } else if (n.type === 'ImportDeclaration' && /^(?:node:)?process$/.test(String((n.source as N).value))) {
      for (const s of n.specifiers as N[]) if (!s.imported || (s.imported as N).name === 'env' || (s.imported as N).name === 'default') notes.push({ to: s.local as N, at: here, from: (s.imported as N | undefined)?.name === 'env' ? 'env' : 'process', seen: here });
    } else if (n.type === 'CallExpression') {
      const direct = n.callee as N, through = direct.type === 'MemberExpression' && memberName(direct) === 'call', f = through ? direct.object as N : direct;
      if (/^(?:ArrowFunction|Function)Expression$/.test(f.type)) calls.push({ f, args: (n.arguments as N[]).slice(through ? 1 : 0), seen: here });
    }
    for (const c of childrenOf(n)) visit(c, here);
  };
  const calls: { f: N; args: N[]; seen: Scope }[] = [];
  hoist(tree, top.names);
  visit(tree, top);
  for (const c of calls) (c.f.params as N[]).forEach((p, i) => { const from = c.args[i]; if (from) notes.push({ to: p, at: scopes.get(c.f)!, from, seen: c.seen }); });

  const set = (to: N, at: Scope, kind: Kind): boolean => {
    if (to.type === 'AssignmentPattern') return set(to.left as N, at, kind);
    if (to.type === 'Identifier') { const name = to.name as string, o = owner(name, at); if (o.alias.has(name)) return false; o.alias.set(name, kind); return true; }
    let changed = false;
    if (to.type === 'ObjectPattern') for (const p of to.properties as N[]) {
      const key = p.type === 'Property' && !p.computed ? String((p.key as N).name ?? (p.key as N).value) : '';
      const inner: Kind | undefined = kind === 'process' ? (key === 'env' ? 'env' : undefined) : kind === 'global' ? (key === 'process' ? 'process' : GLOBAL.has(key) ? 'global' : undefined) : undefined;
      if (inner && set(p.value as N, at, inner)) changed = true;
    }
    return changed;
  };
  // A name can be passed on several times, so this repeats until nothing new turns up.
  for (let i = 0, more = true; more && i < 8; i++) {
    more = false;
    for (const t of notes) {
      const k = typeof t.from === 'string' ? t.from : kindOf(t.from, t.seen);
      // `const env = process.env` is reported where it is written, so its later uses are not followed.
      if (k && !(k === 'env' && typeof t.from !== 'string') && set(t.to, t.at, k)) more = true;
    }
  }
  return { scopes, top, sites, kindOf };
}

function bind(pattern: N, names: Set<string>): void {
  switch (pattern.type) {
    case 'Identifier': names.add(pattern.name as string); break;
    case 'ObjectPattern': for (const p of pattern.properties as N[]) bind((p.type === 'RestElement' ? p.argument : p.value) as N, names); break;
    case 'ArrayPattern': for (const e of pattern.elements as (N | null)[]) if (e) bind(e, names); break;
    case 'RestElement': bind(pattern.argument as N, names); break;
    case 'AssignmentPattern': bind(pattern.left as N, names); break;
  }
}

/** Names a statement declares in its own block. A plain `const proc = require(...)` counts like any other. */
function declare(s: N, names: Set<string>): void {
  if (s.type === 'VariableDeclaration') for (const d of s.declarations as N[]) { if (!sameGlobal(d)) bind(d.id as N, names); }
  else if ((s.type === 'FunctionDeclaration' || s.type === 'ClassDeclaration') && isNode(s.id)) bind(s.id, names);
  else if (s.type === 'ImportDeclaration') { const from = String((s.source as N).value).replace(/^node:/, ''); for (const x of s.specifiers as N[]) { const local = x.local as N; if (!(local.name === 'process' && from === 'process')) bind(local, names); } }
  else if ((s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration') && isNode(s.declaration)) declare(s.declaration, names);
}

/** `var process = globalThis.process`, `const process = require('process')`, `const require = createRequire(...)` keep the real thing. */
function sameGlobal(d: N): boolean {
  const id = d.id as N, init = d.init as N | null;
  if (id.type !== 'Identifier' || !WATCHED.has(id.name as string) || !isNode(init)) return false;
  if (init.type === 'MemberExpression') return memberName(init) === id.name;
  if (init.type !== 'CallExpression') return false;
  const callee = init.callee as N, arg = fixedText((init.arguments as N[])[0])?.replace(/^node:/, '');
  const name = callee.type === 'Identifier' ? callee.name as string : callee.type === 'MemberExpression' ? memberName(callee) : undefined;
  return (name === 'require' && arg === id.name) || (id.name === 'require' && /^createRequire/.test(name ?? ''));
}

/** Adds declarations of this body plus every `var` inside it, without entering inner functions. */
function hoist(body: N, names: Set<string>): void {
  const inner = Array.isArray(body.body) ? body.body as N[] : [body];
  for (const s of inner) declare(s, names);
  const vars = (n: N): void => {
    if (/Function/.test(n.type) || n.type === 'ClassBody') return;
    if (n.type === 'VariableDeclaration' && n.kind === 'var') for (const d of n.declarations as N[]) if (!sameGlobal(d)) bind(d.id as N, names);
    for (const c of childrenOf(n)) vars(c);
  };
  for (const s of inner) vars(s);
}

export function snippet(source: string, node: N): string {
  const s = source.slice(node.start, Math.min(node.end, node.start + 400)).replace(/\s+/g, ' ');
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
}
