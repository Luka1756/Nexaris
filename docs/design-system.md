# Design system (Phase 1: foundations)

The redesign is delivered in phases on the `redesign` branch. Phase 1 covers colour tokens, the theme mechanism and toggle, typography, the favicon and the licences page. Layout and component redesign come in later phases; until then the existing components are restyled only through tokens.

## Tokens (`src/styles/tokens.css`)

Three layers. Components use only layers 2 and 3.

1. **Primitives**: the Nexaris palette. `--plum` #21172F (Midnight Plum), `--plum-deep` #2E2340 (Deep Surface), `--violet` #7045C5 (Royal Violet), `--lavender` #B69AE8, `--mist` #F0EAF6 (Lilac Mist), `--pear` #D5F078 (Electric Pear), `--coral` #F18B79 (Soft Coral).
2. **Semantic tokens**, set once per theme: `--bg`, `--surface`, `--surface-2`, `--border` (decorative), `--border-strong` (controls), `--text`, `--text-muted`, `--accent`, `--accent-hover`, `--accent-soft`, `--on-accent`, `--focus`, `--highlight`/`--on-highlight` (Pear), `--accent-2`/`--on-accent-2` (Coral), `--danger*`, `--success*`, `--warning*`, `--shadow`, `--scrim`, `--media-bg`.
3. **Scales**: `--font-display`, `--font-sans`, `--font-mono`, `--text-xs` … `--text-hero`, `--space-1` … `--space-8`, `--radius*`, `--container`, `--gutter`, `--duration-fast`, `--duration-base`, `--ease`.

Light is built on Lilac Mist (text Midnight Plum, links and primary fills Royal Violet). Dark is built on Midnight Plum and Deep Surface (text Lilac Mist, links and primary fills Lavender, focus ring Electric Pear).

### Rules (enforced by `tests/theme-tokens.test.js`)

- Pear and Coral are decorative fills only. They are never text, icon, border or outline colours, because they fail contrast on Lilac Mist.
- Royal Violet is never text on Midnight Plum (2.7:1); Dark uses Lavender.
- Controls (inputs, secondary buttons, the theme toggle, the drop zone) use `--border-strong`, which is at least 3:1 against both backgrounds. `--border` is decoration only.
- No component hard-codes a colour or uses a primitive directly.
- Every text, control and focus pair listed in the test meets WCAG 2 (4.5:1 for text, 3:1 for controls and focus) in both themes.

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
| Interface text | Inter, variable 100–900 | `inter-latin-wght-normal.woff2` | 48,256 B |
| Technical details (code, licence text) | IBM Plex Mono 400 | `ibm-plex-mono-latin-400-normal.woff2` | 14,708 B |

Inter and Space Grotesk are preloaded in the page head; Plex Mono is not (it loads when first used). WOFF2 is already compressed, so gzip adds nothing. The arrow U+2192 is not in these Latin subsets and falls back to a system font. Plex Mono 500 was left out to keep the payload lean.

## Licences

All three fonts are SIL OFL 1.1. `/licenses/` (`src/pages/licenses.js`, data in `src/licenses.js`) lists Mediabunny (MPL-2.0), the fonts and Lucide (ISC, with the MIT notice for icons derived from Feather) with version, copyright, source link and the full licence text. The original files are in `public/licenses/` (`mediabunny.txt`, `OFL-Inter.txt`, `OFL-SpaceGrotesk.txt`, `OFL-IBMPlexMono.txt`, `lucide.txt`, which is the installed package's LICENSE verbatim). The footer's "Open-source licences" link goes to the page, and the static HTML of the page links every text file, so the notices do not depend on JavaScript. The OFL texts are the upstream repositories' files.

## Favicon

`public/favicon.svg`: a Midnight Plum square with a Lavender "N" and an Electric Pear dot.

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

## Homepage (Phase 3)

`src/pages/home.js` and `src/styles/home.css`. An editorial page, not a directory.

- **Hero.** The tagline is one `h1`, set one word per line (`width: min-content`) in Space Grotesk at `--text-hero`. A short Pear bar sits under it. Beside it is an original composition: a 3 x 3 grid of square cells holding simple forms (quarter disc, disc, bars, square, half disc, dots, ring, triangle, stack), drawn in CSS with `aria-hidden`. It is a decorative fill: Pear and Coral appear only as shape fills. On narrow screens only the first two rows show.
- **Light and Dark are separate treatments, not an inversion.** Light: the hero band is the page colour and the cells are raised. Dark: the hero band is raised (`--surface`) and the cells are sunken into it (`--bg`). This is the only place the dark rules are written out in a stylesheet other than `tokens.css`; both the explicit `data-theme='dark'` and the System (`prefers-color-scheme`) selectors are written.
- **Tool discovery (`#popular`).** The registry's `popular` tools, available ones first. Available tools are links with an accent top edge; coming-soon tools are dashed, flat, not links, and carry the visible "Coming soon" badge. "View all" links to `/tools/` (built in Phase 4).
- **Categories (`#categories`).** Convert, Edit and Create, from `CATEGORIES`, each with its own CSS shape, staggered down the page on wide screens. The whole panel is the link.
- **How it works, privacy, closing.** Three steps, a privacy statement limited to what the tools do (they process files in the browser; a tool that sends data must say so), and a closing call to action pointing at the first available popular tool and at `/tools/`.
- **No catalogue counts.** Nothing on the page says how many tools or categories there are, or how many are available. `tests/e2e/home.mjs` checks the visible text and the static HTML fallback, and `tests/home.test.js` checks the source.
- **Fonts.** IBM Plex Mono is deliberately not used here, so it is not downloaded on the homepage (Phase 1 budget and test). Uppercase labels use Inter.
- **Hooks other tests rely on.** `.hero`, `#popular .tool-card` (the six popular tools), `.category-card h3 a`, `#recent-heading`, and the "Browse categories" link to `#categories`.

## Requirements carried to later phases

Recorded so they are not lost between phases.

- **No visible tool counts anywhere (agreed globally).** Phase 2 removed counts from the shell and Phase 3 from the homepage (done, with tests). The rest belongs to the phase that rebuilds that page:
  - **Phase 4 (tools directory) and any category page rebuild:** show no counts either; the same test applies.
  - The search's "N tools found" is a screen-reader announcement of the result list, not a catalogue count, and stays.
- **All Tools (`/tools/`):** the nav and footer link already exists; the page itself is Phase 4.
