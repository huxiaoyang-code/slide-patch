import { expect, test, vi } from 'vitest'
import type { Complete, ModelChoice, ModelReport, PagePlan } from '../../src/contracts'
import { samplePlan, sampleRewrite } from '../shared/sample'
import { mockAI, reply, request, suggestion } from './mock'
import { createAI } from '../../src/ai'
import { modelCompletion } from '../../src/model'

const writer: ModelChoice = { modelName: 'writer', thinking: 'high' }

test('generation snapshots model and effort, without placing them in the prompt or material', async () => {
  const { ai, complete } = mockAI()
  const choice = { ...writer }
  const onReport = vi.fn()
  complete.mockImplementation(async ({ messages }) => {
    const page = JSON.parse(messages[0].content)
    const pages = Array.from({ length: page.pageCount }, (_, i): PagePlan => {
      if (i === 0 && page.firstPage === 1) return { kind: 'cover', title: '复盘', items: [] }
      return { title: '库存', kind: 'points', items: [{ label: '复查', detail: '门店执行' }] }
    })
    return { ...reply({ title: '库存', pages }), model: 'writer' }
  })
  const result = await ai.generate({ ...request, pageCount: 11 }, {
    choice, onReport, onProgress() { choice.modelName = 'mutated'; choice.thinking = 'off' },
  })
  expect(result.pages).toHaveLength(11)
  expect(onReport).toHaveBeenCalledTimes(2)
  const reports = onReport.mock.calls.map(([r]) => r as ModelReport)
  expect(reports.map(r => [r.first, r.last])).toEqual([[1, 6], [7, 11]])
  expect(reports[0].callId).toBeTruthy()
  expect(reports[1].callId).toBeTruthy()
  expect(reports[0].callId).not.toBe(reports[1].callId)
  for (const [call] of complete.mock.calls) {
    expect(call).not.toHaveProperty('callId')
    expect(call.modelName).toBe('writer')
    expect(call.thinking).toEqual({ effort: 'high' })
    expect(JSON.stringify([call.messages, call.systemPrompt])).not.toMatch(/writer|mutated|effort|modelName|thinking/)
  }
})

test('concurrent requests deduplicate per model and effort and deliver a receipt to each task', async () => {
  const { ai, complete, onUsage } = mockAI(reply(suggestion))
  const receipts: ModelReport[] = []
  const run = (choice: ModelChoice) => ai.rewrite(sampleRewrite(), {
    choice, onReport: r => receipts.push(r),
  })
  await Promise.all([run(writer), run({ ...writer }), run({ ...writer, thinking: 'off' }),
    run({ ...writer, modelName: 'editor' }), run({ modelName: '', thinking: 'default' })])
  expect(complete).toHaveBeenCalledTimes(4)
  expect(onUsage).toHaveBeenCalledTimes(4)
  expect(receipts).toHaveLength(5)
  expect(receipts.every(r => !!r.callId && r.first === undefined && r.last === undefined)).toBe(true)
  expect(new Set(receipts.map(r => r.callId)).size).toBe(4)
  const same = receipts.filter(r => r.requestedModel === 'writer' && r.requestedThinking === 'high')
  expect(same).toHaveLength(2)
  expect(same[0].callId).toBe(same[1].callId)
  await run(writer)
  expect(receipts.at(-1)?.callId).not.toBe(same[0].callId)
  expect(complete.mock.calls[1][0].thinking).toBe(false)
  expect(complete.mock.calls[3][0]).not.toHaveProperty('thinking')
  expect(receipts.filter(r => r.requestedModel === 'editor')).toHaveLength(1)
})

