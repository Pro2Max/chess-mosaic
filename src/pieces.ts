import type { Settings } from './types'
import bsd from './assets/pieces/cburnett/LICENSE.txt?raw'
import apache from './assets/pieces/chessnut/LICENSE.txt?raw'

export const sets = [
  { id: 'cburnett', name: 'Cburnett' },
  { id: 'chessnut', name: 'Chessnut' },
  { id: 'mosaic', name: 'Mosaic' },
]

const artwork = import.meta.glob<string>('./assets/pieces/*/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const ns = 'http://www.w3.org/2000/svg'
const names = ['wP', 'wN', 'wB', 'wR', 'wQ', 'wK', 'bP', 'bN', 'bB', 'bR', 'bQ', 'bK']

// Only the bundled two-colour paths enter the document. Colours are validated
// again here because the exported SVG can be opened as a standalone document.
function glyphs(s: Settings) {
  if (
    ![s.white, s.black, s.light, s.dark].every((c) => /^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(c)) ||
    !Number.isFinite(s.scale) ||
    !sets.some((set) => set.id === s.pieceSet)
  ) {
    throw new Error('Invalid piece palette or set')
  }
  const units = s.pieceSet === 'cburnett' ? 45 : s.pieceSet === 'chessnut' ? 800 : 100
  const offset = (100 - s.scale) / 2
  return names.map((name) => {
    const file = artwork[`./assets/pieces/${s.pieceSet}/${name}.svg`]
    const paths = file
      .slice(file.indexOf('>', file.indexOf('<svg')) + 1, file.lastIndexOf('</svg>'))
      .replace(/\sid="[^"]*"/g, '')
      .replace(/#(000000|ffffff|f2f2f2|000|fff)\b/gi, (_, code: string) =>
        code[0] === '0' ? s.black : s.white,
      )
    return `<g fill="${s.black}" transform="translate(${offset} ${offset}) scale(${s.scale / units})">${paths}</g>`
  })
}

// Decode all twelve vectors together. A supersampled atlas preserves the
// outlines and small internal strokes even on the smallest matching grids.
async function rasterize(s: Settings, size: number) {
  const side = Math.max(64, size)
  const groups = glyphs(s).map(
    (g, i) => `<g transform="translate(${(i % 4) * 100} ${Math.floor(i / 4) * 100})">${g}</g>`,
  )
  const sprite = `<svg xmlns="${ns}" width="${side * 4}" height="${side * 3}" viewBox="0 0 400 300">${groups.join('')}</svg>`
  const image = new Image()
  const url = URL.createObjectURL(new Blob([sprite], { type: 'image/svg+xml' }))
  try {
    image.src = url
    await image.decode()
    const atlas = document.createElement('canvas')
    atlas.width = 4 * side
    atlas.height = 3 * side
    atlas.getContext('2d', { willReadFrequently: true })!.drawImage(image, 0, 0)
    return Array.from({ length: 26 }, (_, index) => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.fillStyle = index < 13 ? s.light : s.dark
      ctx.fillRect(0, 0, size, size)
      const piece = (index % 13) - 1
      if (piece >= 0) {
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(atlas, (piece % 4) * side, Math.floor(piece / 4) * side, side, side, 0, 0, size, size)
      }
      return canvas
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

const cache = new Map<string, Promise<HTMLCanvasElement[]>>()

export function getTiles(s: Settings, size: number): Promise<HTMLCanvasElement[]> {
  const key = [s.pieceSet, s.white, s.black, s.light, s.dark, s.scale, size].join(':')
  const cached = cache.get(key)
  if (cached) {
    cache.delete(key)
    cache.set(key, cached)
    return cached
  }
  const result = rasterize(s, size)
  // Keep the matching grids and the current video/preview set together.
  // Only retain one large atlas, and never cache high-resolution exports.
  if (size <= 384) {
    if (size > 160) {
      for (const other of cache.keys()) {
        if (Number(other.slice(other.lastIndexOf(':') + 1)) > 160) cache.delete(other)
      }
    }
    if (cache.size >= 6) cache.delete(cache.keys().next().value!)
    cache.set(key, result)
    result.catch(() => cache.delete(key))
  }
  return result
}

const scanlines = new WeakMap<HTMLCanvasElement[], Uint32Array[][]>()
const strips = new WeakMap<HTMLCanvasElement, ImageData>()

// Thousands of drawImage calls can stall the UI on large boards. Copy one
// opaque RGBA pixel at a time as a 32-bit word and upload groups of rows.
function paintDense(
  ctx: CanvasRenderingContext2D,
  board: Uint8Array,
  s: Settings,
  size: number,
  tiles: HTMLCanvasElement[],
) {
  let lines = scanlines.get(tiles)
  if (!lines) {
    lines = tiles.map((tile) => {
      const data = tile.getContext('2d')!.getImageData(0, 0, size, size)
      const pixels = new Uint32Array(data.data.buffer)
      return Array.from({ length: size }, (_, i) => pixels.subarray(i * size, (i + 1) * size))
    })
    scanlines.set(tiles, lines)
  }
  const width = ctx.canvas.width
  const rows = Math.min(s.rows, Math.max(1, Math.floor(1048576 / (width * size))))
  let strip = strips.get(ctx.canvas)
  if (!strip || strip.width !== width || strip.height !== rows * size) {
    strip = ctx.createImageData(width, rows * size)
    strips.set(ctx.canvas, strip)
  }
  const pixels = new Uint32Array(strip.data.buffer)
  for (let start = 0; start < s.rows; start += rows) {
    const end = Math.min(start + rows, s.rows)
    for (let y = start; y < end; y++) {
      for (let x = 0; x < s.cols; x++) {
        const tile = lines[board[y * s.cols + x] + ((x + y) & 1) * 13]
        let offset = ((y - start) * width + x) * size
        for (let i = 0; i < size; i++, offset += width) pixels.set(tile[i], offset)
      }
    }
    ctx.putImageData(strip, 0, start * size, 0, 0, width, (end - start) * size)
  }
}

export async function drawBoard(canvas: HTMLCanvasElement, board: Uint8Array, s: Settings, size: number) {
  // On a 4×4 high-resolution export, 26 full-resolution tiles alone can
  // exceed the output image's memory footprint. Rasterize the board once.
  if (size > 384) {
    const svg = await boardSVG(board, s)
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      canvas.width = s.cols * size
      canvas.height = s.rows * size
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
      return
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  const tiles = await getTiles(s, size)
  if (canvas.width !== s.cols * size) canvas.width = s.cols * size
  if (canvas.height !== s.rows * size) canvas.height = s.rows * size
  const ctx = canvas.getContext('2d')!
  if (board.length >= 4096) return paintDense(ctx, board, s, size, tiles)
  let i = 0
  for (let y = 0; y < s.rows; y++) {
    for (let x = 0; x < s.cols; x++) {
      ctx.drawImage(tiles[board[i++] + ((x + y) & 1) * 13], x * size, y * size)
    }
  }
}

export async function boardSVG(board: Uint8Array, s: Settings): Promise<string> {
  const width = s.cols * 100,
    height = s.rows * 100
  const defs = glyphs(s).map((g, i) => `<g id="p${i + 1}">${g}</g>`)
  const license =
    s.pieceSet === 'cburnett'
      ? bsd
      : s.pieceSet === 'chessnut'
        ? 'Chessnut — Copyright 2015 Alexis Luengas. Recolored and scaled by Chess Mosaic.\n' + apache
        : 'Mosaic artwork © Chess Mosaic contributors. MIT. https://github.com/Pro2Max/chess-mosaic/blob/main/LICENSE'
  const uses: string[] = []
  for (let i = 0; i < board.length; i++) {
    if (board[i])
      uses.push(
        `<use xlink:href="#p${board[i]}" x="${(i % s.cols) * 100}" y="${Math.floor(i / s.cols) * 100}"/>`,
      )
  }
  return `<svg xmlns="${ns}" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<title>Chess Mosaic</title>
<metadata><![CDATA[${license}]]></metadata>
<defs>
<pattern id="board" width="200" height="200" patternUnits="userSpaceOnUse">
<rect width="200" height="200" fill="${s.light}"/>
<path d="M100 0h100v100H100zM0 100h100v100H0z" fill="${s.dark}"/>
</pattern>
${defs.join('')}
</defs>
<rect width="100%" height="100%" fill="url(#board)"/>
${uses.join('')}
</svg>`
}
