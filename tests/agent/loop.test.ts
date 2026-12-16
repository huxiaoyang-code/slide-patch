import { expect, test, vi } from 'vitest'
import type { AgentTurn, FrameProps, Plan } from '../../src/contracts'
import { layout } from '../../src/layout'
import { createAI } from '../../src/ai'
import { modelCompletion, type HostLlm } from '../../src/model'
import { composePage, designDeck } from '../../src/agent/generate'
import { runTools, type Run } from '../../src/agent/loop'
import { visibility } from '../../src/agent/visibility'
import { samplePlan } from '../shared/sample'

const plan: Plan = { title: '进度', pages: [
  { kind: 'points', title: '试点进度', items: [{ label: '本周', detail: '已完成 80%' }] },
] }
const request = { material: '试点进度', audience: '负责人', pageCount: 1 }
const deck = layout(plan, 'light')
const frame: FrameProps = { width: deck.width, height: deck.height, slide: deck.slides[0] }
function run(turn: AgentTurn): Run {
  return { turn, vision: false, signal: new AbortController().signal, progress() {} }
}
const objects = ['title','i1-label','i1-detail'].map((id, i) => ({
  kind: 'text', ref: 's1-' + id, x: 52, y: 24 + i * 140, w: 520, h: 126, size: [38,26,80][i],
}))
const design = { tool: 'compose', objects }
const finish = { tool: 'finish' }
const task = { system: 'design', input: {}, original: frame, assets: ['asset'],
  apply: (answer: unknown) => ({ frame, result: answer }) }

test('generation corrects dropped content, ungrounded numbers and layout before accepting a free composition', async () => {
  const replies = [
    { tool: 'measure', text: '本周', width: 520, size: 26 },
    { ...design, objects: objects.slice(0, 2) },
    { ...design, objects: [...objects, { ...objects[1], text: '95%', ref: undefined }] },
    { ...design, objects: [...objects.slice(0, 2), { ...objects[2], y: 24 }] },
    design, finish,
  ]
  const observations: object[] = []
  const result = await designDeck(run(async (_, input, controls) => {
    observations.push(input)
    expect(controls.images).toEqual([])
    return replies.shift()
  }), deck, plan, request)
  expect(observations).toHaveLength(6)
  expect(observations[1]).toMatchObject({ feedback: [expect.stringContaining('预计需要')] })
  expect(observations[3]).toMatchObject({ measurements: [{ text: '本周', width: 520, size: 26 }] })
  expect(observations[2]).toMatchObject({ feedback: [expect.stringContaining('遗漏')] })
  expect(observations[3]).toMatchObject({ feedback: [expect.stringContaining('没有来源')] })
  expect(observations[4]).toMatchObject({ canFinish: false, mustFix: [expect.stringContaining('相交')] })
  expect(observations[5]).toMatchObject({ canFinish: true, previous: design })
  expect(result.slides[0].shapes).toHaveLength(3)
  expect(result.slides[0].shapes[2]).toMatchObject({ font: { fontSize: 80 },
    paragraphs: [{ runs: [{ text: '已完成 ' }, { text: '80%' }] }] })
  expect(deck.slides[0].shapes[0].id).not.toContain('design')
})

test('a repeated valid page after review finishes without spending all seven turns', async () => {
  const turn = vi.fn<AgentTurn>().mockResolvedValue(design)
  const designed = await designDeck(run(turn), deck, plan, request)
  expect(turn).toHaveBeenCalledTimes(2)
  expect(designed.slides[0].shapes[0].id).toContain('design')
})

test('quota interruption keeps the last valid composition only and stops the remaining calls', async () => {
  const two = { ...deck, slides: [...deck.slides, { ...deck.slides[0], id: 's2' }] }
  const turn = vi.fn<AgentTurn>().mockResolvedValueOnce(design)
    .mockResolvedValueOnce({ ...design, objects: [...objects.slice(0, 2), { ...objects[2], y: 24 }] })
    .mockRejectedValue(Error('Anna 额度不足'))
  const designed = await designDeck(run(turn), two, plan, request)
  expect(turn).toHaveBeenCalledTimes(3)
  expect(designed.slides[0].shapes[2]).toMatchObject({ y: objects[2].y })
  expect(designed.slides[0].shapes[0].id).toContain('design')
  expect(designed.slides[1]).toBe(two.slides[1])
  expect(designed.warnings.join(' ')).toContain('复核中断')
  const invalid = vi.fn<AgentTurn>().mockResolvedValueOnce({ ...design, objects: [{ ...objects[0], x: -40 }, ...objects.slice(1)] })
    .mockRejectedValue(Error('Anna 额度不足'))
  expect((await designDeck(run(invalid), deck, plan, request)).slides[0]).toBe(deck.slides[0])
})

