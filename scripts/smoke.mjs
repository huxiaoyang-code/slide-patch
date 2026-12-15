import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { chromium } from '@playwright/test'

// Use a fresh harness with no real model, even if the developer is logged in.
const portProbe = createServer().listen(0, '127.0.0.1')
await once(portProbe, 'listening')
const port = portProbe.address().port
await new Promise(resolve => portProbe.close(resolve))
const cli = spawn(process.execPath, [
  'node_modules/@anna-ai/cli/dist/cli.js', 'dev', '--no-watch',
  '--port', String(port), '--slug', 'slide-patch',
  '--mock-llm', 'fixtures/replies.jsonl',
], { windowsHide: true, env: { ...process.env, NO_COLOR: '1' } })
let browser
try {
  await new Promise((resolve, reject) => {
    let log = ''
    const timeout = setTimeout(() => reject(new Error('Local Anna host timed out')), 30000)
    cli.once('exit', code => {
      clearTimeout(timeout)
      reject(new Error('Local Anna host stopped: ' + code))
    })
    cli.once('error', reject)
    cli.stderr.on('data', chunk => process.stderr.write(chunk))
    cli.stdout.on('data', chunk => {
      log += chunk.toString()
      if (log.includes('http://localhost:' + port + '/')) {
        clearTimeout(timeout)
        if (!log.includes('mock (fixtures/replies.jsonl)')) return reject(new Error('Expected mock mode'))
        resolve()
      }
    })
  })
  browser = await chromium.launch({
    channel: process.env.SLIDEPATCH_BROWSER || 'chrome',
    headless: true,
  })
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  const origin = 'http://localhost:' + port
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === origin ? route.continue() : route.abort()
  })
  await page.goto(origin)
  const ready = page.frameLocator('iframe[src*="/anna-apps/slide-patch/dev/"]').locator('[data-host="ready"]')
  await ready.waitFor()
  const result = await ready.evaluate(async () => {
    const { AnnaAppRuntime } = await import('/static/anna-apps/_sdk/latest/index.js')
    const host = await AnnaAppRuntime.connect()
    const key = 'slidepatch-smoke'
    await host.storage.set({ key, value: '本地草稿' })
    const draft = await host.storage.get({ key })
    const answer = await host.llm.complete({
      messages: [{ role: 'user', content: { type: 'text', text: 'SLIDEPATCH_OFFLINE_CHECK' } }],
      maxTokens: 20,
    })
    return { draft: draft.value, text: answer.content.text, model: answer.model }
  })
  assert.deepEqual(result, { draft: '本地草稿', text: 'SLIDEPATCH_MOCK_OK', model: 'mock' })
  console.log('PASS: Anna iframe / SDK handshake / in-memory draft / offline model fixture')
} finally {
  await browser?.close()
  if (cli.exitCode === null) cli.kill()
}
