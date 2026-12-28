import test from 'node:test'
import assert from 'node:assert/strict'
import { hungarian, solve } from '../src/engine'
import { defaults } from '../src/types'

let seed = 713
function random() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 4294967296
}

function optimum(cost: number[][], row = 0, mask = 0): number {
  if (row === cost.length) return 0
  let best = Infinity
  for (let i = 0; i < cost.length; i++) {
    if (!(mask & (1 << i))) best = Math.min(best, cost[row][i] + optimum(cost, row + 1, mask | (1 << i)))
  }
  return best
}

test('Hungarian matches exhaustive search, including negative costs and ties', () => {
  assert.deepEqual(
    [
      ...hungarian([
        [4, 1, 3],
        [2, 0, 5],
        [3, 2, 2],
      ]),
    ],
    [1, 0, 2],
  )
  for (let n = 1; n <= 7; n++)
    for (let trial = 0; trial < 12; trial++) {
      const a = Array.from({ length: n }, () =>
        Array.from({ length: n }, () => Math.floor(random() * 11 - 5)),
      )
      const assignment = hungarian(a)
      assert.equal(new Set(assignment).size, n)
      assert.equal(
        assignment.reduce((sum, j, i) => sum + a[i][j], 0),
        optimum(a),
      )
    }
})

