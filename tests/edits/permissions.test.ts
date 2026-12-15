import { expect, test } from 'vitest'
import type { EditState, Grant, Proposal } from '../../src/contracts'
import { preview, apply } from '../../src/edits'
import { sampleProposal, sampleState } from '../shared/sample'

const body = { slideId: 's8', shapeId: 's8-body' }
const bar = { slideId: 's8', shapeId: 's8-bar' }

function batch(): Proposal {
  const proposal = sampleProposal()
  proposal.scope.grants.push({ id: 'b', field: 'fill', target: { ...bar } })
  proposal.changes.unshift({ grantId: 'b', value: '#123456' })
  return proposal
}

function expectRejected(state: EditState, proposal: Proposal) {
  const before = structuredClone({ state, proposal })
  for (const edit of [preview, apply]) {
    const result = edit(state, proposal, '批量修改')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason.trim()).not.toBe('')
    expect({ state, proposal }).toStrictEqual(before)
  }
}

// Each batch starts with a valid fill change. A failing second change must leave it untouched.
type Invalidate = (state: EditState, proposal: Proposal, grant: Grant) => void
const failures: [string, Invalidate][] = [
  ['ungranted ID', (_, p) => { p.changes[1].grantId = 's18-body' }],
  ['duplicate grant ID', (_, p) => { p.scope.grants[1].id = 'a' }],
  ['duplicate change', (_, p) => { p.changes.push({ ...p.changes[1] }) }],
  ['stale revision', s => { s.revision++ }],
  ['unknown slide', (_, __, g) => { g.target.slideId = 'missing' }],
  ['shape on a different slide', (_, __, g) => { g.target.shapeId = 's18-body' }],
  ['ambiguous slide', s => { s.deck.slides.push(structuredClone(s.deck.slides[0])) }],
  ['ambiguous shape', s => {
    const shapes = s.deck.slides[0].shapes
    shapes.push(structuredClone(shapes[0]))
  }],
  ['non-editable field', s => { s.deck.slides[0].shapes[0].editable = ['color'] }],
  ['readonly shape', s => {
    s.deck.slides[0].shapes[0] = {
      id: body.shapeId, name: '只读', kind: 'readonly', reason: '图片',
      editable: [], x: 0, y: 0, w: 100, h: 20,
    }
  }],
  ['wrong text value type', (_, p) => { p.changes[1].value = 42 }],
  ['invalid color', (_, p) => { p.changes[0].value = '#XYZ123' }],
  ['content lock', s => { s.locks.push({ ...body, kind: 'content' }) }],
  ['element lock', s => { s.locks.push({ ...body, kind: 'all' }) }],
  ['style lock', s => { s.locks.push({ ...bar, kind: 'style' }) }],
  ['position lock', (s, p, g) => {
    s.locks.push({ ...body, kind: 'position' })
    g.field = 'x'
    g.target = { ...body }
    p.changes[1].value = 90
  }],
  ['duplicate protected literal', (_, p) => { p.changes[1].value = '80%' }],
  ['changed protected literal', (_, p, g) => {
    const start = g.target.range!.end
    g.target.range = { start, end: start + 3 }
    p.changes[1].value = '90%'
  }],
  ['overlapping ranges', (_, p, g) => {
    const start = g.target.range!.start
    p.scope.grants.push({ id: 'c', field: 'text', target: { ...body, range: { start, end: start + 2 } } })
    p.changes.push({ grantId: 'c', value: '本月' })
  }],
]
test.each(failures)('rejects the entire batch for %s', (_, invalidate) => {
  const state = sampleState()
  const proposal = batch()
  invalidate(state, proposal, proposal.scope.grants[0])
  expectRejected(state, proposal)
})

test.each([[1, 1], [3, 1], [-1, 1], [0, 999], [0.5, 1], [0, NaN]])(
  'rejects invalid range [%s, %s)', (start, end) => {
    const proposal = batch()
    proposal.scope.grants[0].target.range = { start, end }
    expectRejected(sampleState(), proposal)
  },
)

test('only selected changes apply and the remaining old suggestion expires', () => {
  const state = sampleState()
  const proposal = batch()
  const [color, text] = proposal.changes
  const accepted = { scope: proposal.scope, changes: [color] }
  const expected = structuredClone(state.deck)
  expected.slides[0].shapes[1].fill = '#123456'

  const result = apply(state, accepted, '只改色条')
  if (!result.ok) throw new Error(result.reason)
  expect(result.state.deck).toStrictEqual(expected)
  expect(result.state.revision).toBe(1)
  expect(result.state.history).toHaveLength(1)
  expect(result.state.history[0].changes).toEqual([color])
  expect(state).toStrictEqual(sampleState())
  expectRejected(result.state, { scope: proposal.scope, changes: [text] })
})
