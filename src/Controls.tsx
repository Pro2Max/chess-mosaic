import { useEffect, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  Settings2,
  SlidersHorizontal,
  Grid2x2,
  RotateCcw,
  Palette,
  Link2,
  Unlink,
  Clapperboard,
  Gauge,
  ChessKnight,
} from 'lucide-react'
import type { Settings, Translate } from './types'
import { sets } from './pieces'
import { defaults } from './types'

export const limit = (n: number) => Math.max(4, Math.min(256, Math.round(n)))
export function proportional(length: number, aspect: number) {
  return aspect >= 1
    ? { cols: length, rows: limit(length / aspect) }
    : { cols: limit(length * aspect), rows: length }
}
export function Range({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  suffix = '',
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  suffix?: string
}) {
  return (
    <label className="range">
      <span>{label}</span>
      <output>
        {value}
        {suffix}
      </output>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ backgroundSize: ((value - min) * 100) / (max - min) + '% 100%' }}
        onChange={(e) => onChange(+e.target.value)}
      />
    </label>
  )
}
export function Toggle({
  label,
  value,
  onChange,
}: {
  label: string
  value: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <button
      type="button"
      className="toggle"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
    >
      {label}
      <i />
    </button>
  )
}
function Dimension({
  value,
  label,
  onChange,
}: {
  value: number
  label: string
  onChange: (x: number) => void
}) {
  const [temp, setTemp] = useState(String(value))
  useEffect(() => setTemp(String(value)), [value])
  return (
    <input
      type="number"
      min={4}
      max={256}
      aria-label={label}
      value={temp}
      onChange={(e) => {
        setTemp(e.target.value)
        if (+e.target.value >= 4 && +e.target.value <= 256) onChange(limit(+e.target.value))
      }}
      onBlur={() => {
        const n = limit(+temp || value)
        setTemp(String(n))
        onChange(n)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}
function Fold({
  icon,
  title,
  children,
  open = false,
}: {
  icon: ReactNode
  title: string
  children: ReactNode
  open?: boolean
}) {
  return (
    <details open={open}>
      <summary>
        {icon}
        {title}
        <ChevronDown size={16} />
      </summary>
      <div className="stack">{children}</div>
    </details>
  )
}

export function Controls({
  s,
  set,
  t,
  aspect,
  video,
  locked,
  reset,
}: {
  s: Settings
  set: (p: Partial<Settings>) => void
  t: Translate
  aspect: number
  video: boolean
  locked: boolean
  reset: () => void
}) {
  const master = s.mode === 'masterpiece'
  const labels = [
    t('Пешка', 'Pawn'),
    t('Конь', 'Knight'),
    t('Слон', 'Bishop'),
    t('Ладья', 'Rook'),
    t('Ферзь', 'Queen'),
    t('Король', 'King'),
  ]
  const weights = [
    t('Яркость пикселей', 'Pixel luminance'),
    t('Средняя яркость', 'Mean luminance'),
    'SSIM',
    t('Границы Собеля', 'Sobel edges'),
    t('Локальный контраст', 'Local contrast'),
    t('Размытие', 'Multi-scale blur'),
  ]
  const colors = [
    t('Светлые поля', 'Light squares'),
    t('Тёмные поля', 'Dark squares'),
    t('Белые фигуры', 'White pieces'),
    t('Чёрные фигуры', 'Black pieces'),
  ]
  return (
    <>
      {!locked && (
        <section className="stack config">
          <h2>
            <Grid2x2 />
            {t('Режим', 'Mode')}
            <button className="icon end" title={t('Сбросить настройки', 'Reset settings')} onClick={reset}>
              <RotateCcw />
            </button>
          </h2>
          <div className="tabs modes">
            {(['classic', 'unlimited', 'masterpiece'] as const).map((mode, i) => (
              <button
                key={mode}
                aria-pressed={s.mode === mode}
                onClick={() => {
                  if (mode !== s.mode)
                    set({
                      mode,
                      ...(mode === 'masterpiece'
                        ? proportional(defaults.cols, aspect)
                        : { cols: 8, rows: 8 }),
                    })
                }}
              >
                {['Classic', 'Unlimited', 'Masterpiece'][i]}
              </button>
            ))}
          </div>
          {master ? (
            <>
              <div className="between">
                <span>{t('Размер доски', 'Board size')}</span>
                <button
                  className={'link ' + (s.auto ? 'active' : '')}
                  aria-pressed={s.auto}
                  title={t('Пропорции оригинала', 'Match source aspect ratio')}
                  onClick={() =>
                    set({ auto: !s.auto, ...(!s.auto ? proportional(Math.max(s.cols, s.rows), aspect) : {}) })
                  }
                >
                  {s.auto ? <Link2 /> : <Unlink />}
                  {t('Авто', 'Auto')}
                </button>
              </div>
              <div className="dims">
                <Dimension
                  label={t('Столбцы', 'Columns')}
                  value={s.cols}
                  onChange={(cols) => set({ cols, ...(s.auto ? { rows: limit(cols / aspect) } : {}) })}
                />
                <span>×</span>
                <Dimension
                  label={t('Строки', 'Rows')}
                  value={s.rows}
                  onChange={(rows) => set({ rows, ...(s.auto ? { cols: limit(rows * aspect) } : {}) })}
                />
              </div>
            </>
          ) : (
            <small>
              {s.mode === 'classic'
                ? t('8 × 8 · Строго по 16 фигур каждого цвета', '8 × 8 · Exactly 16 pieces per side')
                : t('8 × 8 · Любое сочетание фигур', '8 × 8 · Any combination of pieces')}
            </small>
          )}
          <label className="select">
            <span>{t('Кадрирование', 'Framing')}</span>
            <select value={s.fit} onChange={(e) => set({ fit: e.target.value as Settings['fit'] })}>
              <option value="crop">{t('Заполнить', 'Fill')}</option>
              <option value="contain">{t('Вписать', 'Fit')}</option>
            </select>
          </label>
        </section>
      )}
      {video && (
        <Fold open title={t('Видео', 'Video')} icon={<Clapperboard />}>
          <Range
            label={t('Частота кадров', 'Frame rate')}
            min={1}
            max={60}
            value={s.fps}
            onChange={(fps) => set({ fps })}
            suffix=" FPS"
          />
          <Range
            label={t('Стабильность', 'Stability')}
            min={0}
            max={100}
            value={s.stability}
            onChange={(stability) => set({ stability })}
            suffix="%"
          />
          <Toggle
            value={s.audio}
            onChange={(audio) => set({ audio })}
            label={t('Сохранить звук', 'Keep audio')}
          />
        </Fold>
      )}
      <Fold open title={t('Доска и фигуры', 'Board & pieces')} icon={<Palette />}>
        <label className="select">
          <span>{t('Набор фигур', 'Piece set')}</span>
          <select value={s.pieceSet} onChange={(e) => set({ pieceSet: e.target.value })}>
            {sets.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <div className="palette">
          {(['light', 'dark', 'white', 'black'] as const).map((key, i) => (
            <label key={key} title={colors[i]}>
              <input
                aria-label={colors[i]}
                type="color"
                value={s[key]}
                onChange={(e) => set({ [key]: e.target.value })}
              />
              {colors[i]}
            </label>
          ))}
        </div>
        <Range
          label={t('Масштаб фигур', 'Piece scale')}
          min={40}
          max={100}
          value={s.scale}
          onChange={(scale) => set({ scale })}
          suffix="%"
        />
      </Fold>
      {!locked && (
        <>
          {s.mode !== 'classic' && (
            <Fold title={t('Типы фигур', 'Piece types')} icon={<ChessKnight />}>
              {labels.map((label, i) => (
                <Toggle
                  key={label}
                  label={label}
                  value={s.enabled[i]}
                  onChange={(v) => set({ enabled: s.enabled.map((x, j) => (j === i ? v : x)) })}
                />
              ))}
            </Fold>
          )}
          <Fold title={t('Коррекция изображения', 'Image adjustments')} icon={<SlidersHorizontal />}>
            <Range
              label={t('Яркость', 'Brightness')}
              min={-100}
              max={100}
              value={s.brightness}
              onChange={(brightness) => set({ brightness })}
            />
            <Range
              label={t('Контрастность', 'Contrast')}
              min={-100}
              max={100}
              value={s.contrast}
              onChange={(contrast) => set({ contrast })}
            />
            <Range
              label={t('Гамма', 'Gamma')}
              min={0.2}
              max={3}
              step={0.05}
              value={s.gamma}
              onChange={(gamma) => set({ gamma })}
            />
            <Toggle value={s.invert} onChange={(invert) => set({ invert })} label={t('Инверсия', 'Invert')} />
            <Toggle
              value={s.threshold >= 0}
              onChange={(v) => set({ threshold: v ? 128 : -1 })}
              label={t('Чёрно-белый порог', 'Binary threshold')}
            />
            {s.threshold >= 0 && (
              <Range
                label={t('Порог', 'Threshold')}
                min={0}
                max={255}
                value={s.threshold}
                onChange={(threshold) => set({ threshold })}
              />
            )}
            <label className="select">
              {t('Дизеринг', 'Dithering')}
              <select
                value={s.dither}
                onChange={(e) => set({ dither: e.target.value as Settings['dither'] })}
              >
                <option value="none">{t('Нет', 'None')}</option>
                <option value="bayer">Bayer</option>
                <option value="floyd">Floyd–Steinberg</option>
              </select>
            </label>
          </Fold>
          <Fold title={t('Качество генерации', 'Generation quality')} icon={<Gauge />}>
            <div className="tabs">
              {(['fast', 'balanced', 'maximum'] as const).map((q) => (
                <button
                  className="capital"
                  key={q}
                  aria-pressed={q === s.quality}
                  onClick={() => set({ quality: q })}
                >
                  {q}
                </button>
              ))}
            </div>
            <Range
              label={t('Итерации оптимизации', 'Optimization passes')}
              min={0}
              max={50}
              value={s.iterations}
              onChange={(iterations) => set({ iterations })}
            />
          </Fold>
          <Fold title={t('Веса алгоритма', 'Matching weights')} icon={<Settings2 />}>
            {weights.map((label, i) => (
              <Range
                key={label}
                label={label}
                min={0}
                max={100}
                value={s.weights[i]}
                onChange={(v) => set({ weights: s.weights.map((x, j) => (j === i ? v : x)) })}
              />
            ))}
          </Fold>
        </>
      )}
      <a
        className="credits"
        target="_blank"
        rel="noreferrer"
        href={import.meta.env.BASE_URL + 'licenses/pieces.txt'}
      >
        {t('Лицензии наборов фигур', 'Piece set licenses')} ↗
      </a>
    </>
  )
}