const n = 4
const tiles = Array.from({ length: 26 }, (_, i) => {
  const id = i % 13,
    bg = i < 13 ? 177 : 100
  return Uint8ClampedArray.from({ length: n * n * 4 }, (_, p) =>
    p % 4 === 3 ? 255 : id && Math.floor(p / 4) <= ((id - 1) % 6) + 3 ? (id <= 6 ? 255 : 0) : bg,
  )
})
function frame(cols: number, rows: number) {
  return Uint8ClampedArray.from({ length: cols * rows * n * n * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : 255 * random(),
  )
}
function render(board: Uint8Array, cols: number) {
  const image = new Uint8ClampedArray(board.length * n * n * 4)
  board.forEach((id, i) => {
    const x = i % cols,
      y = Math.floor(i / cols),
      tile = tiles[id + 13 * ((x + y) % 2)]
    for (let row = 0; row < n; row++) {
      image.set(tile.subarray(4 * n * row, 4 * n * (row + 1)), ((y * n + row) * cols + x) * n * 4)
    }
  })
  return image
}
const eight = { ...defaults, cols: 8, rows: 8 }

test('Classic always keeps the physical set through optimization, filtering and temporal matching', () => {
  let previous: Uint8Array | undefined
  for (const iterations of [0, 1, 5, 30])
    for (const dither of ['none', 'floyd', 'bayer'] as const) {
      const board = solve(
        frame(8, 8),
        tiles,
        { ...eight, mode: 'classic', iterations, dither, enabled: Array(6).fill(false), stability: 100 },
        previous,
      )
      assert.deepEqual(
        [...Array(13).keys()].map((k) => board.filter((id) => id === k).length),
        [32, 8, 2, 2, 2, 1, 1, 8, 2, 2, 2, 1, 1],
      )
      previous = board
    }
})

test('Masterpiece handles rectangular and boundary sizes, respects excluded pieces of both colors', () => {
  for (const [cols, rows] of [
    [4, 4],
    [4, 256],
    [13, 7],
    [256, 4],
    [256, 256],
  ]) {
    const enabled = [false, true, false, false, false, false]
    const board = solve(frame(cols, rows), tiles, { ...defaults, cols, rows, enabled })
    assert.equal(board.length, cols * rows)
    assert.ok(board.every((k) => [0, 2, 8].includes(k)))
  }
})

test('Exact rendered boards round-trip through Unlimited and Masterpiece', () => {
  for (const [cols, rows] of [
    [8, 8],
    [7, 5],
  ]) {
    const expected = Uint8Array.from({ length: cols * rows }, (_, i) => i % 13)
    const result = solve(render(expected, cols), tiles, {
      ...defaults,
      mode: cols === 8 ? 'unlimited' : 'masterpiece',
      cols,
      rows,
    })
    assert.deepEqual(result, expected)
  }
})

test('Geometry distinguishes equal-luminance shapes, even when their means match exactly', () => {
  const variants = tiles.map((t) => t.slice())
  for (const offset of [0, 13]) {
    // Reverse by pixel, preserving opaque alpha.
    for (let i = 0; i < n * n; i++)
      variants[offset + 2].set(variants[offset + 1].subarray(i * 4, i * 4 + 4), (n * n - 1 - i) * 4)
  }
  const source = render(new Uint8Array(64).fill(1), 8)
  for (const offset of [0, 13])
    [variants[offset + 1], variants[offset + 2]] = [variants[offset + 2], variants[offset + 1]]
  const result = solve(source, variants, { ...eight, mode: 'unlimited' })
  assert.ok(result.every((k) => k === 2))
})

test('Video stability reduces changes around ambiguous matches', () => {
  const a = new Uint8Array(64).fill(1),
    b = new Uint8Array(64).fill(2)
  const image = render(b, 8)
  const s = { ...eight, mode: 'unlimited' as const }
  const free = solve(image, tiles, { ...s, stability: 0 }, a)
  const stable = solve(image, tiles, { ...s, stability: 100 }, a)
  assert.ok(free.filter((k) => k !== 1).length > stable.filter((k) => k !== 1).length)
})

test('Opponent colour distinguishes red and green of equal luma', () => {
  const variants = tiles.map((t) => t.slice())
  const source = frame(8, 8)
  for (let j = 0; j < source.length; j += 4) source.set([0, 76, 0, 255], j)
  for (const offset of [0, 13])
    for (let j = 0; j < n * n * 4; j += 4) {
      variants[offset + 1].set([255, 0, 0, 255], j)
      variants[offset + 2].set([0, 76, 0, 255], j)
    }
  const result = solve(source, variants, { ...eight, mode: 'unlimited' })
  assert.ok(result.every((k) => k === 2))
})

test('Global moves reduce the independently recomputed multiscale error in all modes', () => {
  // Isolate the mean and global terms. Recompute the entire convolution directly,
  // including the padded border, without using the solver's incremental kernels.
  for (const mode of ['classic', 'unlimited', 'masterpiece'] as const) {
    const cols = mode === 'masterpiece' ? 13 : 8
    const s = { ...eight, mode, cols, weights: [0, 100, 0, 0, 0, 0] }
    const image = frame(cols, 8)
    const luminance = (p: Uint8ClampedArray, i: number) =>
      (54 * p[i] + 183 * p[i + 1] + 19 * p[i + 2] + 128) >> 8
    function energy(board: Uint8Array) {
      const result = render(board, cols)
      const errors = Float64Array.from(board, (_, i) => {
        let sum = 0
        for (let r = 0; r < n; r++)
          for (let c = 0; c < n; c++) {
            const k = ((Math.floor(i / cols) * n + r) * cols * n + (i % cols) * n + c) * 4
            sum += luminance(result, k) - luminance(image, k)
          }
        return sum / (n * n * 255)
      })
      function blur(kernel: number[]) {
        const total = kernel.reduce((a, b) => a + b)
        const stride = cols + kernel.length - 1
        const blurred = new Float64Array(stride * (8 + kernel.length - 1))
        errors.forEach((e, i) => {
          for (let y = 0; y < kernel.length; y++)
            for (let x = 0; x < kernel.length; x++)
              blurred[(Math.floor(i / cols) + y) * stride + (i % cols) + x] +=
                (e * kernel[y] * kernel[x]) / (total * total)
        })
        return blurred.reduce((sum, e) => sum + e * e, 0)
      }
      return (
        errors.reduce((sum, e) => sum + e * e, 0) +
        8 * (0.25 * blur([1, 2, 1]) + 0.75 * blur([1, 4, 6, 4, 1]))
      )
    }
    const before = energy(solve(image, tiles, { ...s, iterations: 0 }))
    const after = energy(solve(image, tiles, { ...s, iterations: 5 }))
    assert.ok(after < before, mode + ' ' + after + ' < ' + before)
  }
})
