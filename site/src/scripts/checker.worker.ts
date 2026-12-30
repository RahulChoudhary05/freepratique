import { checkUpdate, PratiqueError, type Report, type Step } from '../../../src/index.ts';

export interface Ask { id: string; name: string; from?: string; to?: string }
export type Answer = { id: string } & ({ step: Step } | { report: Report } | { same: true } | { error: string; malware: boolean });
const say = (a: Answer) => postMessage(a);

onmessage = async (e: MessageEvent<Ask>) => {
  const { id, name, from, to } = e.data;
  try {
    say({ id, report: await checkUpdate(name, { ...(from ? { from } : {}), ...(to ? { to } : {}), onStep: step => say({ id, step }) }) });
  } catch (err) {
    if (err instanceof PratiqueError && err.message === 'Both versions are the same.') say({ id, same: true });
    else say({ id, error: err instanceof PratiqueError ? err.message : 'Something went wrong inside the checker, so there is no answer.', malware: err instanceof PratiqueError && err.exitCode === 1 });
  }
};
