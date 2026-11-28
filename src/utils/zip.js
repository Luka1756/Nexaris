// Minimal ZIP writer ("store" method, no compression), so several results can be downloaded as one
// file without a dependency. Images, PDFs and audio are already compressed, so storing loses little.
//
// Limits of this implementation: no ZIP64, so at most 65,535 files and under 4 GiB in total.

import { ToolError } from './errors.js'
import { uniqueNames } from './filenames.js'

const MAX_ENTRIES = 0xffff
const MAX_BYTES = 0xffffffff

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function updateCrc(crc, chunk) {
  let value = crc
  for (let i = 0; i < chunk.length; i++) value = CRC_TABLE[(value ^ chunk[i]) & 0xff] ^ (value >>> 8)
  return value >>> 0
}

/** CRC-32 of a Blob, read in chunks so large files are not loaded into memory at once. */
export async function crc32(blob) {
  const reader = blob.stream().getReader()
  let crc = 0xffffffff
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    crc = updateCrc(crc, value)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date) {
  const year = Math.max(date.getFullYear(), 1980)
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

/** Creates a ZIP Blob from entries: [{ name, blob }]. Names are made unique. */
export async function createZip(entries, now = new Date()) {
  if (entries.length > MAX_ENTRIES) {
    throw new ToolError('There are too many files for one ZIP. Download them individually instead.')
  }
  const encoder = new TextEncoder()
  const names = uniqueNames(entries.map((entry) => entry.name))
  const { time, date } = dosDateTime(now)
  const parts = []
  const central = []
  let offset = 0

  for (const [index, entry] of entries.entries()) {
    const nameBytes = encoder.encode(names[index])
    const size = entry.blob.size
    const crc = await crc32(entry.blob)

    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true) // version needed
    local.setUint16(6, 0x0800, true) // flags: names are UTF-8
    local.setUint16(8, 0, true) // method: stored
    local.setUint16(10, time, true)
    local.setUint16(12, date, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, size, true)
    local.setUint32(22, size, true)
    local.setUint16(26, nameBytes.length, true)
    local.setUint16(28, 0, true)

    const record = new DataView(new ArrayBuffer(46))
    record.setUint32(0, 0x02014b50, true)
    record.setUint16(4, 20, true) // version made by
    record.setUint16(6, 20, true) // version needed
    record.setUint16(8, 0x0800, true)
    record.setUint16(10, 0, true)
    record.setUint16(12, time, true)
    record.setUint16(14, date, true)
    record.setUint32(16, crc, true)
    record.setUint32(20, size, true)
    record.setUint32(24, size, true)
    record.setUint16(28, nameBytes.length, true)
    // extra, comment, disk, internal and external attributes stay 0
    record.setUint32(42, offset, true)
    central.push(record.buffer, nameBytes)

    parts.push(local.buffer, nameBytes, entry.blob)
    offset += 30 + nameBytes.length + size
    if (offset > MAX_BYTES) throw new ToolError('These files are too large for one ZIP. Download them individually instead.')
  }

  const centralSize = central.reduce((total, part) => total + part.byteLength, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, entries.length, true)
  end.setUint16(10, entries.length, true)
  end.setUint32(12, centralSize, true)
  end.setUint32(16, offset, true)

  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' })
}
