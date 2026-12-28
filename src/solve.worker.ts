import { solve } from './engine'
import type { Settings } from './types'

let cached: Uint8ClampedArray[] | undefined
self.onmessage = ({
  data,
}: MessageEvent<{
  tiles?: Uint8ClampedArray[]
  settings: Settings
  rgba: Uint8ClampedArray
  previous?: Uint8Array
}>) => {
  try {
    if (data.tiles) cached = data.tiles
    if (!cached) throw new Error('Missing tile atlas')
    const board = solve(data.rgba, cached, data.settings, data.previous, (ratio) =>
      self.postMessage({ ratio }),
    )
    self.postMessage({ board }, { transfer: [board.buffer as ArrayBuffer] })
  } catch (err) {
    self.postMessage({ error: String(err) })
  }
}
