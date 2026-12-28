import type { Settings } from './types'

// Rows are squares, columns are physical pieces (including 32 distinct blanks).
// Shortest augmenting path form of the Hungarian algorithm, O(n³).
export function hungarian(cost: ArrayLike<ArrayLike<number>>): Int32Array {
  const n = cost.length
  const u = new Float64Array(n + 1)
  const v = new Float64Array(n + 1)
  const row = new Int32Array(n + 1)
  const from = new Int32Array(n + 1)
  const distance = new Float64Array(n + 1)
  const used = new Uint8Array(n + 1)
  for (let i = 1; i <= n; i++) {
    row[0] = i
    distance.fill(Infinity)
    used.fill(0)
    let j = 0
    do {
      used[j] = 1
      const r = row[j]
      let step = Infinity,
        next = 0
      for (let k = 1; k <= n; k++) {
        if (used[k]) continue
        const reduced = cost[r - 1][k - 1] - u[r] - v[k]
        if (reduced < distance[k]) {
          distance[k] = reduced
          from[k] = j
        }
        if (distance[k] < step) {
          step = distance[k]
          next = k
        }
      }
      if (!Number.isFinite(step)) throw new Error('Invalid assignment cost')
      for (let k = 0; k <= n; k++) {
        if (used[k]) {
          u[row[k]] += step
          v[k] -= step
        } else distance[k] -= step
      }
      j = next
    } while (row[j])
    do {
      const prev = from[j]
      row[j] = row[prev]
      j = prev
    } while (j !== 0)
  }
  const assignment = new Int32Array(n)
  for (let j = 1; j <= n; j++) assignment[row[j] - 1] = j - 1
  return assignment
}

const inventory = Uint8Array.from([
  ...Array(32).fill(0),
  ...[0, 6].flatMap((offset) => [1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 6].map((id) => id + offset)),
])
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]

// Rec.709 luma. The caller composites transparency onto the chosen background.
function luma(data: Uint8ClampedArray, i: number) {
  return (54 * data[i] + 183 * data[i + 1] + 19 * data[i + 2] + 128) >> 8
}

function preprocess(frame: Uint8ClampedArray, width: number, s: Settings, output: Uint8ClampedArray) {
  const lut = new Uint8ClampedArray(256)
  const gain = s.contrast < 0 ? 1 + s.contrast / 100 : 1 / Math.max(0.01, 1 - s.contrast / 100)
  for (let i = 0; i < 256; i++) {
    const level = (i / 255 - 0.5) * gain + 0.5 + s.brightness / 100
    const gamma = 255 * Math.pow(Math.max(0, Math.min(1, level)), 1 / s.gamma)
    lut[i] = s.invert ? 255 - gamma : gamma
  }
  if (s.dither === 'none') {
    if (s.threshold >= 0) for (let i = 0; i < 256; i++) lut[i] = lut[i] >= s.threshold ? 255 : 0
    for (let i = 0; i < output.length; i++) output[i] = lut[luma(frame, 4 * i)]
    return
  }
  const threshold = s.threshold < 0 ? 128 : s.threshold
  // Two scanlines suffice for error diffusion. Padding discards off-image errors.
  let current = new Float32Array(width + 2),
    next = new Float32Array(width + 2)
  for (let y = 0, i = 0; i < output.length; y++) {
    for (let x = 0; x < width; x++, i++) {
      const tone = lut[luma(frame, 4 * i)]
      if (s.dither === 'bayer') {
        output[i] = tone >= threshold + (bayer[(y % 4) * 4 + (x % 4)] - 7.5) * 16 ? 255 : 0
      } else {
        const level = tone + current[x + 1]
        output[i] = level >= threshold ? 255 : 0
        const e = (level - output[i]) / 16
        current[x + 2] += 7 * e
        next[x] += 3 * e
        next[x + 1] += 5 * e
        next[x + 2] += e
      }
    }
    const temp = next
    next = current
    current = temp
    next.fill(0)
  }
}

