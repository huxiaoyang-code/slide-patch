import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'

const origin = 'http://127.0.0.1:5183'
const server = await createServer({
  server: { host: '127.0.0.1', port: 5183, strictPort: true },
})
let browser
try {
  await server.listen()
  const { selected, phrase } = await server.ssrLoadModule('/tests/shared/sample.ts')
  browser = await chromium.launch({ channel: process.env.SLIDEPATCH_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.setDefaultTimeout(5000)
  await page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort())
  await mkdir('tmp/canvas', { recursive: true })
  const shot = name => page.screenshot({ path: 'tmp/canvas/' + name + '.png', fullPage: true })
  const canvas = page.getByRole('group', { name: '幻灯片画布' })
  const shape = id => canvas.locator('[data-shape="' + id + '"]')
  const body = shape('s8-body')
  const selection = page.locator('#selection')
  const count = page.locator('#count')
  const cmd = page.getByLabel('模拟指令')
  const choose = n => page.getByRole('button', { name: '样稿 ' + n }).click()
  const check = value => expect(selection).toHaveText(JSON.stringify(value))

  // Derive mouse coordinates from glyph boxes, independently of the canvas hit tester.
  function point(box, paragraph, index, end = false) {
    return box.locator('[data-paragraph]').nth(paragraph).evaluate((element, { index, end }) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      let node
      while ((node = walker.nextNode())) {
        if (index < node.length) {
          const range = document.createRange()
          range.setStart(node, index)
          range.setEnd(node, index + 1)
          const rect = range.getBoundingClientRect()
          return { x: rect.left + rect.width * (end ? 0.8 : 0.2), y: rect.top + rect.height * 0.5 }
        }
        index -= node.length
      }
      throw new Error('Missing character')
    }, { index, end })
  }

  async function drag(start, end) {
    const a = await start
    const b = await end
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 10 })
    await page.mouse.up()
  }

  for (const width of [1260, 480]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(origin + '/tests/canvas/')
    await body.waitFor()
    await page.evaluate(() => document.fonts.ready)
    const start = point(body, 0, 5)
    const end = point(body, 0, 20, true)
    if (width === 1260) await drag(start, end)
    else await drag(end, start)
    await check([selected])
    await expect(body.locator('[data-highlight]')).toHaveText(phrase)
    await expect(body.locator('[data-protected]')).toHaveText('80%')
    await shot('selection-' + width)
    if (width === 1260) {
      await page.keyboard.down('Control')
      await page.keyboard.down('k')
      await page.keyboard.down('k')
      await page.keyboard.up('k')
      await page.keyboard.up('Control')
    } else {
      await canvas.getByRole('button', { name: '改写所选文字' }).click()
    }
    await expect(count).toHaveText('1')
    await expect(cmd).toBeFocused()
    await expect(page.locator('#request')).toHaveText(JSON.stringify([selected]))
    await expect(body.locator('[data-highlight]')).toHaveText(phrase)
    await cmd.press('Control+k')
    await expect(count).toHaveText('1')
    await choose(2)
    await expect(page.locator('#overflow')).toContainText('overflow')
    await shot('detail-' + width)
    console.log('PASS: exact drag, callback, blur and overflow at width', width)
  }
  // Keep the narrow layout for the smallest hit targets.
  await expect(page.locator('nav [tabindex], nav [data-protected]')).toHaveCount(0)
  await expect(shape('accent')).toHaveCSS('border-radius', '50%')
  await expect(shape('streak')).not.toHaveCSS('transform', 'none')
  const paper = await canvas.boundingBox()
  assert.ok(Math.abs(paper.width / paper.height - 4 / 3) < 0.01)
  const heading = shape('heading')
  const title = { slideId: 'demo', shapeId: 'heading' }
  const subtitle = { slideId: 'demo', shapeId: 'subtitle' }
  await heading.click()
  await check([title])
  await expect(canvas.getByRole('button', { name: '改写整个文本框' })).toBeVisible()
  const word = await point(heading, 0, 6)
  await page.mouse.dblclick(word.x, word.y)
  const sentence = { ...title, range: { start: 5, end: 12 } }
  await check([sentence])
  await expect(heading.locator('[data-highlight]')).toHaveText('下一步怎么做？')
  await shape('subtitle').focus()
  await page.keyboard.press('Control+Space')
  await check([sentence, subtitle])
  await page.keyboard.press('Meta+k')
  await expect(count).toHaveText('2')
  await expect(page.locator('#request')).toHaveText(JSON.stringify([sentence, subtitle]))
  await shape('subtitle').click({ modifiers: ['Control'] })
  await check([sentence])
  await canvas.click({ position: { x: 3, y: 4 } })
  await check([])
  await page.keyboard.press('Control+k')
  await expect(count).toHaveText('2')

  for (const [id, reason] of [['fixed', '内容已锁定'], ['chart', '仅保留原始图表']]) {
    await shape(id).click()
    await expect(canvas.getByRole('status')).toContainText(reason)
    await page.keyboard.press('Control+k')
    await expect(count).toHaveText('2')
  }
  console.log('PASS: thumbnail isolation, geometry, sentence, multi-select, blank, locks and read-only')

  const details = shape('details')
  const target = { slideId: 'demo', shapeId: 'details' }
  const first = '本周  🚀升级 80%。结果待复核。'
  await expect(details.locator('[data-protected]')).toHaveText(['80', '%', '80%'])
  await drag(point(details, 0, 4), point(details, 0, 6))
  await check([{ ...target, range: { start: 4, end: 6 } }])
  await page.keyboard.press('Shift+ArrowRight')
  await check([{ ...target, range: { start: 4, end: 7 } }])
  await page.keyboard.press('Shift+ArrowLeft')
  await check([{ ...target, range: { start: 4, end: 6 } }])
  await page.keyboard.press('Shift+ArrowLeft')
  await check([])
  await page.keyboard.press('Shift+ArrowRight')
  await check([{ ...target, range: { start: 4, end: 6 } }])
  await drag(point(details, 0, 1), point(details, 2, 1, true))
  const across = { ...target, range: { start: 1, end: first.length + 2 + 2 } }
  await check([across])
  await details.dispatchEvent('keydown', { key: 'k', ctrlKey: true, isComposing: true, bubbles: true })
  await details.dispatchEvent('keydown', { key: 'k', ctrlKey: true, repeat: true, bubbles: true })
  await expect(count).toHaveText('2')
  await drag(point(details, 0, 0), point(heading, 0, 4))
  await check([])
  await expect(canvas.getByRole('status')).toContainText('重新拖选')
  await page.keyboard.press('Control+k')
  await expect(count).toHaveText('2')
  console.log('PASS: emoji, grapheme extension, paragraph LF, protected spans, IME and cross-box rejection')

  await choose(3)
  await expect(page.locator('#overflow')).toHaveText('文字溢出 无')
  await expect(canvas.locator('[data-highlight], [data-protected]')).toHaveCount(0)
  await shape('s18-body').press('Enter')
  await check([{ slideId: 's18', shapeId: 's18-body' }])
  await page.keyboard.press('Escape')
  await check([])
  await choose(1)
  await body.press('Control+a')
  await check([{ ...selected, range: { start: 0, end: 25 } }])
  await shape('s8-bar').click({ modifiers: ['Meta'] })
  await page.keyboard.press('Control+k')
  await expect(count).toHaveText('2')
  await expect(canvas.getByRole('status')).toContainText('仅支持文本框')
  console.log('PASS: page identity, overflow reset, keyboard selection and mixed-target rejection')

  // Even a two-pixel move can cross an insertion boundary on a scaled page.
  const left = await point(body, 0, 14)
  const right = await point(body, 0, 14, true)
  const mid = (left.x + right.x) / 2
  await drag({ ...left, x: mid - 1 }, { ...right, x: mid + 1 })
  await check([{ ...selected, range: { start: 14, end: 15 } }])
  await drag(point(body, 0, 21), point(body, 0, 23, true))
  await check([{ ...selected, range: { start: 21, end: 24 } }])
  await expect(canvas.getByRole('status')).toContainText('已受保护')
  await page.keyboard.press('Control+k')
  await expect(count).toHaveText('2')
  await choose(2)
  const stop = await point(heading, 0, 4, true)
  await page.mouse.dblclick(stop.x, stop.y)
  await check([{ ...title, range: { start: 0, end: 5 } }])
  const startClick = await point(details, 0, 1)
  await page.mouse.click(startClick.x, startClick.y)
  await page.mouse.move(startClick.x, startClick.y)
  await page.mouse.down({ clickCount: 2 })
  const stopDrag = await point(details, 0, 7, true)
  await page.mouse.move(stopDrag.x, stopDrag.y, { steps: 4 })
  await page.mouse.up({ clickCount: 2 })
  await check([{ ...target, range: { start: 1, end: 8 } }])
  console.log('PASS: small moves, sentence punctuation and drag after a click')
  assert.deepEqual(errors, [])
  console.log('PASS:', await browser.version())
} finally {
  await browser?.close()
  await server.close()
}
