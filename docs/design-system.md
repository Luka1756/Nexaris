# Design system (Phase 1: foundations)

The redesign is delivered in phases on the `redesign` branch. Phase 1 covers colour tokens, the theme mechanism and toggle, typography, the favicon and the licences page. Layout and component redesign come in later phases; until then the existing components are restyled only through tokens.

## Tokens (`src/styles/tokens.css`)

Three layers. Components use only layers 2 and 3.

1. **Primitives**: the Nexaris palette. `--obsidian` #0B0A10, `--obsidian-raised` #13111B, `--obsidian-sunken` #1C1828 (Dark foundation), `--electric` #9166FF (Electric Violet, Dark accent), `--lavender` #C4B5FD (Dark secondary), `--plum` #21172F (Midnight Plum, Light text), `--violet` #7045C5 (Royal Violet, Light accent), `--mist` #F0EAF6 (Lilac Mist, Light foundation), `--pear` #D5F078 and `--coral` #F18B79 (decorative fills, no longer part of the identity; unused on the homepage).
2. **Semantic tokens**, set once per theme: `--bg`, `--surface`, `--surface-2`, `--border` (decorative), `--border-strong` (controls), `--text`, `--text-muted`, `--accent`, `--accent-hover`, `--accent-soft`, `--on-accent`, `--secondary`, `--secondary-hover`, `--focus`, `--highlight`/`--on-highlight` (Pear), `--accent-2`/`--on-accent-2` (Coral), `--danger*`, `--success*`, `--warning*`, `--shadow`, `--scrim`, `--media-bg`.
3. **Scales**: `--font-display`, `--font-sans`, `--font-mono`, `--text-xs` … `--text-hero`, `--space-1` … `--space-8`, `--radius*`, `--container`, `--gutter`, `--duration-fast`, `--duration-base`, `--ease`.

**Dark first.** Dark is near-black Obsidian with off-white text, Electric Violet as the primary accent (links, icons, primary fills; button text is Obsidian, because white on this violet is only 3.78:1) and Lavender as the secondary accent. Light (Lilac Mist, text Midnight Plum, Royal Violet accent) and System remain, and System is still the default when nothing is saved.

### Rules (enforced by `tests/theme-tokens.test.js`)

- Pear and Coral are decorative fills only. They are never text, icon, border or outline colours, because they fail contrast on Lilac Mist.
- Electric Violet text must not sit on `--accent-soft` unless the pair is in the test (it is: 4.56:1); Lavender (`--secondary`) is the safer text colour on tints. The focus ring is always drawn outside the element, on the page colour (it is only 2.88:1 against the violet fill itself).
- Controls (inputs, secondary buttons, the theme toggle, the drop zone) use `--border-strong`, which is at least 3:1 against both backgrounds. `--border` is decoration only.
- No component hard-codes a colour or uses a primitive directly.
- Every text, control and focus pair listed in the test meets WCAG 2 (4.5:1 for text, 3:1 for controls and focus) in both themes.

### Colour values and measured contrast

Values come from `tokens.css`; ratios are WCAG 2 and are all asserted by `tests/theme-tokens.test.js`.

| Token | Dark | Light |
|---|---|---|
| `--bg` | `#0b0a10` | `#f0eaf6` |
| `--surface` | `#13111b` | `#faf7fd` |
| `--surface-2` | `#1c1828` | `#e5dcf0` |
| `--border` | `#2b2738` | `#cfc3df` |
| `--border-strong` | `#7d759c` | `#85749e` |
| `--text` | `#f4f2fa` | `#21172f` |
| `--text-muted` | `#b3adc8` | `#5c4d75` |
| `--accent` | `#9166ff` | `#7045c5` |
| `--accent-hover` | `#a58aff` | `#5b34a8` |
| `--accent-soft` | `#1d1538` | `#ede5f8` |
| `--on-accent` | `#0b0a10` | `#ffffff` |
| `--secondary` | `#c4b5fd` | `#62499f` |
| `--secondary-hover` | `#d9cffe` | `#4f2c93` |
| `--focus` | `#e4dcff` | `#7045c5` |

