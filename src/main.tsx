import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Sun,
  Moon,
  Globe2,
  Download,
  ChevronDown,
  Upload,
  Image as Picture,
  Check,
  FileImage,
  FileJson,
  FileCode2,
  Clipboard,
  ChessKnight,
  Film,
  Pause,
  Play,
  Volume2,
  VolumeX,
  X,
  RefreshCcw,
  SlidersHorizontal,
  LoaderCircle,
} from 'lucide-react'
import '@fontsource-variable/inter'
import './style.css'
import { defaults, type Settings, type Translate } from './types'
import { Controls, Toggle, proportional } from './Controls'
import { Viewer, Stats } from './Viewer'
import { Converter, dimensions, paintSource } from './convert'
import { drawBoard } from './pieces'
import { download, save, readProject, fen, type Result } from './files'

const base = import.meta.env.BASE_URL
const examples = ['tiger.webp', 'peak.svg', 'orbit.svg', 'heart.svg', 'loops.svg']
const github = 'https://github.com/Pro2Max/chess-mosaic'
type Source = {
  id: string
  media?: HTMLImageElement | HTMLVideoElement
  file?: File
  board?: Uint8Array
  aspect: number
  duration?: number
}
type Progress = { ratio: number; speed: number; eta: number }
const clock = (n: number) => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0')
function VideoBar({ video, t, duration }: { video: HTMLVideoElement; t: Translate; duration: number }) {
  const [time, seek] = useState(video.currentTime)
  const [playing, play] = useState(!video.paused)
  const [muted, mute] = useState(video.muted)
  useEffect(() => {
    const sync = () => {
      seek(video.currentTime)
      play(!video.paused)
      mute(video.muted)
    }
    const keys = ['timeupdate', 'play', 'pause', 'ended', 'volumechange']
    keys.forEach((k) => video.addEventListener(k, sync))
    return () => keys.forEach((k) => video.removeEventListener(k, sync))
  }, [video])
  return (
    <div className="player">
      <button
        className="icon"
        title={playing ? t('Пауза', 'Pause') : t('Воспроизвести', 'Play')}
        onClick={() => (playing ? video.pause() : void video.play().catch(() => play(false)))}
      >
        {playing ? <Pause /> : <Play />}
      </button>
      {clock(time)}
      <input
        aria-label={t('Перемотка', 'Seek')}
        type="range"
        min={0}
        max={duration}
        step={0.01}
        value={time}
        style={{ backgroundSize: (100 * time) / duration + '% 100%' }}
        onChange={(e) => {
          seek(+e.target.value)
          video.currentTime = +e.target.value
        }}
      />
      {clock(duration)}
      <button className="icon" title={t('Звук', 'Sound')} onClick={() => (video.muted = !muted)}>
        {muted ? <VolumeX /> : <Volume2 />}
      </button>
    </div>
  )
}

