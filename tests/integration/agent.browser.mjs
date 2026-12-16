// Run after the production build. This mock host has no live mode. All app
// resources come from bundle/ and all model responses are produced in memory.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
import JSZip from 'jszip'

const origin = 'http://127.0.0.1:5184'
const model = 'mock-vision'
const title = '古图识堤岛'
const label = '苏白二堤'
const detail = '两堤贯穿湖面，分隔水域形成层次'
const plan = { title, pages: [{ kind: 'points', title, items: [{ label, detail }] }] }
const compose = { tool: 'compose', objects: [
  { kind: 'text', ref: 's1-title', x: 40, y: 30, w: 500, h: 80, size: 40, color: '#163C42', bold: true },
  { kind: 'text', ref: 's1-i1-label', x: 40, y: 160, w: 500, h: 50, size: 24 },
  { kind: 'text', ref: 's1-i1-detail', x: 40, y: 245, w: 500, h: 60, size: 20 },
  { kind: 'ellipse', x: 700, y: 120, w: 100, h: 100, fill: '#408083' },
] }
const finish = { tool: 'finish' }
const calls = []
const errors = []

function respond(request) {
  const content = request.messages[0].content
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content
  const input = JSON.parse(blocks.find(b => b.type === 'text').text)
  const images = blocks.filter(b => b.type === 'image')
  calls.push({ input, images })
  switch (calls.length) {
    case 1: return plan
    case 2: return compose
    case 3: return finish
    case 4:
    case 5: {
      const target = input.objects.find(item => item.text === title)
      return { tool: 'patch', changes: [{ id: target.id, set: { fontSize: calls.length === 4 ? 46 : 44 } }] }
    }
    case 6: return finish
    default: throw Error('Unexpected agent call ' + calls.length)
  }
}

// Decode the model's actual attachments. Confirm the title got wider and
// then narrower, and every pixel below it stayed identical across revisions.
async function verifyImages(page) {
  const image = (i, name) => {
    const { input, images } = calls[i]
    assert.equal(images.length, input.attachments.length)
    const item = images[input.attachments.indexOf(name)]
    assert.ok(item, 'Missing ' + name + ' in call ' + (i + 1))
    assert.match(item.mimeType, /^image\/(png|jpeg)$/)
    return 'data:' + item.mimeType + ';base64,' + item.data
  }
  const original = image(2, '当前预览')
  for (const i of [3, 4, 5]) assert.ok(image(i, '原始页面') === original, 'The source image drifted')
  const previews = [original, image(4, '当前预览'), image(5, '当前预览')]
  const stats = await page.evaluate(async urls => {
    const widths = []
    let first, differences = 0
    for (const url of urls) {
      const img = new Image()
      img.src = url
      await img.decode()
      if (img.width < 960 || img.width / img.height !== 16 / 9) throw Error('Invalid slide resolution')
      const canvas = document.createElement('canvas')
      canvas.width = 960
      canvas.height = 540
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const dot = ctx.getImageData(750, 170, 1, 1).data
      if ([64, 128, 131].some((v, i) => Math.abs(dot[i] - v) > 10)) throw Error('Missing designed ellipse')
      const heading = ctx.getImageData(40, 30, 500, 80).data
      let extent = 0
      for (let i = 0; i < heading.length; i += 4) {
        if (heading[i] < 100 && heading[i + 1] < 120) extent = Math.max(extent, (i / 4) % 500)
      }
      widths.push(extent)
      const body = ctx.getImageData(0, 132, 960, 408).data
      first ??= body
      for (let j = 0; j < body.length; j++) if (body[j] !== first[j]) differences++
    }
    return { widths, differences }
  }, previews)
  const [initial, proposed, corrected] = stats.widths
  assert.ok(initial > 150 && initial < corrected && corrected < proposed, JSON.stringify(stats))
  assert.equal(stats.differences, 0)
}

