// Opt in explicitly. One paid search with a public keyword, no LLM or paid fetch.
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { runHost } from './host.mjs'

assert.deepEqual(process.argv.slice(2), ['staging'], 'Pass staging to run a metered image search')
await runHost(true, 'photos', async ({ frame, dir, shot, usage }) => {
  const button = name => frame.getByRole('button', { name, exact: true })
  await frame.getByRole('button', { name: /AI 新建/ }).click()
  await frame.getByLabel('主题或材料').fill('杭州漫游指南，帮我搜一下杭州西湖的图片。')
  await button('搜索并选择图片').click()
  const dialog = frame.getByRole('dialog', { name: '搜索图片' })
  await expect(dialog.getByLabel('搜图关键词')).toHaveValue('杭州西湖')
  await button('搜索').click()
  const status = dialog.getByRole('status')
  const problem = dialog.getByRole('alert')
  await status.or(problem).first().waitFor({ timeout: 90000 })
  if (await problem.isVisible()) throw Error(await problem.innerText())
  console.log(await status.innerText())
  const results = dialog.locator('article')
  assert(await results.count() > 0)
  const preview = results.locator('img')
  await expect.poll(() => preview.evaluateAll(images => images.filter(img => img.naturalWidth > 0).length),
    { timeout: 12000 }).toBeGreaterThan(0)
  await preview.evaluateAll(images => Promise.all(images.map(img => img.decode().catch(() => undefined))))
  await shot('search-zh')
  const direct = button('直接添加')
  await direct.first().click()
  await button('已添加').or(problem).first().waitFor({ timeout: 50000 })
  if (await problem.isVisible()) throw Error(await problem.innerText())
  await button('完成选图').click()
  const photo = frame.getByRole('img', { name: '配图 1' })
  await expect.poll(() => photo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0)
  await expect(frame.getByLabel('配图 1 页码')).toHaveValue('1')
  await shot('search-zh-picked')
  assert.equal(usage.length, 0)
  console.log('PASS Chinese query and public photo in', dir)
})
