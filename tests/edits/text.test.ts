import { expect, test } from 'vitest'
import { apply, preview, redo, undo } from '../../src/edits'
import { sampleProposal, sampleState } from '../shared/sample'
import { body, change, doc, edit, frame, ok, reopen, text } from './helpers'

test('same-style fragments keep their run indices, untouched text and source after a splice', () => {
  const s = doc('')
  const shape = frame(s)
  shape.source = { ref: 'opaque', parts: [1, 2] }
  shape.paragraphs = [{ runs: [
    { text: '前甲' }, { text: '' }, { text: '乙后', style: { bold: false } },
    { text: '红', style: { color: '#FF0000' } },
  ] }]
  const a = edit(s, 1, 3, '改写')
  const expected = structuredClone(shape)
  expected.paragraphs[0].runs[0].text = '前改写'
  expected.paragraphs[0].runs[2].text = '后'
  expect(frame(a)).toStrictEqual(expected)
  expect(ok(undo(reopen(a), a.history[0].id)).deck).toStrictEqual(s.deck)
})

test('only a scoped opt-in can unify mixed formatting, and only inside the selection', () => {
  const s = doc('')
  frame(s).paragraphs = [{ runs: [
    { text: '前红', style: { color: '#FF0000' } },
    { text: '蓝后', style: { color: '#0000FF', bold: true } },
  ] }]
  const ordinary = change(s, '统一', 'text', [1, 3])
  expect(preview(s, ordinary)).toMatchObject({ ok: false, reason: expect.stringContaining('格式') })
  Object.assign(ordinary.changes[0], { formatPolicy: 'useFirstRun' })
  expect(apply(s, ordinary, '越权').ok).toBe(false)
  const confirmed = change(s, '统一', 'text', [1, 3], true)
  const a = ok(apply(s, confirmed, '统一为红色'))
  expect(frame(a).paragraphs[0].runs).toStrictEqual([
    { text: '前统一', style: { color: '#FF0000' } },
    { text: '后', style: { color: '#0000FF', bold: true } },
  ])
  const b = ok(apply(a, change(a, 32, 'fontSize'), '增大字号'))
  const restored = ok(undo(reopen(b), a.history[0].id))
  expect(frame(restored).paragraphs).toStrictEqual(frame(s).paragraphs)
  expect(frame(restored).font.fontSize).toBe(32)
  expect(ok(redo(restored, a.history[0].id)).deck).toStrictEqual(b.deck)
  for (const state of [s, a, restored]) state.locks.push({ ...body, kind: 'style' })
  expect(apply(s, confirmed, '已锁格式').ok).toBe(false)
  expect(undo(a, a.history[0].id).ok).toBe(false)
  expect(redo(restored, a.history[0].id).ok).toBe(false)
  s.locks = []
  frame(s).editable = ['text']
  expect(apply(s, confirmed, '无样式权限').ok).toBe(false)
})

test('style-only changes affect the requested property and preserve text through both undo orders', () => {
  const s = sampleState()
  const a = ok(apply(s, sampleProposal(), '缩短'))
  const b = ok(apply(a, change(a, '#AA00BB', 'color'), '改字色'))
  const c = ok(undo(b, a.history[0].id))
  const expected = structuredClone(s)
  frame(expected).font.color = '#AA00BB'
  frame(expected).paragraphs[0].runs[2].style!.color = '#AA00BB'
  expect(c.deck).toStrictEqual(expected.deck)
  expect(ok(undo(c, b.history[1].id)).deck).toStrictEqual(s.deck)
  expect(ok(undo(b, b.history[1].id)).deck).toStrictEqual(a.deck)
})

test('multi-paragraph and soft breaks retain structural boundaries and alignment', () => {
  const s = doc('')
  frame(s).paragraphs = [
    { align: 'right', runs: [{ text: '前甲\n乙' }] },
    { align: 'center', runs: [{ text: '丙后' }] },
  ]
  const a = edit(s, 1, 6, '一\n二二\n三')
  expect(text(a)).toBe('前一\n二二\n三后')
  expect(frame(a).paragraphs[0].align).toBe('right')
  const b = ok(apply(a, change(a, 'left', 'align'), '对齐'))
  expect(frame(b).paragraphs.map(p => p.align)).toEqual(['left', 'left'])
  const c = ok(undo(b, a.history[0].id))
  expect(ok(undo(c, b.history[1].id)).deck).toStrictEqual(s.deck)
  expect(apply(s, change(s, '一二三', 'text', [1, 6]), '合并段落').ok).toBe(false)
})

test('UTF-16 offsets must respect full emoji, combining characters and valid replacement text', () => {
  const s = doc('前😀👩‍💻e\u0301后')
  for (const end of [2, 5, 6, 9]) {
    expect(preview(s, change(s, 'X', 'text', [1, end])).ok).toBe(false)
  }
  for (const v of ['\ud800', 'x\udfff', '\x00']) expect(preview(s, change(s, v)).ok).toBe(false)
  expect(text(edit(s, 1, 8, '好🙂'))).toBe('前好🙂e\u0301后')
})

test('literal protection checks final merged text, including changes next to digits and across runs', () => {
  const s = doc('')
  frame(s).paragraphs = [{ runs: [{ text: '本期8' }, { text: '0%与80%（2026-12-15）' }] }]
  s.locks.push({ ...body, kind: 'literal', value: '80%' }, { ...body, kind: 'literal', value: '2026-12-15' })
  for (const value of ['本期80%（2026-12-15）', '本期90%与80%（2026-12-15）',
    '本期80%与80%（2026-12-16）', '本期80%与80%（2026-12-150）']) {
    expect(preview(s, change(s, value)).ok).toBe(false)
  }
  expect(preview(s, change(s, '上期1', 'text', [0, 2])).ok).toBe(false)
  expect(text(edit(s, 0, 2, '上期'))).toBe('上期80%与80%（2026-12-15）')
})

test('later literal locks apply in both directions', () => {
  const s = doc('结果 60%')
  const a = edit(s, 3, 6, '80%')
  const b = ok(undo(a, a.history[0].id))
  a.locks.push({ ...body, kind: 'literal', value: '80%' })
  b.locks.push({ ...body, kind: 'literal', value: '60%' })
  expect(undo(a, a.history[0].id).ok).toBe(false)
  expect(redo(b, a.history[0].id).ok).toBe(false)
})

test('invalid field values, implicit style grants and no-ops do not create history', () => {
  const s = doc('正文')
  for (const proposal of [
    change(s, 0, 'fontSize'), change(s, -1, 'fontSize'), change(s, Infinity, 'x'),
    change(s, 'true', 'bold'), change(s, 'justify', 'align'), change(s, '#BAD', 'color'),
    change(s, true, 'bold', [0, 1]), change(s, true, 'bold', undefined, true),
    change(s, '正文'), change(s, 44, 'x'), { ...change(s, '空批次'), changes: [] },
  ]) expect(apply(s, proposal, '无效修改').ok).toBe(false)
  expect(s).toStrictEqual(doc('正文'))
})

test('a lock on just the digits inside a percentage also guards its numeric boundary', () => {
  const s = doc('进度80%')
  s.locks.push({ ...body, kind: 'literal', value: '80' })
  expect(preview(s, change(s, '进度180%')).ok).toBe(false)
})
