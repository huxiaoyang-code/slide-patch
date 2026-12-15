import { expect, test } from 'vitest'
import type { EditState, HistoryEntry, Proposal } from '../../src/contracts'
import { apply, recolor, redo, undo } from '../../src/edits'
import { body, change, doc, edit, frame, ok, reopen, text } from './helpers'

type ThemeChange = NonNullable<HistoryEntry['themeChange']>
const bar = { slideId: 's18', shapeId: 's18-bar' }

function draft() {
  const state = doc('文字')
  state.deck.theme = 'light'
  return state
}

function palette(): ThemeChange {
  return {
    before: 'light', after: { mode: 'dark', accent: '#1199cc' },
    beforeBackground: '#FFFFFF', afterBackground: '#102030',
  }
}

function proposal(state: EditState): Proposal {
  const p = change(state, '#EFEFEF', 'color')
  p.scope.grants.push({ id: 'b', field: 'fill', target: { ...bar } })
  p.changes.push({ grantId: 'b', value: '#1199cc' })
  return p
}

test('one entry restores both pages, theme and attributes independently of text edits after reopening', () => {
  const original = draft()
  const first = edit(original, 0, 1, '改')
  const metadata = palette()
  const painted = ok(recolor(first, proposal(first), metadata))
  expect(first.deck.theme).toBe('light')
  expect(first.deck.slides.map(s => s.background)).toEqual(['#FFFFFF', '#FFFFFF'])
  expect(painted.revision).toBe(2)
  expect(painted.history).toHaveLength(2)
  expect(painted.history[1]).toMatchObject({ label: '整稿配色', themeChange: metadata, ...proposal(first) })
  expect(painted.deck.theme).toEqual(metadata.after)
  expect(painted.deck.slides.map(s => s.background)).toEqual(['#102030', '#102030'])
  expect(frame(painted).font.color).toBe('#EFEFEF')
  expect(painted.deck.slides[1].shapes[1].fill).toBe('#1199cc')

  const last = edit(painted, 1, 2, '写')
  const [before, theme, after] = last.history
  const unpainted = ok(undo(reopen(last), theme.id))
  expect(unpainted.deck).toStrictEqual(edit(first, 1, 2, '写').deck)
  expect(ok(redo(reopen(unpainted), theme.id)).deck).toStrictEqual(last.deck)
  const withoutFirst = ok(undo(last, before.id))
  expect(text(withoutFirst)).toBe('文写')
  expect(withoutFirst.deck.theme).toEqual(metadata.after)
  const withoutText = ok(undo(withoutFirst, after.id))
  expect(ok(undo(withoutText, theme.id)).deck).toStrictEqual(original.deck)
})

test('a repeated theme with disjoint targets still requires its exact history predecessor', () => {
  const initial = draft()
  const forward = palette()
  const reverse = {
    before: forward.after, after: forward.before,
    beforeBackground: forward.afterBackground, afterBackground: forward.beforeBackground,
  }
  const a = ok(recolor(initial, change(initial, '#EEEEEE', 'color'), forward))
  const b = ok(recolor(reopen(a), change(a, '#CCCCCC', 'fill', undefined, false, bar), reverse))
  const other = { slideId: 's8', shapeId: 's8-bar' }
  const c = ok(recolor(b, change(b, '#555555', 'fill', undefined, false, other), forward))
  const [x, y, z] = c.history
  expect(undo(c, x.id).ok).toBe(false)
  const none = ok(undo(ok(undo(ok(undo(c, z.id)), y.id)), x.id))
  expect(none.deck).toStrictEqual(initial.deck)
  expect(redo(reopen(none), z.id).ok).toBe(false)
  const branch = ok(recolor(none, change(none, '#777777', 'color'), forward))
  expect(redo(branch, y.id).ok).toBe(false)
  expect(ok(redo(ok(redo(ok(redo(reopen(none), x.id)), y.id)), z.id)).deck).toStrictEqual(c.deck)
})

type Invalidate = (state: EditState, proposal: Proposal, metadata: ThemeChange) => void
const failures: [string, Invalidate][] = [
  ['stale proposal', state => { state.revision++ }],
  ['locked shape', state => { state.locks.push({ ...bar, kind: 'style' }) }],
  ['missing permission', state => { frame(state).editable = ['text'] }],
  ['ungranted change', (_, p) => { p.changes[1].grantId = 'other' }],
  ['range', (_, p) => { p.scope.grants[0].target.range = { start: 0, end: 1 } }],
  ['position', (_, p) => { p.scope.grants[1].field = 'x'; p.changes[1].value = 22 }],
  ['text', (_, p) => { p.scope.grants[0].field = 'text' }],
  ['source on an untouched shape', s => { s.deck.slides[1].shapes[0].source = {} }],
  ['missing theme', s => { delete s.deck.theme }],
  ['mismatched theme', s => { s.deck.theme = 'dark' }],
  ['mismatched page background', s => { s.deck.slides[1].background = '#FFFF00' }],
  ['invalid mode', (_, __, m) => { m.after = 'other' as never }],
  ['invalid accent', (_, __, m) => { m.after = { mode: 'light', accent: 'red' } }],
  ['invalid background', (_, __, m) => { m.afterBackground = '#123' }],
]
test.each(failures)('rejects the whole theme change for %s', (_, invalidate) => {
  const state = draft()
  const p = proposal(state)
  const metadata = palette()
  invalidate(state, p, metadata)
  const before = structuredClone({ state, p, metadata })
  expect(recolor(state, p, metadata).ok).toBe(false)
  expect({ state, p, metadata }).toStrictEqual(before)
})

test('locks, manual colors and external background changes prevent partial restoration', () => {
  const state = draft()
  const painted = ok(recolor(state, proposal(state), palette()))
  const id = painted.history[0].id
  const manual = ok(apply(painted, change(painted, '#909090', 'color'), '改字色'))
  expect(undo(manual, id).ok).toBe(false)
  const drift = reopen(painted)
  drift.deck.slides[1].background = '#234567'
  expect(undo(drift, id).ok).toBe(false)
  expect(drift.deck.slides[0].background).toBe('#102030')
  const restored = ok(undo(painted, id))
  restored.locks.push({ ...body, kind: 'style' })
  expect(redo(restored, id).ok).toBe(false)
  expect(restored.deck).toStrictEqual(state.deck)
})
