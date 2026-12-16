// Paid staging test. Run explicitly after npm run build, with no automatic retries:
//   node tests/integration/agent-live.mjs full       (generate, then edit)
//   node tests/integration/agent-live.mjs generate   (generate only)
//   node tests/integration/agent-live.mjs import     (edit the reference PPTX on page 2)
// Optional SLIDEPATCH_DESIGN_MODEL selects an exact visual model from Anna's live directory.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import JSZip from 'jszip'
import { runHost } from './host.mjs'

const mode = process.argv[2]
assert(['full', 'generate', 'import'].includes(mode), 'Choose full, generate or import to start the paid staging test.')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const source = await readFile('../验收记录/模型联调/双模型流程/models-before.pptx')
assert.equal(sha(source), '4288b8e81351b648b75ae7544f71276ea642f0ce73b703bf72058b9c28b3fc70',
  'Only the public West Lake demo is permitted')
const sample = await JSZip.loadAsync(source, { checkCRC32: true })
const map = await sample.file('ppt/media/image-2-1.jpeg').async('nodebuffer')
const title = '古图识堤岛'
const copy = [title, '苏白二堤', '两堤贯穿湖面，分隔水域形成层次', '三潭印月', '湖中岛屿点缀，构成独特空间布局']
const task = '为初游西湖的观众设计一页古地图讲解。以原图为视觉中心，用构图、留白和文字层级引导观众先读图，再读右侧两段讲解。' +
  '自由设计版式，保留地图全貌和少量放大空间。绝对不要猜测或标注堤、岛的具体位置。' +
  '以下是全部原文，每行均原样保留为可编辑文字，首行为标题，禁止添加其他文案。\n' + copy.join('\n')
const request = '不改变标题和其他文字，放大地图并调整右侧讲解位置以避免遮挡。标题的位置、字号和样式也不要变，保留原图比例，不增删对象。'
const prefix = 'agent-' + mode
const slidePath = mode === 'import' ? 'ppt/slides/slide2.xml' : 'ppt/slides/slide1.xml'

