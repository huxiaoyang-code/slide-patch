import { expect, test, vi } from 'vitest'
import { modelCompletion, type HostLlm } from '../../src/model'
import { createAI } from '../../src/ai'
import { prepareRewrite } from '../../src/studio/review'
import { sampleState, selected, shorter } from '../shared/sample'

const models = [
  { modelName: 'plain', pricing: { inputCU: 1, outputCU: 1 } },
  { modelName: 'structured', pricing: { inputCU: 2, outputCU: 2 }, capabilities: { supportsStructuredOutput: true } },
  { modelName: 'large', pricing: { inputCU: 8, outputCU: 8 }, capabilities: { supportsStructuredOutput: true } },
]
const input = { messages: [], maxTokens: 500 }

test('discover once, prefer low-cost structured output, retain the user preference when present', async () => {
  const catalog = vi.fn(async () => ({ models }))
  const complete = vi.fn<HostLlm['complete']>(async () => ({}))
  const run = modelCompletion({ catalog, complete })
  await Promise.all([run(input), run(input)])
  expect(catalog).toHaveBeenCalledOnce()
  expect(complete.mock.calls[0][0].modelPreferences?.hints).toEqual([{ name: 'structured' }])
  for (const catalog of [async () => ({ models: [{ ...models[2], isUserPreferred: true }] }),
    async () => { throw Error('catalog unavailable') }]) {
    await modelCompletion({ catalog, complete })(input)
    expect(complete).toHaveBeenLastCalledWith(input)
  }
})

test('only opt-in adds current-page context to the host request, never another page or the file', async () => {
  const state = sampleState()
  const other = state.deck.slides[1].shapes[0]
  if (other.kind !== 'text') throw Error('sample')
  other.paragraphs[0].runs[0].text = 'OTHER_PAGE'
  for (const enabled of [false, true]) {
    const { request } = prepareRewrite(state, [selected], '精简', enabled)
    const complete = vi.fn<HostLlm['complete']>(async args => {
      const raw = args.messages[0].content
      if (typeof raw !== 'string') throw Error('Expected a text-only request')
      const payload = JSON.parse(raw)
      expect(raw).not.toContain('OTHER_PAGE')
      expect(payload.targets[0].protectedLiterals).toEqual([])
      if (enabled) expect(payload.context).toContain('统计结果')
      else expect(raw).not.toContain('80%')
      return { stopReason: 'endTurn', content: { type: 'text',
        text: JSON.stringify([{ grantId: request.targets[0].grantId, value: shorter }]) } }
    })
    expect(await createAI(modelCompletion({ complete })).rewrite(request)).toHaveLength(1)
    expect(complete).toHaveBeenCalledOnce()
  }
})

test('failure of a provider never schedules another paid completion', async () => {
  const complete = vi.fn<HostLlm['complete']>().mockRejectedValue({ code: 'APP_PROVIDER_ERROR' })
  await expect(createAI(modelCompletion({ complete })).rewrite(
    prepareRewrite(sampleState(), [selected], '简化').request,
  )).rejects.toThrow('模型暂不可用')
  expect(complete).toHaveBeenCalledOnce()
})
