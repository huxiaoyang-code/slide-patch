// Run with no arguments for local fixture data. "staging" opts into one short model request.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import JSZip from 'jszip'
import { basicMode, runHost } from './host.mjs'

const [mode, ...rest] = process.argv.slice(2)
assert(!rest.length && (mode === undefined || mode === 'staging'))
const live = mode === 'staging'
const count = live ? 6 : 5

await runHost(live, live ? 'red' : 'generate', async ({ page, frame, shot, dir, usage }) => {
  const button = name => frame.getByRole('button', { name, exact: typeof name === 'string' })
  const click = name => button(name).click()
  const canvas = frame.getByRole('group', { name: '幻灯片画布' })
  const hex = frame.getByLabel('主色 HEX 色值')
  const apply = '应用到全部 ' + count + ' 页'
  async function exported(name, color) {
    const save = page.waitForEvent('download', { timeout: 10000 })
    await click('导出 PPTX')
    const path = dir + '/' + name + '.pptx'
    await (await save).saveAs(path)
    const zip = await JSZip.loadAsync(await readFile(path), { checkCRC32: true })
    assert.equal(zip.file(/^ppt\/slides\/slide\d+\.xml$/).length, count)
    const copy = []
    for (let i = 1; i <= count; i++) {
      const xml = await zip.file('ppt/slides/slide' + i + '.xml').async('string')
      const expected = typeof color === 'function' ? color(i) : color
      assert(xml.includes('val="' + expected + '"'), 'Missing ' + expected + ' on ' + name + ' slide ' + i)
      assert.doesNotMatch(xml, /val="(?:006549|5BC69D|D7EDE2|112E27|FAF9F3)"/i)
      copy.push([...xml.matchAll(/<a:t>(.*?)<\/a:t>/gu)].map(m => m[1]))
    }
    return copy
  }
  await click(/AI 新建/)
  await basicMode(frame)
  const brief = frame.getByLabel('主题或材料')
  await brief.fill(live
    ? '做一份杭州秋游指南，整体采用红色系。用西湖、九溪和北山街举例，介绍适合步行的路线、沿途景色、拍照构图和出行准备。'
    : '做一份红色系门店试点周报，本周门店升级进度达到80%。')
  await frame.getByLabel('页数').fill(String(count))
  await expect(hex).toHaveValue('#C62828')
  await expect(button('红色系')).toHaveAttribute('aria-pressed', 'true')
  if (!live) {
    await frame.getByLabel('自定义主色').fill('#451987')
    await expect(hex).toHaveValue('#451987')
    await brief.fill('做一份蓝色系门店试点周报，门店升级80%。')
    await expect(hex).toHaveValue('#451987')
    await click('按描述配色')
    await expect(hex).toHaveValue('#245CB5')
    await brief.fill('红色系，门店升级80%。')
    await expect(hex).toHaveValue('#C62828')
  }
  await shot('red-brief')
  assert.equal(usage.length, 0)
  await click('生成 ' + count + ' 页演示文稿')
  const problem = frame.getByRole('alert').or(frame.getByRole('region', { name: '已生成的页面' }))
  await canvas.or(problem).first().waitFor({ timeout: live ? 190000 : 12000 })
  if (!await canvas.isVisible()) throw Error((await problem.allTextContents()).join(' '))
  await shot('red-cover')
  await click('第 2 页')
  await shot('red-body')
  const red = await exported('red', 'C62828')
  if (live) console.log('Title:', red[0][0])
  if (!live) {
    await click('整稿配色')
    await hex.fill('#5935A9')
    await shot('purple-preview')
    await click('取消')
    await click('整稿配色')
    await expect(hex).toHaveValue('#C62828')
    await hex.fill('5935a9')
    await click(apply)
    await expect(button('第 2 页')).toHaveAttribute('aria-current', 'page')
    assert.deepEqual(await exported('purple', '5935A9'), red)
    await click('撤销')
    await click('整稿配色')
    await expect(hex).toHaveValue('#C62828')
    await click('取消')
    await click('重做')
    await click('保存草稿')
    await expect(frame.getByText('已保存至最近草稿')).toBeVisible()
    await page.reload()
    await click(/门店系统升级/)
    await click('整稿配色')
    await expect(hex).toHaveValue('#5935A9')
    await click('深底')
    await expect(hex).toHaveValue('#5935A9')
    await click(apply)
    await shot('purple-dark')
    // Dark purple on a dark background uses a lighter marker on interior pages.
    assert.deepEqual(await exported('purple-dark', i => i === 1 || i === count ? '5935A9' : '6F50B4'), red)
  }
  assert.equal(usage.length, 1, 'No completions for color changes or exports')
  console.log('PASS', count, 'slides, red theme from the brief, native PPTX colors and exactly one model request')
})
