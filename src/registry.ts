import { collect, latin1, utf8 } from './bytes.ts';
import { MissingError, PratiqueError } from './errors.ts';
import { LIMITS, readArchive } from './tar.ts';
import type { Advisory, AdvisoryResult, Manifest, PackageSnapshot, RegistryVersion } from './types.ts';

export type Fetch = typeof globalThis.fetch;
export interface PackageRecord { name: string; 'dist-tags'?: Record<string, string>; versions: Record<string, RegistryVersion>; time?: Record<string, string> }
export const NPM = 'https://registry.npmjs.org';
const OSV = 'https://api.osv.dev/v1/query';

export function checkName(name: string): string {
  if (name.length > 214 || !/^(?:@[a-z0-9~_-][a-z0-9._~-]*\/)?[a-z0-9~_-][a-z0-9._~-]*$/i.test(name)) throw new PratiqueError(`"${name}" is not a valid npm package name.`);
  return name;
}

/** Waits before asking again, in milliseconds. A whole project means hundreds of requests, and one hiccup must not cost an answer. */
const AGAIN = [400, 1500];
const pause = (ms: number) => new Promise<void>(done => { setTimeout(done, ms); });

export async function download(url: string, max: number, fetcher: Fetch, init: RequestInit = {}): Promise<{ status: number; body: Uint8Array }> {
  for (let i = 0; ; i++) {
    const wait = AGAIN[i];
    try {
      const reply = await once(url, max, fetcher, init);
      if (wait === undefined || (reply.status !== 429 && reply.status < 500)) return reply;
    } catch (e) { if (wait === undefined || !(e instanceof BusyError)) throw e; }
    await pause(wait);
  }
}
/** The connection failed, which may be over in a moment. */
class BusyError extends PratiqueError {}

async function once(url: string, max: number, fetcher: Fetch, init: RequestInit): Promise<{ status: number; body: Uint8Array }> {
  let res: Response;
  try {
    // No redirects: a registry must not be able to send us somewhere else.
    res = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(60_000) });
    const body = res.body ? await collect(res.body, max, () => new PratiqueError(`The reply from ${new URL(url).host} is larger than the safe limit.`)) : new Uint8Array();
    return { status: res.status, body };
  } catch (e) {
    if (e instanceof PratiqueError) throw e;
    if ((e as Error).name === 'TimeoutError') throw new PratiqueError(`Could not reach ${new URL(url).host}: it took too long`);
    throw new BusyError(`Could not reach ${new URL(url).host}: ${((e as Error).cause as Error | undefined)?.message ?? (e as Error).message}`);
  }
}

export async function getRecord(name: string, registry = NPM, fetcher: Fetch = fetch): Promise<PackageRecord> {
  const { status, body } = await download(`${registry}/${checkName(name).replace('/', '%2f')}`, 300 * 1024 * 1024, fetcher, { headers: { accept: 'application/json' } });
  if (status === 404) throw new MissingError(`npm has no package called "${name}".`);
  if (status !== 200) throw new PratiqueError(`npm answered with status ${status} for "${name}".`);
  let record: PackageRecord;
  try { record = JSON.parse(utf8(body)) as PackageRecord; } catch { throw new PratiqueError(`npm sent an unreadable reply for "${name}".`); }
  if (!record || typeof record.versions !== 'object' || !record.versions) throw new PratiqueError(`npm lists no versions for "${name}".`);
  return record;
}

export async function getSnapshot(record: PackageRecord, version: string, registry = NPM, fetcher: Fetch = fetch): Promise<PackageSnapshot> {
  const meta = Object.hasOwn(record.versions, version) ? record.versions[version]! : undefined;
  if (!meta) throw new PratiqueError(`npm does not have ${record.name}@${version}.`);
  let url: URL;
  try { url = new URL(meta.dist.tarball); } catch { throw new PratiqueError(`npm gives no usable download address for ${record.name}@${version}.`); }
  if (url.origin !== new URL(registry).origin) throw new PratiqueError(`${record.name}@${version} is stored on another server (${url.host}), so it was not downloaded.`);
  const { status, body } = await download(url.href, LIMITS.packed, fetcher);
  if (status !== 200) throw new PratiqueError(`npm answered with status ${status} for the ${record.name}@${version} download.`);
  await verify(body, meta, `${record.name}@${version}`);
  const files = await readArchive(body);
  return { name: record.name, version, files, manifest: readManifest(files), registry: meta };
}

