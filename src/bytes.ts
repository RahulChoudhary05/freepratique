// Small byte helpers, so the engine runs the same in Node.js and in a browser.
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
export const utf8 = (b: Uint8Array): string => decoder.decode(b);
export function latin1(b: Uint8Array): string { let s = ''; for (const c of b) s += String.fromCharCode(c); return s; }
export function sameBytes(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  if (a === b) return true;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
/** Collects a stream, giving up as soon as it passes the limit. */
export async function collect(stream: ReadableStream<Uint8Array>, max: number, tooBig: () => Error): Promise<Uint8Array> {
  const reader = stream.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > max) { reader.cancel().catch(() => {}); throw tooBig(); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
