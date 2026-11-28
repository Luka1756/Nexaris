import test from 'node:test'
import assert from 'node:assert/strict'
import { createJob } from '../src/utils/job.js'
import { ToolError, GENERIC_ERROR_MESSAGE, throwIfAborted, describeError, isAbortError } from '../src/utils/errors.js'
import { processEach, normaliseResult } from '../src/utils/process.js'

const tick = () => new Promise((r) => setTimeout(r, 0))

test('job succeeds and reports progress clamped, null when unknown', async () => {
  const job = createJob()
  const seen = []
  job.subscribe((s) => seen.push([s.state, s.progress]))
  const result = await job.run(async ({ onProgress }) => {
    onProgress(0.5); onProgress(5); onProgress(-1); onProgress(null); onProgress(NaN)
    return 'done'
  })
  assert.deepEqual(result, { status: 'succeeded', value: 'done' })
  assert.deepEqual(seen.map((s) => s[1]), [null, 0.5, 1, 0, null, null, 1])
  assert.equal(job.snapshot.state, 'succeeded')
})

test('job reports ToolError messages but hides unexpected errors', async () => {
  const job = createJob()
  assert.deepEqual(await job.run(() => { throw new ToolError('Password protected.') }), { status: 'failed', message: 'Password protected.' })
  job.reset()
  const r = await job.run(() => { throw new TypeError('secret internals') })
  assert.equal(r.message, GENERIC_ERROR_MESSAGE)
  assert.equal(job.snapshot.state, 'failed')
})

test('job ignores a second run while running', async () => {
  const job = createJob()
  let release
  const first = job.run(() => new Promise((r) => { release = r }))
  assert.deepEqual(await job.run(() => 'x'), { status: 'ignored' })
  release('v')
  assert.equal((await first).status, 'succeeded')
})

test('cancel aborts the signal, updates state immediately and drops late results', async () => {
  const job = createJob()
  let signal
  const running = job.run(({ signal: s }) => { signal = s; return new Promise((r) => setTimeout(() => r('late'), 20)) })
  await tick()
  assert.equal(job.cancel(), true)
  assert.equal(job.snapshot.state, 'cancelled')
  assert.equal(signal.aborted, true)
  assert.deepEqual(await running, { status: 'cancelled' })
  assert.equal(job.snapshot.state, 'cancelled')
  assert.equal(job.cancel(), false)
})

test('a new run after cancel is not affected by the old one', async () => {
  const job = createJob()
  const old = job.run(() => new Promise((r) => setTimeout(() => r('old'), 30)))
  await tick()
  job.cancel()
  const fresh = await job.run(async () => 'new')
  assert.deepEqual(fresh, { status: 'succeeded', value: 'new' })
  assert.deepEqual(await old, { status: 'cancelled' })
  assert.equal(job.snapshot.state, 'succeeded')
})

test('abort errors from the task count as cancelled', async () => {
  const job = createJob()
  const r = await job.run(({ signal }) => { signal.dispatchEvent?.(new Event('x')); throw new DOMException('x', 'AbortError') })
  assert.deepEqual(r, { status: 'cancelled' })
})

test('reset returns to idle but not while running', async () => {
  const job = createJob()
  await job.run(() => 1)
  job.reset()
  assert.equal(job.snapshot.state, 'idle')
  let release
  const p = job.run(() => new Promise((r) => { release = r }))
  job.reset()
  assert.equal(job.snapshot.state, 'running')
  release(); await p
})

test('subscribe returns an unsubscribe function', async () => {
  const job = createJob()
  let n = 0
  const off = job.subscribe(() => n++)
  await job.run(() => 1)
  const after = n
  off(); job.reset()
  assert.equal(n, after)
})

test('error helpers', () => {
  const controller = new AbortController()
  assert.doesNotThrow(() => throwIfAborted(controller.signal))
  assert.doesNotThrow(() => throwIfAborted(undefined))
  controller.abort()
  assert.throws(() => throwIfAborted(controller.signal), (e) => isAbortError(e))
  assert.equal(describeError(new ToolError('x')), 'x')
  assert.equal(describeError(new Error('x')), GENERIC_ERROR_MESSAGE)
})

test('processEach isolates failures, flattens arrays, reports progress', async () => {
  const files = [{ name: 'a' }, { name: 'bad' }, { name: 'c' }]
  const progress = []
  const { outputs, failures } = await processEach(files, (f) => {
    if (f.name === 'bad') throw new ToolError('Broken file.')
    return f.name === 'c' ? [{ name: 'c1' }, { name: 'c2' }] : { name: f.name }
  }, { onProgress: (p) => progress.push(p) })
  assert.deepEqual(outputs.map((o) => o.name), ['a', 'c1', 'c2'])
  assert.equal(outputs[1].source, files[2])
  assert.deepEqual(failures.map((f) => [f.file.name, f.message]), [['bad', 'Broken file.']])
  assert.equal(progress.at(-1), 1)
  assert.ok(progress.every((p, i) => i === 0 || p >= progress[i - 1]))
})

test('processEach propagates cancellation', async () => {
  const controller = new AbortController()
  await assert.rejects(
    processEach([{ name: 'a' }, { name: 'b' }], (f) => { controller.abort(); return { name: f.name } }, { signal: controller.signal }),
    (e) => isAbortError(e),
  )
  await assert.rejects(
    processEach([{ name: 'a' }], () => { throw new DOMException('x', 'AbortError') }),
    (e) => isAbortError(e),
  )
})

test('normaliseResult', () => {
  assert.deepEqual(normaliseResult([{ name: 'a' }]), { outputs: [{ name: 'a' }], failures: [] })
  assert.deepEqual(normaliseResult({ outputs: [1] }), { outputs: [1], failures: [] })
  assert.deepEqual(normaliseResult(undefined), { outputs: [], failures: [] })
})
