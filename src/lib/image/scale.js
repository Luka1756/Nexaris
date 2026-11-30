// High-quality scaling onto a new surface, in steps.
//
// Drawing a large image straight onto a much smaller canvas in one go skips most of its pixels and looks
// jagged. Halving repeatedly (each step takes at most half of the previous size) averages them properly.
// It also keeps memory low: no surface is ever bigger than half the source, and the full-size picture is
// never copied onto a canvas of its own. At most two surfaces exist at a time, and every surface that is
// not handed back is released, including when a step fails or the work is cancelled.
//
// Enlarging is a single step: the browser's smoothing is as good as it gets, and it cannot add detail.

import { throwIfAborted } from '../../utils/errors.js'

/** The sizes to pass through on the way from `from` to `to`; the last one is `to`. Each is at most half of the one before. */
export function planSteps(from, to) {
  const steps = []
  let width = from.width
  let height = from.height
  while (width > to.width * 2 || height > to.height * 2) {
    width = Math.max(to.width, Math.ceil(width / 2))
    height = Math.max(to.height, Math.ceil(height / 2))
    steps.push({ width, height })
  }
  if (steps.length === 0 || steps.at(-1).width !== to.width || steps.at(-1).height !== to.height) {
    steps.push({ width: to.width, height: to.height })
  }
  return steps
}

/**
 * Draws `source` (a decoded bitmap) onto a new surface of exactly `target` size, stepping down by at most
 * half each time. `env.createSurface(width, height, { verify: true })` must refuse (throw) a surface the browser
 * cannot really provide. Returns the final surface; the caller owns it and must release it.
 */
export async function scaleToSurface(env, source, target, { signal } = {}) {
  const steps = planSteps({ width: source.width, height: source.height }, target)
  let previous = null
  let surface = null
  try {
    for (const [index, step] of steps.entries()) {
      throwIfAborted(signal)
      surface = env.createSurface(step.width, step.height, { verify: true })
      if (previous) surface.drawSurface(previous, { dw: step.width, dh: step.height })
      else surface.drawImage(source, { dw: step.width, dh: step.height })
      previous?.release()
      previous = surface
      surface = null
      // Let the page repaint (and see a Cancel click) between the steps of a big reduction.
      if (index < steps.length - 1) await env.yieldToUI?.()
    }
    throwIfAborted(signal)
    const done = previous
    previous = null
    return done
  } finally {
    surface?.release()
    previous?.release()
  }
}
