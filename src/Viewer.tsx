import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointer } from 'react'
import {
  Image as Picture,
  Columns2,
  Grid3X3,
  Blend,
  SplitSquareHorizontal,
  Maximize,
  Minimize,
  Scan,
  Copy,
  Plus,
  Minus,
  ChevronsLeftRight,
  Timer,
  Grid2x2,
  Layers,
  ChessPawn,
  ChessKnight,
  ChessBishop,
  ChessRook,
  ChessQueen,
  ChessKing,
  Check,
  X,
} from 'lucide-react'
import type { Translate } from './types'
import type { Result } from './files'

function Frame({ canvas }: { canvas: HTMLCanvasElement }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    box.current!.replaceChildren(canvas)
  }, [canvas])
  return <div className="frame" ref={box} />
}
type Props = {
  original: HTMLCanvasElement
  mosaic: HTMLCanvasElement
  result?: Result
  locked: boolean
  t: Translate
  copy: () => void
  progress?: number
  cancel: () => void
  sourceKey: string
}
const modes = ['original', 'mosaic', 'side', 'split', 'blur'] as const
const icons = [Picture, Grid3X3, Columns2, SplitSquareHorizontal, Blend]
export function Viewer({ original, mosaic, result, locked, t, copy, progress, cancel, sourceKey }: Props) {
  const [view, change] = useState<(typeof modes)[number]>('mosaic')
  const [zoom, setZoom] = useState(1)
  const [pan, move] = useState({ x: 0, y: 0 })
  const [split, slide] = useState(50)
  const [full, expand] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  const [bounds, measure] = useState({ width: 0, height: 0 })
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const labels = [
    t('Оригинал', 'Original'),
    t('Мозаика', 'Mosaic'),
    t('Рядом', 'Side by side'),
    t('Шторка', 'Slider'),
    t('Размытие', 'Blur'),
  ]
  const mode = locked && view !== 'blur' ? 'mosaic' : view
  const side = mode === 'side',
    slider = mode === 'split'
  const reset = () => {
    move({ x: 0, y: 0 })
    setZoom(1)
    slide(50)
  }
  const scale = (value: number) => setZoom(Math.min(10, Math.max(0.15, value)))
  useEffect(() => {
    reset()
    change('mosaic')
  }, [sourceKey])
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([entry]) =>
      measure({ width: entry.contentRect.width, height: entry.contentRect.height }),
    )
    ro.observe(viewport.current!)
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') expand(false)
    }
    window.addEventListener('keydown', esc)
    return () => {
      ro.disconnect()
      window.removeEventListener('keydown', esc)
    }
  }, [])
  const aspect = result ? result.s.cols / result.s.rows : 1
  const width = Math.max(
    0,
    Math.min(bounds.height * aspect, (bounds.width - (side ? 16 : 0)) / (side ? 2 : 1)),
  )
  function drag(e: ReactPointer) {
    const map = pointers.current,
      old = map.get(e.pointerId)
    if (!old) return
    const other = [...map.values()].find((p) => p !== old)
    if (other) {
      const a = Math.hypot(old.x - other.x, old.y - other.y)
      if (a > 0) scale((zoom * Math.hypot(e.clientX - other.x, e.clientY - other.y)) / a)
    } else move((p) => ({ x: p.x + e.clientX - old.x, y: p.y + e.clientY - old.y }))
    map.set(e.pointerId, { x: e.clientX, y: e.clientY })
  }
  function divider(e: ReactPointer<HTMLDivElement>) {
    e.stopPropagation()
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const r = e.currentTarget.parentElement!.getBoundingClientRect()
    slide(Math.min(99, Math.max(1, ((e.clientX - r.left) / r.width) * 100)))
  }
  return (
    <div className={'viewer ' + (full ? 'full' : '')}>
      <div className="tools">
        <div className="tabs views">
          {modes.map((m, i) => {
            const Icon = icons[i]
            return (
              <button
                key={m}
                disabled={locked && m !== 'mosaic' && m !== 'blur'}
                aria-label={labels[i]}
                title={labels[i]}
                aria-pressed={mode === m}
                onClick={() => {
                  change(m)
                  reset()
                }}
              >
                <Icon />
                <span>{labels[i]}</span>
              </button>
            )
          })}
        </div>
        <div className="actions">
          <button disabled={!result} title={t('Копировать PNG', 'Copy PNG')} className="icon" onClick={copy}>
            <Copy />
          </button>
          <button
            className="icon"
            title={full ? t('Свернуть', 'Exit fullscreen') : t('На весь экран', 'Fullscreen')}
            onClick={() => expand(!full)}
          >
            {full ? <Minimize /> : <Maximize />}
          </button>
        </div>
      </div>
      <div
        className="stage"
        ref={viewport}
        onWheel={(e) => {
          scale(zoom * Math.exp(-e.deltaY * 0.0015))
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        }}
        onPointerMove={drag}
        onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
        onDoubleClick={reset}
      >
        {result && (
          <div
            className="transform"
            style={{ transform: 'translate(' + pan.x + 'px,' + pan.y + 'px) scale(' + zoom + ')' }}
          >
            {(side || mode === 'original') && (
              <div className="art" style={{ width, height: width / aspect }}>
                <Frame canvas={original} />
              </div>
            )}
            {mode !== 'original' && (
              <div
                className={'art ' + (mode === 'blur' ? 'blurred' : '')}
                style={
                  {
                    width,
                    height: width / aspect,
                    '--blur': Math.max(1, (width / Math.max(26, result.s.cols)) * 0.75) + 'px',
                  } as React.CSSProperties
                }
              >
                <Frame canvas={mosaic} />
                {slider && (
                  <>
                    <div className="mask" style={{ clipPath: 'inset(0 ' + (100 - split) + '% 0 0)' }}>
                      <Frame canvas={original} />
                    </div>
                    <div
                      className="divider"
                      style={{ left: split + '%' }}
                      role="slider"
                      tabIndex={0}
                      aria-label={labels[3]}
                      aria-valuenow={Math.round(split)}
                      onKeyDown={(e) =>
                        slide(
                          Math.min(
                            99,
                            Math.max(
                              1,
                              split + (e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0),
                            ),
                          ),
                        )
                      }
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId)
                        divider(e)
                      }}
                      onPointerMove={divider}
                    >
                      <ChevronsLeftRight />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="zoom">
        <button className="icon" title={t('Уменьшить', 'Zoom out')} onClick={() => scale(zoom / 1.25)}>
          <Minus />
        </button>
        <button className="percent" title={t('Сбросить масштаб', 'Reset zoom')} onClick={reset}>
          {Math.round(zoom * 100)}%
        </button>
        <button className="icon" title={t('Увеличить', 'Zoom in')} onClick={() => scale(zoom * 1.25)}>
          <Plus />
        </button>
        <i />
        <button className="icon" title={t('Вписать в окно', 'Fit to window')} onClick={reset}>
          <Scan />
        </button>
      </div>
      {progress !== undefined && (
        <div className="working">
          <progress value={progress} max={1} />
          {Math.round(progress * 100)}%
          <button className="icon" onClick={cancel} title={t('Отмена', 'Cancel')}>
            <X />
          </button>
        </div>
      )}
    </div>
  )
}

export function Stats({ result, t }: { result?: Result; t: Translate }) {
  if (!result) return <footer />
  const { s, board, ms } = result
  const count = Array(13).fill(0)
  for (const k of board) count[k]++
  const labels = [
    t('Пешки', 'Pawns'),
    t('Кони', 'Knights'),
    t('Слоны', 'Bishops'),
    t('Ладьи', 'Rooks'),
    t('Ферзи', 'Queens'),
    t('Короли', 'Kings'),
  ]
  return (
    <footer>
      <div className="facts">
        <span>
          <Grid2x2 />
          {s.cols} × {s.rows}
        </span>
        <span>
          <Layers />
          {board.length - count[0]} {t('шт.', 'pcs')}
        </span>
        <span>
          {ms ? (
            <>
              <Timer />
              {ms >= 1000 ? (ms / 1000).toFixed(2) + t(' с', ' s') : Math.round(ms) + t(' мс', ' ms')}
            </>
          ) : (
            <>
              <Check /> JSON
            </>
          )}
        </span>
      </div>
      <div className="counts">
        {[ChessPawn, ChessKnight, ChessBishop, ChessRook, ChessQueen, ChessKing].map((Icon, i) => (
          <span
            key={i}
            title={
              labels[i] +
              ' · ' +
              t('белые', 'white') +
              ' ' +
              count[i + 1] +
              ' · ' +
              t('чёрные', 'black') +
              ' ' +
              count[i + 7]
            }
          >
            <Icon />
            {count[i + 1] + count[i + 7]}
          </span>
        ))}
      </div>
    </footer>
  )
}
