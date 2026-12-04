// Compresses one video in the browser: inspect, plan, encode, verify, then compare sizes.
//
// Everything that can go wrong is turned into a ToolError the user can read, a cancel becomes an
// AbortError, and every exit path releases the engine's resources and the single-job lock.

import { ToolError, throwIfAborted } from '../../utils/errors.js'
import { formatBytes } from '../../utils/format.js'
import { outputName } from '../../utils/filenames.js'
import { processEach } from '../../utils/process.js'
import { CONTAINERS, codecName } from './formats.js'
import { acquireVideoLock } from './lock.js'
import { describePlan, planConversion } from './plan.js'
import { inspectVideoFile, toToolError } from './probe.js'
import { verifyOutput } from './verify.js'

const abortError = () => new DOMException('The operation was cancelled.', 'AbortError')

/** Decides what to do with a finished encode, comparing byte counts only. */
export function judgeSize(originalBytes, outputBytes) {
  if (outputBytes < originalBytes) return 'smaller'
  if (outputBytes === originalBytes) return 'same'
  return 'larger'
}

const seconds = (ms) => `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`

/**
 * Runs the whole pipeline for one file. Returns { name, blob, status, details, notes, result }.
 * `result.kept` is 'compressed' or 'original'.
 */
export async function compressVideo(file, settings, { engine, capabilities, signal, onProgress, now = () => performance.now() }) {
  throwIfAborted(signal)
  const release = acquireVideoLock()
  let input = null
  let output = null
  let conversion = null
  let target = null
  const onAbort = () => { conversion?.cancel().catch(() => {}) }
  signal?.addEventListener('abort', onAbort)
  try {
    const info = await inspectVideoFile(file, engine)
    throwIfAborted(signal)
    const planned = planConversion({ info, settings, capabilities })
    if (!planned.ok) throw new ToolError(planned.errors.join(' '))
    const { plan } = planned

    // The browser may accept a codec in general but not at this size; ask for this exact job.
    const encodable = await engine.canEncodeVideo(plan.videoCodec, { width: plan.width, height: plan.height, bitrate: plan.bitrate })
    if (!encodable) {
      throw new ToolError(`This browser cannot encode ${codecName(plan.videoCodec)} video at ${plan.width}×${plan.height}. Choose a smaller size or another output format.`)
    }

    input = new engine.Input({ source: new engine.BlobSource(file), formats: [engine.MP4, engine.WEBM] })
    target = new engine.BufferTarget()
    output = new engine.Output({
      format: plan.container === 'webm' ? new engine.WebMOutputFormat() : new engine.Mp4OutputFormat(),
      target,
    })
    const audioOptions =
      plan.audio.action === 'remove' ? { discard: true }
      : plan.audio.action === 'transcode' ? { codec: plan.audio.codec, forceTranscode: true }
      : {}
    // forceTranscode: with an unchanged codec and size the engine could copy the video unchanged, which would not compress it.
    const startedAt = now()
    conversion = await engine.Conversion.init({
      input,
      output,
      video: {
        width: plan.width,
        height: plan.height,
        fit: 'fill',
        codec: plan.videoCodec,
        quality: new engine.Quality({ bitrate: plan.bitrate }),
        forceTranscode: true,
      },
      audio: audioOptions,
    })
    throwIfAborted(signal)

    // A discarded main track means an incomplete file. Extra tracks (a second audio track) are already warned about by the plan.
    const lost = conversion.discardedTracks.filter(
      (d) => d.reason !== 'discarded_by_user' && !d.reason.startsWith('max_track_count') && (d.track.type === 'video' || d.track.type === 'audio'),
    )
    if (!conversion.isValid || lost.length > 0) {
      const names = lost.map((d) => `${d.track.type} (${codecName(d.track.codec)})`)
      throw new ToolError(
        names.length
          ? `This browser could not keep the ${names.join(' and ')} track, so no file was made rather than one with something missing.`
          : 'This video could not be set up for compression in this browser.',
      )
    }

    conversion.onProgress = (fraction) => onProgress?.(fraction)
    try {
      await conversion.execute()
    } catch (error) {
      if (signal?.aborted || error instanceof engine.ConversionCanceledError || error?.name === 'ConversionCanceledError') throw abortError()
      throw toToolError(error, engine)
    }
    throwIfAborted(signal)

    const buffer = target.buffer
    target.buffer = null // the Blob below owns the bytes now
    const type = CONTAINERS[plan.container].mime
    const blob = new Blob([buffer], { type })
    const encodedMs = now() - startedAt

    const actual = await verifyOutput(blob, plan, { engine, sourceDuration: info.duration })
    throwIfAborted(signal)

    const verdict = judgeSize(file.size, blob.size)
    const notes = [...planned.warnings]
    const details = [
      `Resolution: ${info.video.width}×${info.video.height} → ${actual.video.width}×${actual.video.height}`,
      `Format: ${describePlan(plan)}`,
      `Processed in ${seconds(encodedMs)}`,
    ]
    const stats = {
      originalBytes: file.size,
      outputBytes: blob.size,
      savedBytes: Math.max(0, file.size - blob.size),
      percentSaved: file.size > 0 ? Math.max(0, Math.round(((file.size - blob.size) / file.size) * 100)) : 0,
      width: actual.video.width,
      height: actual.video.height,
      format: plan.container,
      encodedMs,
      kept: verdict === 'smaller' ? 'compressed' : 'original',
    }

    if (verdict === 'smaller') {
      return {
        name: outputName(file.name, { extension: CONTAINERS[plan.container].extension, suffix: '-compressed' }),
        blob,
        status: { kind: 'success', label: 'Compressed' },
        details: [`Saved ${formatBytes(stats.savedBytes)} (${stats.percentSaved}%)`, ...details],
        notes,
        stats,
      }
    }
    // Larger or equal: hand back the original untouched. The re-encode is dropped.
    notes.push(
      verdict === 'same'
        ? 'The compressed version came out the same size, so the original was kept.'
        : `The compressed version came out ${formatBytes(blob.size - file.size)} larger, so the original was kept. Try a stronger preset or a smaller size.`,
    )
    return {
      name: file.name,
      blob: new Blob([file], { type: file.type || CONTAINERS[plan.container].mime }),
      status: { kind: 'info', label: 'Original kept — not smaller' },
      details: ['Saved 0 B (0%)', ...details],
      notes,
      stats,
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    try { input?.dispose() } catch { /* already released */ }
    if (target) target.buffer = null
    conversion = null
    output = null
    release()
  }
}

/** The tool's process(): files one at a time, failures reported per file. */
export function compressVideos(files, settings, options) {
  return processEach(files, (file, ctx) => compressVideo(file, settings, { ...options, ...ctx }), {
    signal: options.signal,
    onProgress: options.onProgress,
  })
}
