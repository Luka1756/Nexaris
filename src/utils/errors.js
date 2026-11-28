// Errors for tools.
//
// Throw a ToolError when you know what went wrong and the message is safe and useful to show
// ("This PDF is password protected."). Anything else is treated as unexpected and shown with a
// generic message, so internal details never reach the page.

export class ToolError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ToolError'
  }
}

export const GENERIC_ERROR_MESSAGE =
  'Something went wrong while processing. The file may be damaged or in a format this tool cannot read.'

export const isAbortError = (error) => error?.name === 'AbortError'

/** The message to show the user for a failure. */
export const describeError = (error) =>
  error instanceof ToolError ? error.message : GENERIC_ERROR_MESSAGE

/** Throws an AbortError if the signal has been aborted. Tools call this between steps. */
export function throwIfAborted(signal) {
  if (signal?.aborted) throw new DOMException('The operation was cancelled.', 'AbortError')
}
