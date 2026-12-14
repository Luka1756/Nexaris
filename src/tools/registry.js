// Single source of truth for categories and tools.
//
// This file is plain data plus small helpers (no browser or Node APIs), so it is
// imported by the browser app AND by the build-time page generator. The homepage,
// category pages, search, favourites, sitemap and per-tool landing pages are all
// derived from it.
//
// Tool status:
//   'available'    - the tool works and has a landing page at /tools/<id>/
//   'coming-soon'  - listed, but not built yet; shown as such and never linked
//
// Flip a tool to 'available' only in the same change that adds its implementation.
// An available tool must also provide:
//   help:    { steps: ['Add your files.', ...], faq?: [{ q, a }], notes?: ['...'] }
//            shown under the tool and in the static HTML. At least one step is required.
//   privacy: optional replacement for the default "processed in your browser" note. Set it if a
//            tool ever sends data anywhere, and say exactly what is sent and why.
//   formats: optional list of the file formats the tool works with, shown as small labels on the homepage
//            (for example ['PNG', 'WebP']). Only claim formats the tool really handles.
// The tool itself lives in src/tools/<category>/<id>.js (see docs/tool-foundation.md).

export const CATEGORIES = [
  {
    id: 'convert',
    name: 'Convert',
    path: '/convert/',
    icon: 'RefreshCw',
    description: 'Change files from one format to another.',
    pageDescription:
      'Convert images, PDFs, SVGs and audio between formats, directly in your browser.',
  },
  {
    id: 'edit',
    name: 'Edit',
    path: '/edit/',
    icon: 'Pencil',
    description: 'Compress, resize, crop and rearrange images and PDFs.',
    pageDescription:
      'Compress, resize, crop and adjust images, and merge, split or shrink PDF files.',
  },
  {
    id: 'create',
    name: 'Create',
    path: '/create/',
    icon: 'Sparkles',
    description: 'Make QR codes, gradients and colour palettes.',
    pageDescription:
      'Generate QR codes, CSS gradients and colour palettes you can copy and use straight away.',
  },
]

