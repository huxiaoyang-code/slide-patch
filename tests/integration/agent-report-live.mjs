// Paid staging test. Run manually after npm run build:
// node tests/integration/agent-report-live.mjs
// One user instruction, no retries by this script. The agent may use several turns.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import JSZip from 'jszip'
import { runHost } from './host.mjs'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const source = await readFile('fixtures/external-20.pptx')
assert.equal(hash(source), 'cc7083326ad0a2ac791d1c5d2144d18ba85244e492e6fd706b5c56de5df8ed72',
  'Only the synthetic 20-slide report is permitted')
const original = await JSZip.loadAsync(source, { checkCRC32: true })
const part = 'ppt/slides/slide8.xml'
const originalXML = await original.file(part).async('string')
const oldText = '本周已完成系统升级的门店占比达到'
const newText = '门店升级进度为'
const name = 'SP_CASE_08_EDIT'
const command = '仅把绿色 80% 放大到 30pt，保留颜色和粗体，把它前面的说明精简成‘门店升级进度为’，其他全部保持原样。'
const model = 'qwen3.8-flash'

// Derive the only valid output from the known source XML. Preserve every byte
// outside the second run's contents and the third run's size attribute.
const boxes = originalXML.match(/<p:sp>[\s\S]*?<\/p:sp>/g).filter(xml => xml.includes('name="' + name + '"'))
assert.equal(boxes.length, 1)
const runs = boxes[0].match(/<a:r>[\s\S]*?<\/a:r>/g)
assert.equal(runs.length, 4)
assert(runs[1].includes('<a:t>' + oldText + '</a:t>'))
assert.match(runs[2], /sz="2000" b="1".*val="08795D".*<a:t>80%<\/a:t>/)
const expectedBox = boxes[0].replace(runs[1], runs[1].replace(oldText, newText))
  .replace(runs[2], runs[2].replace('sz="2000"', 'sz="3000"'))
const expected = Buffer.from(originalXML.replace(boxes[0], expectedBox))

await runHost(true, 'agent-report', async ({ page, frame, dir, shot, usage }) => {
  const report = { stage: 'import', model, command, selection: name, usage, screenshots: [], changed: [] }
  const path = file => dir + '/agent-report-' + file
  const button = name => frame.getByRole('button', { name, exact: true })
  const canvas = frame.locator('[aria-label="幻灯片画布"]')
  const box = canvas.locator('[data-shape="3"][aria-label^="' + name + '"]')
  const alerts = frame.locator('[role="alert"]:visible')
  const readRuns = target => target.locator('[data-paragraph] > span').evaluateAll(nodes => nodes.map(node => {
    const style = getComputedStyle(node)
    return { text: node.textContent, size: parseFloat(style.fontSize), color: style.color, weight: style.fontWeight }
  }))
  async function capture(label) {
    await shot('agent-report-' + label)
    if (await canvas.isVisible()) await canvas.screenshot({ path: path(label + '-slide.png') })
    report.screenshots.push({ label, runs: await readRuns(box), alerts: await alerts.allTextContents(),
      receipts: await frame.locator('details').filter({ hasText: /实际模型|次调用/ }).allTextContents() })
  }
  async function download(label) {
    const pending = page.waitForEvent('download', { timeout: 20000 })
    await button('导出 PPTX').click()
    const file = path(label + '.pptx')
    await (await pending).saveAs(file)
    return readFile(file)
  }
  try {
    await frame.getByLabel('选择 PPTX 文件').setInputFiles({
      name: 'external-20.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: source,
    })
    await button('第 8 页').click()
    await expect(box).toContainText('统计结果：' + oldText + '80%。')
    const before = await readRuns(box)
    assert.equal(before.length, 4)
    await capture('before')
    assert(source.equals(await download('before')), 'Unedited export differs from original')

    report.stage = 'selection'
    await box.click()
    await expect(button('改写整个文本框')).toBeVisible()
    const picker = frame.getByLabel('首选模型', { exact: true })
    await expect(picker).toBeEnabled({ timeout: 30000 })
    await expect(frame.getByRole('checkbox', { name: /Agent\s*设计/ })).toBeChecked()
    await expect(picker.locator('option[value="' + model + '"]:enabled')).toContainText('视觉')
    await picker.selectOption(model)
    const thinking = frame.getByLabel('思考强度', { exact: true })
    if (await thinking.locator('option[value="off"]:enabled').count()) await thinking.selectOption('off')
    report.thinking = await thinking.inputValue()
    await frame.getByLabel('修改要求').fill(command)
    await expect(frame.getByText(/将发送本页预览图.*只允许修改选区/)).toBeVisible()
    await capture('selection')

    report.stage = 'request'
    await frame.locator('body').evaluate(body => {
      window.diagnostics = []
      new MutationObserver(() => {
        const current = [...body.querySelectorAll('[role=status]')].map(s => s.textContent)
          .find(s => s.startsWith('正在修正'))
        if (current && current !== window.diagnostics.at(-1)) window.diagnostics.push(current)
      }).observe(body, { subtree: true, childList: true, characterData: true })
    })
    await button('生成建议').click()
    const apply = button('应用设计')
    await apply.or(alerts.filter({ hasNotText: /本页文字可能溢出/ }).first()).first().waitFor({ timeout: 190000 })
    if (!await apply.isVisible()) throw Error('No design proposal. See the recorded app alert.')
    report.stage = 'review'
    await expect(button('导出 PPTX')).toBeDisabled()
    await button('修改前').click()
    assert.deepEqual(await readRuns(box), before)
    await button('预览修改').click()
    await capture('preview')
    const preview = await readRuns(box)
    await expect(apply).toBeEnabled()
    await apply.click()
    await expect(button('导出 PPTX')).toBeEnabled()
    report.stage = 'accepted'
    await capture('after')
    const after = await readRuns(box)
    const result = await download('after')

    report.stage = 'verify'
    const zip = await JSZip.loadAsync(result, { checkCRC32: true })
    assert.deepEqual(Object.keys(zip.files).sort(), Object.keys(original.files).sort())
    for (const entry of Object.values(original.files)) {
      if (entry.dir) continue
      const from = await entry.async('nodebuffer')
      const to = await zip.file(entry.name).async('nodebuffer')
      if (!from.equals(to)) report.changed.push(entry.name)
    }
    const actual = await zip.file(part).async('nodebuffer')
    report.hashes = { source: hash(source), export: hash(result), expectedSlide8: hash(expected), actualSlide8: hash(actual) }
    assert.deepEqual(report.changed, [part], 'Only slide 8 may change')
    assert(expected.equals(actual), 'Slide 8 XML differs from the exact two-run patch')
    assert.deepEqual(preview, [before[0], { ...before[1], text: newText }, { ...before[2], size: 30 }, before[3]])
    assert.deepEqual(after, preview, 'Accepted edit differs from preview')
    await button('第 18 页').click()
    const duplicate = canvas.locator('[data-shape="3"][aria-label^="SP_CASE_18_EDIT"]')
    await expect(duplicate).toContainText(oldText)
    assert.deepEqual(await readRuns(duplicate), before)
    await capture('unchanged-18')
    report.stage = 'passed'
  } catch (error) {
    report.error = String(error.message).split('ariaSnapshot')[0].slice(0, 500)
    await capture('failure').catch(() => {})
    throw error
  } finally {
    report.diagnostics = await frame.locator('body').evaluate(() => window.diagnostics)
    await writeFile(path('result.json'), JSON.stringify(report, null, 2))
    console.log('Agent report', report.stage, path('result.json'))
  }
})
