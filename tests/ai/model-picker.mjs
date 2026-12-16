// npm run build && node tests/ai/model-picker.mjs
// Serve the built app and a synthetic Anna bridge entirely from Playwright.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'

const origin = 'http://127.0.0.1:5184'
const models = ['mock-writer', 'mock-editor'].map(modelName => ({
  modelName, displayName: modelName, serviceTypes: ['text'], isUserPreferred: false,
  capabilities: {
    supportsStructuredOutput: true, supportsVision: false, maxOutputTokens: 8192,
    thinking: { supported: true, efforts: ['low', 'medium', 'high'] },
  },
  pricing: { unit: 'per_million_tokens', inputCU: 2, outputCU: 4, costMultiplier: 1 },
}))
const title = '门店升级试点复盘'
const cover = { kind: 'cover', title, items: [] }
const points = ['收银', '库存', '退换', '对账', '交接'].map(label => ({
  kind: 'points', title: label + '检查', items: [{ label, detail: '由店长核对' + label + '记录。' }],
}))
const summary = { kind: 'summary', title: '下一步', items: [{ label: '行动', detail: '复核差异。' }] }
const calls = []
const catalogs = []
const errors = []
let failNextContinuation = false
let release
let started
const pending = new Promise(resolve => { release = resolve })
const received = new Promise(resolve => { started = resolve })

async function completion(request) {
  calls.push(request)
  const data = JSON.parse(request.messages[0].content)
  const rewrite = !!data.targets
  const split = data.totalPages === 11
  const resumed = split && data.firstPage > 1
  if (resumed && failNextContinuation) {
    failNextContinuation = false
    throw Error('Mock provider failure')
  }
  if (data.pageCount === 4) {
    started()
    await pending
    return { stopReason: 'endTurn', model: 'late-result', content: { type: 'text', text: '{}' }, _meta: { quotaConsumed: 49 } }
  }
  const model = split && !resumed ? 'mock-fallback' : request.modelPreferences.hints[0].name
  const result = rewrite
    ? [{ grantId: data.targets[0].grantId, value: '试点复盘' }]
    : { title, pages: resumed ? [...points.slice(0, 4), summary] : split ? [cover, ...points]
      : [cover, ...points.slice(0, 3), summary] }
  return {
    role: 'assistant', stopReason: 'endTurn', model,
    content: { type: 'text', text: JSON.stringify(result) },
    usage: { inputTokens: 80, outputTokens: 100, totalTokens: 180 },
    _meta: {
      quotaConsumed: split ? 0.75 : rewrite ? 0.25 : 0.5, latencyMs: 120,
      thinking: { requested: request.thinking, applied: true,
        effective: rewrite ? { enabled: false } : { enabled: true, effort: resumed ? 'low' : 'high' } },
    },
  }
}

