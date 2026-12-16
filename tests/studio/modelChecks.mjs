import assert from 'node:assert/strict'
import { expect } from '@playwright/test'

export async function modelChecks(page) {
  const btn = name => page.getByRole('button', { name, exact: true })
  const click = name => btn(name).click()
  const shot = name => page.screenshot({ path: 'tmp/studio-model-' + name + '.png' })
  const model = page.getByLabel('首选模型', { exact: true })
  const thinking = page.getByLabel('思考强度')
  const stored = () => page.evaluate(() => Object.fromEntries(Object.keys(localStorage)
    .filter(key => key.startsWith('demo:model:')).map(key => [key.split(':').pop(), JSON.parse(localStorage[key])])))
  const openCreate = () => page.getByText('AI 新建', { exact: true }).click()
  const openBody = async () => {
    await page.getByText('试用示例').click()
    await click('第 8 页')
    await page.locator('[data-shape-id="s8-body"]').dblclick()
  }
  const brief = page.getByLabel('主题或材料')
  const prompt = page.getByLabel('修改要求')
  const receipts = page.locator('aside [data-warning]')
  await page.reload()
  await openCreate()
  await brief.fill('试点进度同步')
  await page.getByLabel('页数', { exact: true }).fill('17')
  await expect(model).toBeEnabled()
  await expect(model).toHaveValue('')
  await expect(thinking).toBeDisabled()
  assert.deepEqual(await stored(), {})
  await shot('picker')
  await page.getByText('模型与计费', { exact: true }).click()
  await model.selectOption('demo-sail')
  await expect(page.getByText(/价格未知/)).toBeVisible()
  await model.selectOption('demo-crane')
  await expect(page.getByText(/价格较低/)).toBeVisible()
  await click('搜索模型')
  const search = page.getByLabel('筛选模型')
  await search.fill('demo-cone')
  await search.press('Enter')
  await expect(model.locator('option')).toHaveCount(3) // default, active and search result
  await model.selectOption('demo-cone')
  await expect(page.getByText(/输入 4 CU，输出 12 CU/)).toBeVisible()
  await shot('details')
  await click('搜索模型')
  await search.fill('未匹配的关键词')
  await expect(page.getByText(/没有匹配的模型/)).toBeVisible()
  await expect(model).toHaveValue('demo-cone')
  await search.press('Escape')
  await expect(search).toHaveCount(0)
  assert.equal(await page.evaluate(() => window.fixture.log.generates.length), 0)
  await model.selectOption('')
  await click('生成 17 页演示文稿')
  await expect(receipts).toContainText('2 个模型 · 最近使用 demo-cone · 2.5 CU')
  await receipts.locator('summary').click()
  await expect(receipts).toContainText('第 11–17 页')
  await expect(receipts).toContainText('demo-sprout')
  await shot('auto')
  console.log('PASS searchable catalog, rates, no implicit submit and per-batch actuals')

  await page.reload()
  await openCreate()
  await brief.fill('门店系统升级')
  await model.selectOption('demo-cone')
  await thinking.selectOption('high')
  await click('生成 6 页演示文稿')
  await expect(receipts).toContainText('实际模型 demo-cone · 1.25 CU')
  const generated = await page.evaluate(() => window.fixture.log.generates[0])
  assert.doesNotMatch(JSON.stringify(generated), /choice|demo-cone|thinking/)
  await page.locator('[data-shape-id="s1-title"]').click()
  await prompt.fill('改写标题')
  await expect(model).toHaveValue('')
  await model.selectOption('demo-crane')
  await thinking.selectOption('off')
  await click('生成建议')
  await expect(receipts).toContainText('本次改写 · 实际模型 demo-crane · 0.25 CU')
  const saved = {
    generate: { modelName: 'demo-cone', thinking: 'high' },
    rewrite: { modelName: 'demo-crane', thinking: 'off' },
  }
  assert.deepEqual(await stored(), saved)
  const rewritten = await page.evaluate(() => window.fixture.log.rewrites[0])
  assert.doesNotMatch(JSON.stringify(rewritten), /choice|demo-crane|thinking/)
  await click('拒绝')
  await page.getByRole('button', { name: /^文稿详情/ }).click()
  await expect(receipts).toHaveCount(2)
  await expect(receipts.first()).toContainText('生成记录')
  await expect(receipts.last()).toContainText('最近一次改写')
  await page.reload()
  await openCreate()
  await expect(model).toHaveValue('demo-cone')
  await expect(thinking).toHaveValue('high')
  await click('返回首页')
  await openBody()
  await expect(model).toHaveValue('demo-crane')
  await expect(thinking).toHaveValue('off')
  await page.setViewportSize({ width: 390, height: 844 })
  await model.scrollIntoViewIfNeeded()
  await expect(model).toBeInViewport()
  await expect(thinking).toBeInViewport()
  await shot('narrow')
  await page.setViewportSize({ width: 1260, height: 800 })
  console.log('PASS separate remembered preferences, scoped controls, details and compact layout')

  await page.evaluate(() => {
    const { ai } = window.fixture.ports
    const rewrite = ai.rewrite
    ai.rewrite = async (request, options) => {
      const result = await rewrite(request)
      if (request.instruction === '慢请求') {
        await new Promise(resolve => { window.resumeSlow = resolve })
        options.onReport({ callId: 'late', model: '不应显示的旧模型', quotaConsumed: 999 })
      } else if (request.instruction === '无用量') {
        options.onReport({ callId: 'unknown' })
        throw Error('测试返回异常')
      } else {
        const requestedModel = options.choice.modelName
        options.onReport({ callId: 'reply', requestedModel, model: 'demo-sail', quotaConsumed: 90 })
        options.onReport({ callId: 'reply', requestedModel, model: 'demo-sprout', quotaConsumed: 0 })
      }
      return result
    }
  })
  await prompt.fill('慢请求')
  await click('生成建议')
  await expect(model).toBeDisabled()
  await click('停止等待')
  await prompt.fill('精简')
  await click('生成建议')
  await expect(receipts).toContainText('Anna 实际使用了 demo-sprout')
  await page.evaluate(() => window.resumeSlow())
  await receipts.locator('summary').click()
  await expect(receipts).toContainText('首选 demo-crane')
  await expect(receipts).toContainText('demo-sprout · 0 CU')
  await expect(receipts).not.toContainText('旧模型')
  await shot('actual')
  await click('拒绝')
  await prompt.fill('无用量')
  await click('生成建议')
  await expect(page.getByRole('alert')).toContainText('测试返回异常')
  await expect(receipts).toContainText('实际模型 未知 · 用量未知')
  console.log('PASS requested vs actual, zero vs missing, stopped request and failure isolation')

  await page.reload()
  await page.getByText('AI 新建').waitFor()
  await page.evaluate(() => {
    window.fixture.ports.ai.models.list = async () => { throw Error('不应展示的原始错误') }
  })
  await openCreate()
  await brief.fill('目录暂时不可用')
  await expect(page.getByText(/上次选择的模型不在目录中/)).toBeVisible()
  await expect(btn('生成 6 页演示文稿')).toBeDisabled()
  await page.evaluate(() => {
    window.fixture.ports.ai.models.list = async () => [
      { modelName: 'new', displayName: '临时目录条目', isUserPreferred: false },
    ]
  })
  await click('刷新模型目录')
  await expect(model).toContainText('临时目录条目')
  await expect(btn('生成 6 页演示文稿')).toBeDisabled()
  await model.selectOption('')
  await expect(btn('生成 6 页演示文稿')).toBeEnabled()
  assert.deepEqual(await stored(), { ...saved, generate: { modelName: '', thinking: 'default' } })
  assert.equal(await page.evaluate(() => window.fixture.log.generates.length), 0)
  console.log('PASS catalog failure, refresh, missing preferred model, explicit reset without charge')

  await page.reload()
  await openCreate()
  await brief.fill('继续生成分批内容')
  await page.getByLabel('页数', { exact: true }).fill('17')
  await model.selectOption('demo-cone')
  await thinking.selectOption('medium')
  await page.evaluate(() => {
    const { ai } = window.fixture.ports
    const generate = ai.generate
    ai.generate = async (request, controls) => {
      if (controls.resume) {
        if (controls.choice.modelName !== 'demo-cone' || controls.choice.thinking !== 'medium')
          throw Error('续写丢失原选择')
        return generate(request, controls)
      }
      const done = await generate({ ...request, pageCount: 10 })
      const call = { callId: 'one', model: 'demo-cone', first: 1, last: 10 }
      controls.onReport({ ...call, quotaConsumed: 99 })
      controls.onReport(call)
      controls.onProgress(11, 17, done)
      throw Error('模拟分批中断')
    }
  })
  await click('生成 17 页演示文稿')
  await expect(model).toHaveValue('demo-cone')
  await click('继续生成剩余 7 页')
  await expect(receipts).toContainText('已知 1.25 CU，部分未知（1/2）')
  await expect(receipts).not.toContainText('99 CU')
  await page.reload()
  await page.getByText('AI 新建').waitFor()
  await page.evaluate(() => {
    window.fixture.ports.ai.models.list = async () => ['x', 'y'].map(modelName => ({
      modelName, displayName: '同名模型', isUserPreferred: false,
    }))
    Storage.prototype.setItem = () => { throw Error('拒绝存储') }
  })
  await openCreate()
  await expect(model.locator('option[value="y"]')).toContainText('同名模型（y）')
  await model.selectOption('y')
  await expect(model).toHaveValue('y')
  await expect(page.getByText(/设置仅在本次打开期间有效/)).toBeVisible()
  assert.deepEqual((await stored()).generate, { modelName: 'demo-cone', thinking: 'medium' })
  await page.goto(new URL('?legacy', page.url()).href)
  await openCreate()
  await expect(model).toHaveCount(0)
  await brief.fill('旧接口')
  await click('生成 6 页演示文稿')
  await expect(btn('第 6 页')).toBeVisible()
  await expect(receipts).toHaveCount(0)
  console.log('PASS resume with the same model, corrected and partial totals, storage failure and fallback')
}
