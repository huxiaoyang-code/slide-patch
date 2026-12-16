import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'

const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false } })
let browser
try {
  await server.listen()
  const origin = new URL(server.resolvedUrls.local[0]).origin
  browser = await chromium.launch({ channel: process.env.SLIDEPATCH_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    errors.push('external image')
    return route.abort()
  })
  await page.goto(origin + '/tests/canvas/')
  await page.evaluate(async () => (await import('/tests/canvas/observe.fixture.tsx')).mount())
  for (const [id, name] of [['map', '古图'], ['photo', '导入照片']]) {
    const shape = page.locator('#fixture').getByRole('button', { name, exact: true })
    await shape.click()
    await expect(shape).toHaveAttribute('aria-pressed', 'true')
    await shape.press('Control+k')
    await expect(page.locator('#observed')).toHaveText(JSON.stringify([{ slideId: 'page', shapeId: id }]))
  }
  const result = await page.evaluate(async () => {
    const { observePage } = await import('/src/canvas/observe.ts')
    const { frame } = await import('/tests/canvas/observe.fixture.tsx')
    const children = document.body.childElementCount
    const quick = await observePage(frame, { image: false })
    const unwrapped = structuredClone(frame)
    unwrapped.slide.shapes.find(s => s.id === 'title').noWrap = true
    const checks = await observePage(unwrapped, { image: false })
    if (!checks.issues.includes('title：文字溢出') || checks.issues.includes('title：末行孤字'))
      throw new Error('Imported no-wrap text must overflow horizontally instead of wrapping')
    const full = await observePage(frame)
    if (!full.image) throw new Error('No raster returned')
    const photo = new Image()
    photo.src = full.image
    await photo.decode()
    const canvas = document.createElement('canvas')
    canvas.width = photo.width
    canvas.height = photo.height
    const context = canvas.getContext('2d')
    context.drawImage(photo, 0, 0)
    function pixel(x, y) {
      return [...context.getImageData(Math.round(x * photo.width / frame.width),
        Math.round(y * photo.height / frame.height), 1, 1).data].slice(0, 3)
    }
    const colors = [
      pixel(30, 30), pixel(140, 30), pixel(216, 104),
      pixel(24, 170), pixel(60, 182), pixel(165, 194), pixel(244, 167), pixel(344, 194),
      pixel(480, 194), pixel(613, 312),
    ]
    let red = 0
    for (let x = 245; x < 270; x++) for (let y = 50; y < 80; y++) {
      const [r, g] = pixel(x, y)
      if (r - g > 80) red++
    }
    return { colors, red, quick, issues: full.issues, residual: document.body.childElementCount - children }
  })
  assert.equal(result.residual, 0)
  assert.deepEqual(result.quick, { issues: result.issues })
  assert.deepEqual(result.issues, ['edge：对象越界', 'title：末行孤字', 'short：文字溢出', 'blocked：缺少预览'])
  const white = [255, 255, 255], gray = [127, 127, 127], blue = [0, 0, 255]
  const expected = [blue, [255, 0, 0], blue, white, gray, gray, white, white, gray, [0, 0, 0]]
  assert.ok(result.colors.every((rgb, i) => rgb.every((value, j) => Math.abs(value - expected[i][j]) < 12)),
    JSON.stringify(result.colors))
  assert.ok(result.red > 20, 'The wrapped mixed-style final glyph should be red')
  assert.deepEqual(errors, [])
  console.log('PASS cropped and imported photo selection, local clean raster, text wrap, geometry and diagnostics')
} finally {
  await browser?.close()
  await server.close()
}