test('step numbering is limited to complete standalone sequences and cannot smuggle additional facts', () => {
  const withSteps = (...numbers: string[]) => ({ ...design, objects: [...objects,
    ...numbers.map(text => ({ ...objects[1], ref: undefined, text }))] })
  const numbered = (...labels: string[]) => composePage(withSteps(...labels), frame.slide, deck, ['1','2'])
  expect(numbered('01','02').shapes).toHaveLength(5)
  for (const ids of [['1'], ['1','2%'], ['1','3'], ['1','2万'], ['1','新增2家']]) {
    expect(() => numbered(...ids)).toThrow('没有来源')
  }
  expect(() => composePage(withSteps('1', '2'), frame.slide, deck)).toThrow('没有来源')
})

test('a same-color label is corrected on a blank canvas and rejected without mutation in edit mode', () => {
  const bg = { kind: 'rect', x: 0, y: 0, w: 960, h: 540, fill: '#0A1F3D' }
  const circle = { kind: 'ellipse', x: 200, y: 70, w: 400, h: 400, fill: '#FF7B00' }
  const label = { ...objects[1], x: 300, y: 330, w: 200, h: 40, color: '#FF7B00' }
  const { shapes } = composePage({ ...design, objects: [bg, circle, label, objects[0], objects[2]] }, frame.slide, deck)
  const slide = { ...frame.slide, shapes: shapes.slice(0, 3) }
  const source = structuredClone(slide)
  expect(visibility(slide).issues[0]).toContain('对比度')
  expect(slide).toStrictEqual(source)
  expect(visibility(slide, true).adjustments[0]).toContain('#0A1F3D')
  expect(visibility(slide).issues).toEqual([])
  expect(visibility({ ...slide, shapes: [shapes[2], shapes[1]] }, true).issues[0]).toContain('遮挡')
})

test('a photo can appear as a full view and a detail, without changing the original', () => {
  const slide = structuredClone(frame.slide)
  slide.shapes.push({ kind: 'readonly', previewKind: 'generated-photo', id: 'map', name: '地图',
    x: 0, y: 0, w: 400, h: 200, previewDataUrl: 'data:image/png;base64,AA==', reason: '', editable: [] })
  const photo = { kind: 'photo', x: 600, y: 40, w: 300, h: 200 }
  const crop = { x: .25, y: .25, w: .25, h: .5 }
  const compose = (extras: object[]) => composePage({ ...design, objects: [...objects, ...extras] }, slide, deck)
  expect(() => compose([])).toThrow('图片')
  expect(() => compose([{ ...photo, crop: { ...crop, x: .9 } }])).toThrow('裁剪')
  expect(compose([photo, { ...photo, y: 260, crop }]).shapes.slice(-2)).toMatchObject([
    { w: 300, h: 150, y: 65 }, { w: 200, h: 200, x: 650, crop },
  ])
  expect(slide.shapes.at(-1)).not.toHaveProperty('crop')
})

test('vision sends only the original, asset and current preview, while text mode omits all pixels', async () => {
  for (const vision of [true, false]) {
    const turn = vi.fn<AgentTurn>().mockResolvedValueOnce(design).mockResolvedValueOnce(finish)
    const inspect = vi.fn().mockResolvedValueOnce({ issues: [], image: 'before' })
      .mockResolvedValueOnce({ issues: [], image: 'after' })
    expect(await runTools({ ...run(turn), vision }, task, inspect)).toEqual(design)
    expect(turn.mock.calls[0][2].images).toEqual(vision ? ['before','asset'] : [])
    expect(turn.mock.calls[1][2].images).toEqual(vision ? ['before','asset','after'] : [])
    expect(JSON.stringify(turn.mock.calls[1][1])).not.toContain('memory')
  }
})

test('a malformed reply gets feedback, fenced JSON works and repeated keys are rejected', async () => {
  const complete = vi.fn<HostLlm['complete']>()
  for (const text of ['{"tool":"blocked","tool":"finish"}', '```json\n{"tool":"test"}\n```', '{"tool":"finish"}']) {
    complete.mockResolvedValueOnce({ stopReason: 'endTurn', content: { type: 'text', text } })
  }
  const ai = createAI(modelCompletion({ complete }))
  expect(await runTools(run(ai.turn!), task)).toEqual({ tool: 'test' })
  expect(complete).toHaveBeenCalledTimes(3)
  expect(complete.mock.calls[1][0].messages[0].content).toContain('重复键')
})

