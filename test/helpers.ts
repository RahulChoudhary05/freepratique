import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { compareSnapshots } from '../src/compare.ts';
import type { Fetch } from '../src/registry.ts';
import type { Manifest, PackageSnapshot, RegistryVersion } from '../src/types.ts';

export type Files = Record<string, string>;

export function snapshot(files: Files, manifest: Manifest = {}, version = '1.0.0', registry?: Partial<RegistryVersion>): PackageSnapshot {
  const m = { name: 'demo', version, ...manifest };
  const all = { 'package.json': JSON.stringify(m), ...files };
  return {
    name: 'demo', version, manifest: m,
    files: new Map(Object.entries(all).map(([path, s]) => [path, { path, bytes: Buffer.from(s) }])),
    ...(registry ? { registry: { ...m, name: 'demo', version, dist: { tarball: '' }, ...registry } as RegistryVersion } : {}),
  };
}

export const compare = (a: Files, b: Files, ma: Manifest = {}, mb: Manifest = ma) => compareSnapshots(snapshot(a, ma, '1.0.0'), snapshot(b, mb, '1.0.1'));
export const js = (a: string, b: string) => compare({ 'index.js': a }, { 'index.js': b });
export const rules = (c: { findings: { rule: string; level: string }[] }) => c.findings.map(f => `${f.rule}:${f.level}`);

export interface Entry { path: string; body?: string | Buffer; type?: string; size?: number; badSum?: boolean; link?: string; magic?: string; prefix?: string }
export function tar(entries: Entry[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) {
    const body = Buffer.from(e.body ?? ''), h = Buffer.alloc(512);
    h.write(e.path, 0, 100); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
    h.write(`${(e.size ?? body.length).toString(8).padStart(11, '0')}\0`, 124); h.write('00000000000\0', 136);
    h.write('        ', 148); h.write(e.type ?? '0', 156); h.write(e.link ?? '', 157); h.write(e.magic ?? 'ustar\x0000', 257); h.write(e.prefix ?? '', 345);
    const sum = h.reduce((a, b) => a + b, 0) + (e.badSum ? 1 : 0);
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    parts.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));
}
/** Joins archives as they are, end blocks included. */
export const glue = (...t: Buffer[]) => gzipSync(Buffer.concat(t.map(b => gunzipSync(b))));
export const pax = (key: string, value: string) => { let n = 0, s = ''; do { n = s.length; s = `${n} ${key}=${value}\n`; } while (s.length !== n); return s; };

export interface FakeVersion { files: Files; manifest?: Manifest; time?: string; meta?: Record<string, unknown>; tarball?: string; corrupt?: boolean }
/** A pretend npm and osv.dev, so tests never touch the network. */
export function fakeNet(packages: Record<string, Record<string, FakeVersion>>, vulns: Record<string, { id: string; summary: string }[]> | 'down' = {}): { fetch: Fetch; asked: string[] } {
  const routes = new Map<string, Buffer>(), asked: string[] = [];
  for (const [name, versions] of Object.entries(packages)) {
    const record: { name: string; versions: Record<string, unknown>; time: Record<string, string>; 'dist-tags': Record<string, string> } = { name, versions: {}, time: {}, 'dist-tags': {} };
    for (const [v, f] of Object.entries(versions)) {
      const manifest = { name, version: v, ...f.manifest };
      const file = tar([{ path: 'package/package.json', body: JSON.stringify(manifest) }, ...Object.entries(f.files).map(([p, body]) => ({ path: `package/${p}`, body }))]);
      const url = f.tarball ?? `https://registry.npmjs.org/${name}/-/${v}.tgz`;
      routes.set(url, f.corrupt ? Buffer.concat([file, Buffer.from('x')]) : file);
      record.versions[v] = { ...manifest, dist: { tarball: url, integrity: `sha512-${createHash('sha512').update(file).digest('base64')}` }, ...f.meta };
      record.time[v] = f.time ?? '2026-06-01T00:00:00Z'; record.time.created ??= record.time[v]!; record['dist-tags'].latest = v;
    }
    routes.set(`https://registry.npmjs.org/${name.replace('/', '%2f')}`, Buffer.from(JSON.stringify(record)));
  }
  const fetch = (async (url: string, init?: RequestInit) => {
    asked.push(url);
    if (url.startsWith('https://api.osv.dev')) {
      if (vulns === 'down') throw new TypeError('fetch failed');
      const q = JSON.parse(String(init?.body)) as { version: string; package: { name: string } };
      return new Response(JSON.stringify({ vulns: vulns[`${q.package.name}@${q.version}`] ?? [] }));
    }
    const hit = routes.get(url);
    return hit ? new Response(new Uint8Array(hit)) : new Response('{}', { status: 404 });
  }) as unknown as Fetch;
  return { fetch, asked };
}