function App() {
  const [lang, language] = useState(localStorage.getItem('cm-language') || 'ru')
  const [light, theme] = useState(localStorage.getItem('cm-theme') === 'light')
  const t: Translate = (ru, en) => (lang === 'ru' ? ru : en)
  const [settings, update] = useState(defaults)
  const [live, auto] = useState(true)
  const [current, apply] = useState(defaults)
  const [source, setSource] = useState<Source>()
  const [result, publish] = useState<Result>()
  const [original] = useState(() => document.createElement('canvas'))
  const [mosaic] = useState(() => document.createElement('canvas'))
  const [converter] = useState(() => new Converter())
  const [busy, report] = useState<number>()
  const [job, showJob] = useState<Progress>()
  const [saving, savingNow] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const [formats, available] = useState<string[]>([])
  const [drawer, openDrawer] = useState(false)
  const [menu, openMenu] = useState(false)
  const [drag, dragging] = useState(false)
  const [message, notify] = useState('')
  const [resolution, size] = useState(4096)
  const filePicker = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const video = source?.media instanceof HTMLVideoElement ? source.media : undefined
  const locked = !!source?.board
  const aspect = source?.aspect || 1
  const videoTile = Math.max(2, 2 * Math.floor(1280 / Math.max(current.cols, current.rows) / 2))
  const vw = current.cols * videoTile,
    vh = current.rows * videoTile
  const exampleNames = [
    t('Тигр', 'Tiger'),
    t('Горы', 'Mountains'),
    t('Сатурн', 'Saturn'),
    t('Сердце', 'Heart'),
    t('Орбиты', 'Orbits'),
  ]
  const patch = (p: Partial<Settings>) => update((s) => ({ ...s, ...p }))
  const reset = () => update({ ...defaults, ...proportional(defaults.cols, aspect) })

  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dataset.theme = light ? 'light' : 'dark'
    localStorage.setItem('cm-language', lang)
    localStorage.setItem('cm-theme', light ? 'light' : 'dark')
  }, [lang, light])
  useEffect(() => {
    if (!message) return
    const id = setTimeout(() => notify(''), 4300)
    return () => clearTimeout(id)
  }, [message])
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        openMenu(false)
        openDrawer(false)
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])
  useEffect(() => {
    if (live || locked) apply(settings)
  }, [settings, live, locked])
  useEffect(() => {
    let valid = true
    available([])
    if (video)
      import('./video')
        .then((m) => m.supportedFormats(vw, vh, current.fps))
        .then((list) => {
          if (valid) available(list)
        })
        .catch(() => {})
    return () => {
      valid = false
    }
  }, [video, vw, vh, current.fps])
  useEffect(
    () => () => {
      if (video) {
        video.pause()
        video.removeAttribute('src')
        video.load()
      }
      if (source?.file && source.media) URL.revokeObjectURL(source.id)
    },
    [source],
  )
  async function load(input: string | File) {
    if (job) return
    const rev = ++request.current
    const file = typeof input === 'string' ? undefined : input
    let url = ''
    try {
      let next: Source
      let s = settings
      if (file && /\.json$/i.test(file.name)) {
        if (file.size > 4000000) throw Error()
        const saved = readProject(await file.text())
        s = saved.s
        next = { id: 'json-' + rev, board: saved.board, file, aspect: s.cols / s.rows }
      } else {
        url = file ? URL.createObjectURL(file) : base + 'examples/' + input
        let media: HTMLImageElement | HTMLVideoElement
        let duration: number | undefined
        if (file && (/\.(mp4|webm)$/i.test(file.name) || file.type.startsWith('video/'))) {
          const v = document.createElement('video')
          v.playsInline = true
          v.preload = 'auto'
          await new Promise<void>((res, rej) => {
            v.onloadeddata = () => res()
            v.onerror = () => rej(Error())
            v.src = url
          })
          // A non-seekable WebM capture may omit the duration header.
          duration = v.duration
          if (!Number.isFinite(duration)) {
            const { videoDuration } = await import('./video')
            duration = await videoDuration(file)
          }
          if (!Number.isFinite(duration) || duration <= 0 || !v.videoWidth) throw Error()
          media = v
        } else {
          media = new Image()
          media.src = url
          await media.decode()
        }
        const [w, h] = dimensions(media)
        next = { id: url, media, aspect: w / h, file, duration }
        if (s.auto && s.mode === 'masterpiece') s = { ...s, ...proportional(Math.max(s.cols, s.rows), w / h) }
      }
      if (rev !== request.current) {
        if (file && url) URL.revokeObjectURL(url)
        return
      }
      video?.pause()
      update(s)
      apply(s)
      setSource(next)
      publish(undefined)
      openDrawer(false)
      notify(
        next.board
          ? t(
              'Позиция из JSON. Для новой генерации выберите исходник.',
              'Position loaded. Choose a source to generate a new board.',
            )
          : '',
      )
    } catch {
      if (file && url) URL.revokeObjectURL(url)
      if (rev === request.current)
        notify(
          t(
            'Не удалось открыть файл. Проверьте формат, кодек или данные JSON.',
            'Cannot open file. Check the format, codec or JSON data.',
          ),
        )
    }
  }
  useEffect(() => {
    void load(examples[0])
  }, [])

  useEffect(() => {
    if (!source) return
    const s = current,
      media = source.media
    const tile = Math.min(256, Math.max(4, Math.floor((video ? 1280 : 2048) / Math.max(s.cols, s.rows))))
    let running = false,
      disposed = false,
      pending = false,
      prev: Uint8Array | undefined
    let last = -Infinity,
      raf = 0,
      timer = 0
    async function frame() {
      if (disposed) return
      if (running) {
        pending = true
        return
      }
      running = true
      const start = performance.now()
      const indicator = window.setTimeout(() => {
        if (!disposed && !video) report(0)
      }, 220)
      try {
        if (media)
          paintSource(
            original,
            media,
            s,
            Math.min(tile, Math.max(4, Math.ceil(1280 / Math.max(s.cols, s.rows)))),
          )
        const board =
          source!.board ||
          (await converter.solve(media!, s, prev, (ratio) => {
            if (!disposed && !video && performance.now() - start > 220) report(ratio)
          }))
        if (disposed) return
        prev = board
        await drawBoard(mosaic, board, s, tile)
        if (!disposed) publish({ s, board, ms: media ? performance.now() - start : 0 })
      } catch (err) {
        if (!disposed && !(err instanceof DOMException && err.name === 'AbortError'))
          notify(
            t(
              'Не удалось создать мозаику. Попробуйте меньшую доску.',
              'Generation failed. Try a smaller board.',
            ),
          )
      } finally {
        clearTimeout(indicator)
        running = false
        if (!disposed) {
          report(undefined)
          if (pending) {
            pending = false
            void frame()
          }
        }
      }
    }
    function tick() {
      if (!video || disposed) return
      if (!video.seeking && video.currentTime - last >= 1 / s.fps - 0.002 && !running) {
        last = video.currentTime
        void frame()
      }
      if (!video.paused) raf = requestAnimationFrame(tick)
    }
    const onPlay = () => {
      cancelAnimationFrame(raf)
      tick()
    }
    const onSeek = () => {
      prev = undefined
      last = video!.currentTime
      void frame()
    }
    const onPause = () => {
      if (!video!.seeking) void frame()
    }
    if (video) {
      video.addEventListener('play', onPlay)
      video.addEventListener('seeked', onSeek)
      video.addEventListener('pause', onPause)
    }
    timer = window.setTimeout(() => {
      void frame()
      if (video && !video.paused) onPlay()
    }, 70)
    return () => {
      disposed = true
      clearTimeout(timer)
      cancelAnimationFrame(raf)
      report(undefined)
      if (running) converter.stop()
      video?.removeEventListener('play', onPlay)
      video?.removeEventListener('seeked', onSeek)
      video?.removeEventListener('pause', onPause)
    }
  }, [source, current])

  async function exportFile(format: string) {
    if (!result || saving || job) return
    openMenu(false)
    if (format === 'mp4' || format === 'webm') {
      if (!video || !source?.file) return
      const ac = (abort.current = new AbortController())
      const processor = new Converter()
      ac.signal.onabort = () => processor.stop()
      video.pause()
      showJob({ ratio: 0, speed: 0, eta: 0 })
      let prev: Uint8Array | undefined,
        audioMissing = false
      const canvas = document.createElement('canvas')
      try {
        const { encodeVideo } = await import('./video')
        const blob = await encodeVideo(source.file, {
          format,
          signal: ac.signal,
          fps: current.fps,
          width: vw,
          height: vh,
          audio: current.audio,
          audioStatus: (state) => {
            audioMissing = state === 'unsupported'
          },
          progress: (ratio, speed, eta) => showJob({ ratio, speed, eta }),
          render: async (src) => {
            prev = await processor.solve(src, current, prev)
            await drawBoard(canvas, prev, current, videoTile)
            return canvas
          },
        })
        if (!ac.signal.aborted) {
          download(blob, format)
          notify(
            audioMissing
              ? t(
                  'Готово без звука. Кодек аудио не поддерживается.',
                  'Saved without audio. Unsupported audio codec.',
                )
              : t('Видео готово', 'Video ready'),
          )
        }
      } catch {
        notify(
          ac.signal.aborted
            ? t('Экспорт отменён', 'Export cancelled')
            : t(
                'Ошибка кодирования. Попробуйте другой формат или меньший FPS.',
                'Encoding failed. Try another format or a lower FPS.',
              ),
        )
      } finally {
        abort.current = null
        processor.stop()
        showJob(undefined)
      }
      return
    }
    savingNow(true)
    try {
      await save(result, format, resolution)
      if (format === 'copy') notify(t('PNG скопирован', 'PNG copied'))
    } catch {
      notify(
        format === 'copy'
          ? t('Нет доступа к буферу обмена. Скачайте PNG.', 'Clipboard unavailable. Download the PNG.')
          : t('Ошибка экспорта. Уменьшите разрешение.', 'Export failed. Try a lower resolution.'),
      )
    } finally {
      savingNow(false)
    }
  }
  const item = (id: string, icon: React.ReactNode, name: string) => (
    <button key={id} onClick={() => void exportFile(id)}>
      {icon}
      {name}
    </button>
  )
  const n = result ? Math.floor(resolution / Math.max(result.s.cols, result.s.rows)) : 0
  return (
    <div
      className="app"
      onDragOver={(e) => {
        e.preventDefault()
        dragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) dragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        dragging(false)
        if (e.dataTransfer.files[0]) void load(e.dataTransfer.files[0])
      }}
    >
      <header>
        <div className="brand">
          <img src={base + 'knight.svg'} alt="" />
          Chess Mosaic
        </div>
        <nav>
          <button
            className="icon lang"
            title={lang === 'ru' ? 'English' : 'Русский'}
            onClick={() => language(lang === 'ru' ? 'en' : 'ru')}
          >
            <Globe2 />
            {lang.toUpperCase()}
          </button>
          <button className="icon" title={t('Сменить тему', 'Switch theme')} onClick={() => theme(!light)}>
            {light ? <Moon /> : <Sun />}
          </button>
          <a className="icon github" href={github} target="_blank" rel="noreferrer" title="GitHub">
            <svg viewBox="0 0 24 24" fill="currentColor" stroke="none">
              <path d="M12 .5a12 12 0 0 0-3.79 23.39c.6.11.82-.26.82-.58v-2.24c-3.34.73-4.04-1.42-4.04-1.42-.55-1.39-1.34-1.76-1.34-1.76-1.09-.75.08-.73.08-.73 1.21.09 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.5.99.11-.78.42-1.3.76-1.6-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.13-.31-.54-1.53.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.65.25 2.87.12 3.18a4.64 4.64 0 0 1 1.24 3.22c0 4.61-2.81 5.62-5.48 5.92.43.37.82 1.1.82 2.22v3.31c0 .32.22.7.83.58A12 12 0 0 0 12 .5Z" />
            </svg>
          </a>
          <i />
          <button
            className="primary export"
            aria-label={t('Экспорт', 'Export')}
            disabled={!result || !!job || saving || busy !== undefined || result.s !== current}
            onClick={() => openMenu(!menu)}
          >
            {saving ? <LoaderCircle className="spin" /> : <Download />}
            <span>{t('Экспорт', 'Export')}</span>
            <ChevronDown />
          </button>
        </nav>
        {menu && result && (
          <>
            <div className="cover" onClick={() => openMenu(false)} />
            <div className="menu">
              {video && (
                <>
                  {formats.length ? (
                    formats.map((f) =>
                      item(
                        f,
                        <Film />,
                        f.toUpperCase() + ' · ' + vw + ' × ' + vh + ' · ' + current.fps + ' FPS',
                      ),
                    )
                  ) : (
                    <small>{t('Нет доступного видеокодека', 'No video encoder available')}</small>
                  )}
                  <hr />
                </>
              )}
              <label className="select">
                {t('Размер PNG', 'PNG size')}
                <select value={resolution} onChange={(e) => size(+e.target.value)}>
                  {[1024, 2048, 4096, 8192].map((x) => (
                    <option key={x} value={x}>
                      {x} px
                    </option>
                  ))}
                </select>
              </label>
              {item('png', <FileImage />, 'PNG · ' + n * result.s.cols + ' × ' + n * result.s.rows)}
              {item('svg', <FileCode2 />, t('Векторный SVG', 'Vector SVG'))}
              {item('json', <FileJson />, t('Проект JSON', 'JSON project'))}
              {result.s.cols === 8 && result.s.rows === 8 && (
                <>
                  {item('fen', <ChessKnight />, 'FEN')}
                  <small>{t('Позиция может нарушать правила шахмат.', 'The position may be illegal.')}</small>
                  <code>{fen(result.board)}</code>
                </>
              )}
              <hr />
              {item('copy', <Clipboard />, t('Копировать PNG', 'Copy PNG'))}
            </div>
          </>
        )}
      </header>
      {drawer && (
        <button
          className="drawer-cover"
          aria-label={t('Закрыть', 'Close')}
          onClick={() => openDrawer(false)}
        />
      )}
      <aside className={drawer ? 'open' : ''}>
        <div className="scroll">
          <section className="upload">
            <h2>
              <Picture />
              {t('Исходник', 'Source')}
              <button className="icon end mobile" onClick={() => openDrawer(false)}>
                <X />
              </button>
            </h2>
            <input
              hidden
              type="file"
              ref={filePicker}
              accept="image/*,video/mp4,video/webm,.json"
              onChange={(e) => {
                if (e.target.files?.length) void load(e.target.files[0])
                e.target.value = ''
              }}
            />
            <button className="drop" onClick={() => filePicker.current?.click()}>
              <Upload />
              <strong>{source?.file?.name || t('Загрузить файл', 'Upload file')}</strong>
              <small>{t('Фото, видео или JSON', 'Image, video or JSON')}</small>
            </button>
            <div className="examples-title">{t('Примеры', 'Examples')}</div>
            <div className="examples">
              {examples.map((ex, i) => (
                <button
                  title={exampleNames[i]}
                  key={ex}
                  aria-pressed={source?.id === base + 'examples/' + ex}
                  onClick={() => void load(ex)}
                >
                  <img src={base + 'examples/' + ex} alt={exampleNames[i]} />
                </button>
              ))}
            </div>
          </section>
          <Controls
            s={settings}
            set={patch}
            aspect={aspect}
            t={t}
            reset={reset}
            video={!!video}
            locked={locked}
          />
        </div>
        <div className="auto">
          {locked ? (
            <span>
              <Check /> {t('Сохранённая позиция', 'Saved position')}
            </span>
          ) : (
            <>
              <Toggle value={live} onChange={auto} label={t('Автообновление', 'Live preview')} />
              {!live && (
                <button
                  className="primary"
                  onClick={() => {
                    apply({ ...settings })
                    openDrawer(false)
                  }}
                >
                  <RefreshCcw />
                  {t('Создать мозаику', 'Generate mosaic')}
                </button>
              )}
            </>
          )}
        </div>
      </aside>
      <main>
        <Viewer
          original={original}
          mosaic={mosaic}
          t={t}
          locked={locked}
          result={result}
          sourceKey={source?.id || ''}
          copy={() => void exportFile('copy')}
          progress={busy}
          cancel={() => {
            converter.stop()
            report(undefined)
            auto(false)
            if (result) apply(result.s)
          }}
        />
        {video && (
          <VideoBar video={video} key={source?.id} t={t} duration={source?.duration ?? video.duration} />
        )}
        <Stats t={t} result={result} />
        <div className="mobile bar">
          <button onClick={() => filePicker.current?.click()}>
            <Upload />
            {t('Загрузить', 'Upload')}
          </button>
          <button onClick={() => openDrawer(true)}>
            <SlidersHorizontal />
            {t('Настройки', 'Settings')}
          </button>
        </div>
      </main>
      {drag && (
        <div className="dragging">
          <Upload />
          {t('Отпустите файл здесь', 'Drop your file here')}
        </div>
      )}
      {message && (
        <button className="toast" role="status" onClick={() => notify('')}>
          {message}
          <X />
        </button>
      )}
      {job && (
        <div className="shade">
          <section className="job" role="dialog" aria-modal="true">
            <h2>
              <Film />
              {t('Экспорт видео', 'Exporting video')}
              <b>{Math.floor(job.ratio * 100)}%</b>
            </h2>
            <progress value={job.ratio} max={1} />
            <div className="between">
              <span>{job.speed.toFixed(1)} FPS</span>
              <span>
                {t('Осталось ≈ ', 'Remaining ≈ ')}
                {clock(job.eta)}
              </span>
            </div>
            <button onClick={() => abort.current?.abort()}>
              <X />
              {t('Отменить', 'Cancel')}
            </button>
          </section>
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