const browser = await chromium.launch({ channel: process.env.SLIDEPATCH_BROWSER || 'chrome', headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1050 }, serviceWorkers: 'block' })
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
      body: 'export class AnnaAppRuntime { static async connect() { return { llm: { catalog: window.mockCatalog, complete: window.mockComplete } } } }',
    })
    if (url.pathname === '/index.html' || /^\/assets\/[\w.-]+\.(js|css|woff2?)$/.test(url.pathname)) {
      return route.fulfill({ path: 'bundle' + url.pathname })
    }
    return route.abort()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.exposeFunction('mockCatalog', options => { catalogs.push(options); return { models } })
  await page.exposeFunction('mockComplete', completion)
  const frame = page.frameLocator('iframe')
  const button = name => frame.getByRole('button', { name, exact: typeof name === 'string' })
  const canvas = frame.getByRole('group', { name: '幻灯片画布' })
  const model = frame.locator('select[aria-label="首选模型"]')
  const thinking = frame.locator('select[aria-label="思考强度"]')
  const home = async () => {
    await page.goto(origin)
    await frame.locator('[data-host="ready"]').waitFor()
    await expect(button(/AI 新建/)).toBeVisible()
  }
  async function preferences(name, effort) {
    await expect(model).toBeVisible()
    await expect(model.locator('option[value="mock-editor"]')).toHaveCount(1)
    await expect(model).toHaveValue(name)
    await expect(thinking).toBeVisible()
    await expect(thinking).toHaveValue(effort)
  }
  async function choose(name, effort) {
    await preferences('', 'default')
    await model.selectOption(name)
    for (const value of ['default', 'off', 'low', 'medium', 'high']) {
      await expect(thinking.locator('option[value="' + value + '"]')).toHaveCount(1)
    }
    await thinking.selectOption(effort)
    await preferences(name, effort)
  }
  async function generate(count) {
    await frame.getByRole('checkbox', { name: /Agent\s*设计/ }).uncheck()
    await frame.getByLabel('主题或材料').fill(title + '，复核收银、库存、退换、对账和交接记录。')
    await frame.getByLabel('听众').fill('区域负责人')
    await frame.getByLabel('页数', { exact: true }).fill(String(count))
    await button('生成 ' + count + ' 页演示文稿').click()
  }
  async function selectTitle() {
    await canvas.locator('[data-shape]').filter({ hasText: title }).click()
    await button('改写整个文本框').click()
    await expect(model).toBeEnabled()
    await frame.getByRole('checkbox', { name: /Agent\s*设计/ }).uncheck()
    await expect(frame.getByPlaceholder(/精简表达/)).toBeVisible()
  }
  async function verifyCall(count, preferred, effort, actual, charge) {
    assert.equal(calls.length, count)
    const request = calls.at(-1)
    assert.deepEqual(request.modelPreferences?.hints, [{ name: preferred }])
    assert.deepEqual(request.thinking, effort)
    const main = frame.locator('main')
    await expect(main).toContainText(actual, { useInnerText: true })
    await expect(main).toContainText(charge, { useInnerText: true })
  }

  await mkdir('tmp/ai', { recursive: true })
  await home()
  await button(/AI 新建/).click()
  await choose('mock-writer', 'high')
  assert.equal(calls.length, 0)
  await frame.getByLabel('主题或材料').fill('为区域负责人制作门店升级试点复盘。说明收银、库存和跨店退换的风险。')
  await frame.getByLabel('听众').fill('区域负责人')
  await frame.getByLabel('页数', { exact: true }).fill('5')
  await frame.getByText('模型与计费', { exact: true }).click()
  await expect(frame.getByText(/每百万 Token 输入 2 CU，输出 4 CU/)).toBeVisible()
  await page.screenshot({ path: 'tmp/ai/model-create.png' })
  await generate(5)
  await expect(button('第 5 页')).toBeVisible()
  await verifyCall(1, 'mock-writer', { effort: 'high' }, 'mock-writer', /0\.50*\s*CU/i)

  await selectTitle()
  await choose('mock-editor', 'off')
  await frame.getByPlaceholder(/精简表达/).fill('精简标题')
  await page.screenshot({ path: 'tmp/ai/model-rewrite.png' })
  await button('生成建议').click()
  await expect(button('确认 1 项')).toBeVisible()
  await expect(canvas.getByText('试点复盘', { exact: true })).toBeVisible()
  await verifyCall(2, 'mock-editor', false, 'mock-editor', /0\.250*\s*CU/i)

  // Reopen the app with the same local storage, then inspect a different draft.
  await home()
  await button(/试用示例/).click()
  await selectTitle()
  await preferences('mock-editor', 'off')
  await home()
  await button(/AI 新建/).click()
  await preferences('mock-writer', 'high')
  assert.equal(calls.length, 2, 'Opening pickers or restoring preferences must not send a completion')

  // A different actual model is informative. Keep the first six slides and
  // send the same hint for the five remaining slides, with no retry.
  await generate(11)
  const review = frame.getByRole('region', { name: '已生成的页面' })
  await expect(button('第 11 页')).toBeVisible()
  await expect(review).toHaveCount(0)
  await verifyCall(4, 'mock-writer', { effort: 'high' }, 'mock-fallback', /1\.50*\s*CU/i)
  await page.screenshot({ path: 'tmp/ai/model-route.png' })
  await button('第 6 页').click()
  await expect(canvas).toContainText('交接检查')
  // A provider error does stop the next job. Refresh finds the preferred model has disappeared.
  // Replace it without resending the first six slides or changing the brief.
  await home()
  await button(/AI 新建/).click()
  await preferences('mock-writer', 'high')
  failNextContinuation = true
  await generate(11)
  await expect(review).toContainText('已生成 6 页，目标 11 页')
  assert.equal(calls.length, 6)
  await page.screenshot({ path: 'tmp/ai/model-pause.png' })
  models.shift()
  await button('刷新模型目录').click()
  await expect(button('继续生成剩余 5 页')).toBeDisabled()
  await expect(frame.getByText(/上次选择的模型不在目录中/)).toBeVisible()
  await model.selectOption('mock-editor')
  await thinking.selectOption('low')
  await expect(frame.getByLabel('主题或材料')).toBeDisabled()
  await button('继续生成剩余 5 页').click()
  await expect(button('第 11 页')).toBeVisible()
  await verifyCall(7, 'mock-editor', { effort: 'low' }, 'mock-editor', /1\.50*\s*CU/i)
  const last = JSON.parse(calls.at(-1).messages[0].content)
  assert.equal(last.firstPage, 7)
  assert.equal(last.pageCount, 5)
  assert.equal(last.material, JSON.parse(calls.at(-2).messages[0].content).material)
  await button('第 6 页').click()
  await expect(canvas).toContainText('交接检查')
  await page.screenshot({ path: 'tmp/ai/model-resume.png' })

  // A late reply after stopping must not attach to a new task.
  await home()
  await button(/AI 新建/).click()
  await preferences('mock-editor', 'low')
  await generate(4)
  await received
  await button('停止等待').click()
  await button('返回首页').click()
  await button(/AI 新建/).click()
  await preferences('mock-editor', 'low')
  const metered = page.waitForEvent('console', { predicate: msg => msg.text().includes('"quotaConsumed":49') })
  release()
  await metered
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await expect(frame.locator('main')).not.toContainText('late-result')
  // Filter a larger catalog and confirm a mandatory model never offers Off.
  models.push(...Array.from({ length: 10 }, (_, i) => ({
    modelName: 'long-' + i, displayName: '专用推理 ' + i,
    capabilities: { thinking: { supported: true, mandatory: true, efforts: ['medium'] } },
  })))
  await button('刷新模型目录').click()
  await button('搜索模型').click()
  await frame.getByLabel('筛选模型').fill('专用推理 9')
  await expect(model.locator('option[value="long-3"]')).toHaveCount(0)
  await model.selectOption('long-9')
  await expect(thinking).toHaveValue('default')
  assert.deepEqual(await thinking.locator('option').evaluateAll(list => list.map(o => o.value)), ['default', 'medium'])
  await expect(frame.getByText('此模型始终开启思考。')).toBeVisible()
  assert.equal(calls.length, 8)
  assert.ok(catalogs.some(options => options?.serviceType === 'text'))
  assert.deepEqual(errors, [])
  console.log('PASS offline model picker, independent saved preferences, rerouting, provider failure, resume and cancellation, 8 mock calls')
} finally {
  await browser.close()
}
