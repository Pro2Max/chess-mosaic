import { chromium } from 'playwright'
import { createServer } from 'vite'
import assert from 'node:assert/strict'

const server = await createServer({ server: { host: '127.0.0.1', port: 5269, open: false } })
await server.listen()
const browser = await chromium
  .launch({ executablePath: process.env.CHROME_PATH })
  .catch(() => chromium.launch({ channel: 'chrome' }))
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.route('**/test-pieces.html', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<html lang="en"><body></body></html>' }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'test-pieces.html')
  const results = await page.evaluate(async () => {
    const { getTiles, drawBoard, boardSVG, sets } = await import('./src/pieces.ts')
    const { defaults } = await import('./src/types.ts')
    const results = []
    for (const { id } of sets) {
      const s = {
        ...defaults,
        cols: 7,
        rows: 4,
        white: '#f8e6d5',
        black: '#281838',
        light: '#a2bfab',
        dark: '#557971',
        pieceSet: id,
        scale: 92,
      }
      const tiles = await getTiles(s, 100)
      if (tiles !== (await getTiles(s, 100))) throw Error('Unused cache')
      if (tiles.length !== 26 || new Set(tiles.map((c) => c.toDataURL())).size !== 26)
        throw Error('Duplicate or missing tile')
      for (let i = 0; i < tiles.length; i++) {
        const c = tiles[i].getContext('2d').getImageData(0, 0, 100, 100).data
        if (c[0] !== (i < 13 ? 162 : 85) || c[3] !== 255) throw Error('Wrong corner colour')
      }
      const board = Uint8Array.from({ length: 28 }, (_, i) => i % 13)
      const raster = document.createElement('canvas')
      await drawBoard(raster, board, s, 100)
      document.body.appendChild(raster)
      const svg = await boardSVG(board, s)
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
      if (doc.querySelector('parsererror,image,script') || doc.querySelectorAll('use').length !== 25)
        throw Error('Invalid SVG')
      const image = new Image()
      image.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
      await image.decode()
      const vector = document.createElement('canvas')
      vector.width = raster.width
      vector.height = raster.height
      vector.getContext('2d').drawImage(image, 0, 0)
      URL.revokeObjectURL(image.src)
      const [a, b] = [raster, vector].map(
        (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data,
      )
      const mae = a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length
      if (mae > 1) throw Error('SVG and canvas diverge: ' + mae)
      const high = document.createElement('canvas')
      await drawBoard(high, board.slice(0, 16), { ...s, cols: 4, rows: 4 }, 512)
      if (high.width !== 2048 || high.height !== 2048) throw Error('High resolution size')
      const corner = high.getContext('2d').getImageData(0, 0, 1, 1).data
      if (corner[0] !== 162 || corner[3] !== 255) throw Error('High resolution palette')
      if (!(await new Promise((resolve) => high.toBlob(resolve, 'image/png')))?.size)
        throw Error('Invalid high resolution PNG')
      const t = performance.now()
      const max = new Uint8Array(256 * 256)
      for (let i = 0; i < max.length; i++) max[i] = i % 13
      const big = document.createElement('canvas')
      await drawBoard(big, max, { ...s, cols: 256, rows: 256 }, 8)
      const maxBoardMs = performance.now() - t
      const smallTiles = await getTiles(s, 8)
      const actual = big.getContext('2d').getImageData(0, 0, 2048, 2048).data
      for (const row of [0, 63, 64, 127, 193, 255]) {
        for (const col of [0, 1, 18, 31, 127, 255]) {
          const tile = smallTiles[max[row * 256 + col] + ((row + col) & 1) * 13]
          const expected = tile.getContext('2d').getImageData(0, 0, 8, 8).data
          for (let n = 0; n < expected.length; n++) {
            const offset = ((row * 8 + Math.floor(n / 32)) * 2048 + col * 8) * 4 + (n % 32)
            if (actual[offset] !== expected[n]) throw Error('Dense board pixel mismatch')
          }
        }
      }
      results.push({ id, mae, maxBoardMs, svgBytes: svg.length })
    }
    return results
  })
  console.table(results)
  assert.deepEqual(errors, [])
  if (process.env.PIECE_PREVIEW) await page.screenshot({ path: process.env.PIECE_PREVIEW, fullPage: true })
} finally {
  await browser.close()
  await server.close()
}
