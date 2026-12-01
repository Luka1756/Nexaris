// Compressing images: one image, and batches of them. Built on the shared pipeline (pipeline.js).
//
//   quality mode   JPG and WebP are encoded at the chosen quality. PNG has no quality (it is lossless): it is
//                  re-saved with a smaller pixel format, better row filters and compression (png.js), and, only
//                  if asked, with a reduced palette (lossy, and labelled as such).
//   target mode    JPG and WebP quality is searched (a binary search, at most 8 encodes of the same decoded
//                  surface) for the highest quality that fits under the target. It aims at, and never promises, a
//                  size: when even the lowest quality is over, the smallest result is reported as missing the target.
//
// Safeguards: a result is only used if it is really smaller than the original. Otherwise the original file is
// kept (the same File object, no copy) and the result says "kept", "unchanged" or "would have been larger".
//
// Memory: files are processed one at a time. A file is decoded once; every trial encode reuses that surface;
// only the best and the latest candidate blobs are held; the surface is released in a finally block.

import { ToolError, isAbortError, throwIfAborted } from '../../utils/errors.js'
import { outputName, uniqueNames } from '../../utils/filenames.js'
import { formatBytes, pluralise } from '../../utils/format.js'
import { processEach } from '../../utils/process.js'
import { getFormat } from './formats.js'
import { detectMetadata, metadataNote } from './metadata.js'
import { decodeToSurface, encodeSurface, resolveOutputFormat } from './pipeline.js'
import { defaultDeflate, encodePngOptimised } from './png.js'
import { chooseFormat } from './resize.js'

export const MIN_QUALITY = 5
export const MAX_SEARCH_STEPS = 8
/** A result this close under the target (95% or more of it) is accepted without searching further. */
export const CLOSE_ENOUGH = 0.95
export const PALETTE_SIZES = [256, 128, 64, 32, 16]

export const targetToBytes = (value, unit) => Math.round(value * (unit === 'MB' ? 1024 * 1024 : 1024))

export function percentText(part, whole) {
  if (!(whole > 0)) return '0%'
  const percent = (Math.abs(part) / whole) * 100
  return `${percent < 10 && percent > 0 ? percent.toFixed(1) : Math.round(percent)}%`
}

const tooLarge = (file) =>
  new ToolError(`“${file.name}” couldn't be compressed. It may be too large for this browser to process.`)

async function searchQuality(surface, format, { targetBytes, background, capabilities, signal, onProgress }, env) {
  let low = MIN_QUALITY
  let high = 100
  let best = null
  let smallest = null
  let steps = 0
  while (low <= high && steps < MAX_SEARCH_STEPS) {
    throwIfAborted(signal)
    const quality = Math.round((low + high) / 2)
    const encoded = await encodeSurface(surface, { format: format.id, quality, background, capabilities, signal }, env)
    steps++
    onProgress?.(steps / MAX_SEARCH_STEPS)
    const size = encoded.blob.size
    const trial = { blob: encoded.blob, notes: encoded.notes, quality, size }
    if (size <= targetBytes) {
      if (!best || quality > best.quality) best = trial
      low = quality + 1
      if (size >= targetBytes * CLOSE_ENOUGH) break
    } else {
      if (!smallest || size < smallest.size) smallest = trial
      high = quality - 1
    }
  }
  return best ? { ...best, reached: true, steps } : { ...smallest, reached: false, steps }
}

