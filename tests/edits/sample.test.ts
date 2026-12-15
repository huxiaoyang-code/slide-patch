import { expect, test } from 'vitest'
import type { EditPort } from '../../src/contracts'
import * as edits from '../../src/edits'
import { sampleProposal, sampleState, shorter } from '../shared/sample'
import { change, frame, ok, reopen } from './helpers'

const { apply, preview, undo, redo }: EditPort = edits
const bar = { slideId: 's8', shapeId: 's8-bar' }

test('sample preview and commit only change the second run of s8-body', () => {
  const original = sampleState()
  frame(original).source = { node: ['slide8', 1, 2], nested: { key: 123 } }
  const state = structuredClone(original)
  const proposal = sampleProposal()
  const expected = structuredClone(original.deck)
  const shape = expected.slides[0].shapes[0]
  if (shape.kind !== 'text') throw new Error('bad sample')
  shape.paragraphs[0].runs[1].text = shorter

  const compared = ok(preview(state, proposal))
  expect(compared).toStrictEqual({ ...original, deck: expected })
  expect(state).toStrictEqual(original)
  const next = ok(apply(state, proposal, '精简'))
  expect(next.deck).toStrictEqual(expected)
  expect(state).toStrictEqual(original)
  expect(proposal).toStrictEqual(sampleProposal())
  proposal.scope.grants[0].target.range!.start = 0
  proposal.changes[0].value = '覆盖'
  expect(next.history[0]).toMatchObject(sampleProposal())
  expect(ok(undo(reopen(next), next.history[0].id)).deck).toStrictEqual(original.deck)
})

test('undo A, keep B, reopen, redo A and undo B independently', () => {
  const state = sampleState()
  const a = ok(apply(state, sampleProposal(), '精简正文'))
  const both = ok(apply(a, change(a, '#22AB88', 'fill', undefined, false, bar), '改色条'))
  const [first, second] = both.history
  const snapshot = structuredClone(both)
  const onlyB = ok(undo(both, first.id))
  expect(both).toStrictEqual(snapshot)
  const expected = structuredClone(state.deck)
  expected.slides[0].shapes[1].fill = '#22AB88'
  expect(reopen(onlyB).deck).toStrictEqual(expected)
  expect(onlyB.revision).toBe(3)
  const restored = ok(redo(reopen(onlyB), first.id))
  expect(restored.deck).toStrictEqual(both.deck)
  expect(restored.revision).toBe(4)
  expect(ok(undo(restored, second.id)).deck).toStrictEqual(a.deck)
  expect(redo(restored, second.id).ok).toBe(false)
  expect(undo(onlyB, first.id).ok).toBe(false)
  expect(undo(restored, 'missing').ok).toBe(false)
})

test('preview grants no permission to bypass a new lock, including undo and redo', () => {
  const s = sampleState()
  const proposal = sampleProposal()
  const a = ok(apply(s, proposal, '精简'))
  const id = a.history[0].id
  const b = ok(undo(a, id))
  const lock = { ...bar, kind: 'all' as const, shapeId: 's8-body' }
  expect(preview(s, proposal).ok).toBe(true)
  for (const state of [s, a, b]) state.locks.push(lock)
  expect(apply(s, proposal, '精简').ok).toBe(false)
  expect(undo(a, id).ok).toBe(false)
  expect(redo(b, id).ok).toBe(false)
})

test('failed undo of a batch never rolls back even one earlier field', () => {
  const s = sampleState()
  const p = sampleProposal()
  p.scope.grants.push({ id: 'b', target: bar, field: 'fill' })
  p.changes.push({ grantId: 'b', value: '#334455' })
  const a = ok(apply(s, p, '精简并改色'))
  a.locks.push({ ...bar, kind: 'style' })
  const snapshot = structuredClone(a)
  expect(undo(a, a.history[0].id).ok).toBe(false)
  expect(a).toStrictEqual(snapshot)
})

test('position and fill are independent and an absent fill round-trips exactly', () => {
  const s = sampleState()
  delete s.deck.slides[0].shapes[1].fill
  const a = ok(apply(s, change(s, '#111111', 'fill', undefined, false, bar), '加底色'))
  const b = ok(apply(a, change(a, 0, 'x', undefined, false, bar), '左移'))
  const c = ok(undo(reopen(b), a.history[0].id))
  const expected = structuredClone(s.deck)
  expected.slides[0].shapes[1].x = 0
  expect(c.deck).toStrictEqual(expected)
  c.locks.push({ ...bar, kind: 'position' })
  expect(undo(c, b.history[1].id).ok).toBe(false)
  expect(ok(redo(c, a.history[0].id)).deck).toStrictEqual(b.deck)
})

test('unknown history versions and lost editability cannot overwrite current text', () => {
  const a = ok(apply(sampleState(), sampleProposal(), '精简'))
  const b = reopen(a)
  b.history[0].inverse = { version: 100 }
  expect(undo(b, b.history[0].id).ok).toBe(false)
  frame(a).editable = []
  expect(undo(a, a.history[0].id).ok).toBe(false)
})

test('text and bold have separate permissions, restoring bold keeps override presence', () => {
  const s = sampleState()
  s.locks.push({ slideId: 's8', shapeId: 's8-body', kind: 'content' })
  const a = ok(apply(s, change(s, true, 'bold'), '加粗'))
  expect(frame(a).font.bold).toBe(true)
  expect(frame(a).paragraphs[0].runs).toStrictEqual(frame(s).paragraphs[0].runs)
  expect(ok(undo(reopen(a), a.history[0].id)).deck).toStrictEqual(s.deck)
})
