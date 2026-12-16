import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import JSZip from 'jszip'
import { basicMode, grant, runHost } from './host.mjs'

const mode = process.argv[2] ?? 'offline'
assert(['offline', 'staging-rewrite', 'staging-generate'].includes(mode))
const live = mode !== 'offline'
const file = 'fixtures/external-20.pptx'
if (mode === 'staging-rewrite') {
  const hash = createHash('sha256').update(await readFile(file)).digest('hex')
  assert.equal(hash, 'cc7083326ad0a2ac791d1c5d2144d18ba85244e492e6fd706b5c56de5df8ed72',
    'Use the synthetic external-20 fixture only')
}

const flows = live ? [mode.slice(8)] : ['rewrite', 'generate']
for (const flow of flows) await runHost(live, flow, async ({ page, frame, shot, dir, ready, usage }) => {
  const button = name => frame.getByRole('button', { name, exact: typeof name === 'string' })
  const click = name => button(name).click()
  const canvas = frame.getByRole('group', { name: '幻灯片画布' })
  const body = canvas.locator('[data-shape][aria-label^="SP_CASE_08_EDIT"]')
  const instruction = frame.getByPlaceholder(/精简表达/)
  async function download(name) {
    const request = page.waitForEvent('download', { timeout: 15000 })
    await click('导出 PPTX')
    const output = await request
    assert.match(output.suggestedFilename(), /\.pptx$/i)
    await output.saveAs(dir + '/' + name + '.pptx')
    const bytes = await readFile(dir + '/' + name + '.pptx')
    return JSZip.loadAsync(bytes, { checkCRC32: true })
  }
  const waitModel = async expected => {
    const error = frame.getByRole('alert').filter({ hasText: /请求|额度|拒绝|模型|格式|输出|大纲|AI|超时|生成|截断/ }).first()
    await expected.or(error).first().waitFor({ timeout: live ? 190000 : 10000 })
    if (!await expected.isVisible()) throw Error('Model response: ' + await error.innerText())
  }
  await shot('home')
  if (flow === 'rewrite') {
    await frame.locator('input[type=file]').setInputFiles(file)
    await click('第 8 页')
    await expect(body).toBeVisible()
    await expect(canvas.locator('img[src^="data:image/svg+xml"]')).toHaveCount(1)
    await body.click()
    await basicMode(frame)
    await click('设置保护')
    await click('80%')
    await expect(body.locator('[data-protected]')).toHaveText('80%')
    // Measure the two glyphs inside the real iframe. Translate to page mouse coordinates.
    const bounds = await page.locator('iframe#app').boundingBox()
    const [a,b] = await body.evaluate(box => {
      const locate = (offset, end) => {
        const nodes = document.createTreeWalker(box.querySelector('[data-paragraph]'), NodeFilter.SHOW_TEXT)
        let node
        while ((node = nodes.nextNode())) {
          if (offset < node.length) {
            const range = document.createRange()
            range.setStart(node, offset)
            range.setEnd(node, offset + 1)
            const r = range.getBoundingClientRect()
            return { x: r.left + r.width * (end ? 0.8 : 0.2), y: r.top + r.height / 2 }
          }
          offset -= node.length
        }
        throw Error('Missing text')
      }
      return [locate(5, false), locate(20, true)]
    })
    await page.mouse.move(bounds.x + a.x, bounds.y + a.y)
    await page.mouse.down()
    await page.mouse.move(bounds.x + b.x, bounds.y + b.y, { steps: 12 })
    await page.mouse.up()
    await expect(body.locator('[data-highlight]')).toHaveText('本周已完成系统升级的门店占比达到')
    await page.keyboard.press('Control+k')
    await expect(instruction).toBeFocused()
    await expect(frame.getByLabel('附带同页上下文')).not.toBeChecked()
    const action = button('改写所选文字')
    await expect(action).toBeVisible()
    const [control, paper] = await Promise.all([action.boundingBox(), canvas.boundingBox()])
    assert(control.y + control.height <= paper.y, 'The command must never cover the slide')
    await shot('selection')
    if (!live) {
      await instruction.fill('越界测试')
      await click('生成建议')
      await expect(frame.getByText(/AI 返回了未授权/)).toBeVisible()
      await expect(body).toContainText('本周已完成')
      // The host fixture is static. Pin only the next local grant nonce in this offline test.
      await instruction.evaluate((_, nonce) => {
        const uuid = crypto.randomUUID.bind(crypto)
        crypto.randomUUID = () => { crypto.randomUUID = uuid; return nonce }
      }, grant)
    }
    await instruction.fill('请精简为「门店升级进度为」，只输出这七个字作为替换文字，不要补充数字或标点。')
    await click('生成建议')
    await waitModel(button('确认 1 项'))
    await expect(body).toContainText('统计结果：门店升级进度为80%。')
    await expect(button('导出 PPTX')).toBeDisabled()
    await click('修改前')
    await expect(body).toContainText('本周已完成')
    await click('预览修改')
    await shot('review')
    await click('确认 1 项')
    await click('撤销')
    await expect(body).toContainText('本周已完成')
    await click('重做')
    await expect(body).toContainText('门店升级进度为')
    await click('保存草稿')
    await expect(frame.getByText('已保存至最近草稿')).toBeVisible()
    await page.reload()
    await ready()
    await frame.locator('section button').first().click()
    await expect(body).toContainText('门店升级进度为')
    await expect(body.locator('[data-protected]')).toHaveText('80%')
    await click('第 18 页')
    await expect(canvas).toContainText('本周已完成系统升级的门店占比达到')
    await click('第 8 页')
    const saved = await download('edited')
    assert.equal(Object.keys(saved.files).length, 76)
    console.log('PASS: import, table preview, lock, pointer selection, Ctrl+K, review, accept, undo/redo, reload, download')
    if (!live) {
      // Mixed formatting must be approved separately. Keep the exported reference copy above unchanged.
      await body.click()
      await click('属性')
      await frame.getByLabel('修改属性').selectOption('text')
      const text = frame.getByRole('textbox', { name: '文字', exact: true })
      await text.fill('本周门店升级比例为80%。')
      await click('应用修改')
      await expect(button('确认 1 项')).toBeDisabled()
      await click('统一勾选范围内的格式并预览')
      await expect(body).toContainText('本周门店升级比例为80%。')
      await click('拒绝')
      await expect(body).toContainText('统计结果：门店升级进度为80%。')
      await expect(body.locator('[data-protected]')).toHaveText('80%')
      console.log('PASS: mixed-format edit requires permission and rejection preserves text')
    }
    await click('返回首页')
    await ready()
  }
  if (flow === 'generate') {
    await click(/AI 新建/)
    await basicMode(frame)
    await frame.getByLabel('主题或材料').fill('门店系统升级试点周报。本周已完成 80% 的门店升级。过去店长逐笔核对收银清单，现在系统自动比对，店长复查异常。下周重点核验跨店退款和库存同步。')
    await frame.getByLabel('听众').fill('区域负责人')
    await frame.getByLabel('页数').fill('5')
    await click('生成 5 页演示文稿')
    await waitModel(button('第 5 页'))
    await expect(canvas).toBeVisible()
    await shot('generated')
    const beforeTheme = usage.length
    await click('整稿配色')
    await click('深底')
    await click('应用到全部 5 页')
    await click('第 4 页')
    await shot('dark')
    assert.equal(usage.length, beforeTheme)
    const zip = await download('generated')
    const slides = zip.file(/^ppt\/slides\/slide\d+\.xml$/)
    assert.equal(slides.length, 5)
    for (const slide of slides) assert.match(await slide.async('string'), /<a:t>.+?<\/a:t>/)
    console.log('PASS: user material, AI plan, layout, native text on 5 slides, theme switch without second completion')
  }
  assert.equal(usage.length, !live && flow === 'rewrite' ? 2 : 1)
})
