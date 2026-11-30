// Tests-only: builds RGBA pixel data from a function, for the encoder tests.

/** { width, height, data } with data from fn(x, y) -> [r, g, b, a]. */
export const fromPixels = (width, height, fn) => {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(fn(x, y), (y * width + x) * 4)
  return { width, height, data }
}

/** A readRows(y, rows) function for an image of the given width, in the shape the encoders take. */
export const rowsOf = (width, fn) => (y, rows) => {
  const data = new Uint8ClampedArray(width * rows * 4)
  for (let r = 0; r < rows; r++) for (let x = 0; x < width; x++) data.set(fn(x, y + r), (r * width + x) * 4)
  return data
}

/** The pixel data of a whole image. */
export const whole = (width, height, fn) => rowsOf(width, fn)(0, height)

/** Deterministic noisy pixels: many colours, some fully transparent. */
export const noise = (x, y) => {
  let s = (x * 73856093) ^ (y * 19349663)
  s = Math.imul(s ^ (s >>> 13), 1274126177)
  return [s & 255, (s >>> 8) & 255, (s >>> 16) & 255, y % 7 === 0 && x % 5 === 0 ? 0 : 255]
}