| Pair | Use | Needs | Dark | Light |
|---|---|---|---|---|
| `--text` on `--bg` | Body text | 4.5:1 | 17.77:1 | 14.50:1 |
| `--text` on `--surface` | Text on panels | 4.5:1 | 16.84:1 | 16.11:1 |
| `--text-muted` on `--bg` | Secondary text | 4.5:1 | 9.13:1 | 6.42:1 |
| `--text-muted` on `--surface-2` | Secondary text, hovered | 4.5:1 | 8.04:1 | 5.71:1 |
| `--accent` on `--bg` | Links and icons | 4.5:1 | 5.21:1 | 5.32:1 |
| `--accent` on `--surface` | Links on panels | 4.5:1 | 4.94:1 | 5.91:1 |
| `--accent` on `--surface-2` | Links, hovered | 4.5:1 | 4.58:1 | 4.73:1 |
| `--accent` on `--accent-soft` | Current item | 4.5:1 | 4.56:1 | 5.13:1 |
| `--accent-hover` on `--bg` | Link hover | 4.5:1 | 7.21:1 | 7.12:1 |
| `--on-accent` on `--accent` | Primary button text | 4.5:1 | 5.21:1 | 6.28:1 |
| `--secondary` on `--bg` | Secondary accent text | 4.5:1 | 10.68:1 | 5.99:1 |
| `--secondary` on `--surface` | Secondary on panels | 4.5:1 | 10.12:1 | 6.66:1 |
| `--secondary` on `--accent-soft` | Secondary on tint | 4.5:1 | 9.35:1 | 5.77:1 |
| `--border-strong` on `--bg` | Control outline | 3:1 | 4.60:1 | 3.57:1 |
| `--border-strong` on `--surface-2` | Control outline, hovered | 3:1 | 4.04:1 | 3.17:1 |
| `--focus` on `--bg` | Focus ring | 3:1 | 15.00:1 | 5.32:1 |

## Themes

Three modes: **Light**, **Dark**, **System** (the default).

- The choice is stored in `localStorage` under `nexaris:theme` as `light` or `dark`. System means no key. Anything else is read as System.
- It is applied as `data-theme` on `<html>`. With no attribute, CSS follows `prefers-color-scheme`, including live changes. `data-theme="light"` pins Light even on a dark OS.
- A tiny inline script in every page's `<head>` (`src/utils/theme-boot.js`, injected by `build/pages-plugin.js`) applies a saved choice before first paint, so there is no flash. System needs no script.
- If storage is blocked the choice still applies for the page view and the toggle says it could not be saved.
- Other tabs follow through the `storage` event.
- Code: `src/utils/theme.js`; the toggle is `src/components/theme-toggle.js` (`data-testid="theme-toggle"`, buttons `theme-option-light|dark|system`).
- The dark token block exists twice (explicit Dark, and System under `prefers-color-scheme`). A test fails if the two differ.

## Typography

Self-hosted, Latin subsets, WOFF2 in `public/fonts/`, declared in `src/styles/fonts.css` with `font-display: swap`. Nothing is requested from another site.

| Role | Family | File | Size |
|---|---|---|---|
| Display (headings, wordmark) | Space Grotesk, variable 300–700 | `space-grotesk-latin-wght-normal.woff2` | 22,288 B |
| Interface text | Inter, variable 400–700 | `inter-latin-wght-normal.woff2` | 36,084 B |
| Technical details (code, licence text) | IBM Plex Mono 400 | `ibm-plex-mono-latin-400-normal.woff2` | 14,708 B |

Inter and Space Grotesk are preloaded in the page head; Plex Mono is not (it loads when first used, which is now also on the homepage, for format labels). To make room, Inter's weight axis was limited to 400–700 (the only weights the site uses) with `fontTools.varLib.instancer`; Inter has no Reserved Font Name, so the file keeps its name. The three fonts total 73,074 B, under the 80 kB budget (`tests/fonts.test.js`, `tests/e2e/design-foundations.mjs`). WOFF2 is already compressed, so gzip adds nothing. The arrow U+2192 is not in these Latin subsets and falls back to a system font. Plex Mono 500 was left out to keep the payload lean.

## Licences

