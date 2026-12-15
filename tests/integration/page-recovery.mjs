// The offline Anna fixture always returns five pages, with two independent points on slide two.
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { runHost } from './host.mjs'

for (const target of [7, 4, 6, 10]) {
  await runHost(false, 'generate', async ({ frame, shot, usage }) => {
    const button = name => frame.getByRole('button', { name, exact: typeof name === 'string' })
    const canvas = frame.getByRole('group', { name: '幻灯片画布' })
    const review = frame.getByRole('region', { name: '已生成的页面' })
    await button(/AI 新建/).click()
    await frame.getByLabel('主题或材料').fill('门店升级试点完成 80%，收银复核跨店退款，库存检查实物库存。')
    await frame.getByLabel('页数').fill(String(target))
    await button('生成 ' + target + ' 页演示文稿').click()

    if (target === 10) {
      await expect(review).toContainText('已生成 5 页，目标 10 页')
      assert.equal(usage.length, 1)
      await button('继续生成剩余 5 页').click()
    } else if (target === 7) {
      await expect(review).toContainText('已生成 5 页，目标 7 页')
      await expect(button('继续生成剩余 2 页')).toBeEnabled()
      await review.getByText('查看已生成的标题').click()
      await expect(review.getByRole('listitem')).toHaveCount(5)
      await review.scrollIntoViewIfNeeded()
      await shot('pages-short')
      await button('使用全部 5 页').click()
    } else if (target === 4) {
      await expect(review).toContainText('已生成 5 页，目标 4 页')
      await expect(button('使用所选 5 页')).toBeDisabled()
      await expect(review.getByRole('checkbox', { name: /门店升级试点/ })).toBeDisabled()
      await expect(review.getByRole('checkbox', { name: /先解决退款问题/ })).toBeDisabled()
      await review.getByRole('checkbox', { name: /先验证关键业务/ }).uncheck()
      await expect(button('使用所选 4 页')).toBeEnabled()
      await review.scrollIntoViewIfNeeded()
      await shot('pages-over')
      await button('使用所选 4 页').click()
    }

    const count = target === 7 ? 5 : target
    await expect(button('导出 PPTX')).toBeEnabled()
    await expect(button(/^第 \d+ 页$/)).toHaveCount(count)
    await expect(canvas).toContainText('门店升级试点')
    await button('第 2 页').click()
    if (target === 6) {
      await expect(canvas).toContainText('复核跨店退款')
      await expect(canvas).not.toContainText('检查实物库存')
      await button('第 3 页').click()
      await expect(canvas).toContainText('检查实物库存')
      await expect(canvas).not.toContainText('复核跨店退款')
      await shot('pages-split')
    } else {
      await expect(canvas).toContainText(target === 4 ? '店长只需核对差异' : '先验证关键业务')
    }
    await button('第 ' + count + ' 页').click()
    await expect(canvas).toContainText('先解决退款问题')
    assert.equal(usage.length, target === 10 ? 2 : 1, 'Only explicit continuation can trigger another completion')
    console.log('PASS requested', target, 'pages, received 5, opened', count, 'pages with', usage.length, 'completion(s)')
  })
}