async function encodePng(file, decoded, options, env) {
  const { reduceColours, paletteSize, signal, onProgress, background, capabilities } = options
  const run = (reduceTo, report) =>
    encodePngOptimised({
      width: decoded.width,
      height: decoded.height,
      readRows: (y, rows) => decoded.surface.readRows(y, rows),
      reduceTo,
      signal,
      pause: env.yieldToUI,
      onProgress: report,
      createDeflate: env.createDeflate ?? defaultDeflate,
    })
  try {
    const notes = []
    let result
    if (reduceColours) {
      const half = (from, to) => (onProgress ? (fraction) => onProgress(from + (to - from) * fraction) : undefined)
      result = await run(paletteSize, half(0, 0.5))
      if (result.reduced) {
        // A smaller palette is not always a smaller file (smooth images can compress better in full colour).
        // Never give up colours for nothing: keep the lossless version unless the reduced one really is smaller.
        const exact = await run(0, half(0.5, 1))
        if (exact.blob.size <= result.blob.size) {
          result = exact
          notes.push('Reducing the colours would not have made this file smaller, so all colours were kept.')
        }
      }
    } else {
      result = await run(0, onProgress)
    }
    if (result.reduced) notes.push(`Colours were reduced to ${result.colours} (lossy). Gradients and photos can show banding.`)
    if (result.reduceSkipped === 'soft-transparency') {
      notes.push('Colour reduction was skipped because this image has soft (partly transparent) edges, which a palette would damage.')
    }
    return { blob: result.blob, notes, layout: result.layout }
  } catch (error) {
    if (isAbortError(error) || error instanceof ToolError) throw error
    if (error?.message !== 'PNG optimisation is not available') throw tooLarge(file)
    const encoded = await encodeSurface(decoded.surface, { format: 'png', background, capabilities, signal, onProgress }, env)
    return {
      blob: encoded.blob,
      notes: ['This browser cannot optimise PNG files further, so the standard encoder was used and the saving may be small.', ...encoded.notes],
      layout: 'standard',
    }
  }
}

/**
 * Compresses one image. options: { mode: 'quality'|'target', quality (1-100), targetBytes, format ('original'|'png'|'jpeg'|'webp'),
 * background ('white'|'black'), reduceColours, paletteSize, capabilities, signal, onProgress }.
 *
 * Returns { blob, kept, outcome, originalSize, candidateSize, savedBytes, format, width, height, quality, notes } where
 *   blob      the compressed file, or the original File when the original was kept
 *   kept      true when the original is returned
 *   outcome   'compressed' | 'target-missed' (smaller, but over the target) | 'unchanged' | 'larger'
 * Throws a ToolError with a readable message.
 */
export async function compressImage(file, options, env) {
  const {
    mode = 'quality', quality = 80, targetBytes = null, format: choice = 'original', background = 'white',
    capabilities, signal, onProgress,
  } = options
  if (mode === 'target' && !(targetBytes > 0)) throw new ToolError('Enter a target size.')
  if (choice !== 'original') resolveOutputFormat(choice, capabilities)
  const stage = (from, to) => (onProgress ? (fraction) => onProgress(from + (to - from) * fraction) : undefined)
  const keep = (outcome, extra = {}) => ({
    blob: file, kept: true, outcome, originalSize: file.size, candidateSize: file.size, savedBytes: 0,
    format: null, width: null, height: null, quality: null, notes: [], ...extra,
  })

  throwIfAborted(signal)
  if (mode === 'target' && file.size <= targetBytes) {
    onProgress?.(1)
    return keep('unchanged', { notes: [`It is already ${formatBytes(file.size)}, under the ${formatBytes(targetBytes)} target, so it was left as it is.`] })
  }

  let decoded = null
  try {
    decoded = await decodeToSurface(file, env, { capabilities, signal, onProgress: stage(0, 0.3) })
    const format = chooseFormat(choice, decoded.type, capabilities)
    const notes = [...decoded.notes]
    if (format.note) notes.push(format.note)
    const encoding = stage(0.3, 1)

    let candidate
    let used = null
    let reached = null
    if (format.id === 'png') {
      candidate = await encodePng(file, decoded, { ...options, onProgress: encoding }, env)
      if (mode === 'target') {
        reached = candidate.blob.size <= targetBytes
        if (!reached) notes.push('PNG is lossless and has no quality setting, so a target size cannot be aimed at. Choose JPG or WebP to use a target size, or turn on colour reduction.')
      }
    } else if (mode === 'target') {
      const found = await searchQuality(decoded.surface, getFormat(format.id), { targetBytes, background, capabilities, signal, onProgress: encoding }, env)
      candidate = found
      used = found.quality
      reached = found.reached
    } else {
      const encoded = await encodeSurface(decoded.surface, { format: format.id, quality, background, capabilities, signal, onProgress: encoding }, env)
      candidate = encoded
      used = getFormat(format.id).lossy ? quality : null
    }
    notes.push(...candidate.notes)

    const candidateSize = candidate.blob.size
    if (candidateSize >= file.size) {
      if (mode === 'target' && reached === false) notes.push(`The ${formatBytes(targetBytes)} target could not be reached with these settings.`)
      return keep(candidateSize === file.size ? 'unchanged' : 'larger', {
        candidateSize, width: decoded.width, height: decoded.height, quality: used, notes, format: null,
      })
    }
    const embedded = metadataNote(await detectMetadata(file))
    if (embedded) notes.push(embedded)
    onProgress?.(1)
    return {
      blob: candidate.blob, kept: false, outcome: mode === 'target' && reached === false ? 'target-missed' : 'compressed',
      originalSize: file.size, candidateSize, savedBytes: file.size - candidateSize, format: format.id,
      width: decoded.width, height: decoded.height, quality: used, notes,
    }
  } finally {
    decoded?.release()
  }
}

