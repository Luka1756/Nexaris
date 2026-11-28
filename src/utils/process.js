// Helpers for writing a tool's process() function.

import { describeError, isAbortError, throwIfAborted } from './errors.js'

/**
 * Runs `fn(file, { signal, onProgress })` for each file in turn, reporting overall progress and
 * isolating failures: a bad file is reported in `failures` and the rest still run.
 * `fn` returns one output ({ name, blob }) or an array of them (a PDF split into pages, say).
 * Cancellation (an AbortError) stops the whole run.
 */
export async function processEach(files, fn, { signal, onProgress } = {}) {
  const outputs = []
  const failures = []
  for (const [index, file] of files.entries()) {
    throwIfAborted(signal)
    const reportFileProgress = (fraction) =>
      onProgress?.((index + (Number.isFinite(fraction) ? fraction : 0)) / files.length)
    try {
      const produced = await fn(file, { signal, onProgress: reportFileProgress })
      for (const output of Array.isArray(produced) ? produced : [produced]) {
        outputs.push({ ...output, source: file })
      }
    } catch (error) {
      if (isAbortError(error)) throw error
      failures.push({ file, message: describeError(error) })
    }
    onProgress?.((index + 1) / files.length)
  }
  return { outputs, failures }
}

/** Accepts what a tool's process() may return (an array of outputs, or { outputs, failures }). */
export function normaliseResult(result) {
  if (Array.isArray(result)) return { outputs: result, failures: [] }
  return { outputs: result?.outputs ?? [], failures: result?.failures ?? [] }
}
