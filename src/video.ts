import {
  BlobSource,
  BufferTarget,
  Conversion,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MP4,
  Mp4OutputFormat,
  Output,
  Quality,
  WEBM,
  WebMOutputFormat,
  canEncodeVideo,
} from 'mediabunny'

type Format = 'webm' | 'mp4'
export interface VideoOptions {
  fps: number
  format: Format
  audio: boolean
  width: number
  height: number
  signal: AbortSignal
  render: (source: CanvasImageSource) => Promise<HTMLCanvasElement>
  progress: (ratio: number, speed: number, eta: number) => void
  audioStatus?: (state: 'kept' | 'unsupported' | 'absent') => void
}

const quality = new Quality('high')
// Opus/AAC priming can put the first audio packet a few milliseconds before
// zero. Allow a common timeline offset to preserve the compressed track intact.
const copy = { shiftTolerance: 0.03 }
const formats: Format[] = ['webm', 'mp4']
const inputOf = (blob: Blob) => new Input({ source: new BlobSource(blob), formats: [MP4, WEBM] })
export async function videoDuration(file: File) {
  const input = inputOf(file)
  try {
    return await input.computeDuration()
  } finally {
    input.dispose()
  }
}
const outputFor = (format: Format) =>
  new Output({
    format: format === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat(),
    target: new BufferTarget(),
  })

async function encoder(format: Format, width: number, height: number, fps: number) {
  if (!globalThis.VideoEncoder || !globalThis.VideoDecoder) return
  const codecs = format === 'webm' ? (['vp9', 'vp8'] as const) : (['avc'] as const)
  for (const codec of codecs) {
    if (await canEncodeVideo(codec, { width, height, frameRate: fps, quality }).catch(() => false))
      return codec
  }
}

function recorderMime(format: Format) {
  if (!globalThis.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return
  const types =
    format === 'webm'
      ? ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      : ['video/mp4;codecs=avc1.42E01F', 'video/mp4']
  return types.find((type) => MediaRecorder.isTypeSupported(type))
}

export async function supportedFormats(width: number, height: number, fps: number): Promise<Format[]> {
  const supported = await Promise.all(
    formats.map(async (format) => !!((await encoder(format, width, height, fps)) || recorderMime(format))),
  )
  return formats.filter((_, i) => supported[i])
}

function checkSignal(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
}

function progressMeter(options: VideoOptions) {
  const start = performance.now()
  let last = -Infinity
  return (frames: number, ratio: number) => {
    const elapsed = (performance.now() - start) / 1000
    if (elapsed - last < 0.08 && ratio < 1) return
    last = elapsed
    const speed = frames / Math.max(0.001, elapsed)
    options.progress(ratio, speed, ratio > 0 ? Math.max(0, elapsed * (1 / ratio - 1)) : 0)
  }
}

function reportAudio(options: VideoOptions, conversion: Conversion) {
  if (!options.audio) return
  const kept = conversion.utilizedTracks.some((track) => track.isAudioTrack())
  const discarded = conversion.discardedTracks.some(({ track }) => track.isAudioTrack())
  options.audioStatus?.(kept ? 'kept' : discarded ? 'unsupported' : 'absent')
}

// Conversion decodes only a small queue of frames and applies frame-rate conversion
// before the worker is invoked. The encoder consumes each canvas before its reuse.
export async function encodeVideo(file: File, options: VideoOptions): Promise<Blob> {
  const { width, height, fps, format, signal } = options
  checkSignal(signal)
  const codec = await encoder(format, width, height, fps)
  const input = inputOf(file)
  try {
    const video = await input.getPrimaryVideoTrack()
    if (!video) throw new Error('Missing video track')
    if (!codec || !(await video.canDecode())) return await recordFallback(file, input, options)
    const output = outputFor(format)
    const source = document.createElement('canvas')
    const ctx = source.getContext('2d', { alpha: false })!
    const report = progressMeter(options)
    let count = 0
    const conversion = await Conversion.init({
      input,
      output,
      copy,
      tracks: 'primary',
      tags: {},
      showWarnings: false,
      audio: { discard: !options.audio },
      video: {
        codec,
        quality,
        frameRate: fps,
        keyFrameInterval: 2,
        processedWidth: width,
        processedHeight: height,
        allowTransformationMetadata: false,
        async process(sample) {
          checkSignal(signal)
          if (source.width !== sample.displayWidth) source.width = sample.displayWidth
          if (source.height !== sample.displayHeight) source.height = sample.displayHeight
          sample.draw(ctx, 0, 0)
          const canvas = await options.render(source)
          checkSignal(signal)
          count++
          return canvas
        },
      },
    })
    if (!conversion.isValid || !conversion.utilizedTracks.some((track) => track.isVideoTrack())) {
      return await recordFallback(file, input, options)
    }
    reportAudio(options, conversion)
    conversion.onProgress = (ratio) => report(count, Math.min(0.999, ratio))
    const cancel = () => {
      void conversion.cancel().catch(() => {})
    }
    checkSignal(signal)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await conversion.execute()
      checkSignal(signal)
      report(count, 1)
      return new Blob([output.target.buffer!], { type: 'video/' + format })
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  } catch (error) {
    checkSignal(signal)
    throw error
  } finally {
    input.dispose()
  }
}

function waitForFrame(video: HTMLVideoElement, event: 'loadeddata' | 'seeked', signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = (e?: Event) => {
      clearTimeout(timer)
      video.removeEventListener(event, finish)
      video.removeEventListener('error', finish)
      signal.removeEventListener('abort', finish)
      if (e?.type === event) resolve()
      else reject(new Error(video.error?.message || 'Video frame unavailable'))
    }
    const timer = setTimeout(finish, 15000)
    video.addEventListener(event, finish)
    video.addEventListener('error', finish)
    signal.addEventListener('abort', finish)
  })
}

