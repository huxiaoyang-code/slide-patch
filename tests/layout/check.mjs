import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const origin = 'http://127.0.0.1:5185'
const server = await createServer({ server: { host: '127.0.0.1', port: 5185, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: process.env.SLIDEPATCH_BROWSER || 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1560, height: 970 } })
  page.setDefaultTimeout(10000)
  await page.route('**/*', route =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  await mkdir('tmp/layout', { recursive: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(origin + '/tests/layout/preview.html')
  for (const [key, count] of [['sample', 6], ['dense', 10], ['sparse', 5]]) {
    await page.locator('[data-plan="' + key + '"]').click()
    const slides = page.locator('article')
    assert.equal(await slides.count(), count * 2)
    const overflow = await slides.evaluateAll(async sheets => {
      await document.fonts.ready
      return sheets.flatMap((sheet, i) => [...sheet.children].flatMap(el => {
        if (!el.textContent) return []
        const text = document.createRange()
        const b = el.getBoundingClientRect()
        // CSS pre-wrap allows trailing spaces to hang outside the line. Measure
        // visible words, including punctuation, and check line height separately.
        let excess = 0
        for (const word of el.textContent.matchAll(/\S+/gu)) {
          text.setStart(el.firstChild, word.index)
          text.setEnd(el.firstChild, word.index + word[0].length)
          const a = text.getBoundingClientRect()
          excess = Math.max(excess, b.left - a.left, b.top - a.top, a.right - b.right, a.bottom - b.bottom)
        }
        if (excess <= 1 && el.scrollHeight <= el.clientHeight + 1) return []
        return [[i % 2 ? 'dark' : 'light', el.dataset.id, el.textContent, excess]]
      }))
    })
    const warnings = await page.locator('aside p').allTextContents()
    console.log(key, count * 2, 'slides', warnings)
    errors.push(...overflow)
    if (key === 'sparse') {
      assert.equal(warnings.length, 2)
      warnings.forEach(w => assert.match(w, /第 3 页.*缺少数值/))
    } else errors.push(...warnings)
    await page.screenshot({ path: 'tmp/layout/' + key + '.png', fullPage: true })
    if (key === 'sample') {
      const first = await slides.nth(6).boundingBox()
      const second = await slides.nth(7).boundingBox()
      assert.ok(first && second)
      await page.screenshot({
        path: 'tmp/layout/metrics.png', fullPage: true,
        clip: { x: first.x, y: first.y, width: second.x + second.width - first.x, height: first.height },
      })
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