function feature(n: number) {
  const plane = () => new Float32Array(n * n)
  return {
    raw: plane(),
    gx: plane(),
    gy: plane(),
    fine: plane(),
    coarse: plane(),
    mean: 0,
    variance: 0,
    sd: 0,
    redGreen: 0,
    blueGreen: 0,
  }
}
type Feature = ReturnType<typeof feature>

// Two successive binomial filters, with dilation 1 and 2, give distinct
// scales without changing the sample grid. Edges are replicated at the rim.
function describe(f: Feature, n: number) {
  const { raw, gx, gy, fine, coarse } = f
  let sum = 0,
    sum2 = 0
  for (let pass = 1; pass <= 2; pass++) {
    const src = pass === 1 ? raw : fine
    const dst = pass === 1 ? fine : coarse
    for (let y = 0; y < n; y++) {
      const top = n * Math.max(0, y - pass),
        mid = y * n,
        bottom = n * Math.min(n - 1, y + pass)
      for (let x = 0; x < n; x++) {
        const l = Math.max(0, x - pass),
          r = Math.min(n - 1, x + pass)
        const i = mid + x
        const a = src[top + l],
          b = src[top + x],
          c = src[top + r]
        const d = src[mid + l],
          e = src[i],
          h = src[mid + r]
        const p = src[bottom + l],
          q = src[bottom + x],
          t = src[bottom + r]
        dst[i] = (a + c + p + t + 2 * (b + d + h + q) + 4 * e) / 16
        if (pass === 1) {
          sum += e
          sum2 += e * e
          gx[i] = (c + 2 * h + t - a - 2 * d - p) / 4
          gy[i] = (p + 2 * q + t - a - 2 * b - c) / 4
        }
      }
    }
  }
  f.mean = sum / raw.length
  f.variance = Math.max(0, sum2 / raw.length - f.mean * f.mean)
  f.sd = Math.sqrt(f.variance)
}

function sq(x: number) {
  return x * x
}

function score(a: Feature, b: Feature, w: number[]) {
  let dot = 0,
    edges = 0,
    blur = 0
  const len = a.raw.length
  for (let k = 0; k < len; k++) {
    dot += a.raw[k] * b.raw[k]
    // Signed gradient vectors penalize both a displaced edge and reversed polarity.
    edges += sq(a.gx[k] - b.gx[k]) + sq(a.gy[k] - b.gy[k])
    blur += sq(a.fine[k] - b.fine[k]) + sq(a.coarse[k] - b.coarse[k])
  }
  const cov = dot / len - a.mean * b.mean
  const meanError = sq(a.mean - b.mean)
  const variance = a.variance + b.variance
  const mse = Math.max(0, variance - 2 * cov + meanError)
  const ssim =
    ((2 * a.mean * b.mean + 0.0001) * (2 * cov + 0.0009)) /
    ((sq(a.mean) + sq(b.mean) + 0.0001) * (variance + 0.0009))
  // Convert dissimilarity and the two gradient components to the scale of MSE.
  // Opponent colours distinguish hues with equal luminance, including when
  // users pick non-neutral board colours. Keep luminance dominant.
  const chroma = sq(a.redGreen - b.redGreen) + sq(a.blueGreen - b.blueGreen)
  return (
    w[0] * (mse + 0.15 * chroma) +
    w[1] * meanError +
    w[2] * 0.08 * (1 - ssim) +
    (w[3] * edges) / (2 * len) +
    w[4] * sq(a.sd - b.sd) +
    (w[5] * blur) / (2 * len)
  )
}

function descriptors(tiles: Uint8ClampedArray[], n: number) {
  return tiles.map((tile) => {
    const f = feature(n)
    for (let i = 0; i < f.raw.length; i++) {
      f.raw[i] = luma(tile, 4 * i) / 255
      f.redGreen += tile[4 * i] - tile[4 * i + 1]
      f.blueGreen += tile[4 * i + 2] - tile[4 * i + 1]
    }
    f.redGreen /= n * n * 255
    f.blueGreen /= n * n * 255
    describe(f, n)
    return f
  })
}
const tileCache = new WeakMap<Uint8ClampedArray[], Feature[]>()

