import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { chromium, expect } from '@playwright/test'

export const grant = '11111111-5555-4666-8888-999999999999'
const plan = { title: '门店系统升级', pages: [
  { kind: 'cover', title: '门店升级试点', subtitle: '本周实施回顾', items: [] },
  { kind: 'points', title: '先验证关键业务', items: [
    { label: '收银', detail: '复核跨店退款' }, { label: '库存', detail: '检查实物库存' },
  ] },
  { kind: 'comparison', title: '店长只需核对差异', items: [
    { label: '升级前', detail: '人工核对清单' }, { label: '升级后', detail: '只看异常项' },
  ] },
  { kind: 'metrics', title: '大部分试点已完成', items: [
    { label: '门店升级进度', value: '80%', detail: '来自本周清单' },
  ] },
  { kind: 'summary', title: '先解决退款问题', items: [{ label: '下周', detail: '逐店复查' }] },
] }

function reply(contentIncludes, value) {
  return JSON.stringify({
    ns: 'llm', method: 'complete', match: { contentIncludes },
    result: { role: 'assistant', content: { type: 'text', text: JSON.stringify(value) }, model: 'mock', stopReason: 'endTurn' },
  })
}

// Keep the original single-call tests on their declared route, including on
// staging where catalog discovery automatically enables the design loop.
export async function basicMode(frame) {
  await expect(frame.getByLabel('首选模型', { exact: true })).toBeEnabled({ timeout: 15000 })
  await frame.getByRole('checkbox', { name: /Agent\s*设计/ }).uncheck()
}

export async function runHost(live, flow, test) {
  const dir = 'tmp/integration/' + (live ? 'staging' : 'offline')
  await mkdir(dir, { recursive: true })
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  const origin = 'http://localhost:' + port
  const mock = dir + '/replies.jsonl'
  // The CLI compares String(messages) with contentIncludes. Isolate
  // completions by host so arrays of chat messages cannot match the wrong case.
  if (!live) await writeFile(mock, (flow === 'generate' || flow === 'sources'
    ? reply('pageCount', plan)
    : reply('门店升级进度为', [{ grantId: grant, value: '门店升级进度为' }])) + '\n')
  const cli = spawn(process.execPath, [
    'node_modules/@anna-ai/cli/dist/cli.js', 'dev', '--no-watch', '--slug', 'slide-patch', '--port', String(port),
    ...live && flow === 'photos' ? ['--web', 'real'] : [],
    ...live ? ['--llm-account', 'https://staging.anna.partners'] : ['--mock-llm', mock],
  ], { windowsHide: true, env: { ...process.env, NO_COLOR: '1' } })
  let browser, page
  const usage = [], errors = []
  cli.stderr.on('data', () => {}) // Don't log credentials, session or provider details.
  try {
    await new Promise((resolve, reject) => {
      let output = ''
      const timeout = setTimeout(() => reject(Error('Local Anna host timed out')), 40000)
      cli.on('error', reject)
      cli.once('exit', code => { clearTimeout(timeout); reject(Error('Host stopped ' + code)) })
      cli.stdout.on('data', chunk => {
        output = (output + String(chunk)).slice(-8000)
        if (!output.includes(origin + '/')) return
        clearTimeout(timeout)
        if (!live && !output.includes('mock (' + mock + ')')) reject(Error('Mock fixture not active'))
        else resolve()
      })
    })
    browser = await chromium.launch({ channel: process.env.SLIDEPATCH_BROWSER || 'chrome', headless: true })
    page = await browser.newPage({ viewport: { width: 1750, height: 1050 }, acceptDownloads: true })
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', event => {
      const message = event.text()
      if (message.startsWith('SlidePatch usage ')) {
        usage.push(JSON.parse(message.slice('SlidePatch usage '.length)))
        console.log('Meter', usage.at(-1))
      }
    })
    page.setDefaultTimeout(7500)
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      const photo = live && flow === 'photos' && (
        url.origin === 'https://commons.wikimedia.org' || url.origin === 'https://upload.wikimedia.org' ||
        url.origin === 'https://5244841125c1e42784f5bda924751be6.r2.cloudflarestorage.com' ||
        /^https:\/\/(?:encrypted-tbn[0-3]\.gstatic\.com|tse[1-4]\.mm\.bing\.net)$/.test(url.origin))
      return url.origin === origin || photo ? route.continue() : route.abort()
    })
    const frame = page.frameLocator('iframe#app')
    const ready = async () => {
      await frame.locator('[data-host="ready"]').waitFor()
      await expect(frame.getByText('开始一份演示文稿')).toBeVisible()
    }
    await page.goto(origin)
    await ready()
    console.log('Anna host, iframe viewport', await frame.locator('main').evaluate(() => [innerWidth, innerHeight]))
    const shot = name => page.locator('iframe#app').screenshot({ path: dir + '/' + name + '.png' })
    await test({ page, frame, shot, dir, ready, usage })
    assert.deepEqual(errors, [])
    console.log('PASS: integrated app in Chrome ' + browser.version() + ', completions: ' + usage.length)
  } catch (error) {
    if (page) {
      console.log('Browser errors', errors.slice(0, 2))
      // Read only error rows on our local test dashboard. Never dump RPC data,
      // URLs, tokens, document text, or the dashboard's accessibility tree.
      const details = (await page.locator('.res-err').allTextContents()).at(-1) ?? ''
      console.log('Host diagnostics', details.match(/\b(?:HTTP \d+|[A-Z_]{4,50}|[a-z]+_[a-z_]+|transport|validation|fetch failed|credentials.mint failed|timeout|expired|not found|no PAT|messages|content|type|temperature|thinking|maxTokens|systemPrompt|provider|invalid|unsupported)\b/g)?.slice(0, 20))
      await page.locator('iframe#app').screenshot({ path: dir + '/failure.png', timeout: 2000 }).catch(() => {})
    }
    throw Error(String(error.message).split('ariaSnapshot')[0].slice(0, 750))
  } finally {
    if (usage.length) await writeFile(dir + '/' + flow + '-usage.json', JSON.stringify(usage))
    await browser?.close()
    if (cli.exitCode === null) cli.kill()
  }
}
