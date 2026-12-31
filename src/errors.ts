/** A problem worth explaining to the user, as opposed to a bug in this tool. */
export class PratiqueError extends Error {
  override name = 'PratiqueError';
  /** 1 when the answer is known to be bad, 2 when there is no answer. */
  readonly exitCode: 1 | 2;
  constructor(message: string, exitCode: 1 | 2 = 2) { super(message); this.exitCode = exitCode; }
}
/** npm says that this package does not exist. */
export class MissingError extends PratiqueError {}
/** There is no older version. `first` is when npm got to know the package, `open` how many problems are published for it. */
export class FirstError extends PratiqueError {
  readonly first: string | undefined; readonly open: number;
  constructor(message: string, first?: string, open = 0) { super(message); this.first = first; this.open = open; }
}