// E = sum(local costs) + ||G1 r||² + ||G2 r||², where r is the grid of
// signed mean errors. G1 and G2 are normalized 3×3 and 5×5 Gaussian-like
// filters. H = G1ᵀG1 + G2ᵀG2 has compact 9×9 support. Maintaining H r lets
// us evaluate *exact* changes to both blurred images in O(1) per proposal.
function kernel() {
  const a = [0, 0, 1, 4, 6, 4, 1, 0, 0],
    b = [1, 8, 28, 56, 70, 56, 28, 8, 1]
  return Float64Array.from({ length: 81 }, (_, i) => {
    const x = i % 9,
      y = Math.floor(i / 9)
    return (0.25 * a[x] * a[y]) / 256 + (0.75 * b[x] * b[y]) / 65536
  })
}
const H = kernel()

function workspace(count: number, n: number, cols: number) {
  return {
    gray: new Uint8ClampedArray(count * n * n),
    sample: feature(n),
    costs: new Float32Array(count * 13),
    errors: new Float32Array(count * 13),
    gradient: new Float64Array((cols + 8) * (count / cols + 8)),
    cols,
  }
}
type Scratch = ReturnType<typeof workspace>
let scratch: Scratch | undefined

function optimize(
  board: Uint8Array,
  s: Settings,
  work: Scratch,
  candidates: number[],
  strength: number,
  progress?: (ratio: number) => void,
) {
  const { cols, iterations } = s
  const { errors, costs, gradient } = work
  const classic = s.mode === 'classic',
    stride = cols + 8
  gradient.fill(0)
  function update(i: number, delta: number) {
    let base = i + 8 * Math.floor(i / cols)
    for (let y = 0, k = 0; y < 9; y++, base += stride) {
      for (let x = 0; x < 9; x++, k++) gradient[base + x] += delta * H[k]
    }
  }
  function slope(i: number) {
    return 2 * gradient[i + 8 * Math.floor(i / cols) + 4 * stride + 4]
  }
  for (let i = 0; i < board.length; i++) update(i, errors[i * 13 + board[i]])
  for (let pass = 0; pass < iterations; pass++) {
    let changes = 0
    for (let t = 0; t < board.length; t++) {
      const i = pass % 2 ? board.length - 1 - t : t
      const current = board[i],
        old = 13 * i + current
      const g = slope(i),
        x = i % cols,
        y = Math.floor(i / cols)
      let best = -1e-10,
        id = current,
        other = -1
      if (!classic) {
        for (const k of candidates) {
          if (k === current) continue
          const target = 13 * i + k,
            d = errors[target] - errors[old]
          const delta = costs[target] - costs[old] + strength * d * (g + H[40] * d)
          if (delta < best) {
            best = delta
            id = k
          }
        }
      }
      // Classic can exchange any pair. In free modes visit each adjacent
      // pair once per pass, in addition to unrestricted single replacements.
      for (let k = 0; k < (classic ? board.length : 4); k++) {
        const j = classic ? k : i + (k === 0 ? 1 : cols + k - 2)
        if (j >= board.length || board[j] === current) continue
        const dx = (j % cols) - x,
          dy = Math.floor(j / cols) - y
        if (!classic && Math.abs(dx) > 1) continue
        const old2 = 13 * j + board[j],
          a = 13 * i + board[j],
          b = 13 * j + current
        const d = errors[a] - errors[old],
          e = errors[b] - errors[old2]
        const cross = Math.abs(dx) <= 4 && Math.abs(dy) <= 4 ? H[40 + dx + 9 * dy] : 0
        const delta =
          costs[a] -
          costs[old] +
          costs[b] -
          costs[old2] +
          strength * (d * (g + H[40] * d) + e * (slope(j) + H[40] * e) + 2 * cross * d * e)
        if (delta < best) {
          best = delta
          id = board[j]
          other = j
        }
      }
      if (id === current) continue
      changes++
      update(i, errors[13 * i + id] - errors[old])
      board[i] = id
      if (other >= 0) {
        update(other, errors[13 * other + current] - errors[13 * other + board[other]])
        board[other] = current
      }
    }
    progress?.(0.8 + (0.2 * (pass + 1)) / iterations)
    if (!changes) break
  }
}

