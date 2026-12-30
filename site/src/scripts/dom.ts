import type { Verdict } from '../../../src/index.ts';
import { CLOTH } from '../flags.ts';

type Child = Node | string | number | false | null | undefined;
type Props = Record<string, unknown>;
/** Builds elements. Text always goes in as text, never as HTML, because package contents are untrusted. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c || c === 0) el.append(typeof c === 'number' ? String(c) : c);
  return el;
}
const NS = 'http://www.w3.org/2000/svg';
export function flag(v: Verdict): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 12 10'); svg.setAttribute('class', 'flag'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('shape-rendering', 'crispEdges');
  for (const [x, y, w, ht, fill] of CLOTH[v]) { const r = document.createElementNS(NS, 'rect'); for (const [k, val] of [['x', x], ['y', y], ['width', w], ['height', ht]] as const) r.setAttribute(k, String(val)); r.style.fill = fill; svg.append(r); }
  return svg;
}
export const debounce = <A extends unknown[]>(fn: (...a: A) => void, ms: number) => { let t: ReturnType<typeof setTimeout> | undefined; return (...a: A) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
/** Characters that could hide or reorder text on screen are shown as a mark instead. */
export const visible = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '�');
