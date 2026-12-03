// Checks the finished file against the plan. A conversion that "completes" is not proof the file is
// whole: the Phase A tests showed runs that succeeded while a track was missing. So the output is
// opened again and its tracks are compared with what was promised.

import { ToolError } from '../../utils/errors.js'
import { codecName } from './formats.js'
import { inspectVideoFile } from './probe.js'

/**
 * Pure comparison. `actual` has the same shape as inspectVideoFile() returns.
 * Returns a list of problems (empty when the output matches the plan).
 */
export function compareOutput(actual, expected, { sourceDuration = null } = {}) {
  const problems = []
  if (!actual.video) problems.push('the video track is missing')
  else {
    if (actual.video.codec !== expected.video.codec) problems.push(`the video is ${codecName(actual.video.codec)}, not the expected ${codecName(expected.video.codec)}`)
    if (actual.video.width !== expected.video.width || actual.video.height !== expected.video.height) {
      problems.push(`the picture is ${actual.video.width}×${actual.video.height}, not the expected ${expected.video.width}×${expected.video.height}`)
    }
  }
  if (expected.audio && !actual.audio) problems.push('the audio track is missing')
  else if (expected.audio && actual.audio.codec !== expected.audio.codec) {
    problems.push(`the audio is ${codecName(actual.audio.codec)}, not the expected ${codecName(expected.audio.codec)}`)
  }
  if (!expected.audio && actual.audio) problems.push('the file contains audio that was not expected')
  if (Number.isFinite(sourceDuration) && sourceDuration > 0) {
    if (!Number.isFinite(actual.duration) || actual.duration <= 0) problems.push('the duration could not be read')
    else if (Math.abs(actual.duration - sourceDuration) > Math.max(1, sourceDuration * 0.05)) {
      problems.push(`it lasts ${actual.duration.toFixed(1)} s, but the original lasts ${sourceDuration.toFixed(1)} s`)
    }
  }
  return problems
}

/** Opens `blob` with the engine and compares it with the plan. Throws a ToolError naming the problem. */
export async function verifyOutput(blob, plan, { engine, sourceDuration }) {
  if (!blob || blob.size === 0) throw new ToolError('The compressed file came out empty, so it was discarded.')
  let actual
  try {
    actual = await inspectVideoFile(blob, engine)
  } catch {
    throw new ToolError('The compressed file could not be read back, so it was discarded.')
  }
  if (actual.video && !actual.video.decodable) {
    throw new ToolError('The compressed video could not be decoded when it was checked, so it was discarded.')
  }
  const problems = compareOutput(actual, plan.expected, { sourceDuration })
  if (problems.length > 0) {
    throw new ToolError(`The compressed file was incomplete and was discarded: ${problems.join('; ')}.`)
  }
  return actual
}
