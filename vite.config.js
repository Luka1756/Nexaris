import { defineConfig } from 'vite'
import nexarisPages from './build/pages-plugin.js'
import { SITE_URL } from './site.config.js'

export default defineConfig({
  plugins: [nexarisPages({ siteUrl: SITE_URL })],
})
