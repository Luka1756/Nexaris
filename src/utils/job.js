// A small state machine for one long-running operation (a tool run).
//
//   idle -> running -> succeeded | failed | cancelled
//
// It guarantees what the UI relies on: only one run at a time, honest progress (a number from
// 0 to 1, or null when unknown), cancellation through an AbortSignal, and results from a cancelled
// or superseded run never being reported.

import { describeError, isAbortError } from './errors.js'

const clamp = (value) => Math.min(1, Math.max(0, value))

export function createJob() {
  const listeners = new Set()
  let runId = 0
  let controller = null
  let snapshot = { state: 'idle', progress: null, message: '' }

  function update(next) {
    snapshot = { ...snapshot, ...next }
    for (const listener of listeners) listener(snapshot)
  }

  /**
   * Runs `task({ signal, onProgress })`. Resolves with one of:
   *   { status: 'succeeded', value }, { status: 'failed', message }, { status: 'cancelled' },
   *   { status: 'ignored' } (a run was already in progress, nothing was started).
   */
  async function run(task) {
    if (snapshot.state === 'running') return { status: 'ignored' }

    const id = ++runId
    controller = new AbortController()
    const { signal } = controller
    update({ state: 'running', progress: null, message: '' })

    const onProgress = (value) => {
      if (id !== runId || snapshot.state !== 'running') return
      update({ progress: typeof value === 'number' && Number.isFinite(value) ? clamp(value) : null })
    }

    try {
      const value = await task({ signal, onProgress })
      if (id !== runId || signal.aborted) return { status: 'cancelled' }
      update({ state: 'succeeded', progress: 1 })
      return { status: 'succeeded', value }
    } catch (error) {
      if (id !== runId || signal.aborted || isAbortError(error)) return { status: 'cancelled' }
      const message = describeError(error)
      update({ state: 'failed', progress: null, message })
      return { status: 'failed', message }
    }
  }

  /** Stops the current run. The UI changes immediately; the task is asked to stop through its signal. */
  function cancel() {
    if (snapshot.state !== 'running') return false
    controller.abort()
    update({ state: 'cancelled', progress: null })
    return true
  }

  /** Returns to idle, e.g. when the inputs change. Does nothing while running. */
  function reset() {
    if (snapshot.state === 'running') return
    update({ state: 'idle', progress: null, message: '' })
  }

  return {
    run,
    cancel,
    reset,
    get snapshot() {
      return snapshot
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
