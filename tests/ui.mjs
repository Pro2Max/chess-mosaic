// Requires Playwright and Chrome, ffmpeg and ffprobe on PATH. Optional SITE_URL points at a deployment.
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const server = process.env.SITE_URL ? null : await preview({ preview: { host: '127.0.0.1', port: 4188 } })
const url = process.env.SITE_URL || server.resolvedUrls.local[0]
const tmp = mkdtempSync(join(tmpdir(), 'mosaic-ui-'))
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
try {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 930 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const p = await ctx.newPage()
  p.setDefaultTimeout(9500)
  const errors = []
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(url)) errors.push('External request ' + r.url())
  })
  const find = (s) => p.locator(s)
  const click = async (s) => find(s).click()
  const wait = (ms) => p.waitForTimeout(ms)
  const title = (t) => click('[title="' + t + '"]')
  const button = (name) => p.getByRole('button', { name, exact: true }).click()
  const shot = async (name) => {
    if (process.env.SHOTS) await p.screenshot({ path: 'docs/' + name + '.png' })
  }
  const upload = (file) => find('input[type=file]').setInputFiles(file)
  const board = async (text) => {
    await p.getByText(text, { exact: true }).first().waitFor()
    await find('.art canvas').first().waitFor()
  }
  const exp = async (format) => {
    await click('.export')
    const [d] = await Promise.all([
      p.waitForEvent('download', { timeout: 30000 }),
      find('.menu button')
        .filter({ hasText: new RegExp(format, 'i') })
        .first()
        .click(),
    ])
    const file = join(tmp, d.suggestedFilename())
    await d.saveAs(file)
    return file
  }
  const slider = async (sel, n) =>
    find(sel).evaluate((el, n) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, n)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    }, n)
  await p.goto(url)
  await board('64 × 64')
  await p.evaluate(() => document.fonts.ready)
  console.log(url, 'First frame', await find('footer').innerText())
  await shot('studio')
  assert.equal(await find('a.github').getAttribute('href'), 'https://github.com/Pro2Max/chess-mosaic')
  await click('.lang')
  await button('Original')
  await button('Side by side')
  assert.equal(await find('.frame canvas').count(), 2)
  await button('Slider')
  const handle = await find('.divider').boundingBox()
  await p.mouse.move(handle.x + 1, handle.y + 100)
  await p.mouse.down()
  await p.mouse.move(handle.x + 105, handle.y + 100, { steps: 4 })
  await p.mouse.up()
  assert.ok(+(await find('.divider').getAttribute('aria-valuenow')) > 55)
  await title('Switch theme')
  await wait(350)
  await shot('compare')
  await button('Blur')
  await button('Mosaic')
  await title('Fullscreen')
  await title('Zoom in')
  await title('Zoom out')
  await p.mouse.move(600, 450)
  await p.mouse.wheel(0, -240)
  await p.mouse.down()
  await p.mouse.move(670, 500, { steps: 5 })
  await p.mouse.up()
  assert.match(await find('.transform').getAttribute('style'), /70px/)
  await title('Fit to window')
  await title('Reset zoom')
  await title('Exit fullscreen')
  await title('Switch theme')
  await wait(250)
  await title('Copy PNG')
  await find('.toast').waitFor()
  assert.equal(await p.evaluate(async () => (await navigator.clipboard.read())[0].types[0]), 'image/png')
  await click('.toast')
  for (const ex of ['Mountains', 'Saturn', 'Heart', 'Orbits', 'Tiger']) {
    await title(ex)
    await board(ex === 'Mountains' ? '64 × 51' : '64 × 64')
  }
  await button('Classic')
  await board('8 × 8')
  await find('details select').first().selectOption('cburnett')
  await wait(430)
  await shot('classic')
  assert.equal(await find('.facts span').nth(1).innerText(), '32 pcs')
  const fen = readFileSync(await exp('FEN'), 'utf8')
  assert.equal(fen.split(' ')[0].split('/').length, 8)
  const json = await exp('JSON')
  const data = JSON.parse(readFileSync(json))
  assert.deepEqual(
    Array.from({ length: 13 }, (_, i) => data.board.filter((n) => n === i).length),
    [32, 8, 2, 2, 2, 1, 1, 8, 2, 2, 2, 1, 1],
  )
  const svg = readFileSync(await exp('SVG'), 'utf8')
  assert.equal(svg.match(/<use /g).length, 32)
  const png = readFileSync(await exp('PNG'))
  assert.equal(png.readUint32BE(16), 4096)
  assert.equal(png.readUint32BE(20), 4096)
  await button('Unlimited')
  await wait(360)
  await upload(json)
  await find('.auto span').waitFor()
  assert.deepEqual(JSON.parse(readFileSync(await exp('JSON'))), data)
  await upload({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{"version":0}') })
  await p.getByText(/Cannot open/).waitFor()
  await click('.toast')
  await upload('tests/fixtures/astronaut.png')
  await button('Masterpiece')
  await board('64 × 64')
  await title('Match source aspect ratio')
  await find('[aria-label=Columns]').fill('27')
  await find('[aria-label=Rows]').fill('13')
  await board('27 × 13')
  await find('.config select').selectOption('contain')
  await find('details select').first().selectOption('chessnut')
  await slider('.palette input:nth-of-type(1) >> nth=0', '#88aa99')
  await slider('details:first-of-type input[type=range]', 85)
  for (const name of ['Piece types', 'Image adjustments', 'Generation quality', 'Matching weights']) {
    await p.getByText(name, { exact: true }).first().click()
  }
  await find('details .toggle').first().click()
  await find('details .toggle').filter({ hasText: 'Invert' }).click()
  await find('details .toggle').filter({ hasText: 'Binary threshold' }).click()
  await find('details select').last().selectOption('floyd')
  await find('details select').last().selectOption('bayer')
  await click('.capital:first-child')
  await click('.capital:last-child')
  await slider('details:last-of-type input[type=range] >> nth=1', 21)
  await wait(430)
  const changed = JSON.parse(readFileSync(await exp('JSON')))
  assert.equal(changed.settings.weights[1], 21)
  assert.equal(changed.settings.light, '#88aa99')
  assert.ok(!changed.board.some((n) => n === 1 || n === 7))
  await title('Reset settings')
  await board('64 × 64')
  await click('.auto .toggle')
  await button('Classic')
  await button('Generate mosaic')
  await board('8 × 8')
  await click('.auto .toggle')
  await button('Masterpiece')
  await board('64 × 64')
  await find('[aria-label=Columns]').fill('256')
  await find('.working').waitFor()
  await title('Cancel')
  await button('Generate mosaic')
  await board('256 × 256')
  await click('.auto .toggle')
  await find('[aria-label=Columns]').fill('32')
  await board('32 × 32')
  console.log('Image controls, exports, roundtrip, cancellation passed')
  for (const ext of ['mp4', 'webm']) {
    const file = join(tmp, 'in.' + ext)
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
      file,
    ])
    await upload(file)
    await p.getByText('in.' + ext, { exact: true }).waitFor()
    await board('32 × 18')
    await title('Play')
    await wait(320)
    await title('Pause')
    await title('Sound')
    await slider('.player input', 1.3)
    await slider('details:first-of-type input[type=range] >> nth=0', 12)
    await slider('details:first-of-type input[type=range] >> nth=1', 50)
    await wait(500)
    if (ext === 'mp4') {
      await click('.export')
      await find('.menu button').filter({ hasText: /MP4/ }).click()
      await button('Cancel')
      await find('.job').waitFor({ state: 'hidden' })
    }
    const out = await exp(ext)
    const streams = JSON.parse(
      execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', out]),
    ).streams
    assert.ok(streams.find((x) => x.codec_type === 'audio'))
    assert.equal(+streams.find((x) => x.codec_type === 'video').nb_read_frames, 24)
    console.log(
      'Decoded output',
      streams.map((x) => [x.codec_name, x.width, x.height, x.nb_read_frames]),
    )
  }
  await title('Tiger')
  await title('Reset settings')
  await board('64 × 64')
  await click('.lang')
  await p.setViewportSize({ width: 390, height: 844 })
  await wait(400)
  await shot('mobile')
  await button('Настройки')
  await wait(300)
  await title('Горы')
  await board('64 × 51')
  await button('Шторка')
  await button('Мозаика')
  await button('Настройки')
  await wait(300)
  await button('Classic')
  await board('8 × 8')
  await click('.upload .mobile')
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await click('.export')
  await find('.menu code').waitFor()
  await p.keyboard.press('Escape')
  assert.deepEqual(errors, [])
  console.log('Mobile and console checks passed')
} finally {
  await browser.close()
  await server?.close()
  rmSync(tmp, { recursive: true, force: true })
}
