import { createZip } from './zip.js'
import { sanitizeFilename, uniqueNames } from './filenames.js'

/** Saves a Blob as a file with the given name. */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = sanitizeFilename(filename)
  link.hidden = true
  document.body.append(link)
  link.click()
  link.remove()
  // Revoke later: some browsers start the download asynchronously.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Bundles several outputs ({ name, blob }) into one ZIP and saves it. */
export async function downloadAsZip(outputs, zipName = 'nexaris-files.zip') {
  const names = uniqueNames(outputs.map((output) => sanitizeFilename(output.name)))
  const zip = await createZip(outputs.map((output, index) => ({ name: names[index], blob: output.blob })))
  downloadBlob(zip, zipName)
}