export function readManifest(files: PackageSnapshot['files']): Manifest {
  const f = files.get('package.json');
  if (!f) throw new PratiqueError('The archive has no package.json.');
  try {
    const m = JSON.parse(utf8(f.bytes).replace(/^\uFEFF/, '')) as Manifest;
    if (m && typeof m === 'object' && !Array.isArray(m)) return m;
  } catch { /* explained below */ }
  throw new PratiqueError('The package.json in the archive cannot be read.');
}

async function verify(body: Uint8Array, meta: RegistryVersion, label: string): Promise<void> {
  // The strongest hash is the one npm itself relies on.
  const best = (meta.dist.integrity ?? '').split(/\s+/).map(s => /^(sha512|sha384|sha256|sha1)-([A-Za-z0-9+/=]+)/.exec(s)).filter(m => m !== null)
    .sort((a, b) => Number(b[1]!.slice(3)) - Number(a[1]!.slice(3)));
  const strong = best.find(m => m[1] !== 'sha1') ?? best[0];
  const digest = async (name: string) => new Uint8Array(await crypto.subtle.digest(name.replace('sha', 'SHA-'), body as Uint8Array<ArrayBuffer>));
  const ok = strong ? btoa(latin1(await digest(strong[1]!))) === strong[2]
    : meta.dist.shasum ? Array.from(await digest('sha1'), b => b.toString(16).padStart(2, '0')).join('') === meta.dist.shasum : false;
  if (!ok) throw new PratiqueError(`The download of ${label} does not match the hash npm published for it.`);
}

interface OsvVuln { id: string; aliases?: string[]; summary?: string; details?: string; withdrawn?: string; database_specific?: { severity?: string; cwe_ids?: string[] } }

/** Asks osv.dev, which also lists known malware. Only a public name and version are sent. */
export async function getAdvisories(name: string, version: string, fetcher: Fetch = fetch): Promise<Advisory[]> {
  const found: Advisory[] = [];
  let page: string | undefined;
  for (let i = 0; i < 10; i++) {
    const { status, body } = await download(OSV, 50 * 1024 * 1024, fetcher, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ version, package: { name, ecosystem: 'npm' }, ...(page ? { page_token: page } : {}) }),
    });
    if (status !== 200) throw new PratiqueError(`osv.dev answered with status ${status}.`);
    const reply = JSON.parse(utf8(body)) as { vulns?: OsvVuln[]; next_page_token?: string };
    for (const v of reply.vulns ?? []) if (!v.withdrawn) found.push({
      id: v.id, summary: v.summary ?? v.details?.split('\n').find(l => l.trim()) ?? 'No summary given', 
      // Older malware is filed as CWE-506, embedded malicious code, without a MAL- id.
      malware: v.id.startsWith('MAL-') || (v.database_specific?.cwe_ids?.includes('CWE-506') ?? false),
      ...(v.aliases?.length ? { aliases: v.aliases } : {}),
      ...(v.database_specific?.severity ? { severity: v.database_specific.severity.toLowerCase() } : {}),
    });
    page = reply.next_page_token;
    if (!page) return found;
  }
  throw new PratiqueError('osv.dev sent too many pages.');
}

/** One hole can have several records, linked by their aliases. It is only fixed when none of them is left. */
export function compareAdvisories(before: Advisory[], after: Advisory[]): AdvisoryResult {
  const linked = (a: Advisory, b: Advisory) => { if (a.malware !== b.malware) return false; const ids = [a.id, ...(a.aliases ?? [])]; return [b.id, ...(b.aliases ?? [])].some(x => ids.includes(x)); };
  const single = (list: Advisory[]) => list.filter((v, i) => !list.slice(0, i).some(o => linked(o, v)));
  const old = single(before), now = single(after), was = old.filter(v => v.malware);
  return { fixed: old.filter(v => !v.malware && !after.some(o => linked(o, v))), remaining: now.filter(v => before.some(o => linked(o, v))), introduced: now.filter(v => !before.some(o => linked(o, v))), ...(was.length ? { wasMalware: was } : {}) };
}
