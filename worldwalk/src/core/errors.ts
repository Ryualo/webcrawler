export type FailureKind =
  | 'offline'
  | 'timeout'
  | 'rate-limited'
  | 'unavailable'
  | 'bad-response'
  | 'too-large'
  | 'empty'
  | 'unsupported'
  | 'cancelled';

/** An error whose message is written for the person using the app. */
export class WorldwalkError extends Error {
  constructor(
    readonly kind: FailureKind,
    message: string,
    readonly detail?: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'WorldwalkError';
  }
}

export const cancelled = () => new WorldwalkError('cancelled', 'Cancelled.');

export function isCancelled(error: unknown): boolean {
  return (
    (error instanceof WorldwalkError && error.kind === 'cancelled') ||
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw cancelled();
}

export function describeError(error: unknown): string {
  if (error instanceof WorldwalkError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong.';
}