/** 26 opaque RGBA templates, light then dark. Piece IDs are .PNBRQKpnbrqk. */
export function solve(
  rgba: Uint8ClampedArray,
  tiles: Uint8ClampedArray[],
  s: Settings,
  previous?: Uint8Array,
  progress?: (ratio: number) => void,
): Uint8Array {
  const n = Math.sqrt(tiles[0].length / 4)
  const { cols, rows } = s
  const count = cols * rows,
    width = cols * n
  const classic = s.mode === 'classic'
  if (s.mode !== 'masterpiece' && (cols !== 8 || rows !== 8)) throw new Error('Expected 8×8')
  if (tiles.length !== 26 || !Number.isInteger(n) || rgba.length !== count * n * n * 4)
    throw new Error('Invalid frame or tile dimensions')
  if (
    !scratch ||
    scratch.cols !== cols ||
    scratch.costs.length !== count * 13 ||
    scratch.sample.raw.length !== n * n
  )
    scratch = workspace(count, n, cols)
  const { gray, sample, costs, errors } = scratch
  let features = tileCache.get(tiles)
  if (!features) {
    features = descriptors(tiles, n)
    tileCache.set(tiles, features)
  }
  preprocess(rgba, width, s, gray)
  const board = new Uint8Array(count)
  const candidates = Array.from({ length: 13 }, (_, k) => k).filter(
    (k) => !k || classic || s.enabled[(k - 1) % 6],
  )
  const w = s.weights.map((v) => v / 100)
  const stability = previous?.length === count ? 0.04 * (s.stability / 100) ** 2 : 0
  const chromaScale = s.threshold >= 0 || s.dither !== 'none' ? 0 : (s.invert ? -1 : 1) / (n * n * 255)
  for (let i = 0; i < count; i++) {
    const x = i % cols,
      y = Math.floor(i / cols)
    const offset = ((x + y) % 2) * 13
    let redGreen = 0,
      blueGreen = 0
    for (let r = 0, p = 0; r < n; r++) {
      const base = (y * n + r) * width + x * n
      for (let c = 0; c < n; c++) {
        sample.raw[p++] = gray[base + c] / 255
        const j = (base + c) * 4
        redGreen += rgba[j] - rgba[j + 1]
        blueGreen += rgba[j + 2] - rgba[j + 1]
      }
    }
    sample.redGreen = redGreen * chromaScale
    sample.blueGreen = blueGreen * chromaScale
    describe(sample, n)
    let best = Infinity
    for (const k of candidates) {
      const tile = features[offset + k],
        j = i * 13 + k
      const value = score(sample, tile, w) + (stability && previous![i] !== k ? stability : 0)
      errors[j] = tile.mean - sample.mean
      costs[j] = value
      if (value < best) {
        best = value
        board[i] = k
      }
    }
    if ((i + 1) % (cols * 4) === 0) progress?.((0.8 * (i + 1)) / count)
  }
  if (classic) {
    const matrix = Array.from({ length: 64 }, (_, i) =>
      Float64Array.from(inventory, (k) => costs[13 * i + k]),
    )
    const assignment = hungarian(matrix)
    for (let i = 0; i < board.length; i++) board[i] = inventory[assignment[i]]
  }
  // A residual at one square contributes only H[40] (~0.09) to the diagonal.
  // Compensate for this attenuation to make distant-view correction effective.
  if (s.iterations > 0) optimize(board, s, scratch, candidates, 8 * (w[1] + w[5]), progress)
  progress?.(1)
  return board
}
