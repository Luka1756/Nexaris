// One video job at a time. Encoding holds large buffers, so two at once (two tabs of the tool in one
// page session, or a second run started before the first has released its memory) are refused.

import { ToolError } from '../../utils/errors.js'

let busy = false

/** Takes the lock and returns a function that releases it; throws a ToolError if it is already taken. */
export function acquireVideoLock() {
  if (busy) throw new ToolError('Another video is still being compressed. Wait for it to finish, or cancel it, then try again.')
  busy = true
  let released = false
  return () => {
    if (released) return
    released = true
    busy = false
  }
}

export const isVideoBusy = () => busy