test('the host requires explicit vision support even when following the default model', async () => {
  for (const supported of [true, false]) {
    const complete = vi.fn<HostLlm['complete']>().mockResolvedValue({})
    const host = modelCompletion({ complete, catalog: async () => ({ models: [
      { modelName: 'default', isUserPreferred: true, capabilities: { supportsVision: supported } },
    ] }) })
    await host.models!.list()
    const result = host({ messages: [{ role: 'user', content: 'request' }], modelName: '', maxTokens: 800,
      images: ['data:image/jpeg;base64,QQ=='] })
    if (supported) {
      await result
      expect(complete.mock.calls[0][0].messages[0].content).toEqual([
        { type: 'text', text: 'request' }, { type: 'image', mimeType: 'image/jpeg', data: 'QQ==' },
      ])
    } else {
      await expect(result).rejects.toMatchObject({ code: 'APP_MODEL_NOT_VISION_CAPABLE' })
      expect(complete).not.toHaveBeenCalled()
    }
  }
})

test('the turn cap never returns a rejected candidate and never forces an invalid finish', async () => {
  const turn = vi.fn<AgentTurn>().mockResolvedValueOnce('valid').mockResolvedValue('invalid')
  const review = { ...task, apply: (value: unknown) => ({ result: value, frame: {
    ...frame, slide: { ...frame.slide, id: String(value) },
  } }), check: (draft: FrameProps) => draft.slide.id === 'valid' ? [] : ['文字越界'] }
  expect(await runTools(run(turn), review)).toBe('valid')
  expect(turn).toHaveBeenCalledTimes(7)
  await expect(runTools(run(turn), review)).rejects.toThrow('文字越界')
  expect(turn).toHaveBeenCalledTimes(14)
})

test('cancel during a model call discards its result before invoking the tool', async () => {
  const controller = new AbortController()
  const apply = vi.fn(task.apply)
  await expect(runTools({ ...run(async () => { controller.abort(); return design }),
    signal: controller.signal }, { ...task, apply })).rejects.toMatchObject({ name: 'AbortError' })
  expect(apply).not.toHaveBeenCalled()
})

test('a provider or quota error stops future pages and preserves all fallback pages', async () => {
  const outline = samplePlan()
  const fallback = layout(outline, 'dark')
  for (const turn of [
    vi.fn<AgentTurn>().mockRejectedValue(new Error('Anna 请求失败')),
    vi.fn<AgentTurn>().mockRejectedValue(new Error('Anna 额度不足')),
  ]) {
    const result = await designDeck({ ...run(turn), choice: { modelName: 'chosen', thinking: 'default' } },
      fallback, outline, { ...request, pageCount: outline.pages.length })
    expect(turn).toHaveBeenCalledOnce()
    expect(result.slides).toEqual(fallback.slides)
    expect(result.warnings.at(-1)).toContain('停止后续设计')
  }
})

test('a different or missing route still permits design and review with the original full model hint', async () => {
  const modelName = 'openai/gpt-5.6-luna'
  const choice = Object.freeze({ modelName, thinking: 'default' as const })
  const complete = vi.fn<HostLlm['complete']>()
  for (const [i, result] of [design, finish].entries()) {
    complete.mockResolvedValueOnce({ model: i ? undefined : modelName + '-pro', stopReason: 'endTurn',
      content: { type: 'text', text: JSON.stringify(result) }, _meta: { quotaConsumed: i ? 0 : 0.25 } })
  }
  const adapter = modelCompletion({ complete, catalog: async () => ({ models: [
    { modelName: modelName + '-pro', isUserPreferred: true }, { modelName },
  ] }) })
  const ai = createAI(adapter)
  const onReport = vi.fn()
  const result = await designDeck({ ...run(ai.turn!), choice, onReport }, deck, plan, request)
  expect(result.slides[0].shapes).toHaveLength(3)
  expect(result.warnings).toEqual(deck.warnings)
  expect(complete.mock.calls.map(([r]) => r.modelPreferences)).toEqual([
    { hints: [{ name: modelName }] }, { hints: [{ name: modelName }] },
  ])
  expect(onReport).toHaveBeenCalledTimes(2)
  expect(onReport.mock.calls[0][0]).toMatchObject({ requestedModel: modelName, model: modelName + '-pro', quotaConsumed: 0.25 })
  expect(onReport.mock.calls[1][0]).toMatchObject({ requestedModel: modelName, quotaConsumed: 0 })
  expect(onReport.mock.calls[1][0].model).toBeUndefined()
})
