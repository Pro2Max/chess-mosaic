// Run with node tests/video.mjs. Requires FFmpeg, FFprobe and Playwright Chromium.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const temp = mkdtempSync(join(tmpdir(), 'chess-mosaic-video-'))
const server = await createServer({
  configFile: false,
  cacheDir: 'node_modules/.vite-video-tests',
  server: { host: '127.0.0.1', port: 5198 },
  optimizeDeps: { include: ['mediabunny'], noDiscovery: true },
})
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  channel: process.env.CHROME_CHANNEL,
})
try {
  await server.listen()
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  await page.route('**/video-test.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<link rel="icon" href="data:,"><input type="file">',
    }),
  )
  await page.goto(server.resolvedUrls.local[0] + 'video-test.html')
  for (const ext of ['webm', 'mp4']) {
    const path = join(temp, 'input.' + ext)
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=320x180:r=24:d=2',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2:sample_rate=48000',
      '-c:v',
      ext === 'mp4' ? 'libx264' : 'libvpx-vp9',
      '-c:a',
      ext === 'mp4' ? 'aac' : 'libopus',
      path,
    ])
  }
  for (const fallback of [false, true]) {
    const formats = await page.evaluate(async (fallback) => {
      if (fallback) {
        for (const name of ['VideoEncoder', 'VideoDecoder', 'AudioEncoder', 'AudioDecoder']) {
          Object.defineProperty(window, name, { value: undefined })
        }
      }
      return (await import('/src/video.ts')).supportedFormats(512, 288, 12)
    }, fallback)
    assert.ok(formats.includes('webm'))
    for (const format of formats) {
      const source = join(temp, 'input.' + format)
      await page.locator('input').setInputFiles(source)
      const result = await page.evaluate(async (format) => {
        const { encodeVideo } = await import('/src/video.ts')
        const { Converter } = await import('/src/convert.ts')
        const { drawBoard } = await import('/src/pieces.ts')
        const { defaults } = await import('/src/types.ts')
        const settings = { ...defaults, cols: 32, rows: 18 }
        const worker = new Converter()
        const file = document.querySelector('input').files[0]
        const canvas = document.createElement('canvas')
        let frames = 0,
          audio,
          metrics,
          board,
          firstFrame
        const boards = new Set()
        const cancel = new AbortController()
        const options = {
          format,
          fps: 12,
          width: 512,
          height: 288,
          audio: true,
          signal: cancel.signal,
          audioStatus: (state) => (audio = state),
          progress: (...values) => (metrics = values),
          render: async (source) => {
            frames++
            board = await worker.solve(source, settings, board)
            boards.add(board.join(','))
            await drawBoard(canvas, board, settings, 16)
            if (!firstFrame) firstFrame = canvas.toDataURL('image/png').split(',')[1]
            return canvas
          },
        }
        const blob = await encodeVideo(file, options)
        worker.stop()
        const status = {
          frames,
          audio,
          metrics,
          firstFrame,
          unique: boards.size,
          bytes: Array.from(new Uint8Array(await blob.arrayBuffer())),
        }
        try {
          await encodeVideo(file, {
            ...options,
            render: async () => {
              cancel.abort()
              return canvas
            },
          })
          throw new Error('Cancellation failed')
        } catch (e) {
          if (e.name !== 'AbortError') throw e
        }
        return status
      }, format)
      const { bytes, firstFrame, ...info } = result
      const path = join(temp, 'output.' + format)
      writeFileSync(path, Buffer.from(bytes))
      const { streams, format: container } = JSON.parse(
        execFileSync('ffprobe', [
          '-v',
          'error',
          '-count_frames',
          '-show_streams',
          '-show_format',
          '-of',
          'json',
          path,
        ]).toString(),
      )
      const video = streams.find((stream) => stream.codec_type === 'video')
      const audio = streams.find((stream) => stream.codec_type === 'audio')
      console.log({
        fallback,
        format,
        ...info,
        video: video.codec_name,
        audioCodec: audio?.codec_name,
        count: video.nb_read_frames,
        duration: container.duration,
        bytes: bytes.length,
      })
      assert.equal(video.width, 512)
      assert.equal(video.height, 288)
      assert.ok(info.unique > 10)
      assert.ok(Math.abs(+container.duration - 2) < 0.12)
      assert.ok(Math.abs(+video.nb_read_frames - 24) <= 1)
      assert.ok(Math.abs(info.frames - 24) <= 1)
      assert.equal(info.audio, 'kept')
      assert.ok(audio)
      const packetHashes = (file) =>
        JSON.parse(
          execFileSync('ffprobe', [
            '-v',
            'error',
            '-select_streams',
            'a:0',
            '-show_packets',
            '-show_data_hash',
            'sha256',
            '-show_entries',
            'packet=data_hash',
            '-of',
            'json',
            file,
          ]).toString(),
        ).packets.map((packet) => packet.data_hash)
      // Ignore codec priming and tail padding at the two container boundaries.
      const inputAudio = packetHashes(source).slice(2, -2)
      const encodedAudio = packetHashes(path)
      assert.deepEqual(
        encodedAudio.slice(
          encodedAudio.indexOf(inputAudio[0]),
          encodedAudio.indexOf(inputAudio[0]) + inputAudio.length,
        ),
        inputAudio,
      )
      assert.equal(info.metrics[0], 1)
      assert.ok(info.metrics[1] > 0)
      assert.equal(info.metrics[2], 0)
      const png = join(temp, 'reference.png')
      writeFileSync(png, Buffer.from(firstFrame, 'base64'))
      const decode = (file) =>
        execFileSync('ffmpeg', [
          '-v',
          'error',
          '-i',
          file,
          '-frames:v',
          '1',
          '-pix_fmt',
          'rgb24',
          '-f',
          'rawvideo',
          '-',
        ])
      const reference = decode(png),
        actual = decode(path)
      assert.equal(actual.length, reference.length)
      const mae = actual.reduce((sum, value, i) => sum + Math.abs(reference[i] - value), 0) / actual.length
      assert.ok(mae < 12, 'Decoded first frame differs from the mosaic, MAE = ' + mae)
    }
    if (!fallback) {
      for (const fps of [1, 60]) {
        // Exercise the ends of the FPS slider and strip audio in a different container.
        const inputFormat = formats.includes('mp4') ? 'mp4' : 'webm'
        await page.locator('input').setInputFiles(join(temp, 'input.' + inputFormat))
        const bytes = await page.evaluate(async (fps) => {
          const { encodeVideo } = await import('/src/video.ts')
          const file = document.querySelector('input').files[0]
          const canvas = document.createElement('canvas')
          canvas.width = 160
          canvas.height = 90
          const ctx = canvas.getContext('2d')
          const blob = await encodeVideo(file, {
            format: 'webm',
            fps,
            width: 160,
            height: 90,
            audio: false,
            signal: new AbortController().signal,
            progress: () => {},
            render: async (frame) => {
              ctx.drawImage(frame, 0, 0, 160, 90)
              return canvas
            },
          })
          return Array.from(new Uint8Array(await blob.arrayBuffer()))
        }, fps)
        const path = join(temp, 'silent.webm')
        writeFileSync(path, Buffer.from(bytes))
        const { streams } = JSON.parse(
          execFileSync('ffprobe', [
            '-v',
            'error',
            '-count_frames',
            '-show_streams',
            '-of',
            'json',
            path,
          ]).toString(),
        )
        assert.equal(streams.length, 1)
        assert.equal(streams[0].codec_type, 'video')
        assert.equal(+streams[0].nb_read_frames, fps * 2)
      }
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
  rmSync(temp, { recursive: true, force: true })
}
