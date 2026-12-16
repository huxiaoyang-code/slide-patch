// The live path builds its own small, fictional directory. It never accepts a user path.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { expect } from '@playwright/test'
import JSZip from 'jszip'
import { basicMode, runHost } from './host.mjs'

const live = process.argv[2] === 'staging'
const dir = resolve('tmp/integration')
await mkdir(dir, { recursive: true })
const root = await mkdtemp(join(dir, 'fictional-'))
const folder = join(root, '门店周报')
await mkdir(join(folder, '运营'), { recursive: true })
await mkdir(join(folder, '数据'))
await mkdir(join(folder, '.cache'))
const write = (path, data) => writeFile(join(folder, path), data, { flag: 'wx' })
const doc = new JSZip()
doc.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
doc.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
doc.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:body><w:p><w:r><w:t>银桐门店系统试点。过去店长逐笔比对收银清单，现在系统自动核对，店长复查异常。' +
  '部分门店跨店退款仍需复核。</w:t></w:r></w:p></w:body></w:document>')
await write('运营/试点记录.docx', await doc.generateAsync({ type: 'nodebuffer' }))
await write('数据/进度.csv', '区域,本周门店升级完成率\n北区,80%')
await write('运营/安排.md', '下周要完成退款复核和库存同步演练，所有异常由区域负责人跟进。')
await write('旧版.txt', '过期样本数据，不应发送。旧版完成率为 23%。')
await write('.cache/旧数据.txt', '隐藏资料不应出现')
await write('logo.png', 'Unsupported')
await write('空文件.txt', '')

await runHost(live, 'sources', async ({ frame, shot, page, usage, dir: outputs }) => {
  const button = name => frame.getByRole('button', { name })
  const check = name => frame.getByRole('checkbox', { name })
  const generate = button('生成 5 页演示文稿')
  await button('AI 新建').click()
  await shot('sources-empty')
  const instruction = '给区域负责人做一份门店试点汇报，突出本周完成率、流程变化、遗留风险和下周安排，单独用一页大数字展示完成率。'
  await frame.getByLabel('主题或材料').fill(instruction)
  await frame.getByLabel('页数').fill('5')
  if (!live) {
    await frame.getByLabel('选择本地资料文件').setInputFiles([
      { name: '空.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) },
      { name: '损坏.pdf', mimeType: 'application/pdf', buffer: Buffer.from('broken') },
    ])
    await expect(frame.getByText(/有效的 PDF/)).toBeVisible()
    await expect(generate).toBeDisabled()
    await button('清空资料').click()
    await expect(generate).toBeEnabled()
    await frame.getByLabel('选择本地资料文件').setInputFiles(
      { name: '研究.txt', mimeType: 'text/plain', buffer: Buffer.from('全文'.repeat(8500) + '风险：尾部信息') })
    await expect(frame.getByText(/已按要求摘录/)).toBeVisible()
    await button('预览 研究.txt').click()
    await expect(frame.locator('dialog pre')).toContainText('尾部信息')
    await button('关闭预览').click()
    await button('清空资料').click()
  }
  const chooser = page.waitForEvent('filechooser')
  await button('添加文件夹').click()
  await (await chooser).setFiles(folder)
  await expect(check(/旧版.txt/)).toBeChecked()
  await check(/旧版.txt/).uncheck()
  await expect(frame.getByText(/已选 3 份 · \d+ 字/)).toBeVisible()
  await expect(check(/旧数据|logo/)).toHaveCount(0)
  await expect(check(/空文件/)).toBeDisabled()
  await expect(frame.getByText('门店周报/数据/进度.csv')).toBeVisible()
  await button(/预览 .*试点记录/).click()
  await expect(frame.locator('dialog pre')).toContainText('系统自动核对')
  await button('关闭预览').click()
  await button(/预览 .*进度/).click()
  await expect(frame.locator('dialog pre')).toHaveText('区域,本周门店升级完成率\n北区,80%')
  await button('关闭预览').click()
  await expect(frame.getByLabel('听众')).toHaveValue('')
  await basicMode(frame)
  await expect(generate).toBeEnabled()
  await shot('sources')
  assert.equal(usage.length, 0)
  await generate.click()
  const error = frame.getByRole('alert')
  await button('第 5 页').or(error).first().waitFor({ timeout: live ? 190000 : 10000 })
  if (await error.isVisible()) throw Error(await error.innerText())
  await shot('sources-cover')
  const request = page.waitForEvent('download')
  await button('导出 PPTX').click()
  const output = await request
  const target = outputs + '/sources.pptx'
  await output.saveAs(target)
  const zip = await JSZip.loadAsync(await readFile(target), { checkCRC32: true })
  const parts = zip.file(/^ppt\/slides\/slide\d+\.xml$/)
  assert.equal(parts.length, 5)
  const text = (await Promise.all(parts.map(async file => (await file.async('string'))
    .match(/<a:t>.+?<\/a:t>/g).map(run => run.slice(5,-6)).join(' ')))).join('\n')
  console.log(text)
  assert.match(text, /80%/)
  assert.doesNotMatch(text, /23%|旧版|旧数据|门店周报\/|\.docx|\.csv/)
  assert.equal(usage.length, 1)
  console.log('PASS folder picker, nested paths, exclusions, preview, instruction, AI and native export')
})
