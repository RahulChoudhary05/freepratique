#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { main } from './main.ts';

// Node marks its TypeScript reader as experimental in some versions; that notice is not useful here.
process.removeAllListeners('warning');
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
process.exitCode = await main(process.argv.slice(2), {
  out: s => { process.stdout.write(`${s}\n`); }, err: s => { process.stderr.write(`${s}\n`); },
  color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR, version,
  read: path => readFileSync(path === '-' ? 0 : path),
  ...(process.stderr.isTTY ? { progress: (s: string) => { process.stderr.write(`\r\u001b[K${s.slice(0, 100)}`); } } : {}),
});
