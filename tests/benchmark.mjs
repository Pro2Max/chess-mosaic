// Run with node tests/benchmark.mjs [path/to/local/photo.jpg] [--screenshot]. Requires Playwright Chromium
// (npx playwright install chromium) or a local Google Chrome installation.
import { readFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const screenshot = process.argv.includes('--screenshot')
const photoPath = process.argv.slice(2).find((arg) => arg !== '--screenshot')
const photo = (await readFile(photoPath || 'tests/fixtures/astronaut.png')).toString('base64')
const tiger = (await readFile('public/examples/tiger.webp')).toString('base64')
const server = await createServer({
  configFile: false,
  server: { host: '127.0.0.1', port: 5140 },
  optimizeDeps: { noDiscovery: true },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
  const page = await browser.newPage()
  await page.route('**/bench.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Benchmark</title>' }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'bench.html')
  const result = await page.evaluate(
    async ({ photo, tiger, screenshot }) => {
      const { solve } = await import('/src/engine.ts')
      const { defaults } = await import('/src/types.ts')
      const { getTiles, drawBoard } = await import('/src/pieces.ts')
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      let n = 10
      const tiles = (await getTiles(defaults, n)).map((t) => t.getContext('2d').getImageData(0, 0, n, n).data)
      async function decode(data) {
        const img = new Image()
        img.src = 'data:application/octet-stream;base64,' + data
        await img.decode()
        return img
      }
      const imagesByName = { photo: await decode(photo), tiger: await decode(tiger) }
      function source(name, s) {
        const w = (canvas.width = s.cols * n),
          h = (canvas.height = s.rows * n)
        ctx.save()
        ctx.scale(w / 400, h / 400)
        if (name in imagesByName) {
          const img = imagesByName[name]
          const side = Math.min(img.width, img.height)
          ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 400, 400)
        } else if (name === 'silhouette') {
          ctx.fillStyle = '#ddd'
          ctx.fillRect(0, 0, 400, 400)
          ctx.fillStyle = '#222'
          ctx.fill(
            new Path2D(
              'M48 269 L36 65 L134 127 Q200 105 266 127 L364 65 L352 269 Q210 422 48 269 M91 198 Q115 244 174 222 Q144 179 91 198 M309 198 Q285 244 226 222 Q256 179 309 198 M188 262 L212 262 L200 274 Z',
            ),
            'evenodd',
          )
        } else {
          const g = ctx.createLinearGradient(0, 0, 400, 300)
          g.addColorStop(0, '#222')
          g.addColorStop(1, '#ddd')
          ctx.fillStyle = g
          ctx.fillRect(0, 0, 400, 400)
          ctx.fillStyle = '#bbb'
          ctx.fillRect(35, 35, 130, 130)
          ctx.fillStyle = '#555'
          ctx.beginPath()
          ctx.arc(275, 275, 97, 0, Math.PI * 2)
          ctx.fill()
          ctx.strokeStyle = '#eee'
          ctx.lineWidth = 12
          ctx.stroke(new Path2D('M65 311 L253 43 L341 214 Z'))
        }
        ctx.restore()
        return ctx.getImageData(0, 0, w, h).data
      }
      // Independent evaluation: compare the *rendered* board, not solver costs.
      // Gaussian blur (sigma = one square) approximates a distant view.
      function measure() {
        const w = canvas.width,
          h = canvas.height
        const pixels = ctx.getImageData(0, 0, w, h)
        const p = pixels.data
        const raw = Float32Array.from(
          { length: w * h },
          (_, i) => 0.2126 * p[4 * i] + 0.7152 * p[4 * i + 1] + 0.0722 * p[4 * i + 2],
        )
        // Replicate the edges to keep the blur independent of the browser's
        // alpha compositing, clipping and filter implementation.
        const r = 3 * n
        const weights = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * n * n)))
        const total = weights.reduce((a, b) => a + b)
        const temp = new Float32Array(raw.length),
          distant = new Float32Array(raw.length)
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            let v = 0
            for (let k = -r; k <= r; k++)
              v += weights[k + r] * raw[y * w + Math.max(0, Math.min(w - 1, x + k))]
            temp[y * w + x] = v / total
          }
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            let v = 0
            for (let k = -r; k <= r; k++)
              v += weights[k + r] * temp[Math.max(0, Math.min(h - 1, y + k)) * w + x]
            const i = y * w + x
            distant[i] = v / total
            if (screenshot) p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = distant[i]
          }
        if (screenshot) ctx.putImageData(pixels, 0, 0)
        return { raw, distant }
      }
      function rmse(a, b) {
        let sum = 0
        for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2
        return Math.sqrt(sum / a.length)
      }
      function matchMeans(rgba, s) {
        function luma(p, i) {
          return (54 * p[i] + 183 * p[i + 1] + 19 * p[i + 2] + 128) >> 8
        }
        const sums = tiles.map((t) => {
          let sum = 0
          for (let i = 0; i < t.length; i += 4) sum += luma(t, i)
          return sum
        })
        return Uint8Array.from({ length: s.cols * s.rows }, (_, i) => {
          const x = i % s.cols,
            y = Math.floor(i / s.cols),
            base = 13 * ((x + y) % 2)
          let sum = 0,
            best = Infinity,
            id = 0
          for (let r = 0; r < n; r++)
            for (let c = 0; c < n; c++) sum += luma(rgba, 4 * ((y * n + r) * s.cols * n + x * n + c))
          for (let k = 0; k < 13; k++) {
            const d = Math.abs(sums[base + k] - sum)
            if (d < best) {
              id = k
              best = d
            }
          }
          return id
        })
      }
      const scores = [],
        timings = []
      if (screenshot) {
        document.body.innerHTML = `<style>
        body { background:#151718; color:#fafafa; margin:0; padding:32px; font:18px Arial,sans-serif }
        header { display:flex; justify-content:space-between; align-items:baseline; margin-bottom:28px }
        strong { font-size:30px; letter-spacing:-1px }
        main { display:grid; grid-template-columns:repeat(5,300px); gap:16px }
        img { width:100%; border-radius:6px }
        b { display:block; margin-bottom:8px }
        small { display:block; font:16px Arial,sans-serif; color:#b8c1c3; margin:8px 0 10px }
        b:nth-child(3), b:nth-child(5), em { color:#55e5af; font-style:normal }
      </style>
      <header><strong>Chess Mosaic</strong><span>40 × 40 &nbsp; / &nbsp; Balanced &nbsp; / &nbsp; RMSE, lower is better</span></header>
      <main><b>Source</b><b>Mean only</b><b>Combined</b><b>Mean only · blurred</b><b>Combined · blurred</b></main>`
      }
      for (const name of ['geometry', 'silhouette', 'tiger', 'photo']) {
        const s = { ...defaults, cols: 40, rows: 40 }
        n = 10
        const rgba = source(name, s)
        const baseline = matchMeans(rgba, s)
        const enhanced = solve(rgba, tiles, s)
        // Re-render above the matching resolution to measure the actual artwork.
        n = 24
        source(name, s)
        const images = screenshot ? [canvas.toDataURL()] : []
        const ref = measure()
        for (const [method, board] of [
          ['mean', baseline],
          ['combined', enhanced],
        ]) {
          await drawBoard(canvas, board, s, n)
          if (screenshot) images.push(canvas.toDataURL())
          const actual = measure()
          if (screenshot) images.push(canvas.toDataURL())
          scores.push({
            name,
            method,
            pixelRMSE: +rmse(ref.raw, actual.raw).toFixed(3),
            distantRMSE: +rmse(ref.distant, actual.distant).toFixed(3),
          })
        }
        if (screenshot) {
          const [a, b] = scores.slice(-2)
          const labels = [
            name.charAt(0).toUpperCase() + name.slice(1),
            a.pixelRMSE,
            b.pixelRMSE,
            a.distantRMSE,
            b.distantRMSE,
          ]
          for (const [column, index] of [0, 1, 3, 2, 4].entries()) {
            const cell = document.createElement('div')
            const change =
              column === 2 || column === 4
                ? ' &nbsp; <em>' + (100 * (labels[column] / labels[column - 1] - 1)).toFixed(1) + '%</em>'
                : ''
            cell.innerHTML = '<img src="' + images[index] + '"><small>' + labels[column] + change + '</small>'
            document.querySelector('main').append(cell)
          }
        }
      }
      for (const [mode, cols, rows] of [
        ['classic', 8, 8],
        ['unlimited', 8, 8],
        ['masterpiece', 40, 40],
        ['masterpiece', 64, 64],
        ['masterpiece', 96, 64],
        ['masterpiece', 128, 128],
        ['masterpiece', 256, 256],
      ]) {
        const s = { ...defaults, mode, cols, rows }
        n = cols === 8 ? 20 : 10
        const atlas =
          n === 10
            ? tiles
            : (await getTiles(s, n)).map((t) => t.getContext('2d').getImageData(0, 0, n, n).data)
        const rgba = source('geometry', s)
        const times = []
        solve(rgba, atlas, s)
        for (let i = 0; i < 5; i++) {
          const start = performance.now()
          solve(rgba, atlas, s)
          times.push(performance.now() - start)
        }
        timings.push({ mode, cols, rows, n, medianMS: +times.sort((a, b) => a - b)[2].toFixed(2) })
      }
      return {
        scores,
        timings,
        pieceSet: defaults.pieceSet,
        n,
        weights: defaults.weights,
        iterations: defaults.iterations,
      }
    },
    { photo, tiger, screenshot },
  )
  if (screenshot) {
    await page.setViewportSize({ width: 1628, height: 900 })
    await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode())))
    await page.screenshot({ path: 'docs/quality.png', fullPage: true })
  }
  console.log(cpus()[0].model, 'Chromium', browser.version())
  console.log(result)
} finally {
  await browser?.close()
  await server.close()
}
