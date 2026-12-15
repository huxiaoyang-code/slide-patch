import { expect, test } from 'vitest'
import { samplePlan, sampleRewrite } from '../shared/sample'
import { mockAI, reply, request, suggestion } from './mock'

test('相同输入并发生成只计一次，完成后允许新请求，结果互不污染', async () => {
  const { ai, complete, onUsage } = mockAI()
  const [a, b] = await Promise.all([ai.generate(request), ai.generate({ ...request })])
  expect(complete).toHaveBeenCalledTimes(1)
  expect(onUsage).toHaveBeenCalledExactlyOnceWith({ quotaConsumed: 0.25, outputTokens: 330, latencyMs: 80 })
  a.pages[0].title = '本地修改'
  expect(b).toEqual(samplePlan())
  await ai.generate(request)
  expect(complete).toHaveBeenCalledTimes(2)
  expect(onUsage).toHaveBeenCalledTimes(2)
})

test('多次点击改写只发送一次，不同指令、上下文和选区各发一次', async () => {
  const { ai, complete, onUsage } = mockAI(reply(suggestion))
  const input = sampleRewrite()
  await Promise.all([
    ai.rewrite(input), ai.rewrite(sampleRewrite()),
    ai.rewrite({ ...input, instruction: '改为口语' }),
    ai.rewrite({ ...input, context: '进度汇报' }),
    ai.rewrite({ ...input, targets: [{ ...input.targets[0], text: '本周试点门店升级比例为' }] }),
  ])
  expect(complete).toHaveBeenCalledTimes(4)
  expect(onUsage).toHaveBeenCalledTimes(4)
})

test('并发失败不自动重试，清除在途记录后可再次主动调用', async () => {
  const { ai, complete, onUsage } = mockAI(reply(suggestion))
  complete.mockRejectedValueOnce({ code: 'quota_exceeded' })
  const pending = [ai.rewrite(sampleRewrite()), ai.rewrite(sampleRewrite())]
  await Promise.all(pending.map(p => expect(p).rejects.toThrow(/额度/)))
  expect(complete).toHaveBeenCalledTimes(1)
  expect(onUsage).not.toHaveBeenCalled()
  expect(await ai.rewrite(sampleRewrite())).toEqual(suggestion)
  expect(complete).toHaveBeenCalledTimes(2)
  expect(onUsage).toHaveBeenCalledOnce()
})

test.each([
  ['maxTokens', /截断/], ['contentFilter', /过滤/], ['toolUse', /工具/], ['other', /未确认/],
] as const)('即使 JSON 完整，%s 也拒绝并记录已报告用量', async (reason, error) => {
  const { ai, complete, onUsage } = mockAI(reply(samplePlan(), reason))
  await expect(ai.generate(request)).rejects.toThrow(error)
  expect(complete).toHaveBeenCalledTimes(1)
  expect(onUsage).toHaveBeenCalledExactlyOnceWith({ quotaConsumed: 0.25, outputTokens: 330, latencyMs: 80 })
})

test.each([
  { type: 'text', text: '这里是结果 {}' },
  { type: 'text', text: '{"title":' },
  { type: 'text', text: ' ' },
  { type: 'text', text: 'a'.repeat(65_537) },
  { type: 'image', text: JSON.stringify(samplePlan()) },
  null,
])('拒绝无效 JSON、空内容、非文本和过长输出 %#', async content => {
  const { ai, complete, onUsage } = mockAI({ ...reply(samplePlan()), content })
  await expect(ai.generate(request)).rejects.toThrow(/JSON|文字/)
  expect(complete).toHaveBeenCalledTimes(1)
  expect(onUsage).toHaveBeenCalledOnce()
})

test.each([
  [{ name: 'APP_QUOTA_EXCEEDED' }, /额度不足/],
  [{ code: 'APP_ERR_QUOTA_EXCEEDED' }, /额度不足/],
  [{ code: 'not_implemented' }, /权限/],
  [{ code: 'wait_timeout' }, /超时/],
  [new Error('private'), /网络/],
] as const)('宿主异常不重试、不泄露错误正文 %#', async (error, reason) => {
  const { ai, complete } = mockAI()
  complete.mockRejectedValueOnce(error)
  const result = ai.generate(request)
  await expect(result).rejects.toThrow(reason)
  await expect(result).rejects.not.toThrow(/private/)
  expect(complete).toHaveBeenCalledTimes(1)
})

test('缺失和无效用量不当成零，显式为零时保留，忽略私有元数据', async () => {
  const { content, stopReason } = reply(suggestion)
  const { ai, complete, onUsage } = mockAI({ content, stopReason })
  await ai.rewrite(sampleRewrite())
  expect(onUsage).toHaveBeenLastCalledWith({})
  complete.mockResolvedValueOnce({
    content, stopReason, usage: { outputTokens: -1 },
    _meta: { quotaConsumed: 0, latencyMs: Infinity, appSessionUuid: 'private' },
  })
  await ai.rewrite(sampleRewrite())
  expect(onUsage).toHaveBeenLastCalledWith({ quotaConsumed: 0 })
})

test('回调抛错仍返回已计费的有效建议', async () => {
  const { ai, complete, onUsage } = mockAI(reply(suggestion))
  onUsage.mockImplementation(() => { throw new Error('observer') })
  expect(await ai.rewrite(sampleRewrite())).toEqual(suggestion)
  expect(complete).toHaveBeenCalledOnce()
})

test.each([
  String.raw`[{"grantId":"outside","grant\u0049d":"a","value":"替换"}]`,
  '[{"grantId":"a","value":"原文","value":"替换"}]',
  '[{"grantId":"a","value":"\\u0000"}]',
  '[{"grantId":"a","value":"\\ud800"}]',
])('拒绝 JSON 重复字段和无法写入 PPTX 的字符串 %#', async text => {
  const { ai, complete } = mockAI({ content: { type: 'text', text }, stopReason: 'endTurn' })
  await expect(ai.rewrite(sampleRewrite())).rejects.toThrow(/JSON/)
  expect(complete).toHaveBeenCalledTimes(1)
})

test('合法内容里的引号、冒号、反斜线和表情保持原样', async () => {
  const output = [{ grantId: 'a', value: '分组: "进展": 😀，A\\B' }]
  const { ai } = mockAI(reply(output))
  expect(await ai.rewrite(sampleRewrite())).toEqual(output)
})
