export type Settings = {
  mode: 'classic' | 'unlimited' | 'masterpiece'
  cols: number
  rows: number
  auto: boolean
  pieceSet: string
  light: string
  dark: string
  white: string
  black: string
  scale: number
  fit: 'crop' | 'contain'
  brightness: number
  contrast: number
  gamma: number
  invert: boolean
  threshold: number
  dither: 'none' | 'bayer' | 'floyd'
  weights: number[]
  quality: 'fast' | 'balanced' | 'maximum'
  iterations: number
  enabled: boolean[]
  stability: number
  fps: number
  audio: boolean
}

export const defaults: Settings = {
  mode: 'masterpiece',
  cols: 64,
  rows: 64,
  auto: true,
  pieceSet: 'mosaic',
  light: '#a6a8a9',
  dark: '#707274',
  white: '#ffffff',
  black: '#060709',
  scale: 100,
  fit: 'crop',
  brightness: 0,
  contrast: 0,
  gamma: 1,
  invert: false,
  threshold: -1,
  dither: 'none',
  weights: [34, 85, 12, 18, 8, 48],
  quality: 'balanced',
  iterations: 3,
  enabled: Array(6).fill(true),
  stability: 25,
  fps: 24,
  audio: true,
}
export type Translate = (ru: string, en: string) => string
