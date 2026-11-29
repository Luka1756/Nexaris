// Works out which formats this browser can really read and write.
//
// The checks themselves need a browser, so they are passed in as `env`:
//   env.canEncode(format)  Promise<boolean>  can the browser produce a genuine file of this format?
//   env.canDecode(format)  Promise<boolean>  can the browser open files of this format?
// src/lib/image/browser.js supplies the real ones; tests supply fakes.
//
// PNG, JPG and GIF are read by every browser that runs this site, so they are not probed.
// GIF is written by our own encoder (browsers cannot encode GIF), so it is always available.

import { FORMATS } from './formats.js'

const ALWAYS_DECODED = ['png', 'jpeg', 'gif']
const ALWAYS_ENCODED = ['png', 'gif']

async function attempt(check, format) {
  try {
    return (await check(format)) === true
  } catch {
    return false
  }
}

export async function detectCapabilities(env) {
  const encode = {}
  const decode = {}
  for (const format of FORMATS) {
    encode[format.id] = ALWAYS_ENCODED.includes(format.id) || (await attempt(env.canEncode, format))
    decode[format.id] = ALWAYS_DECODED.includes(format.id) || (await attempt(env.canDecode, format))
  }
  return { encode, decode }
}

export const encodableFormats = (capabilities) => FORMATS.filter((format) => capabilities.encode[format.id])

export const unavailableFormats = (capabilities) => FORMATS.filter((format) => !capabilities.encode[format.id])

export const undecodableFormats = (capabilities) => FORMATS.filter((format) => !capabilities.decode[format.id])
