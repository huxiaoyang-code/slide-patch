import { expect, test } from 'vitest'
import type { EditState, Field, Proposal, Selection, Shape } from '../../src/contracts'
import { apply, preview, redo, undo } from '../../src/edits'
import { sampleProposal, sampleState } from '../shared/sample'
import { body, change, doc, frame, ok, reopen, text } from './helpers'

function add(p: Proposal, target: Selection, field: Field, value: number | string | boolean) {
  const id = String(p.scope.grants.length)
  p.scope.grants.push({ id, field, target })
  p.changes.push({ grantId: id, value })
  return p
}

function roundTrip(state: EditState, proposal: Proposal) {
  const original = structuredClone(state)
  const pending = ok(preview(state, proposal))
  const next = ok(apply(state, proposal, '调整布局'))
  expect(state).toStrictEqual(original)
  expect(pending).toStrictEqual({ ...state, deck: next.deck })
  expect(next.history).toHaveLength(state.history.length + 1)
  const id = next.history.at(-1)!.id
  const prior = ok(undo(reopen(next), id))
  expect(prior.deck).toStrictEqual(original.deck)
  expect(ok(redo(reopen(prior), id)).deck).toStrictEqual(next.deck)
  return next
}

test('s8 rewrites the explanation and styles only the 80% run, in either order', () => {
  const s = sampleState()
  frame(s).source = { part: 'slide8.xml', shapeId: 1 }
  const start = text(s).indexOf('80%')
  const selected = { ...body, range: { start, end: start + 3 } }
  const p = add(add(sampleProposal(), selected, 'fontSize', 40), selected, 'color', '#FFCC00')
  const a = roundTrip(s, p)
  expect(text(a)).toBe('统计结果：门店升级进度为80%。')
  const expected = structuredClone(frame(s))
  expected.paragraphs[0].runs[1].text = '门店升级进度为'
  expected.paragraphs[0].runs[2].style = { color: '#FFCC00', bold: true, fontSize: 40 }
  expect(frame(a)).toStrictEqual(expected)
  expect(a.deck.slides[1]).toStrictEqual(s.deck.slides[1])
  p.changes.reverse()
  expect(roundTrip(s, p).deck).toStrictEqual(a.deck)
  s.locks.push({ ...body, kind: 'style' })
  expect(apply(s, p, '锁定').ok).toBe(false)
})

test('same-run text and emphasis restore exact inherited styles even after save', () => {
  const s = doc('标题')
  const selected = { ...body, range: { start: 0, end: 2 } }
  const p = add(change(s, '新标题'), selected, 'bold', true)
  const a = roundTrip(s, p)
  expect(frame(a).paragraphs[0].runs).toStrictEqual([{ text: '新标题', style: { bold: true } }])
  expect(frame(a).font.bold).toBe(false)
})

test('disjoint runs stay independent but a later whole-box change blocks selective undo', () => {
  const s = doc('甲')
  frame(s).paragraphs[0].runs.push({ text: '乙' })
  const a = roundTrip(s, change(s, 30, 'fontSize', [0, 1]))
  const b = roundTrip(a, change(a, 40, 'fontSize', [1, 2]))
  const c = ok(undo(reopen(b), a.history[0].id))
  expect(frame(c).paragraphs[0].runs).toEqual([{ text: '甲' }, { text: '乙', style: { fontSize: 40 } }])
  const d = roundTrip(b, change(b, 50, 'fontSize'))
  for (const h of b.history) expect(undo(d, h.id).ok).toBe(false)
  const marked = roundTrip(s, change(s, true, 'bold', [0, 2]))
  expect(frame(marked).paragraphs[0].runs.every(r => r.style?.bold)).toBe(true)
})

test('rejects partial, overlapping and conflicting run styles without widening authority', () => {
  const s = doc('本期')
  frame(s).paragraphs[0].runs.push({ text: '80%' })
  const p = () => change(s, 30, 'fontSize', [2, 5])
  const selected = { ...body, range: { start: 2, end: 5 } }
  for (const bad of [
    change(s, true, 'bold', [2, 4]), change(s, 'left', 'align', [2, 5]),
    add(p(), selected, 'fontSize', 35), add(p(), body, 'fontSize', 35),
    add(p(), body, 'text', '进度80%'),
  ]) expect(preview(s, bad).ok).toBe(false)
})

test('shared style references do not leak changes into neighboring runs or lose empty records on undo', () => {
  const s = doc('')
  const style = {}
  frame(s).paragraphs[0].runs = [{ text: '甲', style }, { text: '乙', style }]
  const a = roundTrip(s, change(s, true, 'bold', [0, 1]))
  const b = roundTrip(a, change(a, 40, 'fontSize', [0, 1]))
  expect(frame(b).paragraphs[0].runs[1]).toStrictEqual({ text: '乙', style: {} })
  const c = ok(undo(reopen(b), a.history[0].id))
  expect(ok(undo(reopen(c), b.history[1].id)).deck).toStrictEqual(s.deck)
})

