import { expect, test } from 'vitest'
import { apply, preview, redo, undo } from '../../src/edits'
import { body, change, doc, edit, frame, ok, reopen, text } from './helpers'

test('repeated words in one run stay independent after length changes and JSON saves', () => {
  const original = doc('重复。重复。')
  const first = edit(original, 0, 2, '第一句话变长了')
  const a = text(first).indexOf('。') + 1
  const both = edit(first, a, a + 2, '二')
  const [x, y] = both.history
  const onlyY = ok(undo(reopen(both), x.id))
  expect(text(onlyY)).toBe('重复。二。')
  const none = ok(undo(reopen(onlyY), y.id))
  expect(none.deck).toStrictEqual(original.deck)
  const yAgain = ok(redo(none, y.id))
  expect(text(yAgain)).toBe('重复。二。')
  expect(ok(redo(reopen(yAgain), x.id)).deck).toStrictEqual(both.deck)
})

test('subranges, including identical-value overwrites, block dependent undo and redo', () => {
  const a = edit(doc('甲乙丙'), 1, 2, '两个字')
  const b = edit(a, 2, 3, '三')
  const c = edit(b, 2, 3, '个')
  const [x, y, z] = c.history
  expect(text(c)).toBe(text(a))
  expect(undo(c, x.id)).toMatchObject({ ok: false, reason: expect.stringContaining('冲突') })
  const again = ok(undo(ok(undo(c, z.id)), y.id))
  const none = ok(undo(again, x.id))
  expect(text(none)).toBe('甲乙丙')
  expect(redo(none, y.id).ok).toBe(false)
  const branch = edit(none, 1, 2, '丁')
  expect(redo(branch, x.id).ok).toBe(false)
  expect(text(ok(redo(ok(undo(branch, branch.history[3].id)), x.id)))).toBe('甲两个字丙')
})

test('a later edit spanning a deletion depends on the deleted position', () => {
  const a = edit(doc('左中右'), 1, 2, '')
  const b = edit(a, 0, 2, '两侧')
  expect(undo(b, a.history[0].id).ok).toBe(false)
  const c = ok(undo(b, b.history[1].id))
  expect(text(ok(undo(c, a.history[0].id)))).toBe('左中右')
})

test('repeated deletes at offset zero restore in either order, including an empty run', () => {
  const a = edit(doc('甲乙'), 0, 1, '')
  const b = edit(a, 0, 1, '')
  const [x, y] = b.history
  for (const [first, second, expected] of [[x.id, y.id, '甲'], [y.id, x.id, '乙']]) {
    const partial = ok(undo(reopen(b), first))
    expect(text(partial)).toBe(expected)
    const all = ok(undo(partial, second))
    expect(text(all)).toBe('甲乙')
    expect(text(ok(redo(ok(redo(all, first)), second)))).toBe('')
  }
  const filled = ok(apply(b, change(b, '重新填写'), '填写'))
  expect(undo(filled, x.id).ok).toBe(false)
  expect(text(ok(undo(filled, filled.history[2].id)))).toBe('')
})

test('adjacent, disjoint grants form one atomic entry measured in the original coordinates', () => {
  const state = doc('甲乙丙丁')
  const proposal = change(state, '', 'text', [0, 1])
  proposal.scope.grants.push(
    { id: 'b', field: 'text', target: { ...body, range: { start: 1, end: 2 } } },
    { id: 'c', field: 'text', target: { ...body, range: { start: 2, end: 3 } } },
  )
  proposal.changes.push({ grantId: 'c', value: '第三' }, { grantId: 'b', value: '' })
  expect(text(ok(preview(state, proposal)))).toBe('第三丁')
  const a = ok(apply(state, proposal, '一次采纳'))
  expect(a.history).toHaveLength(1)
  const b = edit(a, 2, 3, '第四')
  const c = ok(undo(b, a.history[0].id))
  expect(text(c)).toBe('甲乙丙第四')
  expect(ok(redo(reopen(c), a.history[0].id)).deck).toStrictEqual(b.deck)
})

