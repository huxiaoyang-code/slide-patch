import { expect, test, vi } from 'vitest'
import {
  authorize, checkedProposal, evaluate, prepareRewrite, reconfirm, startReview, toggleLock,
} from '../../src/studio/review'
import { phrase, sampleRewrite, sampleState, selected, shorter } from '../shared/sample'

test('only the selected phrase, its protected literals and a temporary ID leave the editor', () => {
  const state = sampleState()
  state.locks.push({ slideId: 's18', shapeId: selected.shapeId, kind: 'literal', value: '90%' })
  const selection = structuredClone(selected)
  const expected = sampleRewrite()
  const { scope, request } = prepareRewrite(state, [selection], expected.instruction)
  const id = scope.grants[0].id
  expected.targets[0].grantId = id
  expect(request).toEqual(expected)

  selection.range!.start = 0
  expect(scope).toEqual({ revision: 0, grants: [{ id, field: 'text', target: selected }] })
  expect(() => authorize(state, [selected], 'color')).toThrow()
})

test('a read-only shape or a broken UTF-16 range blocks the request before disclosure', () => {
  const state = sampleState()
  const [body, bar] = state.deck.slides[0].shapes
  state.deck.slides[0].shapes[1] = { ...bar, kind: 'readonly', editable: [], reason: '只读图表' }
  const chart = { slideId: 's8', shapeId: bar.id }
  expect(() => prepareRewrite(state, [selected, chart], '精简')).toThrow('只读图表')

  if (body.kind !== 'text') throw new Error('缺少正文')
  body.paragraphs = [{ runs: [{ text: '📊' }, { text: '进度' }] }]
  const select = (start: number, end: number) =>
    prepareRewrite(state, [{ ...selected, range: { start, end } }], '精简')
  for (const [start, end] of [[0, 1], [1, 3], [0, 5], [2, 2]]) {
    expect(() => select(start, end)).toThrow()
  }
  expect(select(0, 2).request.targets[0].text).toBe('📊')
})

test('locking and unlocking invalidate old suggestions even if the text stays the same', () => {
  const state = sampleState()
  const pending = prepareRewrite(state, [selected], '精简')
  const grantId = pending.scope.grants[0].id
  const proposal = checkedProposal(startReview(pending, [{ grantId, value: shorter }]))
  const lock = { slideId: 's8', shapeId: 's8-body', kind: 'content' } as const
  const locked = toggleLock(state, lock)
  expect(() => prepareRewrite(locked, [selected], '精简')).toThrow('锁定')
  const unlocked = toggleLock(locked, lock)
  expect(unlocked).toEqual({ ...state, revision: 2 })
  const apply = vi.fn()
  expect(evaluate(unlocked, proposal, apply).ok).toBe(false)
  expect(apply).not.toHaveBeenCalled()
})

const other = { ...selected, slideId: 's18', shapeId: 's18-body' }

test('rejects the whole reply for an unknown, duplicate or missing grant', () => {
  const pending = prepareRewrite(sampleState(), [selected, other], '精简')
  const [a, b] = pending.scope.grants.map(g => ({ grantId: g.id, value: shorter }))
  const rogue = { grantId: 'unknown', value: '修改标题' }
  for (const reply of [[a, rogue], [a, b, rogue], [a, a], [a]]) {
    expect(() => startReview(pending, reply)).toThrow()
  }
})

test('only checked edits commit, and remaining suggestions need fresh grants and unchanged text', () => {
  const state = sampleState()
  const pending = prepareRewrite(state, [selected, other], '精简')
  const [a, b] = pending.scope.grants
  expect(a.id).not.toBe(b.id)
  const review = startReview(pending, [
    { grantId: b.id, value: '升级占比为' }, { grantId: a.id, value: shorter },
  ])
  const [first, second] = review.rows
  expect(first).toMatchObject({ grantId: a.id, before: phrase, value: shorter })
  first.value = '门店升级率为'
  second.checked = false
  expect(checkedProposal(review)).toEqual({
    scope: pending.scope, changes: [{ grantId: a.id, value: first.value }],
  })

  const remaining = { scope: review.scope, rows: [second] }
  const next = { ...state, revision: 1 }
  const fresh = reconfirm(next, remaining)
  expect(fresh.scope.revision).toBe(1)
  expect(fresh.scope.grants[0].target).toEqual(other)
  expect(fresh.scope.grants[0].id).not.toBe(b.id)
  expect(checkedProposal(fresh).changes).toEqual([{ grantId: fresh.scope.grants[0].id, value: '升级占比为' }])

  const body = next.deck.slides[1].shapes[0]
  if (body.kind !== 'text') throw new Error('缺少正文')
  body.paragraphs[0].runs[1].text = '已被手动编辑'
  expect(() => reconfirm(next, remaining)).toThrow()
})
