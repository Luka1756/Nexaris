// Tracks blob: URLs so they can be released. Each URL holds its file in memory until revoked.

export function createObjectUrlStore() {
  const urls = new Set()
  return {
    create(blob) {
      const url = URL.createObjectURL(blob)
      urls.add(url)
      return url
    },
    revoke(url) {
      if (urls.delete(url)) URL.revokeObjectURL(url)
    },
    revokeAll() {
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
    },
  }
}
