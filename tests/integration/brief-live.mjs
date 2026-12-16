// Explicit paid staging run only. Run after building the app:
// node tests/integration/brief-live.mjs staging [--basic|--luna-edit|--luna-all]
// runHost owns an isolated local host and Chrome instance. No existing service is touched.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { posix } from 'node:path'
import JSZip from 'jszip'
import { expect } from '@playwright/test'
import { runHost } from './host.mjs'

const [mode, option, ...extra] = process.argv.slice(2)
if (mode !== 'staging' || ![undefined, '--basic', '--luna-edit', '--luna-all'].includes(option) || extra.length)
  throw Error('Usage: node tests/integration/brief-live.mjs staging [--basic|--luna-edit|--luna-all]. No requests sent.')

const brief = '杭州西湖秋日之旅，做一份六页旅行指南，要有图片跟历史介绍。'
const editor = 'openai/gpt-5.6-luna'
const writer = option === '--luna-all' ? editor : 'qwen3.8-flash'
const timeout = (option === '--luna-all' ? 30 : 12) * 60_000
const indices = [1, 2, 3, 4, 5, 6]
const slide = i => 'ppt/slides/slide' + i + '.xml'
const shapes = xml => xml.match(/<p:sp\b[^>]*>[\s\S]*?<\/p:sp>/g) ?? []
const title = xml => /<p:cNvPr\b[^>]*\bname="标题"/.test(xml)
const text = xml => Array.from(xml.matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>/g), m => m[1]).join('').replace(/\s/g, '')
const amount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null

// Look for an actual event in the editable body. A heading saying "历史"
// or a photograph of text alone cannot satisfy this check. This is a content
// smoke test, not a claim of independent historical fact verification.
function historicalEvent(body) {
  const subject = /苏轼|苏东坡|白居易|杨孟瑛|钱镠|钱俶|岳飞|康熙|乾隆|宋高宗|慧理|吴越|[南北]宋|[唐宋元明清]代|[唐宋元明清]朝|\d{3,4}年|雷峰塔|苏堤|白堤|灵隐寺|西湖文化景观/
  const action = /疏浚|疏通|清淤|疏湖|浚湖|开浚|治水|治理|修筑|修建|始建|建造|兴建|重建|重修|开凿|筑[成长堤坝]|堆[成长]|建[成长堤塔寺]|修[堤坝塔]|立塔|倒塌|坍塌|题[字名写咏]|御题|赐名|题诗|写下|作诗|吟咏|设[置立]|定都|迁都|南巡|抗金|平反|列入|入选|申遗成功/
  const parts = body.split(/[。！？]/)
  return parts.some((part, i) => action.test(part) && subject.test((parts[i - 1]?.slice(-20) ?? '') + part))
}

async function inspect(zip, i) {
  const xml = await zip.file(slide(i)).async('string')
  const native = shapes(xml).filter(s => text(s))
  const body = native.filter(s => !title(s)).map(text).join(' ')
  const pictures = xml.match(/<p:pic\b[^>]*>[\s\S]*?<\/p:pic>/g) ?? []
  const rels = await zip.file('ppt/slides/_rels/slide' + i + '.xml.rels')?.async('string')
  for (const pic of pictures) {
    const id = /<a:blip\b[^>]*\br:embed="([^"]+)"/.exec(pic)?.[1]
    const relation = rels?.match(/<Relationship\b[^>]*>/g)?.find(r => r.includes('Id="' + id + '"'))
    const target = /\bTarget="([^"]+)"/.exec(relation ?? '')?.[1]
    assert(id && target && relation.includes('/image"') && !relation.includes('TargetMode="External"'), 'Missing native image link')
    const media = posix.normalize(posix.join('ppt/slides', target))
    assert(media.startsWith('ppt/media/'), 'Non-embedded image')
    const data = await zip.file(media)?.async('nodebuffer')
    assert(data?.length > 12 && (data.readUInt16BE(0) === 0xffd8 || data.readUInt32BE(0) === 0x89504e47), 'Invalid embedded image')
  }
  return { page: i, textBoxes: native.length, nativePictures: pictures.length, bodyCharacters: body.length,
    historicalEvent: i > 1 && historicalEvent(body), hasTitle: native.some(title) }
}

