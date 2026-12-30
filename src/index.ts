export { checkUpdate, type CheckOptions, type Step } from './check.ts';
export { compareSnapshots } from './compare.ts';
export { lineDiff, nearEdits, type Line } from './diff.ts';
export { PratiqueError } from './errors.ts';
export { readManifest } from './registry.ts';
export { compareVersions, previousVersion } from './semver.ts';
export { readArchive } from './tar.ts';
export { decide } from './verdict.ts';
export type * from './types.ts';
