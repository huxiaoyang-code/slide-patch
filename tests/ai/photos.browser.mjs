// Build first with npm run build. This test serves every response in memory or
// from bundle/. No dev server, Anna credentials, model or image service required.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { chromium, expect } from '@playwright/test'
import JSZip from 'jszip'

const origin = 'http://127.0.0.1:5184'
const description = '试点门店的收银台和跨店退款核对单'
const detail = '请店长先用原订单核对退回商品与实收金额，再检查收银流水与库存回补记录是否一致，遇到差异时保留订单编号并交给区域负责人复查。'
assert.ok(detail.match(/\p{Script=Han}/gu).length > 48)
const plan = { title: '门店试点复盘', pages: [
  { kind: 'cover', title: '门店试点复盘', subtitle: '跨店退款与库存核对', items: [] },
  { kind: 'comparison', title: '跨店退款需要两处记录相互印证', items: [
    { label: '收银流水', detail: '核对原订单与退款金额。' },
    { label: '库存记录', detail: '确认退回商品已入库。' },
  ] },
  { kind: 'points', title: '收银台发现差异时如何处理', photoId: 'img2',
    items: [{ label: '保留核对依据', detail }] },
  { kind: 'timeline', title: '从门店核对到区域复查', items: [
    { label: '交班前', detail: '店长核对未结清的退款。' },
    { label: '交班后', detail: '区域负责人逐单复查差异。' },
  ] },
  { kind: 'summary', title: '先查清差异再扩大试点', items: [
    { label: '下一步', detail: '汇总未解决的订单，明确复查责任人。' },
  ] },
] }

const browser = await chromium.launch({ channel: process.env.SLIDEPATCH_BROWSER || 'chrome', headless: true })
try {
  const context = await browser.newContext({
    viewport: { width: 1500, height: 1040 }, acceptDownloads: true, serviceWorkers: 'block',
  })
  const errors = []
  const calls = []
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
      body: 'export class AnnaAppRuntime { static async connect() { return { llm: { complete: window.mockComplete } } } }',
    })
    if (url.pathname === '/index.html' || /^\/assets\/[\w.-]+\.(js|css|woff2?)$/.test(url.pathname)) {
      return route.fulfill({ path: 'bundle' + url.pathname })
    }
    return route.abort()
  })

  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.exposeFunction('mockComplete', request => {
    calls.push(request)
    return { role: 'assistant', stopReason: 'endTurn', content: { type: 'text', text: JSON.stringify(plan) } }
  })
  await page.goto(origin)
  const frame = page.frameLocator('iframe')
  const button = name => frame.getByRole('button', { name, exact: typeof name === 'string' })
  await frame.locator('[data-host="ready"]').waitFor()
  await button(/AI 新建/).click()
  await frame.getByLabel('主题或材料').fill('门店试点复盘，说明跨店退款、库存核对和差异复查流程。')
  await frame.getByLabel('听众').fill('区域负责人')
  await frame.getByLabel('页数').fill('5')

  // Unique aspect ratios make accidentally swapping the two pictures detectable.
  const files = await page.evaluate(() => [[480, 280], [290, 420]].map(([w, h], index) => {
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = index ? '#12645c' : '#204565'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#ffd081'
    ctx.fillRect(w / 5, h / 5, w * 0.6, h * 0.6)
    return canvas.toDataURL('image/png').split(',')[1]
  }))
  await frame.getByLabel('选择本地配图').setInputFiles(files.map((data, i) => ({
    name: 'private-fixture-' + i + '.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64'),
  })))
  const generate = button('生成 5 页演示文稿')
  await expect(frame.getByLabel('配图 1 页码')).toHaveValue('1')
  await expect(generate).toBeEnabled()
  await frame.getByLabel('配图 2 AI 配页').check()
  const input = frame.getByLabel('配图 2 图片说明')
  await expect(input).toBeVisible()
  await expect(generate).toBeDisabled()
  assert.equal(calls.length, 0)
  await input.fill(description)
  await expect(generate).toBeEnabled()
  await mkdir('tmp/ai', { recursive: true })
  await page.screenshot({ path: 'tmp/ai/photos-picker.png' })
  await generate.click()

  await expect.poll(() => calls.length).toBe(1)
  assert.equal(calls[0].messages.length, 1)
  const payload = JSON.parse(calls[0].messages[0].content)
  assert.equal(payload.pageCount, 5)
  assert.deepEqual(payload.photoGuide, { choices: [{ id: 'img2', description }], fixedPages: [1] })
  assert.doesNotMatch(JSON.stringify(calls[0]), /private-fixture|fakepath|file:\/\/|data:image|image\/png|iVBORw0KGgo/i)

  const canvas = frame.getByRole('group', { name: '幻灯片画布' })
  const image = canvas.locator('img')
  const embedded = new Map()
  for (const [number, width, height] of [[1, 480, 280], [3, 290, 420]]) {
    await button('第 ' + number + ' 页').click()
    await expect(image).toHaveJSProperty('naturalWidth', width)
    await expect(image).toHaveJSProperty('naturalHeight', height)
    embedded.set(number, (await image.getAttribute('src')).split(',')[1])
  }
  await expect(canvas).toContainText(detail)
  await page.screenshot({ path: 'tmp/ai/photos-body.png' })

  const download = page.waitForEvent('download')
  await button('导出 PPTX').click()
  const file = await download
  const zip = await JSZip.loadAsync(await readFile(await file.path()), { checkCRC32: true })
  assert.equal(zip.file(/^ppt\/slides\/slide\d+\.xml$/).length, 5)
  assert.equal(zip.file(/^ppt\/media\/[^/]+$/).length, 2)
  for (let i = 1; i <= 5; i++) {
    const xml = await zip.file('ppt/slides/slide' + i + '.xml').async('string')
    if (i === 3) assert.ok(xml.includes(detail), 'PPTX lost part of the long detail')
    assert.equal(xml.match(/<p:pic>/g)?.length ?? 0, Number(embedded.has(i)))
    if (!embedded.has(i)) continue
    const id = xml.match(/<a:blip r:embed="([^"]+)"/)[1]
    const rels = await zip.file('ppt/slides/_rels/slide' + i + '.xml.rels').async('string')
    const rel = rels.match(/<Relationship\s[^>]+>/g).find(tag => tag.includes('Id="' + id + '"'))
    assert.doesNotMatch(rel, /TargetMode="External"/)
    const target = rel.match(/Target="([^"]+)"/)[1]
    const bytes = await zip.file(posix.join('ppt/slides', target)).async('base64')
    assert.ok(bytes === embedded.get(i), 'Wrong picture on slide ' + i)
  }
  assert.equal(calls.length, 1)
  assert.deepEqual(errors, [])
  console.log('PASS offline photo placement, private inputs, complete long detail and five-page PPTX with one mock call')
} finally {
  await browser.close()
}
