import { collect, latin1, utf8 } from './bytes.ts';
import { PratiqueError } from './errors.ts';
import type { PackageFile } from './types.ts';

export const LIMITS = { packed: 80 * 1024 * 1024, unpacked: 400 * 1024 * 1024, files: 60_000 };
const BLOCK = 512, KNOWN = '\x0001234567xgLK';
interface Extra { path?: string; size?: number; link?: boolean }

/**
 * Reads an npm archive in memory. Strict on purpose: if an archive is odd enough that npm might read it
 * differently from us, we refuse it, because then our answer would be about the wrong code.
 */
export async function readArchive(packed: Uint8Array, limits = LIMITS): Promise<Map<string, PackageFile>> {
  if (packed.length > limits.packed) throw new PratiqueError(`The archive is too large to check (${packed.length} bytes).`);
  let tar: Uint8Array;
  try {
    const stream = new Blob([packed as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'));
    tar = await collect(stream, limits.unpacked, () => new PratiqueError('The archive unpacks to more than the safe limit.'));
  } catch (e) { throw e instanceof PratiqueError ? e : new PratiqueError('The archive is damaged and cannot be unpacked.'); }
  const files = new Map<string, PackageFile>();
  let at = 0, count = 0;
  const onDisk = new Map<string, string>();
  let next: Extra = {};
  while (at + BLOCK <= tar.length) {
    const h = tar.subarray(at, at + BLOCK);
    // npm needs two empty blocks to stop and we would need one, so nothing at all may follow the first.
    if (h.every(b => b === 0)) break;
    checkSum(h, at);
    const type = String.fromCharCode(h[156]!);
    if (!KNOWN.includes(type)) throw new PratiqueError('The archive uses an entry type that npm may read differently.');
    // A line break in a name field makes npm cut the name at another place.
    if ([...h.subarray(0, 100), ...h.subarray(157, 257), ...h.subarray(345, 500)].includes(10)) throw new PratiqueError('The archive has a file name that npm may read differently.');
    // npm reads the prefix only behind this exact mark. GNU archives keep other data there.
    const ustar = latin1(h.subarray(257, 265)) === 'ustar\x0000';
    const prefix = ustar ? text(h, 345, 155) : '';
    const special = type === 'x' || type === 'g' || type === 'L' || type === 'K';
    const size = (!special ? next.size : undefined) ?? number(h, 124, 12);
    // npm drops an entry it finds odd and then reads its contents as if they were further entries. No normal tool writes these.
    const named = text(h, 0, 100) !== '' || prefix !== '', pointed = h[157] !== 0;
    if (special ? !named || pointed || size > 1024 * 1024 || next.size !== undefined : (/[1-6]/.test(type) && size > 0) || (/[3-6]/.test(type) && pointed)) throw new PratiqueError('The archive has an entry that npm may read differently.');
    const start = at + BLOCK, end = start + size;
    if (end > tar.length) throw new PratiqueError('The archive is cut short.');
    const body = tar.subarray(start, end);
    at = start + Math.ceil(size / BLOCK) * BLOCK;

    if (type === 'x') { next = { ...next, ...pax(body) }; continue; }
    if (type === 'g') { const g = pax(body); if (g.path !== undefined || g.size !== undefined || g.link) throw new PratiqueError('The archive sets one name or size for every file.'); continue; }
    if (type === 'L') { next.path = text(body, 0, body.length); continue; }
    if (type === 'K') { next.link = true; continue; }
    const raw = next.path ?? (prefix ? `${prefix}/` : '') + text(h, 0, 100);
    const linked = Boolean(next.link) || h[157] !== 0;
    next = {};
    const folder = type === '5' || raw.endsWith('/');
    if (folder && size > 0) throw new PratiqueError('The archive has a folder with contents of its own.');
    if (folder) continue;
    // Folders, links and devices: npm does not install links or devices from an archive.
    if (type !== '0' && type !== '\0' && type !== '7') continue;
    if (linked) throw new PratiqueError('The archive has a file that is also a link.');
    const path = clean(raw);
    if (!path) continue;
    if (++count > limits.files) throw new PratiqueError('The archive has more files than the safe limit.');
    // Windows and macOS would write these two names to the same file.
    const key = path.normalize('NFC').toLowerCase().replace(/[. ]+(?=\/|$)/g, ''), known = onDisk.get(key);
    if (known !== undefined && known !== path) throw new PratiqueError('The archive has two names that become one file on some computers.');
    onDisk.set(key, path);
    files.set(path, { path, bytes: body }); // A repeated path replaces the earlier one, as it does on disk.
  }
  if (tar.subarray(at).some(b => b !== 0)) throw new PratiqueError('The archive has hidden data after its end.');
  for (const key of onDisk.keys()) for (let i = key.indexOf('/'); i > 0; i = key.indexOf('/', i + 1)) if (onDisk.has(key.slice(0, i))) throw new PratiqueError('The archive uses one name for both a file and a folder.');
  if (!files.size) throw new PratiqueError('The archive has no files.');
  return files;
}

function clean(raw: string): string {
  const parts = raw.replace(/\\/g, '/').split('/');
  if (parts.includes('..')) throw new PratiqueError('The archive tries to write outside its own folder.');
  if (/[\\\x00-\x1f\x7f]/.test(raw) || parts.includes('.') || parts.includes('')) throw new PratiqueError('The archive has a file name that npm may read differently.');
  return parts.slice(1).join('/'); // npm drops the first folder, usually "package/".
}

function text(b: Uint8Array, start: number, length: number): string {
  const s = b.subarray(start, start + length), nul = s.indexOf(0);
  return utf8(nul < 0 ? s : s.subarray(0, nul));
}

function number(b: Uint8Array, start: number, length: number): number {
  if (b[start]! & 0x80) { // base-256, used for very large files
    let n = b[start]! & 0x7f;
    for (let i = 1; i < length; i++) { n = n * 256 + b[start + i]!; if (n > Number.MAX_SAFE_INTEGER) throw new PratiqueError('The archive is damaged (bad size).'); }
    return n;
  }
  const s = latin1(b.subarray(start, start + length)).replace(/[\0 ]+$/, '').trim();
  if (s === '') return 0;
  if (!/^[0-7]+$/.test(s)) throw new PratiqueError('The archive is damaged (bad number).');
  return parseInt(s, 8);
}

function checkSum(h: Uint8Array, at: number): void {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
  // npm reads past these 8 bytes if nothing ends the number.
  if (sum !== number(h, 148, 8) || !/^ *[0-7]+[\0 ]/.test(latin1(h.subarray(148, 156)))) throw new PratiqueError(`The archive is damaged (bad checksum at byte ${at}).`);
}

function pax(body: Uint8Array): Extra {
  const out: Extra = {};
  try { new TextDecoder('utf-8', { fatal: true }).decode(body); } catch { throw new PratiqueError('The archive has an extended header that npm may read differently.'); }
  let i = 0;
  while (i < body.length) {
    const space = body.indexOf(32, i);
    const digits = space < 0 ? '' : latin1(body.subarray(i, space)), length = /^[1-9]\d*$/.test(digits) ? Number(digits) : NaN;
    if (!Number.isInteger(length) || length <= space - i || i + length > body.length) throw new PratiqueError('The archive is damaged (bad extended header).');
    const record = utf8(body.subarray(space + 1, i + length - 1)), eq = record.indexOf('=');
    const key = record.slice(0, eq), value = record.slice(eq + 1);
    // npm reads these headers line by line, so a line break inside a value would be a second, hidden setting.
    if (eq < 1 || body[i + length - 1] !== 10 || /[\n\0]/.test(record)) throw new PratiqueError('The archive has an extended header that npm may read differently.');
    if (key === 'path') out.path = value;
    if (key === 'linkpath') out.link = true;
    if (key === 'size') { if (!/^\d+$/.test(value)) throw new PratiqueError('The archive is damaged (bad size).'); out.size = Number(value); }
    i += length;
  }
  return out;
}