await runHost(true, 'design-demo', async ({ page, frame, dir, shot, usage }) => {
  const report = { mode, stage: 'open', models: [], records: [], usage }
  const file = name => dir + '/' + prefix + '-' + name
  const button = name => frame.getByRole('button', { name, exact: typeof name === 'string' })
  const canvas = frame.locator('[aria-label="幻灯片画布"]') // inert while reviewing
  const alerts = frame.locator('[role="alert"]:visible')
  const scene = () => canvas.locator('[data-shape]').evaluateAll(nodes => nodes.map(node => ({
    id: node.dataset.shape, type: node.querySelector('img') ? 'image' : node.querySelector('[data-paragraph]') ? 'text' : 'shape',
    text: Array.from(node.querySelectorAll('[data-paragraph]'), p => p.textContent).join(''),
    box: ['left', 'top', 'width', 'height'].map(key => parseFloat(node.style[key])),
    rotation: node.style.transform,
  })))
  const capture = async name => {
    await shot(prefix + '-' + name)
    if (await canvas.isVisible()) await canvas.screenshot({ path: file(name + '-slide.png') })
    const receipts = await frame.locator('details').filter({ hasText: /实际模型|次调用/ }).allTextContents()
    report.records.push({ name, receipts, alerts: await alerts.allTextContents(),
      fallback: await frame.getByRole('status').filter({ hasText: '保留基础排版' }).allTextContents() })
  }
  async function pickModel() {
    const picker = frame.getByLabel('首选模型', { exact: true })
    await expect(picker).toBeEnabled({ timeout: 30000 })
    const options = await picker.locator('option').evaluateAll(items => items
      .filter(o => !o.disabled && o.value && o.textContent.includes('视觉')).map(o => o.value))
    const preferred = process.env.SLIDEPATCH_DESIGN_MODEL
    const choice = preferred || options.find(id => id === 'qwen3.8-flash') ||
      options.find(id => /flash|mini/i.test(id)) || options[0]
    assert(choice && options.includes(choice), 'No matching model explicitly supports vision')
    await picker.selectOption(choice)
    const thinking = frame.getByLabel('思考强度', { exact: true })
    if (await thinking.locator('option[value="off"]:enabled').count()) await thinking.selectOption('off')
    report.models.push({ model: choice, thinking: await thinking.inputValue() })
  }
  async function waitModel(expected) {
    const error = alerts.filter({ hasNotText: /本页文字可能溢出/ }).first()
    await expected.or(error).first().waitFor({ timeout: 190000 })
    if (!await expected.isVisible()) throw Error('Anna did not return a usable design. See the recorded app alert.')
  }
  async function download(name) {
    const pending = page.waitForEvent('download', { timeout: 20000 })
    await button('导出 PPTX').click()
    const result = await pending
    const path = file(name + '.pptx')
    await result.saveAs(path)
    const zip = await JSZip.loadAsync(await readFile(path), { checkCRC32: true })
    const raw = await zip.file(slidePath).async('string')
    const native = await page.evaluate(xml => {
      const doc = new DOMParser().parseFromString(xml, 'application/xml')
      const all = (root, tag) => [...root.getElementsByTagNameNS('*', tag)]
      const label = node => all(node, 't').map(t => t.textContent).join('')
      const extent = node => {
        const xf = all(node, 'xfrm')[0]
        const off = all(xf, 'off')[0], ext = all(xf, 'ext')[0]
        return [off.getAttribute('x'), off.getAttribute('y'), ext.getAttribute('cx'), ext.getAttribute('cy')].map(Number)
      }
      const text = all(doc, 'sp').filter(s => label(s)).map(s => ({
        text: label(s), box: extent(s), xml: new XMLSerializer().serializeToString(s),
      }))
      return { text, maps: all(doc, 'pic').map(extent) }
    }, raw)
    const media = await Promise.all(zip.file(/^ppt\/media\/[^/]+$/).map(async entry => sha(await entry.async('nodebuffer'))))
    const texts = native.text.map(s => ({ text: s.text, box: s.box, hash: sha(s.xml) }))
    const info = { texts, media: media.sort(), maps: native.maps, pages: zip.file(/^ppt\/slides\/slide\d+\.xml$/).length }
    report[name] = info
    assert.equal(info.pages, mode === 'import' ? 4 : 1)
    assert.equal(info.maps.length, 1, 'Expected one native map')
    assert(texts.some(t => t.text === title), 'Title must remain a native text object')
    for (const line of copy) assert(texts.some(s => s.text.includes(line)), 'Missing original text: ' + line)
    return { info, zip }
  }
  try {
    if (mode === 'import') {
      report.stage = 'import'
      await frame.getByLabel('选择 PPTX 文件').setInputFiles({
        name: 'west-lake.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: source,
      })
      await button('第 2 页').click()
    } else {
      report.stage = 'configure'
      await button(/AI 新建/).click()
      const agent = frame.getByRole('checkbox', { name: /Agent\s*设计/ })
      await expect(agent).toBeChecked()
      await frame.getByLabel('主题或材料').fill(task)
      await frame.getByLabel('听众').fill('初次到西湖的游客')
      await frame.getByLabel('页数', { exact: true }).fill('1')
      await frame.getByLabel('选择本地配图').setInputFiles({ name: 'west-lake.jpeg', mimeType: 'image/jpeg', buffer: map })
      await expect(frame.getByLabel('配图 1 页码')).toHaveValue('1')
      await pickModel()
      await capture('request')
      report.stage = 'generate'
      await button('生成 1 页演示文稿').click()
      await waitModel(canvas)
    }
    report.stage = 'first draft'
    await expect(canvas.locator('img')).toHaveCount(1)
    await expect(canvas.locator('img')).toHaveJSProperty('complete', true)
    await capture('before')
    if (mode !== 'import') assert.equal(report.records.at(-1).fallback.length, 0, 'Agent design fell back to basic layout')
    const before = await download('before')
    if (mode !== 'generate') {
      const initial = await scene()
      report.stage = 'edit'
      await frame.getByLabel('修改要求').fill(request)
      await pickModel()
      await capture('instruction')
      await button('生成建议').click()
      const apply = button('应用设计')
      await waitModel(apply)
      report.stage = 'review'
      await expect(button('导出 PPTX')).toBeDisabled()
      if (await button('修改前').isVisible()) {
        await button('修改前').click()
        assert.deepEqual(await scene(), initial, 'Original view has changed')
        await button('预览修改').click()
      }
      await capture('preview')
      const preview = await scene()
      report.preview = preview
      assert.notDeepEqual(preview, initial, 'No visible preview')
      assert.deepEqual(preview.find(t => t.text === title), initial.find(t => t.text === title), 'Preview changed title')
      assert.deepEqual(preview.map(t => t.text).sort(), initial.map(t => t.text).sort(), 'Preview changed content')
      await expect(apply).toBeEnabled()
      await apply.click()
      await expect(button('导出 PPTX')).toBeEnabled()
      report.stage = 'accepted'
      await capture('after')
      assert.deepEqual(await scene(), preview, 'Accepted design differs from preview')
      const after = await download('after')
      report.stage = 'verify'
      const a = before.info, b = after.info
      assert.deepEqual(a.media, b.media, 'Original map bytes changed')
      assert.deepEqual(a.texts.map(t => t.text).sort(), b.texts.map(t => t.text).sort(), 'Text changed')
      assert.deepEqual(a.texts.find(t => t.text === title), b.texts.find(t => t.text === title), 'Title changed')
      assert(b.maps[0][2] > a.maps[0][2] && b.maps[0][3] > a.maps[0][3], 'Map did not grow')
      assert(a.texts.some(t => t.text !== title && b.texts.some(u => u.text === t.text &&
        (t.box[0] !== u.box[0] || t.box[1] !== u.box[1]))), 'Explanation did not move')
      if (mode === 'import') {
        assert.deepEqual(Object.keys(after.zip.files).sort(), Object.keys(sample.files).sort())
        for (const part of Object.values(sample.files)) {
          if (part.dir || part.name === slidePath) continue
          assert((await part.async('nodebuffer')).equals(await after.zip.file(part.name).async('nodebuffer')), part.name)
        }
      }
    }
    report.stage = 'passed'
  } catch (error) {
    report.error = String(error.message).split('ariaSnapshot')[0].slice(0, 500)
    await capture('failure').catch(() => {})
    throw error
  } finally {
    await writeFile(file('report.json'), JSON.stringify(report, null, 2))
    console.log('Agent demo', report.stage, file('report.json'))
  }
})
