import { expect, test, vi } from 'vitest'
import { createAI } from '../../src/ai'
import type { Complete, EditResult, EditState, RewriteRequest, Selection } from '../../src/contracts'
import { apply, preview, redo, undo } from '../../src/edits'
import { layout } from '../../src/layout'
import {
  checkedProposal, evaluate, newDraft, objectAt, prepareRewrite, reconfirm,
  startReview, textOf, toggleLock,
} from '../../src/studio/review'
import { reply, request } from '../ai/mock'
import { phrase, prefix, samplePlan, sampleState, selected, shorter } from '../shared/sample'

function success(result: EditResult) {
  if (!result.ok) throw new Error(result.reason)
  return result.state
}

function read(state: EditState, target: Selection) {
  const shape = objectAt(state, target)
  if (shape?.kind !== 'text') throw new Error('未找到文本框')
  return textOf(shape)
}

function find(state: EditState, value: string): Selection {
  for (const slide of state.deck.slides) {
    const shape = slide.shapes.find(s => s.kind === 'text' && textOf(s) === value)
    if (shape) return { slideId: slide.id, shapeId: shape.id }
  }
  throw new Error('文稿中未找到指定文字')
}

test('生成后本地换主题，多选建议乱序返回，部分采纳后重新确认，撤销首项不影响第二项', async () => {
  const complete = vi.fn<Complete>()
    .mockResolvedValueOnce(reply(samplePlan()))
    .mockImplementationOnce(async ({ messages }) => {
      const { targets }: RewriteRequest = JSON.parse(messages[0].content)
      return reply([
        { grantId: targets[1].grantId, value: '闭店后抽检' },
        { grantId: targets[0].grantId, value: '检查终端和网络' },
      ])
    })
  const usage = vi.fn()
  const ai = createAI(complete, usage)
  const plan = await ai.generate(request)
  const light = layout(plan, 'light')
  const { state } = newDraft({ deck: layout(plan, 'dark') })
  expect(light.slides).toHaveLength(request.pageCount)
  expect(state.deck.slides).toHaveLength(request.pageCount)
  expect(state.deck.slides[0].background).not.toBe(light.slides[0].background)
  expect(complete).toHaveBeenCalledOnce()
  const a = find(state, '核验终端与网络')
  const b = find(state, '闭店后执行并抽检')
  const prepared = prepareRewrite(state, [a, b], '精简表达')
  const review = startReview(prepared, await ai.rewrite(prepared.request))
  expect(review.rows.map(row => row.value)).toEqual(['检查终端和网络', '闭店后抽检'])

  review.rows[1].checked = false
  const first = checkedProposal(review)
  const compared = success(evaluate(state, first, () => preview(state, first)))
  expect(read(compared, a)).toBe('检查终端和网络')
  expect(read(state, a)).toBe('核验终端与网络')
  expect(compared.history).toEqual([])
  const accepted = success(apply(state, first, '采纳首项'))
  expect(accepted.deck).toEqual(compared.deck)
  expect(read(accepted, b)).toBe('闭店后执行并抽检')
  expect(apply(accepted, first, '旧授权')).toMatchObject({ ok: false })

  const rest = reconfirm(accepted, { scope: review.scope, rows: review.rows.slice(1) })
  const both = success(apply(accepted, checkedProposal(rest), '采纳剩余项'))
  const restored = success(undo(both, accepted.history[0].id))
  expect(read(restored, a)).toBe('核验终端与网络')
  expect(read(restored, b)).toBe('闭店后抽检')
  expect(success(redo(restored, accepted.history[0].id)).deck).toEqual(both.deck)
  expect(complete).toHaveBeenCalledTimes(2)
  expect(usage).toHaveBeenCalledTimes(2)
})

test('精确选区只发送授权文字，跨边界改锁值、审阅时篡改数字和过期授权均不生效', async () => {
  const state = sampleState()
  const draft = structuredClone(state)
  const prepared = prepareRewrite(state, [selected], '压缩表达')
  const grantId = prepared.scope.grants[0].id
  const complete = vi.fn<Complete>().mockResolvedValue(reply([{ grantId, value: shorter }]))
  const ai = createAI(complete)
  const review = startReview(prepared, await ai.rewrite(prepared.request))
  expect(JSON.parse(complete.mock.calls[0][0].messages[0].content)).toEqual({
    instruction: '压缩表达', targets: [{ grantId, text: phrase, protectedLiterals: [] }],
  })
  const valid = checkedProposal(review)
  const accepted = success(apply(state, valid, '采纳精简'))
  expect(read(accepted, selected)).toBe(prefix + shorter + '80%。')
  expect(accepted.deck.slides[1]).toEqual(draft.deck.slides[1])
  const locked = toggleLock(state, { slideId: selected.slideId, shapeId: selected.shapeId, kind: 'content' })
  expect(evaluate(locked, valid, () => preview(locked, valid))).toMatchObject({ ok: false, reason: /过期/ })

  // The model cannot see the protected 80%. Adding a leading 1 would turn it into 180%.
  review.rows[0].value = shorter + '1'
  const tampered = checkedProposal(review)
  expect(preview(state, tampered)).toMatchObject({ ok: false, reason: /锁定/ })
  expect(apply(state, tampered, '伪造')).toMatchObject({ ok: false, reason: /锁定/ })
  expect(state).toEqual(draft)
  expect(complete).toHaveBeenCalledOnce()
})

test('平台返回的 Windows 换行在排版和整框改写时保留两段，合并段落仍被拦截', async () => {
  const source = samplePlan()
  source.pages[1].items[0].detail = '应验证退款\r\n应验证跨店退换'
  const complete = vi.fn<Complete>()
    .mockResolvedValueOnce(reply(source))
    .mockImplementationOnce(async ({ messages }) => {
      const { targets }: RewriteRequest = JSON.parse(messages[0].content)
      return reply([{ grantId: targets[0].grantId, value: '验证退款\r\n验证跨店退换' }])
    })
  const ai = createAI(complete)
  const { state } = newDraft({ deck: layout(await ai.generate(request), 'light') })
  const target = find(state, '应验证退款\n应验证跨店退换')
  const prepared = prepareRewrite(state, [target], '精简')
  const review = startReview(prepared, await ai.rewrite(prepared.request))
  const proposal = checkedProposal(review)
  const accepted = success(apply(state, proposal, '精简两段'))
  expect(read(accepted, target)).toBe('验证退款\n验证跨店退换')
  expect(success(undo(accepted, accepted.history[0].id)).deck).toEqual(state.deck)
  review.rows[0].value = '验证退款及跨店退换'
  expect(preview(state, checkedProposal(review))).toMatchObject({ ok: false, reason: /换行/ })
  expect(complete).toHaveBeenCalledTimes(2)
})

test('模型越界时整批拒绝，原稿不变且不产生第二次请求', async () => {
  const state = sampleState()
  const saved = structuredClone(state)
  const { scope, request } = prepareRewrite(state, [selected], '压缩表达')
  const complete = vi.fn<Complete>().mockResolvedValue(reply([
    { grantId: scope.grants[0].id, value: shorter },
    { grantId: 's18-body', value: '越权改另一页' },
  ]))
  await expect(createAI(complete).rewrite(request)).rejects.toThrow(/未授权/)
  expect(complete).toHaveBeenCalledOnce()
  expect(state).toEqual(saved)
})
