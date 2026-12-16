import { expect, test, vi } from 'vitest'
import type { GenerateRequest, Plan } from '../../src/contracts'
import type { Ask } from '../../src/ai/completion'
import { generate } from '../../src/ai/generate'
import { historyOn, needsHistory, requestsHistory } from '../../src/ai/requirements'
import { GenerationPause } from '../../src/ai/batches'

const request: GenerateRequest = {
  material: '杭州西湖秋日之旅，要有图片跟历史介绍', audience: '游客', autoPhotos: true, pageCount: 3,
}
const event = { label: '苏堤的由来', detail: '北宋苏轼主持疏浚西湖，以淤泥筑堤。' }
const draft: Plan = {
  title: '西湖秋游', pages: [
    { kind: 'cover', title: '西湖秋游', items: [] },
    { kind: 'points', title: '历史介绍', items: [{ label: '西湖', detail: '历史悠久，文化底蕴深厚。' }] },
    { kind: 'summary', title: '湖畔漫步', items: [{ label: '慢行', detail: '留出时间欣赏沿途景色。' }] },
  ],
}

test.each(['需要图片和历史介绍', '有一页讲历史沿革', '请讲下杭州的历史', '起源及发展史', 'historical background'])(
  '识别要求 %s', input => expect(requestsHistory(input)).toBe(true))
test.each(['不要历史介绍', '无需介绍历史', '历史背景不用写', '历史数据和历史记录', '西湖赏秋', 'without history'])(
  '不擅自加史实 %s', input => expect(requestsHistory(input)).toBe(false))

test('一句话生成在正文缺少具体史实时只追加一条，保留原有页、图和选择的模型', async () => {
  const ask = vi.fn<Ask>().mockResolvedValueOnce({
    ...draft, pages: [draft.pages[0], { ...draft.pages[1], imageQuery: '杭州 苏堤' }, draft.pages[2]],
  }).mockImplementationOnce(async (_, _input, _budget, _mode, controls) => {
    controls?.onReport?.({ callId: 'history', model: 'actual' })
    return event
  })
  const choice = { modelName: 'chosen', thinking: 'medium' } as const
  const onReport = vi.fn()
  const result = await generate(ask, request, { choice, onReport })
  expect(ask).toHaveBeenCalledTimes(2)
  expect(ask.mock.calls[0][0]).toContain('imageQuery')
  expect(ask.mock.calls[0][0]).toContain('历史')
  expect(ask.mock.calls[0][1]).not.toHaveProperty('autoPhotos')
  expect(ask.mock.calls[1][4]?.choice).toEqual(choice)
  expect(onReport).toHaveBeenCalledWith({ callId: 'history', model: 'actual', first: 2, last: 2 })
  expect(result.pages).toEqual([draft.pages[0], {
    ...draft.pages[1], imageQuery: '杭州 苏堤', items: [...draft.pages[1].items, event],
  }, draft.pages[2]])
  expect(needsHistory(result, request.material)).toBe(false)
})

test('与配图同页已有历史正文时无需补写，嵌套的搜索词不会变成正文', async () => {
  const answer = { ...draft, pages: [draft.pages[0], { ...draft.pages[1],
    items: [{ ...event, imageQuery: '杭州 西湖 苏堤' }] }, draft.pages[2]] }
  const ask = vi.fn<Ask>().mockResolvedValue(answer)
  const result = await generate(ask, request)
  expect(ask).toHaveBeenCalledTimes(1)
  expect(result.pages[1].items).toEqual([event])
  expect(result.pages[1].imageQuery).toBe('杭州 西湖 苏堤')
  const off = await generate(ask, { ...request, autoPhotos: false })
  expect(off.pages[1]).not.toHaveProperty('imageQuery')
})

test('一页已满不替换原文，补充到副标题', async () => {
  const full = { ...draft.pages[1], items: Array(4).fill(draft.pages[1].items[0]), subtitle: '原副标题' }
  const ask = vi.fn<Ask>().mockResolvedValueOnce({ title: '湖', pages: [full] }).mockResolvedValueOnce(event)
  const result = await generate(ask, { ...request, pageCount: 1 })
  expect(result.pages).toEqual([{ ...full, subtitle: '原副标题\n' + event.detail }])
  expect(historyOn(result.pages[0])).toBe(true)
})

test('材料不足时拒绝补写来源中不存在的历史，也不从材料生成搜索词', async () => {
  const answer = { ...draft, pages: draft.pages.map(p => ({ ...p, imageQuery: '机密' })) }
  const ask = vi.fn<Ask>().mockResolvedValueOnce(answer).mockResolvedValueOnce(event)
  const result = await generate(ask, { ...request, sources: ['只有旅游路线'] })
  expect(result).toEqual(draft)
  expect(needsHistory(result, request.material)).toBe(true)
  expect(ask.mock.calls[0][0]).not.toContain('imageQuery')
})

test('没有来源的数字不会通过历史补写混入原文', async () => {
  const ask = vi.fn<Ask>().mockResolvedValueOnce(draft).mockResolvedValueOnce({ ...event, detail: '北宋年间筑堤，全长9999米。' })
  expect(await generate(ask, request)).toEqual(draft)
  expect(ask).toHaveBeenCalledTimes(2)
})

test('补写时服务失败保留整稿，支持用户停止且不重试', async () => {
  const ask = vi.fn<Ask>().mockResolvedValueOnce(draft).mockRejectedValueOnce(Error('额度不足'))
  await expect(generate(ask, request)).rejects.toBeInstanceOf(GenerationPause)
  const controller = new AbortController()
  ask.mockResolvedValueOnce(draft)
  await expect(generate(ask, request, { signal: controller.signal, onStage() { controller.abort() } }))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(ask).toHaveBeenCalledTimes(3)
})
