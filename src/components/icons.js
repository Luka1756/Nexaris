// Only the icons Nexaris uses are imported, so the bundle stays small.
// Tool and category icons are referenced by name from the registry.

import {
  createElement,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Download,
  File,
  FileText,
  Film,
  Plus,
  ShieldCheck,
  TriangleAlert,
  Trash2,
  Upload,
  ArrowRight,
  Blend,
  Crop,
  FileArchive,
  FileImage,
  FilePlus2,
  ImageUp,
  Info,
  Menu,
  Monitor,
  Moon,
  Merge,
  Minimize2,
  Music,
  Palette,
  Pencil,
  QrCode,
  RefreshCw,
  Scaling,
  Search,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  Split,
  Star,
  Sun,
  X,
} from 'lucide'

const ICONS = {
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  Download,
  File,
  FileText,
  Film,
  Plus,
  ShieldCheck,
  TriangleAlert,
  Trash2,
  Upload,
  ArrowRight,
  Blend,
  Crop,
  FileArchive,
  FileImage,
  FilePlus2,
  ImageUp,
  Info,
  Menu,
  Merge,
  Minimize2,
  Monitor,
  Moon,
  Music,
  Palette,
  Pencil,
  QrCode,
  RefreshCw,
  Scaling,
  Search,
  Shapes,
  SlidersHorizontal,
  Sparkles,
  Split,
  Star,
  Sun,
  X,
}

export const ICON_NAMES = Object.keys(ICONS)

/** Returns a decorative SVG element (hidden from assistive technology). */
export function icon(name, size = 20) {
  const node = ICONS[name]
  if (!node) throw new Error(`Unknown icon: ${name}`)
  const svg = createElement(node)
  svg.setAttribute('width', size)
  svg.setAttribute('height', size)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  return svg
}
