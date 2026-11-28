import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createZip, crc32 } from '../src/utils/zip.js'
import { readZip } from './helpers/zip-reader.js'

test('crc32 matches the known check value', async () => {
  assert.equal(await crc32(new Blob(['123456789'])), 0xcbf43926)
  assert.equal(await crc32(new Blob([])), 0)
})

test('createZip round-trips entries, unique names, UTF-8 names', async () => {
  const entries = [
    { name: 'a.txt', blob: new Blob(['hello']) },
    { name: 'a.txt', blob: new Blob(['again']) },
    { name: 'écran 写真.bin', blob: new Blob([new Uint8Array([0, 255, 1, 254])]) },
    { name: 'empty.txt', blob: new Blob([]) },
  ]
  const zip = await createZip(entries)
  assert.equal(zip.type, 'application/zip')
  const read = await readZip(zip)
  assert.deepEqual(read.map((e) => e.name), ['a.txt', 'a (2).txt', 'écran 写真.bin', 'empty.txt'])
  assert.equal(new TextDecoder().decode(read[0].data), 'hello')
  assert.equal(new TextDecoder().decode(read[1].data), 'again')
  assert.deepEqual([...read[2].data], [0, 255, 1, 254])
  for (const e of read) {
    assert.equal(e.method, 0)
    assert.equal(e.flags & 0x0800, 0x0800)
    assert.equal(e.size, e.data.length)
    assert.equal(e.crc, await crc32(new Blob([e.data])))
  }
})

test('createZip output is a valid archive for the system unzip tool', async (t) => {
  let hasUnzip = true
  try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }) } catch { hasUnzip = false }
  if (!hasUnzip) return t.skip('unzip not installed')
  const zip = await createZip([
    { name: 'one.txt', blob: new Blob(['one']) },
    { name: 'two.bin', blob: new Blob([new Uint8Array(100000).fill(7)]) },
  ])
  const dir = mkdtempSync(join(tmpdir(), 'zip-'))
  const path = join(dir, 'out.zip')
  writeFileSync(path, Buffer.from(await zip.arrayBuffer()))
  const out = execFileSync('unzip', ['-t', path]).toString()
  assert.match(out, /No errors detected/)
})

test('createZip with no entries is a valid empty archive', async () => {
  assert.deepEqual(await readZip(await createZip([])), [])
})
