import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { serveStatic } from './e2e/harness.mjs'

// The smallest valid WebAssembly module: "\0asm" and version 1.
const EMPTY_WASM = Uint8Array.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])

test('the test server serves .wasm files as application/wasm, so streaming instantiation works', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'nexaris-harness-'))
  const site = await serveStatic(dir)
  try {
    await writeFile(path.join(dir, 'decoder.wasm'), EMPTY_WASM)
    await writeFile(path.join(dir, 'page.html'), '<p>hi</p>')
    const response = await fetch(`${site.url}/decoder.wasm`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/wasm')
    // instantiateStreaming rejects any other content type, which is what a wasm decoder would hit.
    const instance = await WebAssembly.instantiateStreaming(fetch(`${site.url}/decoder.wasm`))
    assert.ok(instance.module instanceof WebAssembly.Module)
    assert.equal((await fetch(`${site.url}/page.html`)).headers.get('content-type'), 'text/html; charset=utf-8')
  } finally {
    await site.close()
    await rm(dir, { recursive: true, force: true })
  }
})