// Older browsers can seek an HTML video and record the mosaic canvas. Capturing
// only completed frames avoids duplicate frames while the worker is busy.
async function recordFallback(file: File, input: Input, options: VideoOptions) {
  const { width, height, signal, fps, format } = options
  const mimeType = recorderMime(format)
  if (!mimeType) throw new Error('Video encoder unavailable')
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  const url = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })!
  const manual = typeof globalThis.CanvasCaptureMediaStreamTrack?.prototype.requestFrame === 'function'
  const stream = manual ? canvas.captureStream(0) : canvas.captureStream()
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
  const report = progressMeter(options)
  let recorder: MediaRecorder | undefined
  try {
    checkSignal(signal)
    const loaded = waitForFrame(video, 'loadeddata', signal)
    video.src = url
    await loaded
    // Container duration may include Opus padding; use the image track itself.
    const sourceTrack = (await input.getPrimaryVideoTrack())!
    const duration = (await sourceTrack.computeDuration()) - (await sourceTrack.getFirstTimestamp())
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Unknown video duration')
    const frames = Math.max(1, Math.round(duration * fps))
    const chunks: Blob[] = []
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12_000_000 })
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    let failed = false
    recorder.onerror = () => {
      failed = true
    }
    const stopped = new Promise<void>((resolve) => {
      recorder!.onstop = () => resolve()
    })
    for (let n = 0; n < frames; n++) {
      checkSignal(signal)
      if (n) {
        const ready = waitForFrame(video, 'seeked', signal)
        video.currentTime = n / fps
        await ready
      }
      const frame = await options.render(video)
      checkSignal(signal)
      if (!n) recorder.start(1000)
      ctx.drawImage(frame, 0, 0, width, height)
      if (manual) track.requestFrame()
      // Give the browser a paint cycle even on devices with a 30 Hz compositor.
      await new Promise((resolve) => setTimeout(resolve, 42))
      if (failed) throw new Error('Recording failed')
      report(n + 1, (0.95 * (n + 1)) / frames)
    }
    recorder.stop()
    await stopped
    checkSignal(signal)
    const blob = await retime(new Blob(chunks, { type: mimeType }), input, frames, options)
    report(frames, 1)
    return blob
  } finally {
    if (recorder?.state === 'recording') recorder.stop()
    track.stop()
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

// MediaRecorder timestamps are wall-clock time. Remux the compressed packets on
// the requested timeline so slow generation doesn't stretch the picture or audio.
async function retime(recording: Blob, input: Input, frames: number, options: VideoOptions) {
  const recorded = inputOf(recording)
  const output = outputFor(options.format)
  try {
    const track = await recorded.getPrimaryVideoTrack()
    const codec = await track?.getCodec()
    if (!codec || !track) throw new Error('No recorded video')
    const { packetCount } = await track.computePacketStats()
    if (!packetCount) throw new Error('No recorded frames')
    const source = new EncodedVideoPacketSource(codec)
    const frameDuration = frames / (options.fps * packetCount)
    output.addVideoTrack(source, { frameRate: 1 / frameDuration })
    const audio = await Conversion.init({
      input,
      output,
      copy,
      composable: true,
      tracks: 'primary',
      showWarnings: false,
      video: { discard: true },
      audio: { discard: !options.audio },
    })
    reportAudio(options, audio)
    await output.start()
    const decoderConfig = (await track.getDecoderConfig()) ?? undefined
    let i = 0
    for await (const packet of new EncodedPacketSink(track).packets()) {
      checkSignal(options.signal)
      const timestamp = i * frameDuration
      await source.add(
        packet.clone({ timestamp, duration: frameDuration }),
        i ? undefined : { decoderConfig },
      )
      if (i % 12 === 0) await audio.execute({ until: timestamp + frameDuration })
      i++
    }
    source.close()
    await audio.execute()
    await output.finalize()
    checkSignal(options.signal)
    return new Blob([output.target.buffer!], { type: 'video/' + options.format })
  } catch (error) {
    await output.cancel().catch(() => {})
    throw error
  } finally {
    recorded.dispose()
  }
}
