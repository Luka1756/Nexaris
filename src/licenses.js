// Open-source components that need a visible licence notice, as plain data (no browser or Node APIs).
// Used by the /licenses/ page, by the static fallback for that page (build/pages-plugin.js) and by tests.
// The full licence text of each entry is a plain file in public/licenses/, served at `file`.
//
// Add an entry, and its text file, whenever Nexaris ships another component that asks for a notice.
// tests/licenses.test.js checks the entries against package.json, the font files and the text files.

export const LICENCES = [
  {
    id: 'mediabunny',
    name: 'Mediabunny',
    version: '1.66.5',
    use: 'Reads and writes video in the Video Compressor. It is loaded only on that tool’s page, and is used unmodified.',
    licence: 'Mozilla Public License 2.0',
    copyright: 'Copyright (c) 2026-present, Vanilagy and contributors',
    source: 'https://github.com/Vanilagy/mediabunny',
    file: '/licenses/mediabunny.txt',
  },
  {
    id: 'inter',
    name: 'Inter',
    version: '4.001',
    use: 'Interface text. Served from this site as a Latin-subset WOFF2 file.',
    licence: 'SIL Open Font License 1.1',
    copyright: 'Copyright (c) 2016 The Inter Project Authors',
    source: 'https://github.com/rsms/inter',
    file: '/licenses/OFL-Inter.txt',
  },
  {
    id: 'space-grotesk',
    name: 'Space Grotesk',
    version: '2.000',
    use: 'Headings and display text. Served from this site as a Latin-subset WOFF2 file.',
    licence: 'SIL Open Font License 1.1',
    copyright: 'Copyright 2020 The Space Grotesk Project Authors',
    source: 'https://github.com/floriankarsten/space-grotesk',
    file: '/licenses/OFL-SpaceGrotesk.txt',
  },
  {
    id: 'ibm-plex-mono',
    name: 'IBM Plex Mono',
    version: '2.3',
    use: 'Small technical details. Served from this site as a Latin-subset WOFF2 file.',
    licence: 'SIL Open Font License 1.1',
    copyright: 'Copyright © 2017 IBM Corp. with Reserved Font Name “Plex”',
    source: 'https://github.com/IBM/plex',
    file: '/licenses/OFL-IBMPlexMono.txt',
  },
  {
    id: 'lucide',
    name: 'Lucide',
    version: '1.73.0',
    use: 'The icons shown throughout the site. Bundled into the site script (only the icons in use). Some Lucide icons derive from the Feather project and are under the MIT licence, which the same file includes.',
    licence: 'ISC License (with an MIT notice for icons derived from Feather)',
    copyright: 'Copyright (c) 2026 Lucide Icons and Contributors',
    source: 'https://github.com/lucide-icons/lucide',
    file: '/licenses/lucide.txt',
  },
]
