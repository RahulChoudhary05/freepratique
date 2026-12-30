import type { Verdict } from '../../src/index.ts';

/** The four answers and the International Code of Signals flag that already says the same thing. */
export const FLAGS: Record<Verdict, { letter: string; code: string; means: string; do: string }> = {
  NOW: { letter: 'P', code: 'Papa, the Blue Peter', means: 'It fixes a published security problem, and no warning sign was found. Other changes may be included.', do: 'Install it today.' },
  WAIT: { letter: 'L', code: 'Lima', means: 'It can do something the old version could not, such as start programs or run a script during install. Or it has a published problem of its own.', do: 'Read the marked lines first.' },
  ROUTINE: { letter: 'Q', code: 'Quebec', means: 'No code that runs has changed. Only things like the version number, comments, types or documents did.', do: 'Update whenever you like.' },
  UNSURE: { letter: 'K', code: 'Kilo', means: 'Something changed and no warning sign was found, but the tool cannot tell what the change is for.', do: 'Read the changes yourself.' },
};
export const VERDICTS = Object.keys(FLAGS) as Verdict[];

const Y = 'var(--flag-yellow)', B = 'var(--flag-blue)', W = 'var(--flag-white)', K = 'var(--flag-black)';
/** Rectangles on a 12 by 10 grid. Drawn as data so that Astro and the browser code share one source. */
export const CLOTH: Record<Verdict, [x: number, y: number, w: number, h: number, fill: string][]> = {
  ROUTINE: [[0, 0, 12, 10, Y]],
  WAIT: [[0, 0, 12, 10, Y], [6, 0, 6, 5, K], [0, 5, 6, 5, K]],
  NOW: [[0, 0, 12, 10, B], [4, 3.333, 4, 3.334, W]],
  UNSURE: [[0, 0, 12, 10, Y], [6, 0, 6, 10, B]],
};