await runHost(true, 'photos', async ({ page, frame, shot, usage, dir }) => {
  const folder = 'brief-' + Date.now()
  const path = name => dir + '/' + folder + '/' + name
  await mkdir(path(''), { recursive: true })
  console.log('Brief evidence', path(''))
  const report = { stage: 'configure', pages: [], requested: { generation: writer }, receipts: {} }
  const button = name => frame.getByRole('button', { name, exact: typeof name === 'string' })
  const canvas = frame.locator('[aria-label="幻灯片画布"]')
  const alerts = frame.locator('[role="alert"]:visible').filter({ hasNotText: /本页文字可能溢出/ })
  const agent = frame.getByRole('checkbox', { name: /Agent\s*设计/ })
  const picker = frame.getByLabel('首选模型', { exact: true })
  const thinking = frame.getByLabel('思考强度', { exact: true })
  async function choose(model, effort) {
    await expect(picker).toBeEnabled({ timeout: 30000 })
    await agent.check()
    await picker.selectOption(model)
    await thinking.selectOption(effort)
    await expect(agent).toBeChecked()
    await expect(picker).toHaveValue(model)
    await expect(thinking).toHaveValue(effort)
  }
  async function waitForResult(target) {
    const paused = frame.getByRole('region', { name: '已生成的页面' })
    await target.or(alerts.first()).or(paused).first().waitFor({ timeout })
    if (report.stage === 'generation' && await paused.isVisible()) {
      const overflow = await paused.getByRole('heading').innerText()
      if (overflow.includes('已生成 7 页，目标 6 页')) {
        await capture('review')
        await paused.getByRole('checkbox').nth(4).uncheck()
        await button('使用所选 6 页').click()
        report.pageReview = 'removed fifth of seven in test only'
        await target.or(alerts.first()).first().waitFor({ timeout })
      }
    }
    if (!await target.isVisible()) throw Error('No usable result. Inspect the app-only screenshot.')
  }
  async function capture(name) {
    if (await canvas.isVisible()) {
      await canvas.evaluate(async element => {
        await element.ownerDocument.fonts.ready
        await Promise.all([...element.querySelectorAll('img')].map(img => img.decode()))
      })
      await canvas.screenshot({ path: path(name + '-canvas.png') })
    }
    await shot(folder + '/' + name)
  }
  // Read the app's metering rows only, never request bodies, dashboard traffic,
  // credentials, free-form provider errors or signed image URLs.
  async function receipts(label, key, model, effort) {
    const details = frame.locator('details').filter({ hasText: label }).first()
    await expect(details.locator('summary')).toContainText(label)
    const calls = await details.locator(':scope > div').evaluateAll(rows => rows.map(row => {
      const [batch, name, cost] = (row.querySelector('b')?.textContent ?? '').split(' · ')
      const [requested, setting, actual] = (row.querySelector('div')?.textContent ?? '').split(' · ')
      const safe = s => /^[\w./-]{1,150}$/.test(s) && !s.includes('://') ? s : null
      return { batch: /^第 [\d–]+ [页次]$/.test(batch) ? batch : null, model: safe(name ?? ''),
        cost: /^(?:低于 )?[\d.]+ CU$/.test(cost) ? cost : null, requested: safe(requested?.replace(/^首选 /, '') ?? ''),
        setting: /^设置 (默认|低|中|高|关闭)$/.test(setting) ? setting : null,
        actual: /^思考(?:强度)?[\u4e00-\u9fff]+$/.test(actual) ? actual : null }
    }))
    report.receipts[key] = calls
    assert(calls.length && calls.every(c => c.requested === model && c.setting === '设置 ' + effort),
      'Requested model or thinking setting missing from receipts')
    return calls
  }
  async function download(name) {
    const pending = page.waitForEvent('download', { timeout: 30000 })
    await button('导出 PPTX').click()
    await (await pending).saveAs(path(name))
    return JSZip.loadAsync(await readFile(path(name)), { checkCRC32: true })
  }
  async function openPage(i) {
    const target = button('第 ' + i + ' 页')
    await target.click()
    await expect(target).toHaveAttribute('aria-current', 'page')
    await expect(canvas.locator('[data-shape]').first()).toBeVisible()
  }
  async function verifyEdit(original) {
    report.stage = 'luna-selection'
    report.requested.edit = editor
    const index = report.pages.find(p => p.page > 1 && p.hasTitle && !p.nativePictures)?.page ?? 2
    await openPage(index)
    const heading = canvas.locator('[data-shape][aria-label^="标题"]').first()
    const rgb = await heading.locator('[data-paragraph] > span').first().evaluate(s => getComputedStyle(s).color.match(/\d+/g).map(Number))
    const [r, g, b] = rgb
    const dark = r * .299 + g * .587 + b * .114 < 145
    const current = rgb.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()
    const color = (dark ? ['7A3421', '094F4E'] : ['FFE4AD', 'CEFAFD']).find(c => c !== current)
    await heading.click()
    await expect(button('改写整个文本框')).toBeVisible()
    await choose(editor, 'medium')
    await frame.getByLabel('修改要求').fill('仅将所选整个标题的文字颜色改为 #' + color + '。文字、位置、字号、粗细及其他所有对象保持原样。')
    await expect(frame.getByText(/只允许修改选区/)).toBeVisible()
    await capture('luna-request')
    report.stage = 'luna-review'
    await button('生成建议').click()
    const apply = button('应用设计')
    await waitForResult(apply)
    await expect(button('导出 PPTX')).toBeDisabled()
    await capture('luna-preview')
    const calls = await receipts('本次设计', 'edit', editor, '中')
    report.edit = { page: index, color, rerouted: calls.some(c => c.model && c.model !== editor),
      missingModel: calls.some(c => !c.model) }
    if (report.edit.rerouted) await expect(frame.getByRole('status').filter({ hasText: 'Anna 实际使用了' }).first()).toBeVisible()
    await expect(apply).toBeEnabled()
    await apply.click()
    await expect(button('导出 PPTX')).toBeEnabled()
    await capture('luna-accepted')
    report.stage = 'luna-verify'
    const revised = await download('luna.pptx')
    for (const i of indices) {
      const before = await original.file(slide(i)).async('string')
      const after = await revised.file(slide(i)).async('string')
      if (i !== index) { assert(before === after, 'Other slide changed: ' + i); continue }
      const titles = shapes(before).filter(title)
      assert.equal(titles.length, 1, 'Expected one selected title')
      const wanted = titles[0].replace(/<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>/g,
        run => run.replace(/<a:srgbClr val="[a-fA-F0-9]{6}"/g, '<a:srgbClr val="' + color + '"'))
      assert(wanted !== titles[0] && before.replace(titles[0], wanted) === after, 'Edit was not exactly the requested title color')
    }
    for (const media of original.file(/^ppt\/media\/[^/]+$/))
      assert((await media.async('nodebuffer')).equals(await revised.file(media.name).async('nodebuffer')), 'Image changed')
    await expect(picker).toHaveValue(editor)
    await expect(thinking).toHaveValue('medium')
    console.log('Luna title edit verified', report.edit)
  }
  try {
    await button(/AI 新建/).click()
    await frame.getByLabel('主题或材料').fill(brief)
    await frame.getByLabel('听众').fill('初次游览杭州西湖的游客')
    await frame.getByLabel('页数', { exact: true }).fill('6')
    await choose(writer, writer === editor ? 'medium' : 'off')
    if (option === '--basic') await agent.uncheck()
    await expect(frame.getByRole('checkbox', { name: /自动配图/ })).toBeChecked()
    await expect(frame.getByLabel('配图 1 页码')).toHaveCount(0)
    const start = button('生成 6 页演示文稿')
    await expect(start).toBeEnabled()
    await capture('request')
    report.stage = 'generation'
    await start.click()
    await waitForResult(button('第 6 页'))
    report.stage = 'export'
    const original = await download('brief.pptx')
    report.slideCount = original.file(/^ppt\/slides\/slide\d+\.xml$/).length
    assert.equal(report.slideCount, 6)
    report.stage = 'pages'
    for (const i of indices) {
      await openPage(i)
      await capture('page-' + i)
      const ids = await canvas.locator('[data-shape]').evaluateAll(nodes => nodes.map(n => n.dataset.shape))
      const designed = ids.every(id => /-design-\d+$/.test(id))
      report.pages.push({ ...await inspect(original, i), designed })
    }
    report.freeDesign = report.pages.filter(p => p.designed).map(p => p.page)
    report.fallback = report.pages.filter(p => !p.designed).map(p => p.page)
    report.pictures = report.pages.filter(p => p.nativePictures).map(p => p.page)
    report.history = report.pages.filter(p => p.historicalEvent).map(p => p.page)
    console.log('Pages', { design: report.freeDesign, fallback: report.fallback, pictures: report.pictures, history: report.history })
    report.stage = 'generation-receipts'
    await receipts('生成记录', 'generate', writer, writer === editor ? '中' : '关闭')
    report.generationCalls = usage.length
    if (option?.startsWith('--luna')) await verifyEdit(original)
    report.stage = 'verify'
    assert(report.pages.every(p => p.textBoxes), 'Every page must have native editable text')
    assert(report.pictures.length, 'No embedded image found')
    assert(report.history.length, 'No concrete historical event detected in editable body text')
    if (option === '--basic') assert.equal(report.freeDesign.length, 0)
    else assert(report.freeDesign.length, 'Every page fell back to basic layout')
    report.stage = 'passed'
  } catch (error) {
    await shot(folder + '/failure').catch(() => {})
    report.failure = error.name === 'TimeoutError' ? 'timeout' : 'check failed'
    if (error.code === 'ERR_ASSERTION' && /^[\w :.-]{1,95}$/.test(error.message)) report.failure = error.message
    throw Error('Brief test failed at ' + report.stage + '. See ' + path('result.json'))
  } finally {
    report.modelUsage = usage.map(u => ({ cu: amount(u.quotaConsumed), latencyMs: amount(u.latencyMs), outputTokens: amount(u.outputTokens) }))
    report.knownModelCU = report.modelUsage.reduce((sum, u) => sum + (u.cu ?? 0), 0)
    report.unknownModelCosts = report.modelUsage.filter(u => u.cu === null).length
    await writeFile(path('result.json'), JSON.stringify(report, null, 2))
    console.log('Brief test', report.stage, path('result.json'))
  }
})
