import { describe, expect, test, vi } from 'vitest'
import type { Complete, PagePlan, Plan } from '../../src/contracts'
import { GenerationPause } from '../../src/ai/batches'
import { mockAI, reply, request } from './mock'

function portion(pageCount: number, first = 1, total = pageCount): Plan {
  return {
    title: '试点复盘',
    pages: Array.from({ length: pageCount }, (_, i): PagePlan => {
      const number = first + i
      if (total > 1 && number === 1) return { kind: 'cover', title: '试点', items: [] }
      const closing = total > 1 && number === total
      return {
        kind: closing ? 'summary' : 'points', title: closing ? '下周行动' : '差异复核',
        items: [{ label: '退款', detail: '核对门店退款' }],
      }
    }),
  }
}

const respond: Complete = async ({ messages }) => {
  const { pageCount, firstPage, totalPages } = JSON.parse(messages[0].content)
  return reply(portion(pageCount, firstPage, totalPages))
}

async function paused(promise: Promise<Plan>) {
  try { await promise } catch (e) {
    if (e instanceof GenerationPause) return e.plan
    throw e
  }
  throw Error('应保留进度并等待用户确认')
}

describe('自定义页数与分批生成', () => {
  test.each([1, 2, 3, 4, 10, 11, 13, 20, 27, 50])('%i 页的顺序、首尾、资料与计费', async pageCount => {
    const { ai, complete, onUsage } = mockAI()
    complete.mockImplementation(respond)
    const input = { ...request, pageCount, sources: ['门店复核', '差异清单'], files: ['private/a.csv'] }
    const result = await ai.generate(input)
    expect(result).toEqual(portion(pageCount))
    expect(complete).toHaveBeenCalledTimes(Math.ceil(pageCount / 10))
    expect(onUsage).toHaveBeenCalledTimes(complete.mock.calls.length)
    let first = 1
    for (const [call] of complete.mock.calls) {
      const batch = JSON.parse(call.messages[0].content)
      expect(batch.firstPage ?? 1).toBe(first)
      expect(batch.pageCount).toBeLessThanOrEqual(10)
      expect(batch.sources).toEqual(input.sources)
      expect(call.maxTokens).toBeLessThanOrEqual(4096)
      expect(call.messages[0].content).not.toContain('private')
      if (first > 1) {
        expect(batch.previousTitles).toHaveLength(Math.min(first - 1, 24))
        expect(call.messages[0].content).not.toContain('核对门店退款')
      }
      first += batch.pageCount
    }
    expect(first).toBe(pageCount + 1)
  })

  test('差一页时仅拆分独立要点，保留顺序和内容，不追加请求', async () => {
    const short = portion(9)
    short.pages[1].items.push({ label: '库存', detail: '复查差异' })
    const { ai, complete } = mockAI(reply(short))
    const result = await ai.generate({ ...request, pageCount: 10 })
    expect(result.pages).toHaveLength(10)
    expect(result.pages.flatMap(p => p.items)).toEqual(short.pages.flatMap(p => p.items))
    expect(result.pages.at(-1)).toEqual(short.pages.at(-1))
    expect(complete).toHaveBeenCalledOnce()
  })

  test('不足且已有总结时，用户确认后仅补缺少的正文', async () => {
    const short = portion(9)
    const input = { ...request, pageCount: 10 }
    const { ai, complete } = mockAI()
    complete.mockResolvedValueOnce(reply(short)).mockImplementation(respond)
    const resume = await paused(ai.generate(input))
    expect(resume).toEqual(short)
    expect(complete).toHaveBeenCalledOnce()
    expect(await ai.generate(input, { resume })).toEqual(portion(10))
    expect(JSON.parse(complete.mock.calls[1][0].messages[0].content)).toMatchObject({ pageCount: 1, firstPage: 9 })
    expect(resume).toEqual(short)
  })

  test('没有总结时仅补最后一页，多余的封面不进入正文', async () => {
    const input = { ...request, pageCount: 10 }
    const { ai, complete } = mockAI()
    complete.mockResolvedValueOnce(reply(portion(9, 1, 10))).mockResolvedValueOnce(reply(portion(2)))
    const resume = await paused(ai.generate(input))
    expect(await ai.generate(input, { resume })).toEqual(portion(10))
    expect(complete).toHaveBeenCalledTimes(2)
  })

  test('多生成的页面保留供用户选择，不截断结论或重试', async () => {
    const { ai, complete } = mockAI(reply(portion(11)))
    expect(await paused(ai.generate({ ...request, pageCount: 10 }))).toEqual(portion(11))
    expect(complete).toHaveBeenCalledOnce()
  })

  test('补上封面后多出一页时保留所有正文，末页数字不能丢失', async () => {
    const body = portion(4, 2, 6)
    body.pages[3] = { kind: 'metrics', title: '完成比例', items: [
      { value: '80%', label: '进度', detail: '门店升级' },
    ] }
    const { ai } = mockAI(reply(body))
    const result = await paused(ai.generate({ ...request, pageCount: 4 }))
    expect(result.pages[0]).toEqual({ kind: 'cover', title: body.title, items: [] })
    expect(result.pages.slice(1)).toEqual(body.pages)
  })

  test('第二批失败时保留第一批，用户手动续写，不重发已经完成的请求', async () => {
    const { ai, complete } = mockAI()
    complete.mockImplementationOnce(respond).mockRejectedValueOnce({ code: 429 }).mockImplementation(respond)
    const input = { ...request, pageCount: 13 }
    const onProgress = vi.fn()
    const onReport = vi.fn()
    await expect(ai.generate(input, { onProgress, onReport })).rejects.toThrow(/额度/)
    expect(complete).toHaveBeenCalledTimes(2)
    expect(onReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ first: 1, last: 7 }))
    const resume = portion(7, 1, 13)
    expect(onProgress).toHaveBeenLastCalledWith(8, 13, resume)
    expect(await ai.generate(input, { resume, onReport })).toEqual(portion(13))
    expect(onReport).toHaveBeenCalledTimes(2)
    expect(onReport).toHaveBeenLastCalledWith(expect.objectContaining({ first: 8, last: 13 }))
    expect(onReport.mock.calls[1][0].callId).not.toBe(onReport.mock.calls[0][0].callId)
    expect(complete).toHaveBeenCalledTimes(3)
    expect(complete.mock.calls[2]).toEqual(complete.mock.calls[1])
  })

  test('停止等待后，即使已发请求成功也不再发送下一批', async () => {
    const { ai, complete } = mockAI()
    const cancel = new AbortController()
    complete.mockImplementation(async call => { cancel.abort(); return respond(call) })
    await expect(ai.generate({ ...request, pageCount: 25 }, { signal: cancel.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(complete).toHaveBeenCalledOnce()
  })

  test.each([51, Number.MAX_SAFE_INTEGER])('%i 页每次只请求五批，不提前分配整份文稿', async pageCount => {
    const { ai, complete } = mockAI()
    complete.mockImplementation(respond)
    const input = { ...request, pageCount }
    const resume = await paused(ai.generate(input))
    expect(complete).toHaveBeenCalledTimes(5)
    expect(resume.pages.length).toBeLessThanOrEqual(50)
    if (pageCount === 51) {
      expect(await ai.generate(input, { resume })).toEqual(portion(51))
      expect(complete).toHaveBeenCalledTimes(6)
    }
  })
})
