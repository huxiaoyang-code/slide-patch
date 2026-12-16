// Run after npm run build. Only "staging 10" or "staging 13" opts into model charges.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { expect } from '@playwright/test'
import { basicMode, runHost } from './host.mjs'

// All data is fictional. Use in-memory file payloads so no local report can enter this test.
const sections = [
  ['凭证录入', '发票缺少开票方', '补齐抬头后再入账'],
  ['采购核对', '入库单品名差异', '向仓库确认物料编码'],
  ['销售开票', '合同含税价不符', '比对订单和发票金额'],
  ['银行流水', '银行回单无备注', '联系出纳补摘要'],
  ['应收清单', '回款方名称不同', '补充代付款证明'],
  ['应付清单', '预付款待冲销', '核对到货签收日期'],
  ['库存结转', '存在跨期入库', '复核库龄及暂估单'],
  ['费用归集', '部门字段缺失', '补录成本中心'],
  ['差旅报销', '行程单尚未上传', '补传票据与审批记录'],
  ['固定资产', '折旧期间待核查', '检查启用日期'],
  ['工资分摊', '人员跨部门调拨', '依据调动单分摊'],
  ['成本结转', '工时分配有差异', '复查部门工时单'],
  ['期末调整', '待摊区间需确认', '检查合同起止日'],
  ['往来核销', '冲抵单据不完整', '补齐对应凭证'],
  ['报表勾稽', '科目映射异常', '复核报表取数规则'],
  ['档案归集', '附件缺少签章', '督促经办人补签'],
]
const bodies = sections.map(([area, issue, action], index) => {
  const rows = Array.from({ length: 18 }, (_, i) => {
    const manual = 10 + (i + index) % 16
    return [area, [i + 1, 100, 100 - manual, manual].join(', '), issue, action].join(',')
  })
  return [
    '虚构月报，WorkBuddy做账试点，各批独立，匹配结果须抽查',
    '流程,批次,总数,自动匹配数,人工复核数,问题类型,跟进动作',
    ...rows,
  ].join('\n')
})

assert.equal(bodies.length, 16)
assert.equal(bodies.join('').length, 11540)
const [mode, value, ...extra] = process.argv.slice(2)
if (!mode && process.argv.length === 2) {
  console.log('Fixture OK: 16 files, 11540 characters. No AI calls. To run: node tests/integration/page-count.mjs staging 10|13')
} else if (mode !== 'staging' || !['10', '13'].includes(value) || extra.length) {
  throw Error('Expected staging 10 or staging 13. No AI calls made.')
} else {
  const count = Number(value)
  const flow = 'pages-' + count
  await runHost(true, flow, async ({ frame, shot, page, usage, dir }) => {
    const button = name => frame.getByRole('button', { name })
    await button('AI 新建').click()
    await basicMode(frame)
    await frame.getByLabel('选择本地资料文件').setInputFiles(bodies.map((body, i) => ({
      name: sections[i][0] + '.csv', mimeType: 'text/csv', buffer: Buffer.from(body),
    })))
    await expect(frame.getByText('已选 16 份 · 11540 字')).toBeVisible()
    await frame.getByLabel('一句话描述演示要求').fill('用这些材料做个财务月度结果汇报，展示 WorkBuddy 的做账效果。')
    await frame.getByLabel('听众').fill('财务公司老板')
    await frame.getByLabel('页数').fill(value)
    await shot(flow + '-input')
    assert.equal(usage.length, 0)
    await button('生成 ' + count + ' 页演示文稿').click()

    // Observe a partial result or error without clicking retry, resume or accepting a shorter deck.
    const download = button('导出 PPTX')
    const problem = frame.getByRole('alert').or(frame.getByRole('region', { name: '已生成的页面' }))
    await download.or(problem).first().waitFor({ timeout: 190000 * Math.ceil(count / 10) })
    if (!await download.isVisible()) {
      await shot(flow + '-interrupted')
      throw Error('Generation stopped: ' + (await problem.allTextContents()).join(' '))
    }
    await shot(flow + '-cover')
    await expect(button(/^第 \d+ 页$/)).toHaveCount(count)
    await button('第 ' + count + ' 页').click()
    await shot(flow + '-last')
    const request = page.waitForEvent('download', { timeout: 15000 })
    await download.click()
    const path = dir + '/' + flow + '.pptx'
    await (await request).saveAs(path)
    const zip = await JSZip.loadAsync(await readFile(path), { checkCRC32: true })
    assert.equal(zip.file(/^ppt\/slides\/slide\d+\.xml$/).length, count)
    const presentation = await zip.file('ppt/presentation.xml').async('string')
    assert.equal(presentation.match(/<p:sldId\b/g)?.length, count)
    for (let i = 1; i <= count; i++) {
      const xml = await zip.file('ppt/slides/slide' + i + '.xml').async('string')
      assert.match(xml, /<p:txBody>[\s\S]*?<a:t>[^<]*[^\s<][^<]*<\/a:t>/, 'Missing native text on page ' + i)
    }
    console.log('PASS', path, count, 'editable slides;', usage.length, 'model calls')
  })
}
