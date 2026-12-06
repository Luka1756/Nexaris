// Minimal WOFF2 reader for tests: returns the font's name strings and the set of code points it covers.
// It reads only the `cmap` and `name` tables, which WOFF2 stores untransformed. No dependencies:
// Node's zlib decodes the Brotli stream. Written so the font checks run anywhere `npm test` runs.

import { brotliDecompressSync } from 'node:zlib'

const KNOWN_TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill']

export function readWoff2(buffer) {
  if (buffer.toString('latin1', 0, 4) !== 'wOF2') throw new Error('not a WOFF2 file')
  const numTables = buffer.readUInt16BE(12)
  const compressedSize = buffer.readUInt32BE(20)
  let offset = 48
  const readBase128 = () => {
    let value = 0
    for (let i = 0; i < 5; i++) {
      const byte = buffer[offset++]
      value = value * 128 + (byte & 0x7f)
      if (!(byte & 0x80)) return value
    }
    throw new Error('bad UIntBase128')
  }
  const tables = []
  for (let i = 0; i < numTables; i++) {
    const flags = buffer[offset++]
    const index = flags & 0x3f
    let tag
    if (index === 63) {
      tag = buffer.toString('latin1', offset, offset + 4)
      offset += 4
    } else tag = KNOWN_TAGS[index]
    const version = (flags >> 6) & 3
    const length = readBase128()
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : tag === 'hmtx' ? version === 1 : false
    const stored = transformed ? readBase128() : length
    tables.push({ tag, stored })
  }
  const data = brotliDecompressSync(buffer.subarray(offset, offset + compressedSize))
  let position = 0
  const byTag = {}
  for (const table of tables) {
    byTag[table.tag] = data.subarray(position, position + table.stored)
    position += table.stored
  }
  return { names: readNames(byTag.name), codepoints: readCmap(byTag.cmap) }
}

function readNames(table) {
  const count = table.readUInt16BE(2)
  const stringOffset = table.readUInt16BE(4)
  const names = {}
  for (let i = 0; i < count; i++) {
    const record = 6 + i * 12
    const [platform, , language, id, length, offset] = [0, 2, 4, 6, 8, 10].map((o) => table.readUInt16BE(record + o))
    if (language !== 0x409 && !(platform === 1 && language === 0)) continue
    const bytes = table.subarray(stringOffset + offset, stringOffset + offset + length)
    const text = platform === 3 ? Buffer.from(bytes).swap16().toString('utf16le') : bytes.toString('latin1')
    if (!(id in names) || platform === 3) names[id] = text
  }
  return names
}

function readCmap(table) {
  const count = table.readUInt16BE(2)
  const codepoints = new Set()
  for (let i = 0; i < count; i++) {
    const platform = table.readUInt16BE(4 + i * 8)
    const start = table.readUInt32BE(8 + i * 8)
    const format = table.readUInt16BE(start)
    if (format === 4) {
      const segments = table.readUInt16BE(start + 6) / 2
      const ends = start + 14
      const starts = ends + segments * 2 + 2
      for (let s = 0; s < segments; s++) {
        const from = table.readUInt16BE(starts + s * 2)
        const to = table.readUInt16BE(ends + s * 2)
        if (from === 0xffff) continue
        for (let c = from; c <= to; c++) codepoints.add(c)
      }
    } else if (format === 12) {
      const groups = table.readUInt32BE(start + 12)
      for (let g = 0; g < groups; g++) {
        const at = start + 16 + g * 12
        for (let c = table.readUInt32BE(at); c <= table.readUInt32BE(at + 4); c++) codepoints.add(c)
      }
    } else if (platform === 3 && format !== 14) continue
  }
  return codepoints
}