All three fonts are SIL OFL 1.1. `/licenses/` (`src/pages/licenses.js`, data in `src/licenses.js`) lists Mediabunny (MPL-2.0), the fonts and Lucide (ISC, with the MIT notice for icons derived from Feather) with version, copyright, source link and the full licence text. The original files are in `public/licenses/` (`mediabunny.txt`, `OFL-Inter.txt`, `OFL-SpaceGrotesk.txt`, `OFL-IBMPlexMono.txt`, `lucide.txt`, which is the installed package's LICENSE verbatim). The footer's "Open-source licences" link goes to the page, and the static HTML of the page links every text file, so the notices do not depend on JavaScript. The OFL texts are the upstream repositories' files.

## Favicon

The mark is the homepage ribbon's path (same curves and fold) as solid strokes, because the hollow outline turns to mush at 16 px: a violet (`#9166ff`) ribbon with the diagonal fold in lavender (`#c4b5fd`) on a rounded obsidian (`#0b0a10`) tile. The tile keeps it legible on both light and dark browser chrome; the corners are transparent.

Files in `public/`: `favicon.svg` (the source), `favicon.ico` (16, 32, 48), `apple-touch-icon.png` (180, full-bleed because iOS rounds and fills transparency), `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (smaller mark inside the safe zone) and `site.webmanifest`. All are linked from `index.html`, so every page gets them. The PNGs and ICO were rendered once from the SVG geometry (`rsvg-convert` and Pillow); nothing is generated at build time and no dependency was added. If the mark changes, re-render them from the SVG. The `theme-color` meta for dark is `#0b0a10`.

## Site shell (header, navigation, search, footer)

One header and one footer are rendered on every page (`src/components/header.js`, `footer.js`, `search.js`, `theme-toggle.js`). Only semantic tokens are used.

- **Breakpoint.** The layout changes at `72rem`. The same value is `DESKTOP` in `header.js`; keep the two in step.
- **Wide (72rem and up).** One row: wordmark, search (with a `/` hint), Home, Convert, Edit, Create, Favourites, All Tools, then the three-option theme selector (icons only, each button still named). The menu panel is `display: contents`, so its children join the row.
- **Narrow.** Wordmark, search and a menu button. The button opens a panel under the sticky header with the links and the theme selector (icons and labels). Links and theme buttons are at least 44px tall. Below 21.5rem the search moves to its own row.
- **DOM order is keyboard order** on both layouts: wordmark, search, menu button, navigation, theme.
- **Menu behaviour.** A disclosure (button with `aria-expanded` and `aria-controls`), not a dialog. It closes on Escape (focus returns to the button), after following a link, on a click outside, when search takes focus, and when the window grows to the wide layout.
- **Current page.** `aria-current="page"` on the page itself and `aria-current="true"` on the category of a tool page. The cue is not colour alone: an accent bar and tint in the menu, an underline and tint in the row, and a heavier weight.
- **Search.** The existing combobox. Matches name and keywords, case-insensitively. Arrow keys, Enter, Escape (close, then clear) and `/` work. Results are plain `role=option` rows (no nested links) so the ARIA is valid; a no-results message suggests formats and tasks.
- **Footer.** Explore (Home, All Tools, Favourites), Categories (Convert, Edit, Create), Project (Open-source licences). No tool counts. There is no support or contact link because no destination exists; add one only when there is a real one.
- **All Tools** links to `/tools/`. That page is built in a later phase, so the link shows the not-found page until then.

## Homepage (Phase 3, revised)

`src/pages/home.js` and `src/styles/home.css`. A working front door, not a landing page: search and the first tool are on the first screen at desktop and mobile.

- **Hero.** One `h1` (the tagline, with an `sr-only` "Nexaris: " prefix) in Space Grotesk, two lines on desktop. One plain sentence, no buttons. The primary action is the search, which is the only combobox on the page (the header omits its own on `/`). Under it are four suggestion chips (png, compress, resize, mp4) in Plex that fill the box.
- **The ribbon mark.** An inline SVG of a folded-ribbon N on grid paper (precise geometry: the grid, the straight diagonal; organic form: the curved folds). Decorative, `aria-hidden`. Edge in `--accent`, back fold in `--secondary`, fill in `--bg`. It plays one clip-path reveal when motion is allowed and is static otherwise.
- **The rail.** A 1px hairline down the left of the content with a 2px violet tick at each section heading. It ties the sections together without boxes.
- **Order.** Featured (`#popular`, working popular tools only, with View all to `/tools/`), then Favourites and Recently used (each only when populated), Browse by task (`#categories`, Convert/Edit/Create), More tools (working tools that are not featured), Coming soon (`#coming-soon`), then privacy.
- **Tool rows.** Icon, name, description, format chips in Plex (from the registry's `formats`), a left border that turns violet on hover, and an arrow that nudges right under `prefers-reduced-motion: no-preference`. Starring is unchanged.
- **Rhythm.** Featured and Browse by task are the lead sections (larger top spacing, `--text-2xl` heading, long tick); More tools, Coming soon and the privacy note are supporting (`--text-xl`, shorter tick). The ribbon is narrower than the copy column and shares its bottom edge with the search.
- **Privacy copy.** Verified against all four working tools: none contains network code (`fetch`, XHR, beacons, sockets), and each tool's e2e suite asserts no request leaves the site while processing. Only the page and its code are downloaded, so the copy says that and does not claim more.
- **Coming soon.** A separate section (on narrow screens each row stacks the name over a 14px "Coming soon" label, with larger group headings and spacing): dashed rows grouped by category, not links, each with the visible "Coming soon" badge and a note that these do not work yet. They are never mixed into Featured.
- **No catalogue counts.** Nothing says how many tools or categories exist or are available. `tests/e2e/home.mjs` checks the visible text and the static fallback; `tests/home.test.js` checks the source.
- **Colour.** Only semantic tokens. Pear and Coral are not used on the homepage.
- **Fonts.** Inter, Space Grotesk and one Plex Mono file load on the homepage (73,074 bytes in total, under the budget).
- **Hooks other tests rely on.** `.hero`, `.hero-title`, `#popular .tool-card`, `.category-card h3 a`, `#recent-heading`, `#favourites-heading`, `.suggestion`, `#tool-search`.

## Requirements carried to later phases

Recorded so they are not lost between phases.

- **No visible tool counts anywhere (agreed globally).** Phase 2 removed counts from the shell and Phase 3 from the homepage (done, with tests). The rest belongs to the phase that rebuilds that page:
  - **Phase 4 (tools directory) and any category page rebuild:** show no counts either; the same test applies.
  - The search's "N tools found" is a screen-reader announcement of the result list, not a catalogue count, and stays.
- **All Tools (`/tools/`):** the nav and footer link already exists; the page itself is Phase 4.
