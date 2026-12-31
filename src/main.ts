import { parseArgs } from 'node:util';
import { checkUpdate } from './check.ts';
import { PratiqueError } from './errors.ts';
import { format, formatProject, markdown, markdownProject, safe } from './format.ts';
import { checkLocks } from './project.ts';
import type { Fetch } from './registry.ts';

export const HELP = `
freepratique: what really changed in an npm update?

  freepratique check <package>                the latest version against the one before
  freepratique check <package> <new>          a version against the one before it
  freepratique check <package> <old> <new>    any two versions
  freepratique lock <old file> <new file>     every package that differs between two lockfiles

  Lockfiles: package-lock.json, yarn.lock, pnpm-lock.yaml, bun.lock. Use - to read one from a pipe:
  git show main:package-lock.json | npx freepratique lock - package-lock.json

  --all              show every change and note
  --json             print the full result as JSON
  --markdown         print a summary for a pull request or a build page
  --registry <url>   use another npm registry
  --version, --help

Answers: NOW      fixes a published security problem, no warning signs
         WAIT     gains abilities a person should check, or is known malware
         ROUTINE  no code that runs has changed
         UNSURE   the code changed and this version cannot judge it alone

Exit codes: 0 finished, 1 WAIT or known malware, 2 a check could not run.
Package code is read in memory. It is never installed, saved or run.
`;

/** Still the same JSON, but invisible and direction-changing characters are written as \\u codes. */
const asciiSafe = (json: string) => json.replace(/[\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export interface Io { out: (s: string) => void; err: (s: string) => void; color: boolean; version: string; fetch?: Fetch; /** Reads a file, or standard input for "-". */ read?: (path: string) => Uint8Array; /** Shows how far a long check is. */ progress?: (s: string) => void }

/** PowerShell 5 writes UTF-16 when the output of a command goes to a file. */
function decode(b: Uint8Array): string {
  const code = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(code).decode(b);
}

export async function main(argv: string[], io: Io): Promise<number> {
  try {
    let args;
    try {
      args = parseArgs({ args: argv, allowPositionals: true, options: { all: { type: 'boolean' }, json: { type: 'boolean' }, markdown: { type: 'boolean' }, registry: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
    } catch (e) { throw new PratiqueError(`${(e as Error).message.split('. ')[0]}. Try --help.`); }
    const { values, positionals: [command, target, ...versions] } = args;
    if (values.version) { io.out(io.version); return 0; }
    if (values.help || !command) { io.out(HELP); return 0; }
    if (values.json && values.markdown) throw new PratiqueError('Use --json or --markdown, not both.');
    if (command === 'lock') {
      if (!target || versions.length !== 1) throw new PratiqueError('Give the old lockfile and the new one. Try --help.');
      const open = (path: string) => { try { return decode(io.read!(path)); } catch (e) { throw new PratiqueError(`Could not read ${path === '-' ? 'the piped lockfile' : `"${path}"`}: ${(e as Error).message}`); } };
      const report = await checkLocks(open(target), open(versions[0]!), { ...(values.registry ? { registry: values.registry } : {}), ...(io.fetch ? { fetch: io.fetch } : {}), onRow: (r, n, all) => io.progress?.(`${n} of ${all}  ${safe(r.name)}`) });
      io.progress?.('');
      io.out(values.json ? asciiSafe(JSON.stringify(report, null, 2)) : values.markdown ? markdownProject(report) : formatProject(report, { color: io.color, all: values.all ?? false }));
      // A package without an answer must not look like a pass.
      return report.verdict === 'WAIT' ? 1 : report.rows.some(r => !r.verdict) ? 2 : 0;
    }
    if (command !== 'check') throw new PratiqueError(`Unknown command "${command}". Try --help.`);
    if (!target || versions.length > 2) throw new PratiqueError('Give a package name and up to two versions. Try --help.');
    // "axios@1.14.1" is accepted as well as "axios 1.14.1".
    const at = target.indexOf('@', 1), name = at > 0 ? target.slice(0, at) : target;
    if (at > 0) versions.unshift(target.slice(at + 1));
    if (versions.length > 2) throw new PratiqueError('That is more than two versions. Try --help.');
    const [from, to] = versions.length === 2 ? versions : [undefined, versions[0]];
    const report = await checkUpdate(name, { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(values.registry ? { registry: values.registry } : {}), ...(io.fetch ? { fetch: io.fetch } : {}) });
    io.out(values.json ? asciiSafe(JSON.stringify(report, null, 2)) : values.markdown ? markdown(report) : format(report, { color: io.color, all: values.all ?? false }));
    return report.verdict === 'WAIT' ? 1 : 0;
  } catch (e) {
    if (e instanceof PratiqueError) io.err(`freepratique: ${safe(e.message)}`);
    else io.err(`freepratique: something went wrong inside the tool, so there is no answer.\n${safe((e as Error)?.stack ?? String(e)).replaceAll('�', '\n')}`);
    return e instanceof PratiqueError ? e.exitCode : 2;
  }
}