test('same color field requires its predecessor even if its value has come back', () => {
  const s = doc('文字')
  const a = ok(apply(s, change(s, '#FFFFFF', 'color'), '白'))
  const b = ok(apply(a, change(a, '#000000', 'color'), '黑'))
  const c = ok(apply(b, change(b, '#FFFFFF', 'color'), '白'))
  expect(undo(c, a.history[0].id).ok).toBe(false)
  const un = ok(undo(ok(undo(b, b.history[1].id)), a.history[0].id))
  expect(redo(un, b.history[1].id).ok).toBe(false)
  expect(frame(un).font.color).toBe('#121212')
})

test('120 selective toggles agree with an independent model of ten adjacent edits', () => {
  const pieces = [...'甲乙丙丁戊己庚辛壬癸']
  let state = doc(pieces.join(''))
  const active = pieces.map(() => true)
  const values = ['', '🖋️', '重复', '', '', '重复', '加长的句子', '', '二', '']
  for (let i = pieces.length - 1; i >= 0; i--) state = edit(state, i, i + 1, values[i])
  let seed = 789
  for (let n = 0; n < 120; n++) {
    seed = (seed * 16807) % 2147483647
    const i = seed % pieces.length
    const id = state.history[pieces.length - i - 1].id
    state = ok((active[i] ? undo : redo)(reopen(state), id))
    active[i] = !active[i]
    expect(text(state)).toBe(pieces.map((p, j) => active[j] ? values[j] : p).join(''))
  }
})

test('a rewrite crossing an empty run depends on the earlier deletion in that run', () => {
  const s = doc('')
  frame(s).paragraphs[0].runs = ['左', '中', '右'].map(text => ({ text }))
  const a = edit(s, 1, 2, '')
  const b = edit(a, 0, 2, '两侧')
  expect(undo(b, a.history[0].id).ok).toBe(false)
  expect(ok(undo(ok(undo(b, b.history[1].id)), a.history[0].id)).deck).toStrictEqual(s.deck)
  const blank = doc('')
  frame(blank).paragraphs[0].runs.push({ text: '乙' })
  const deleted = edit(blank, 0, 1, '')
  const filled = ok(apply(deleted, change(deleted, '新值'), '填写'))
  expect(undo(filled, deleted.history[0].id).ok).toBe(false)
})

test('redo cannot silently unify styles after undoing the original color change', () => {
  const s = doc('甲')
  frame(s).paragraphs[0].runs.push({ text: '乙', style: { color: '#FF0000' } })
  const black = ok(apply(s, change(s, '#121212', 'color'), '统一字色'))
  const rewrite = edit(black, 0, 2, '新两字')
  const without = ok(undo(ok(undo(rewrite, rewrite.history[1].id)), black.history[0].id))
  expect(redo(without, rewrite.history[1].id).ok).toBe(false)
  without.locks.push({ ...body, kind: 'style' })
  expect(redo(without, rewrite.history[1].id).ok).toBe(false)
})

test('reject a replacement that fuses with an unselected neighboring emoji', () => {
  const s = edit(doc('女儿'), 0, 1, '👩')
  expect(apply(s, change(s, '\u200d👧', 'text', [2, 3]), '组合表情').ok).toBe(false)
  expect(text(s)).toBe('👩儿')
})

test('restoring a cross-run prefix preserves independent changes before and after it', () => {
  const s = doc('前甲')
  frame(s).paragraphs[0].runs.push({ text: '乙后' })
  const a = edit(s, 1, 3, '中间')
  const b = edit(a, 3, 4, '后文')
  const c = edit(b, 0, 1, '开头')
  const restored = ok(undo(reopen(c), a.history[0].id))
  expect(frame(restored).paragraphs[0].runs).toEqual([{ text: '开头甲' }, { text: '乙后文' }])
  expect(ok(redo(restored, a.history[0].id)).deck).toStrictEqual(c.deck)
})
