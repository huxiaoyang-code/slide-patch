import { expect, test } from 'vitest'
import { apply, redo, undo } from '../../src/edits'
import { change, doc, frame, ok, reopen, text } from './helpers'

test('mixed run edits and successful out-of-order toggles survive JSON and reverse exactly', () => {
  // Fixed seed. Use a flat UTF-16 string as a separate oracle for splices.
  let seed = 1337
  function pick(limit: number) {
    seed = (seed * 16807) % 2147483647
    return seed % limit
  }
  let accepted = 0
  for (let trial = 0; trial < 12; trial++) {
    const initial = doc('')
    frame(initial).paragraphs[0].runs = ['甲乙', '', '乙', '乙', '丙丁', '戊己'].map(text => ({ text }))
    let s = initial
    for (let step = 0; step < 32; step++) {
      const old = text(s)
      if (s.history.length && pick(3) === 0) {
        const h = s.history[pick(s.history.length)]
        const toggle = h.undone ? redo : undo
        const reverse = h.undone ? undo : redo
        const result = toggle(s, h.id)
        if (!result.ok) continue
        accepted++
        expect(ok(reverse(reopen(result.state), h.id)).deck).toStrictEqual(s.deck)
        s = result.state
      } else {
        const start = pick(old.length || 1)
        const end = old ? start + 1 + pick(old.length - start) : 0
        const value = ['', '', '甲乙', '丙', '重复重复'][pick(5)]
        if (old.slice(start, end) === value) continue
        const p = change(s, value, 'text', old ? [start, end] : undefined)
        const next = ok(apply(s, p, '改写'))
        expect(text(next)).toBe(old.slice(0, start) + value + old.slice(end))
        expect(ok(undo(reopen(next), next.history[next.history.length - 1].id)).deck).toStrictEqual(s.deck)
        s = next
      }
    }
    for (const h of s.history.slice().reverse()) if (!h.undone) s = ok(undo(s, h.id))
    expect(s.deck).toStrictEqual(initial.deck)
  }
  expect(accepted).toBeGreaterThan(20)
})
