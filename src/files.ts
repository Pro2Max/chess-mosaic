import { defaults, type Settings } from './types'
import { boardSVG, drawBoard, sets } from './pieces'

export type Result = { board: Uint8Array; s: Settings; ms: number }
export const symbols = '.PNBRQKpnbrqk'

export function fen(board: Uint8Array) {
  if (board.length !== 64) throw new Error('8 × 8')
  return (
    Array.from({ length: 8 }, (_, i) =>
      Array.from(board.slice(8 * i, 8 * i + 8), (n) => symbols[n])
        .join('')
        .replace(/\.+/g, (run) => String(run.length)),
    ).join('/') + ' w - - 0 1'
  )
}

export function readProject(file: string): Result {
  const { version, settings: s, board } = JSON.parse(file)
  const invalid = () => {
    throw new Error('Chess Mosaic JSON')
  }
  if (version !== 1 || !s || !Array.isArray(board)) invalid()
  for (const [key, v] of Object.entries(defaults)) if (typeof s[key] !== typeof v) invalid()
  if (
    !['classic', 'unlimited', 'masterpiece'].includes(s.mode) ||
    !sets.some((set) => s.pieceSet === set.id) ||
    !['fast', 'balanced', 'maximum'].includes(s.quality) ||
    !['none', 'bayer', 'floyd'].includes(s.dither) ||
    !['crop', 'contain'].includes(s.fit) ||
    ![s.white, s.black, s.light, s.dark].every((c) => /^#[a-f0-9]{6}$/i.test(c))
  )
    invalid()
  function range(n: number, min: number, max: number) {
    return Number.isInteger(n) && n >= min && n <= max
  }
  if (
    !range(s.cols, 4, 256) ||
    !range(s.rows, 4, 256) ||
    (s.mode !== 'masterpiece' && (s.cols !== 8 || s.rows !== 8)) ||
    !range(s.scale, 40, 100) ||
    !range(s.iterations, 0, 50) ||
    !range(s.brightness, -100, 100) ||
    !range(s.contrast, -100, 100) ||
    !(s.gamma >= 0.2 && s.gamma <= 3) ||
    !range(s.threshold, -1, 255) ||
    !range(s.fps, 1, 60) ||
    !range(s.stability, 0, 100) ||
    !Array.isArray(s.weights) ||
    s.weights.length !== 6 ||
    !s.weights.every((x: number) => range(x, 0, 100)) ||
    !Array.isArray(s.enabled) ||
    s.enabled.length !== 6 ||
    !s.enabled.every((x: boolean) => typeof x === 'boolean') ||
    board.length !== s.cols * s.rows ||
    !board.every((n: number) => range(n, 0, 12))
  )
    invalid()
  if (s.mode === 'classic') {
    if (
      [32, 8, 2, 2, 2, 1, 1, 8, 2, 2, 2, 1, 1].some(
        (n, i) => board.filter((k: number) => k === i).length !== n,
      )
    )
      invalid()
  } else if (board.some((n: number) => n && !s.enabled[(n - 1) % 6])) invalid()
  return { s, board: new Uint8Array(board), ms: 0 }
}

export function download(blob: Blob, extension: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'chess-mosaic.' + extension
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}

export async function png({ board, s }: Result, target: number) {
  const canvas = document.createElement('canvas')
  const size = Math.max(1, Math.floor(target / Math.max(s.cols, s.rows)))
  await drawBoard(canvas, board, s, size)
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => {
      canvas.width = canvas.height = 1
      if (blob) resolve(blob)
      else reject(Error('PNG'))
    }),
  )
}

export async function save(r: Result, format: string, size: number) {
  switch (format) {
    case 'png':
      return download(await png(r, size), 'png')
    case 'svg':
      return download(new Blob([await boardSVG(r.board, r.s)], { type: 'image/svg+xml' }), 'svg')
    case 'fen':
      return download(new Blob([fen(r.board)], { type: 'text/plain' }), 'fen')
    case 'json':
      return download(
        new Blob([JSON.stringify({ version: 1, settings: r.s, board: Array.from(r.board) })], {
          type: 'application/json',
        }),
        'json',
      )
    case 'copy':
      return navigator.clipboard.write([new ClipboardItem({ 'image/png': png(r, 2048) })])
  }
}