test('response metadata is allowlisted and visible on billed truncation, with no retry', async () => {
  const { ai, complete } = mockAI({
    ...reply(samplePlan(), 'maxTokens'), model: 'actual',
    usage: { inputTokens: 47, outputTokens: 100, reasoningTokens: 100 },
    _meta: { maxTokens: { effective: 100 }, quotaConsumed: 0, provider: 'private',
      thinking: { applied: false, effective: { enabled: true, effort: 'medium' },
        reasoning: 'private', warning: 'private' } },
  })
  const onReport = vi.fn()
  await expect(ai.generate(request, { choice: writer, onReport })).rejects.toThrow('推理')
  expect(complete).toHaveBeenCalledOnce()
  expect(onReport).toHaveBeenCalledExactlyOnceWith({
    callId: expect.any(String), first: 1, last: request.pageCount,
    model: 'actual', requestedModel: 'writer', requestedThinking: 'high', reasoningTokens: 100,
    inputTokens: 47, outputTokens: 100, effectiveTokens: 100, quotaConsumed: 0,
    thinking: true, effort: 'medium', applied: false,
  })
})

test.each([undefined, 'writer-pro'])('a soft route (%s) preserves valid batches and keeps the same preference', async model => {
  const { ai, complete } = mockAI({ ...reply(samplePlan()), model, _meta: {} })
  const receipts: ModelReport[] = []
  const result = await ai.generate({ ...request, pageCount: 11 }, {
    choice: writer, onReport(r) { receipts.push(r) },
  })
  expect(result.pages).toHaveLength(11)
  expect(complete.mock.calls.map(([req]) => req.modelName)).toEqual(['writer', 'writer'])
  expect(receipts.map(r => [r.first, r.last])).toEqual([[1, 6], [7, 11]])
  for (const r of receipts) {
    expect(r.requestedModel).toBe('writer')
    expect(r.model).toBe(model)
    expect(r.quotaConsumed).toBeUndefined()
  }
})

test('a route mismatch keeps single-call suggestions reviewable even when a receipt listener fails', async () => {
  const { ai, complete } = mockAI(reply(suggestion))
  const onReport = vi.fn(() => { throw new Error('observer') })
  await expect(ai.rewrite(sampleRewrite(), { choice: writer, onReport })).resolves.toEqual(suggestion)
  expect(onReport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: 'mock', requestedModel: 'writer' }))
  expect(complete).toHaveBeenCalledOnce()
})

test('reasoning and source detail increase the request budget within the transport limit', async () => {
  const { ai, complete } = mockAI()
  const input = { ...request, sources: ['资料'.repeat(6000)] }
  await ai.generate(request)
  await ai.generate(input)
  for (const thinking of ['low', 'medium', 'high'] as const) {
    await ai.generate(input, { choice: { ...writer, thinking } })
  }
  const sizes = complete.mock.calls.map(([call]) => call.maxTokens)
  for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThan(sizes[i - 1])
  expect(sizes.at(-1)).toBeLessThanOrEqual(8192)
})

test.each([
  [{ code: 'APP_ERR_QUOTA_EXCEEDED' }, '额度不足'],
  [{ errorCode: 'APP_MODEL_NOT_VISION_CAPABLE' }, '无法理解图片'],
] as const)('recognizes SDK errors under details %#', async (details, text) => {
  const { ai, complete } = mockAI()
  complete.mockRejectedValueOnce({ details, message: 'private' })
  await expect(ai.generate(request)).rejects.toThrow(text)
  expect(complete).toHaveBeenCalledOnce()
})

test('quota rejection only relays numeric preflight fields and never retries', async () => {
  const { ai, complete } = mockAI()
  complete.mockRejectedValueOnce({ code: 429, details: { requiredCu: 2, remainingCu: 1, message: 'private' } })
  await expect(ai.generate(request)).rejects.toThrow('预检需要 2 CU，剩余 1 CU')
  expect(complete).toHaveBeenCalledOnce()
})

test('a missing choice stops before billing and a non-vision host error does not leak raw metadata', async () => {
  const complete = vi.fn<Complete>().mockRejectedValue({ data: { errorCode: 'APP_MODEL_NOT_VISION_CAPABLE' }, message: 'private' })
  const ai = createAI(modelCompletion({ complete }))
  await expect(ai.generate(request, { choice: writer })).rejects.toThrow('所选模型已不可用')
  expect(complete).not.toHaveBeenCalled()
  await expect(ai.generate(request, { choice: { modelName: '', thinking: 'default' } })).rejects.toThrow('无法理解图片')
  expect(complete).toHaveBeenCalledOnce()
})
