import { describe, expect, test } from 'vitest'
import type { PageKind, Plan } from '../../src/contracts'
import { samplePlan } from '../shared/sample'
import { mockAI, reply, request } from './mock'

function example(count: number) {
  const plan = samplePlan()
  if (count === 5) plan.pages.splice(4, 1)
  if (count === 10) {
    for (const title of ['测试跨店退换', '复核库存同步', '核对差异项', '确认退款流程']) {
      plan.pages.splice(-1, 0, { kind: 'points', title, items: [{ label: '店长', detail: '汇总试点问题' }] })
    }
  }
  return plan
}

describe('从材料生成完整大纲', () => {
  test.each([5, 6, 10])('%i 页，按听众生成，主题和附带数据留在本地', async pageCount => {
    const plan = example(pageCount)
    const { ai, complete, onUsage } = mockAI(reply(plan))
    const input = { ...request, pageCount, theme: 'dark', original: 'private', source: 'private' }
    expect(await ai.generate(input)).toEqual(plan)
    expect(complete).toHaveBeenCalledTimes(1)
    const call = complete.mock.calls[0][0]
    expect(call.messages).toEqual([{ role: 'user', content: JSON.stringify({ material: input.material, audience: input.audience, pageCount }) }])
    expect(call.systemPrompt).toContain('待补充')
    expect(call.thinking).toBe(false)
    expect(call.maxTokens).toBeGreaterThan(0)
    expect(call.maxTokens).toBeLessThanOrEqual(4096)
    expect(onUsage).toHaveBeenCalledExactlyOnceWith({ quotaConsumed: 0.25, latencyMs: 80, outputTokens: 330 })
  })

  test('只有主题时保留页数，把缺少来源的日期、数字和指标标为待补充', async () => {
    const plan = example(5)
    plan.pages[1].items[0].detail = '上线日期为2026年12月15日'
    plan.pages[3].title = '80% 已升级'
    const { ai, complete } = mockAI(reply(plan))
    const result = await ai.generate({ ...request, material: '门店系统升级', pageCount: 5 })
    expect(result.pages).toHaveLength(5)
    expect(result.pages[1].items[0].detail).toBe('待补充')
    expect(result.pages[3].title).toBe('待补充')
    expect(result.pages[3].items[0].value).toBe('待补充')
    expect(result.pages[2]).toEqual(plan.pages[2])
    expect(complete).toHaveBeenCalledTimes(1)
  })

  test.each(['180%', '80.5%', '80家', '-80%', '暂无统计'])('不能从“%s”推出 80%%', async material => {
    const { ai } = mockAI()
    const plan = await ai.generate({ ...request, material })
    expect(plan.pages[3].items[0].value).toBe('待补充')
  })

  test.each([
    { material: '  ' }, { material: '长'.repeat(12001) }, { audience: ' ' },
    { pageCount: 4 }, { pageCount: 11 }, { pageCount: 6.5 },
  ])('输入无效时不发请求 %#', async invalid => {
    const { ai, complete } = mockAI()
    await expect(ai.generate({ ...request, ...invalid })).rejects.toThrow(/材料/)
    expect(complete).not.toHaveBeenCalled()
  })

  const invalid: [string, (plan: Plan) => void][] = [
    ['页数不符', p => p.pages.splice(1, 1)],
    ['缺少封面', p => p.pages.reverse()],
    ['中间重复总结', p => { p.pages[1].kind = 'summary' }],
    ['封面带项目', p => p.pages[0].items.push(p.pages[1].items[0])],
    ['空要点', p => { p.pages[1].items = [] }],
    ['对比只有一项', p => p.pages[2].items.pop()],
    ['数字页缺失值', p => { delete p.pages[3].items[0].value }],
    ['非数字页夹带值', p => { p.pages[1].items[0].value = '80%' }],
    ['时间线项目不足', p => p.pages[4].items.pop()],
    ['总结过多', p => { p.pages[5].items = Array(4).fill(p.pages[5].items[0]) }],
    ['未知版式', p => { p.pages[3].kind = 'image' as PageKind }],
    ['空标题', p => { p.title = ' ' }],
    ['过长详情', p => { p.pages[1].items[0].detail = '长'.repeat(49) }],
    ['额外样式', p => Object.assign(p.pages[1].items[0], { color: '#000000' })],
  ]
  test.each(invalid)('拒绝%s且不自动重试', async (_, mutate) => {
    const plan = samplePlan()
    mutate(plan)
    const { ai, complete } = mockAI(reply(plan))
    await expect(ai.generate(request)).rejects.toThrow()
    expect(complete).toHaveBeenCalledTimes(1)
  })
})
