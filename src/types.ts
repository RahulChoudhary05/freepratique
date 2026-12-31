/** One file from a package archive. Held in memory only; nothing from a package is ever written to disk or run. */
export interface PackageFile { path: string; bytes: Uint8Array }

export interface Manifest {
  name?: string; version?: string; main?: unknown; bin?: unknown; exports?: unknown;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  [field: string]: unknown;
}

export interface PackageSnapshot {
  name: string; version: string;
  files: Map<string, PackageFile>;
  /** package.json inside the archive. */
  manifest: Manifest;
  /** What the registry says about this version. It can differ from the archive. */
  registry?: RegistryVersion;
}

export interface RegistryVersion extends Manifest {
  name: string; version: string;
  dist: { tarball: string; integrity?: string; shasum?: string; attestations?: unknown };
  _npmUser?: { name?: string };
}

export interface Unit {
  file: string; name: string; line: number;
  /** Source with nested functions shortened, for showing to people. */
  text: string;
  /** Fingerprint of this unit alone; nested functions count as a placeholder. */
  own: string;
  /** Fingerprint of this unit and everything inside it. */
  deep: string;
  /** Word counts used to measure similarity. */
  words: Map<string, number>;
  children: Unit[];
}

export interface CodeChange {
  type: 'added' | 'removed' | 'changed' | 'rearranged';
  name: string;
  /** More than one when the same change ships twice, for example as CommonJS and ESM. */
  places: { file: string; line: number }[];
  before?: string; after?: string;
}

export type PowerKind = 'network' | 'process' | 'file-write' | 'env' | 'env-all' | 'dynamic-code' | 'dynamic-load' | 'secret-path' | 'ai-folder' | 'host' | 'drop-host' | 'encoded-blob' | 'hidden-text' | 'startup-path';
export interface Power { kind: PowerKind; detail: string; file: string; line: number; text: string }

/** "stop" is enough for WAIT by itself. "note" is shown, and is enough to rule out ROUTINE. */
export type Level = 'stop' | 'note';
export interface Finding {
  rule: string; level: Level; message: string; file?: string; line?: number; evidence?: string;
  /** The package that a new dependency really installs. */
  installs?: string;
  /** A check that would show what this finding brings in. */
  next?: { name: string; from: string; to: string };
}

export interface Advisory { id: string; summary: string; severity?: string; malware: boolean; aliases?: string[] }
export interface AdvisoryResult { fixed: Advisory[]; remaining: Advisory[]; introduced: Advisory[]; /** Set when the older version is itself listed as malware. */ wasMalware?: Advisory[] }

/** A change that has the shape of a security fix. It is a reason to look sooner, never proof. */
export interface Hint { sign: string; message: string; name?: string; file: string; line: number; evidence: string }

export type Verdict = 'NOW' | 'WAIT' | 'ROUTINE' | 'UNSURE';

export interface Comparison {
  changes: CodeChange[];
  findings: Finding[];
  /** Changed code files that could not be read, so nothing is claimed about them. */
  unread: { file: string; why: string }[];
  stats: { codeFiles: number; codeFilesChanged: number; otherFilesChanged: number };
  /** Changes that have the shape of a security fix. */
  hints: Hint[];
  /** The older version holds no code at all, so everything in the new one counts as new. */
  firstCode?: true;
}

export interface Report extends Comparison {
  name: string; from: string; to: string;
  verdict: Verdict; reasons: string[];
  /** undefined means the lookup failed, which is not the same as "none". */
  advisories?: AdvisoryResult;
  /** When each version, and the first one ever, was published. */
  released?: { from?: string; to?: string; first?: string };
  /** Checks that did not happen. */
  notChecked: string[];
}
