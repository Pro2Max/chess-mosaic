import { getTiles } from './pieces'
import type { Settings } from './types'

export function dimensions(src: CanvasImageSource) {
  if (src instanceof HTMLVideoElement) return [src.videoWidth, src.videoHeight]
  if (src instanceof HTMLImageElement) return [src.naturalWidth, src.naturalHeight]
  return [Number((src as HTMLCanvasElement).width), Number((src as HTMLCanvasElement).height)]
}

export function paintSource(canvas: HTMLCanvasElement, src: CanvasImageSource, s: Settings, n: number) {
  const w = s.cols * n,
    h = s.rows * n
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  const [sw, sh] = dimensions(src)
  const k = (s.fit === 'crop' ? Math.max : Math.min)(w / sw, h / sh)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, (w - sw * k) / 2, (h - sh * k) / 2, sw * k, sh * k)
  return ctx
}

export class Converter {
  private worker?: Worker
  private canvas = document.createElement('canvas')
  private atlas?: HTMLCanvasElement[]
  private cancel?: () => void
  private revision = 0

  stop() {
    this.revision++
    this.worker?.terminate()
    this.worker = undefined
    this.atlas = undefined
    this.cancel?.()
    this.cancel = undefined
  }

  async solve(
    src: CanvasImageSource,
    settings: Settings,
    previous?: Uint8Array,
    progress?: (ratio: number) => void,
  ) {
    const rev = this.revision
    const n =
      { fast: 6, balanced: 10, maximum: 16 }[settings.quality] *
      (Math.max(settings.cols, settings.rows) <= 12 ? 2 : 1)
    const atlas = await getTiles(settings, n)
    if (rev !== this.revision) throw new DOMException('Cancelled', 'AbortError')
    const ctx = paintSource(this.canvas, src, settings, n)
    const rgba = ctx.getImageData(0, 0, this.canvas.width, this.canvas.height).data
    const tiles =
      this.atlas === atlas ? undefined : atlas.map((c) => c.getContext('2d')!.getImageData(0, 0, n, n).data)
    const worker = (this.worker ??= new Worker(new URL('./solve.worker.ts', import.meta.url), {
      type: 'module',
    }))
    this.atlas = atlas
    return new Promise<Uint8Array>((resolve, reject) => {
      this.cancel = () => reject(new DOMException('Cancelled', 'AbortError'))
      worker.onmessage = ({ data }) => {
        if ('ratio' in data) {
          progress?.(data.ratio)
          return
        }
        this.cancel = undefined
        if (data.error) reject(new Error(data.error))
        else resolve(data.board)
      }
      worker.onerror = (event) => {
        reject(new Error(event.message))
        this.stop()
      }
      worker.postMessage({ settings, rgba, tiles, previous }, [rgba.buffer])
    })
  }
}