const STATUS = {
  compressed: { kind: 'success', label: 'Compressed' },
  'target-missed': { kind: 'warning', label: 'Target not reached' },
  unchanged: { kind: 'info', label: 'Unchanged' },
  larger: { kind: 'warning', label: 'Original kept' },
}

/** The status chip and the detail lines that describe one compressImage result. */
export function describeResult(result, { mode, targetBytes }) {
  const { outcome, originalSize, candidateSize, quality } = result
  const details = []
  if (outcome === 'compressed' || outcome === 'target-missed') {
    details.push(`Saved ${formatBytes(result.savedBytes)} (${percentText(result.savedBytes, originalSize)})`)
    if (quality !== null && quality !== undefined) details.push(`Encoded at quality ${quality}${mode === 'target' ? ' (the highest that fits the target)' : ''}`)
    if (outcome === 'target-missed') details.push(`The ${formatBytes(targetBytes)} target was not reached; this is the smallest result at the lowest quality tried.`)
  } else if (outcome === 'larger') {
    details.push(`Compressing would have made this ${formatBytes(candidateSize - originalSize)} larger (${percentText(candidateSize - originalSize, originalSize)}), so the original was kept.`)
  } else {
    details.push('No saving was possible, so the original was kept.')
  }
  return { status: STATUS[outcome], details }
}

/** Compresses a batch with common settings. One file at a time; a failing file is reported and the rest continue. */
export async function compressImages(files, options, env) {
  const { signal, onProgress, ...settings } = options
  const result = await processEach(
    files,
    async (file, { onProgress: reportFile }) => {
      const compressed = await compressImage(file, { ...settings, signal, onProgress: reportFile }, env)
      await env.yieldToUI?.()
      const described = describeResult(compressed, settings)
      return {
        name: compressed.kept
          ? outputName(file.name)
          : outputName(file.name, { extension: getFormat(compressed.format).extension, suffix: '-compressed' }),
        blob: compressed.blob,
        outcome: compressed.outcome,
        status: described.status,
        details: described.details,
        notes: compressed.notes,
        originalSize: compressed.originalSize,
        width: compressed.width,
        height: compressed.height,
      }
    },
    { signal, onProgress },
  )
  const names = uniqueNames(result.outputs.map((output) => output.name))
  result.outputs.forEach((output, index) => {
    output.name = names[index]
  })
  return result
}

/** One line for the whole batch: how much was saved and how the files came out. */
export function summariseBatch(outputs) {
  const before = outputs.reduce((sum, output) => sum + output.originalSize, 0)
  const after = outputs.reduce((sum, output) => sum + output.blob.size, 0)
  const saved = before - after
  const count = (...outcomes) => outputs.filter((output) => outcomes.includes(output.outcome)).length
  const parts = [`${pluralise(outputs.length, 'file')} ready`, `${formatBytes(before)} → ${formatBytes(after)}`]
  parts.push(saved > 0 ? `saved ${formatBytes(saved)} (${percentText(saved, before)})` : 'nothing saved')
  const compressed = count('compressed', 'target-missed')
  const kept = count('unchanged', 'larger')
  const missed = count('target-missed')
  const breakdown = [
    compressed ? `${compressed} compressed` : '',
    kept ? `${kept} kept as the original` : '',
    missed ? `${missed} missed the target` : '',
  ].filter(Boolean)
  return [...parts, ...(breakdown.length ? [breakdown.join(', ')] : [])].join(' · ')
}
