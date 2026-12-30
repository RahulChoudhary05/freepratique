export interface Line { sign: ' ' | '-' | '+'; text: string }

/** Line-by-line difference (longest common subsequence). Indentation alone is not a difference. */
export function lineDiff(before: string, after: string): Line[] {
  let a = before.split(/\r?\n/), b = after.split(/\r?\n/);
  const eq = (x: string, y: string) => x.trim() === y.trim();
  let s = 0; while (s < a.length && s < b.length && eq(a[s]!, b[s]!)) s++;
  let e = 0; while (e < a.length - s && e < b.length - s && eq(a[a.length - 1 - e]!, b[b.length - 1 - e]!)) e++;
  const head = b.slice(0, s), tail = e ? b.slice(-e) : [];
  a = a.slice(s, a.length - e); b = b.slice(s, b.length - e);
  const keep = (l: string[]): Line[] => l.map(text => ({ sign: ' ', text }));
  const mid: Line[] = [];
  if (a.length * b.length > 1_000_000) { for (const text of a) mid.push({ sign: '-', text }); for (const text of b) mid.push({ sign: '+', text }); }
  else {
    const w = b.length + 1, t = new Uint32Array((a.length + 1) * w);
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i * w + j] = eq(a[i]!, b[j]!) ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
    let i = 0, j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && eq(a[i]!, b[j]!)) { mid.push({ sign: ' ', text: b[j]! }); i++; j++; }
      else if (i < a.length && (j >= b.length || t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) mid.push({ sign: '-', text: a[i++]! });
      else mid.push({ sign: '+', text: b[j++]! });
    }
  }
  return [...keep(head), ...mid, ...keep(tail)];
}

/** The edited lines with a little of what surrounds them, moved left as far as they go. `…` marks lines left out. */
export function nearEdits(lines: Line[], context = 1): Line[] {
  const out: Line[] = [];
  let last = -1;
  lines.forEach((l, i) => {
    if (!lines.slice(Math.max(0, i - context), i + context + 1).some(x => x.sign !== ' ')) return;
    if (last >= 0 && i > last + 1) out.push({ sign: ' ', text: '…' });
    out.push(l); last = i;
  });
  let pad = Infinity;
  for (const l of out) if (l.text.trim() && l.text !== '…') pad = Math.min(pad, /^ */.exec(l.text)![0].length);
  return out.map(l => (l.text === '…' ? l : { ...l, text: l.text.slice(pad) }));
}
