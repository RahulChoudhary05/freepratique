/** A problem worth explaining to the user, as opposed to a bug in this tool. */
export class PratiqueError extends Error {
  override name = 'PratiqueError';
  /** 1 when the answer is known to be bad, 2 when there is no answer. */
  readonly exitCode: 1 | 2;
  constructor(message: string, exitCode: 1 | 2 = 2) { super(message); this.exitCode = exitCode; }
}
/** npm says that this package does not exist. */
export class MissingError extends PratiqueError {}