function photoState(kind: 'imported-photo' | 'generated-photo') {
  const s = sampleState()
  const image: Shape = {
    ...s.deck.slides[0].shapes[1], w: 100, h: 50, kind: 'readonly',
    editable: ['w', 'h', 'x', 'y', 'rotation'], reason: '图片', previewKind: kind, previewDataUrl: 'data:sample',
  }
  s.deck.slides[0].shapes[1] = image
  const target = { ...body, shapeId: image.id }
  const p = add(add(change(s, 150, 'w', undefined, false, target), target, 'h', 75), target, 'rotation', -25)
  return { s, image, target, p }
}

test.each(['imported-photo', 'generated-photo'] as const)('%s honors size, rotation and locks atomically', kind => {
  const { s, image, target, p } = photoState(kind)
  const a = roundTrip(s, p)
  expect(a.deck.slides[0].shapes[1]).toStrictEqual({ ...image, w: 150, h: 75, rotation: -25 })
  expect(preview(s, { ...p, changes: p.changes.slice(0, 1) }).ok).toBe(false)
  for (const field of ['w', 'h', 'rotation'] as const) {
    const bad = structuredClone(p)
    bad.changes[bad.scope.grants.findIndex(g => g.field === field)].value = field === 'rotation' ? Infinity : -1
    expect(preview(s, bad).ok).toBe(false)
  }
  a.locks.push({ ...target, kind: 'position' })
  expect(undo(a, a.history[0].id).ok).toBe(false)
  image.editable = ['w', 'h']
  expect(preview(s, p).ok).toBe(false)
  image.editable = ['w', 'h', 'rotation']
  image.previewKind = 'generated-table'
  expect(preview(s, p).ok).toBe(false)
})

function restructure(s: EditState): Proposal {
  const shape: Shape = {
    id: 'new', kind: 'rect', name: '转折', geometry: 'chevron', x: 5, y: 15, w: 25, h: 20,
    fill: '#004466', editable: ['fill', 'x', 'y', 'w', 'h', 'rotation'],
  }
  return {
    scope: { revision: s.revision, grants: [], pageDesign: 's8' }, changes: [],
    structural: { slideId: 's8', add: [shape], remove: ['s8-bar'], order: ['new', body.shapeId], background: '#EEFEEE' },
  }
}

test('page edits share a transaction with ordinary changes and preserve later edits to survivors', () => {
  const s = sampleState()
  const p = add(restructure(s), body, 'x', 60)
  const a = roundTrip(s, p)
  expect(a.deck.slides[0].shapes.map(x => x.id)).toStrictEqual(['new', body.shapeId])
  expect(a.deck.slides[0].background).toBe('#EEFEEE')
  expect(a.deck.slides[0].shapes[1].x).toBe(60)
  expect(a.deck.slides[1]).toStrictEqual(s.deck.slides[1])
  p.structural!.add[0].w = 200
  expect(a.deck.slides[0].shapes[0].w).toBe(25)
  const b = roundTrip(a, change(a, 34, 'fontSize'))
  const c = ok(undo(reopen(b), a.history[0].id))
  const expected = ok(apply(s, change(s, 34, 'fontSize'), '字号'))
  expect(c.deck).toStrictEqual(expected.deck)
  expect(ok(redo(c, a.history[0].id)).deck).toStrictEqual(b.deck)
})

test('structure-only history survives serialization and protects changed or locked additions', () => {
  const s = sampleState()
  const a = roundTrip(s, restructure(s))
  const target = { ...body, shapeId: 'new' }
  const b = roundTrip(a, change(a, 80, 'w', undefined, false, target))
  const c = roundTrip(b, change(b, 25, 'w', undefined, false, target))
  for (const state of [b, c]) expect(undo(state, a.history[0].id).ok).toBe(false)
  a.locks.push({ ...target, kind: 'all' })
  expect(undo(a, a.history[0].id).ok).toBe(false)
})

test('rejects missing authority, stale edits, imported slides, protected removals and invalid orders', () => {
  const s = sampleState()
  const bad = (alter: (p: Proposal, state: EditState) => void) => {
    const state = structuredClone(s)
    const p = add(restructure(state), body, 'x', 80)
    alter(p, state)
    const before = structuredClone(state)
    expect(preview(state, p).ok).toBe(false)
    expect(apply(state, p, '越权').ok).toBe(false)
    expect(state).toStrictEqual(before)
  }
  bad(p => { delete p.scope.pageDesign })
  bad(p => { p.scope.pageDesign = 's18' })
  bad(p => { p.scope.revision++ })
  bad(p => { p.structural!.order = ['new', 'new'] })
  bad(p => { p.structural!.add[0].id = 's8-bar' })
  bad(p => { p.structural!.remove = [body.shapeId]; delete p.structural!.order })
  bad(p => { p.scope.grants[0].target = { slideId: 's18', shapeId: 's18-body' } })
  bad((_, state) => { frame(state).source = { part: 'slide8.xml' } })
  bad((_, state) => { state.locks.push({ ...body, shapeId: 's8-bar', kind: 'style' }) })
  const { s: imageState } = photoState('generated-photo')
  expect(preview(imageState, restructure(imageState)).ok).toBe(false)
})