const browser = await chromium.launch({ channel: process.env.SLIDEPATCH_BROWSER || 'chrome', headless: true })
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 }, acceptDownloads: true, serviceWorkers: 'block',
  })
  await context.routeWebSocket('**/*', socket => socket.close())
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) {
      errors.push('Unexpected external request')
      return route.abort()
    }
    if (url.pathname === '/') return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style><iframe src="/index.html"></iframe>',
    })
    if (url.pathname === '/static/anna-apps/_sdk/latest/index.js') return route.fulfill({
      contentType: 'text/javascript',
      body: 'export class AnnaAppRuntime { static async connect() { return { llm: { complete: window.complete, catalog: window.catalog } } } }',
    })
    if (url.pathname === '/index.html' || /^\/assets\/[\w.-]+\.(js|css|woff2?)$/.test(url.pathname)) {
      return route.fulfill({ path: 'bundle' + url.pathname })
    }
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', e => errors.push(e.message))
  await page.exposeFunction('catalog', () => ({ models: [{
    modelName: model, isUserPreferred: true,
    capabilities: { supportsVision: true, supportsStructuredOutput: true, maxOutputTokens: 8192 },
  }] }))
  await page.exposeFunction('complete', request => {
    let reply
    try { reply = respond(request) } catch (error) {
      errors.push(error.message)
      reply = { tool: 'blocked', reason: error.message }
    }
    return { model, role: 'assistant', stopReason: 'endTurn', content: { type: 'text', text: JSON.stringify(reply) },
      _meta: { quotaConsumed: 0, latencyMs: 1 } }
  })
  await page.goto(origin)
  const frame = page.frameLocator('iframe')
  const button = name => frame.getByRole('button', { name, exact: typeof name === 'string' })
  const canvas = frame.locator('[aria-label="幻灯片画布"]')
  const heading = canvas.locator('[data-shape]').filter({ hasText: title })
  const size = pt => expect(heading.locator('[data-viewport]')).toHaveCSS('font-size', pt + 'px')
  async function download(pt) {
    const pending = page.waitForEvent('download')
    await button('导出 PPTX').click()
    const file = await pending
    const zip = await JSZip.loadAsync(await readFile(await file.path()), { checkCRC32: true })
    assert.equal(zip.file(/^ppt\/slides\/slide\d+\.xml$/).length, 1)
    assert.equal(zip.file(/^ppt\/media\/[^/]+$/).length, 0)
    const xml = await zip.file('ppt/slides/slide1.xml').async('string')
    const objects = xml.match(/<p:sp\b[^>]*>[\s\S]*?<\/p:sp>/g)
    assert.equal(objects.length, 4)
    assert.match(xml, /<a:prstGeom prst="ellipse"/)
    for (const value of [title, label, detail]) assert.ok(xml.includes('<a:t>' + value + '</a:t>'))
    const text = objects.find(obj => obj.includes(title))
    assert.ok(text.includes('sz="' + pt * 100 + '"'))
    return objects
  }
  try {
    await frame.locator('[data-host="ready"]').waitFor()
    await button(/AI 新建/).click()
    await frame.getByLabel('主题或材料').fill([title, label, detail].join('\n'))
    await frame.getByLabel('页数', { exact: true }).fill('1')
    await expect(frame.getByRole('checkbox', { name: /Agent\s*设计/ })).toBeChecked()
    await button('生成 1 页演示文稿').click()
    await size(40)
    assert.equal(calls.length, 3)
    assert.equal(calls[0].input.pageCount, 1)
    assert.equal(calls[2].input.canFinish, true)
    assert.deepEqual(calls[2].input.previous, compose)
    const before = await download(40)

    await heading.click()
    const id = await heading.getAttribute('data-shape')
    await frame.getByLabel('修改要求').fill('放大标题')
    await button('生成建议').click()
    await expect(button('应用设计')).toBeEnabled()
    await expect(button('导出 PPTX')).toBeDisabled()
    assert.equal(calls.length, 6)
    assert.equal(calls[3].input.instruction, '放大标题')
    assert.deepEqual(calls[3].input.objects.filter(s => s.editable?.length).map(s => s.id), [id])
    for (const i of [4, 5]) {
      assert.equal(calls[i].input.canFinish, true)
      assert.deepEqual(calls[i].input.previous.changes, [{ id, set: { fontSize: i === 4 ? 46 : 44 } }])
    }
    await verifyImages(page)
    await size(44)
    await button('修改前').click()
    await size(40)
    await button('预览修改').click()
    await size(44)
    await button('应用设计').click()
    await expect(heading).toHaveAttribute('aria-pressed', 'true')
    const after = await download(44)
    assert.deepEqual(after, before.map(xml => xml.includes(title) ? xml.replaceAll('sz="4000"', 'sz="4400"') : xml))
    await button('撤销').click()
    await size(40)
    assert.deepEqual(await download(40), before)
    await button('重做').click()
    await size(44)
    assert.deepEqual(await download(44), after)
    assert.equal(calls.length, 6)
    assert.deepEqual(errors, [])
    console.log('PASS six offline calls, visual review and correction, unchanged body pixels, native PPTX, undo and redo')
  } catch (error) {
    console.error(errors, calls.map(({ input }) => ({ feedback: input.feedback, issues: input.mustFix })),
      await frame.getByRole('alert').allTextContents())
    throw error
  }
} finally {
  await browser.close()
}