export const TOOLS = [
  // ── Convert ──────────────────────────────────────────────
  {
    id: 'image-converter',
    name: 'Image Converter',
    category: 'convert',
    icon: 'ImageUp',
    description: 'Convert images between PNG, JPG, WebP, AVIF and GIF.',
    keywords: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'format', 'photo', 'picture'],
    popular: true,
    status: 'available',
    formats: ['PNG', 'JPG', 'WebP', 'AVIF', 'GIF'],
    help: {
      steps: [
        'Add one or more images by dragging them in or choosing them from your device.',
        'Pick the format to convert to. For JPG, WebP and AVIF you can also set the quality.',
        'Press Convert, check the results, then download each file or all of them as a ZIP.',
      ],
      notes: [
        'Only formats your browser can really create are offered, so the list can differ between browsers.',
        'Animated GIF, WebP and PNG files are converted to a still image of their first frame.',
      ],
      faq: [
        {
          q: 'Are my images uploaded?',
          a: 'No. Images are read and converted by your browser on this device, and nothing is sent to a server.',
        },
        {
          q: 'Why is a format missing from the “Convert to” list?',
          a: 'Browsers differ in which formats they can create. AVIF, for example, is not available in every browser. Only formats that your browser can really produce are offered.',
        },
        {
          q: 'What happens to transparency?',
          a: 'PNG, WebP and AVIF keep it. GIF keeps it as fully transparent or fully solid pixels. JPG cannot store transparency, so transparent areas are filled with the colour you choose.',
        },
        {
          q: 'Why did my file get bigger?',
          a: 'Converting to a lossless format such as PNG, or from a well-compressed format to a less efficient one, can increase the size. The result shows the exact change for every file. For smaller files, try WebP or AVIF, or lower the quality.',
        },
        {
          q: 'Can I convert an animated GIF?',
          a: 'Only its first frame is converted, so the result is a still image. Nexaris tells you when a file is animated.',
        },
      ],
    },
  },
  {
    id: 'image-to-pdf',
    name: 'Image to PDF',
    category: 'convert',
    icon: 'FilePlus2',
    description: 'Combine one or more images into a single PDF.',
    keywords: ['pdf', 'jpg', 'png', 'photos', 'combine', 'document'],
    popular: true,
    status: 'coming-soon',
  },
  {
    id: 'pdf-to-image',
    name: 'PDF to Image',
    category: 'convert',
    icon: 'FileImage',
    description: 'Export PDF pages as PNG or JPG images.',
    keywords: ['pdf', 'png', 'jpg', 'pages', 'export', 'extract'],
    status: 'coming-soon',
  },
  {
    id: 'svg-converter',
    name: 'SVG Converter',
    category: 'convert',
    icon: 'Shapes',
    description: 'Turn SVG graphics into PNG, JPG or WebP images.',
    keywords: ['svg', 'vector', 'raster', 'png', 'jpg', 'webp'],
    status: 'coming-soon',
  },
  {
    id: 'audio-converter',
    name: 'Audio Converter',
    category: 'convert',
    icon: 'Music',
    description: 'Convert audio files between common formats.',
    keywords: ['mp3', 'wav', 'ogg', 'sound', 'music', 'format'],
    status: 'coming-soon',
  },

  // ── Edit ─────────────────────────────────────────────────
  {
    id: 'image-compressor',
    name: 'Image Compressor',
    category: 'edit',
    icon: 'Minimize2',
    description: 'Reduce image file size with adjustable quality.',
    keywords: ['compress', 'optimise', 'optimize', 'smaller', 'size', 'jpg', 'webp'],
    popular: true,
    status: 'available',
    formats: ['JPG', 'PNG', 'WebP'],
    help: {
      steps: [
        'Add one or more images by dragging them in or choosing them from your device.',
        'Choose a preset or a quality, or switch to a target file size. Pick the format to save as.',
        'Press Compress, check how much each file saved, then download each file or all of them as a ZIP.',
      ],
      notes: [
        'A file is only replaced if the result is really smaller. Otherwise the original is kept and the result says so.',
        'Quality applies to JPG and WebP, and each format has its own scale. PNG is lossless and has no quality setting.',
        'Compressing re-saves the picture, so colour profiles and embedded details such as EXIF or location are not kept.',
        'Animated GIF, WebP and PNG files are compressed as a still image of their first frame.',
      ],
      faq: [
        {
          q: 'Are my images uploaded?',
          a: 'No. Images are read and compressed by your browser on this device, and nothing is sent to a server.',
        },
        {
          q: 'Why does a PNG save so little?',
          a: 'PNG stores every pixel exactly, so there is no quality to lower. Nexaris re-saves PNG files with a smaller pixel format (a palette or no transparency channel when that is exact), better filters and compression, which helps screenshots and graphics most. Photos saved as PNG barely shrink. Saving them as JPG or WebP makes them much smaller, at some loss of detail.',
        },
        {
          q: 'What does “Reduce PNG colours” do?',
          a: 'It rewrites a PNG that has many colours with a palette of 256 or fewer. That makes the file much smaller but is lossy, so gradients and photos can show banding. It is off unless you turn it on (the Strong preset turns it on).',
        },
        {
          q: 'Will the file be exactly the target size?',
          a: 'No. Nexaris searches for the highest quality that fits under your target and gets close, but it cannot promise an exact size. If even the lowest quality is over the target, the smallest result is shown and the result says the target was not reached.',
        },
        {
          q: 'Why was my original kept?',
          a: 'When the compressed version would be the same size or larger (common for files that are already well compressed), the original is returned unchanged rather than a worse file.',
        },
      ],
    },
  },
  {
    id: 'video-compressor',
    name: 'Video Compressor',
    category: 'edit',
    icon: 'Film',
    description: 'Make MP4 and WebM videos smaller, in your browser.',
    keywords: ['video', 'compress', 'smaller', 'size', 'mp4', 'webm', 'shrink', 'resize'],
    popular: false,
    status: 'available',
    formats: ['MP4', 'WebM'],
    help: {
      steps: [
        'Add an MP4 or WebM video by dragging it in or choosing it from your device.',
        'Pick a preset (or set a bitrate), a smaller size if you want one, and whether to keep the audio.',
        'Press Compress. Watch the progress, cancel any time, then compare the two videos and download the result.',
      ],
      notes: [
        'Presets set a bitrate target, not a quality level or a file size. How much a video shrinks depends on the video, so every result is measured against the original.',
        'If the compressed version is not smaller, your original is kept and the result says so.',
        'Audio that players handle well (AAC or MP3 in MP4, Opus or Vorbis in WebM) is copied unchanged. Other audio is re-encoded when your browser can, and otherwise you choose: another format, keep it anyway, or remove it. Nothing is dropped silently.',
        'Which formats are offered depends on your browser. Videos in H.265 (HEVC) cannot be read by most browsers and are refused with a message.',
        'The finished file is held in memory until you download it, so very large videos can be slow or fail on devices with little memory. Files over 1 GB are refused.',
      ],
      faq: [
        {
          q: 'Is my video uploaded?',
          a: 'No. The video is read and re-encoded by your browser on this device, and nothing is sent to a server.',
        },
        {
          q: 'Why does it need a modern browser?',
          a: 'It uses the WebCodecs video encoder and decoder built into your browser. If they are missing, the tool says so instead of pretending to work. Re-encoding audio needs more of WebCodecs; when that is missing, only that step is unavailable and you can keep or remove the audio.',
        },
        {
          q: 'Will the result match the quality of the original?',
          a: 'No. Compressing removes detail. Light keeps the most and Strong the least; fast motion and fine detail show it first. Preview the result before you use it.',
        },
      ],
    },
  },
  {
    id: 'image-resizer',
    name: 'Image Resizer',
    category: 'edit',
    icon: 'Scaling',
    description: 'Resize images to exact dimensions or keep the aspect ratio.',
    keywords: ['resize', 'scale', 'dimensions', 'width', 'height', 'pixels'],
    popular: true,
    status: 'available',
    formats: ['PNG', 'JPG', 'WebP', 'AVIF', 'GIF'],
    help: {
      steps: [
        'Add one or more images by dragging them in or choosing them from your device.',
        'Choose how to resize: by percentage, to an exact width and height, or to fit within a maximum size. Pick the format to save as.',
        'Press Resize, compare each original with its result, then download each file or all of them as a ZIP.',
      ],
      notes: [
        'The same settings apply to every image. Each image keeps its own shape unless you unlock the aspect ratio.',
        'Images are never made bigger unless you turn on “Allow enlarging”. Enlarging cannot add detail that was not in the original.',
        'Animated GIF, WebP and PNG files are resized as a still image of their first frame.',
        'The largest side Nexaris will produce is 16,384 px. Larger results are refused for that image.',
      ],
      faq: [
        {
          q: 'Are my images uploaded?',
          a: 'No. Images are read and resized by your browser on this device, and nothing is sent to a server.',
        },
        {
          q: 'What is the difference between “Exact size” and “Fit within”?',
          a: 'Exact size gives every image the width and height you enter (with the aspect ratio locked, one side is the one you typed and the other follows each image’s shape). Fit within treats your numbers as limits: each image becomes as large as possible without going over either one, and its shape is kept.',
        },
        {
          q: 'Why was an image reported instead of resized?',
          a: 'Usually because the size you asked for is bigger than the image and enlarging is off, or because the result would be larger than 16,384 px on a side. Other images in the batch are still resized.',
        },
        {
          q: 'Which format is the result saved in?',
          a: '“Same as the original” keeps PNG, JPG and WebP files as they are. GIF and AVIF files are saved as PNG. You can also choose PNG, JPG or WebP; only formats your browser can really create are offered, and each result is checked to be the format it says.',
        },
        {
          q: 'What happens with very large images?',
          a: 'Large images are shrunk in several smaller steps, which keeps memory use low and gives a cleaner result. If your browser cannot make an image that big, that image is reported and the rest carry on.',
        },
      ],
    },
  },
  {
    id: 'image-cropper',
    name: 'Image Cropper',
    category: 'edit',
    icon: 'Crop',
    description: 'Crop images freely or to common aspect ratios.',
    keywords: ['crop', 'trim', 'aspect ratio', 'square', 'cut'],
    status: 'coming-soon',
  },
  {
    id: 'image-editor',
    name: 'Image Editor',
    category: 'edit',
    icon: 'SlidersHorizontal',
    description: 'Adjust brightness and contrast, rotate and flip images.',
    keywords: ['brightness', 'contrast', 'rotate', 'flip', 'filter', 'adjust'],
    status: 'coming-soon',
  },
  {
    id: 'pdf-merger',
    name: 'PDF Merger',
    category: 'edit',
    icon: 'Merge',
    description: 'Combine several PDF files into one.',
    keywords: ['pdf', 'merge', 'join', 'combine', 'document'],
    popular: true,
    status: 'coming-soon',
  },
  {
    id: 'pdf-splitter',
    name: 'PDF Splitter',
    category: 'edit',
    icon: 'Split',
    description: 'Extract selected pages or page ranges from a PDF.',
    keywords: ['pdf', 'split', 'extract', 'pages', 'range', 'separate'],
    status: 'coming-soon',
  },
  {
    id: 'pdf-compressor',
    name: 'PDF Compressor',
    category: 'edit',
    icon: 'FileArchive',
    description: 'Reduce the file size of a PDF where possible.',
    keywords: ['pdf', 'compress', 'smaller', 'size', 'optimise', 'optimize'],
    status: 'coming-soon',
  },

  // ── Create ───────────────────────────────────────────────
  {
    id: 'qr-code-generator',
    name: 'QR Code Generator',
    category: 'create',
    icon: 'QrCode',
    description: 'Generate QR codes from text or links, with custom colours.',
    keywords: ['qr', 'barcode', 'link', 'url', 'text', 'code'],
    popular: true,
    status: 'coming-soon',
  },
  {
    id: 'gradient-generator',
    name: 'Gradient Generator',
    category: 'create',
    icon: 'Blend',
    description: 'Design CSS gradients with a live preview and copy the code.',
    keywords: ['css', 'gradient', 'linear', 'radial', 'background', 'colour', 'color'],
    status: 'coming-soon',
  },
  {
    id: 'colour-palette-generator',
    name: 'Colour Palette Generator',
    category: 'create',
    icon: 'Palette',
    description: 'Generate colour palettes and copy their HEX values.',
    keywords: ['color', 'colour', 'palette', 'hex', 'scheme', 'swatch'],
    status: 'coming-soon',
  },
]

export const isAvailable = (tool) => tool.status === 'available'

export const toolPath = (tool) => `/tools/${tool.id}/`

export const getCategory = (id) => CATEGORIES.find((category) => category.id === id)

export const getTool = (id) => TOOLS.find((tool) => tool.id === id)

export const getToolsByCategory = (categoryId) =>
  TOOLS.filter((tool) => tool.category === categoryId)

export const getPopularTools = () => TOOLS.filter((tool) => tool.popular)
