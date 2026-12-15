import { expect, test } from 'vitest'
import type { EditResult, EditState, Shape, ThemeId } from '../../src/contracts'
import { apply, recolor, redo, undo } from '../../src/edits'
import { layout } from '../../src/layout'
import { palette } from '../../src/layout/palette'
import { colorChanges, editableState } from '../../src/studio/recolor'
import { newDraft, toggleLock } from '../../src/studio/review'
import { samplePlan } from '../shared/sample'

const red = { mode: 'light', accent: '#C62828' } as const
const blue = { mode: 'dark', accent: '#245CB5' } as const
function unwrap(result: EditResult) {
  if (!result.ok) throw Error(result.reason)
  return result.state
}
function change(state: EditState, theme: ThemeId) {
  const { proposal, themeChange, preview } = colorChanges(state, theme, 1)
  const next = unwrap(recolor(state, proposal, themeChange))
  expect(next.deck.slides[1]).toEqual(preview)
  return next
}
function content(shape: Shape) {
  const { id, x, y, w, h, kind } = shape
  return { id, x, y, w, h, kind, paragraphs: shape.kind === 'text' ? shape.paragraphs : undefined }
}

test.each(['light', 'dark'] as const)('rev 4 %s 草稿在当前页换色，能撤销且不改旧版几何及文字', mode => {
  const draft = newDraft({ deck: layout(samplePlan(), mode) })
  const old = structuredClone(draft)
  delete old.state.deck.theme
  for (const slide of old.state.deck.slides) for (const shape of slide.shapes) delete shape.paletteRole
  const migrated = editableState(old)
  expect(migrated).toEqual(draft.state)
  const changed = change(migrated, red)
  expect(changed.deck.slides.flatMap(s => s.shapes.map(content))).toEqual(draft.state.deck.slides.flatMap(s => s.shapes.map(content)))
  expect(changed.deck.slides.every(s => s.background === palette(red).background)).toBe(true)
  const restored = unwrap(undo(structuredClone(changed), 'edit-1'))
  expect(restored.deck).toEqual(draft.state.deck)
  expect(unwrap(redo(restored, 'edit-1')).deck).toEqual(changed.deck)
  expect(old.state.deck.theme).toBeUndefined()
  expect(editableState({ ...old, original: new Uint8Array([1]) }).deck.theme).toBeUndefined()
})

test('保留已经修改的正文、样式锁和单独指定的颜色，即使与新主题撞色', () => {
  const target = { slideId: 's2', shapeId: 's2-title' }
  const marker = { slideId: 's1', shapeId: 's1-square' }
  const draft = newDraft({ deck: layout(samplePlan(), 'light') })
  const state = unwrap(apply(draft.state, {
    scope: { revision: 0, grants: [{ id: 'title', field: 'text', target }, { id: 'fill', field: 'fill', target: marker }] },
    changes: [{ grantId: 'title', value: '保留这句' }, { grantId: 'fill', value: red.accent }],
  }, '局部改动'))
  const locked = toggleLock(state, { ...target, kind: 'style' })
  const { skipped } = colorChanges(locked, red, 1)
  expect(skipped).toBe(2)
  const changed = change(change(locked, red), blue)
  const title = (state: EditState) => state.deck.slides[1].shapes.find(s => s.id === target.shapeId)
  expect(title(changed)).toEqual(title(locked))
  expect(changed.deck.slides[0].shapes.find(s => s.id === marker.shapeId)?.fill).toBe(red.accent)
  expect(changed.locks).toEqual(locked.locks)
  expect(changed.history).toHaveLength(3)
})

test('数字页没有可核实的值时按普通要点显示，原始大纲保持不变', () => {
  const page = samplePlan().pages[3]
  page.items = ['鞋履', '饮水', '外套'].map(label => ({ label, detail: '出行前备好', value: '待补充' }))
  const deck = layout({ title: '准备', pages: [page] }, red)
  const visible = deck.slides[0].shapes.flatMap(s => s.kind === 'text' ? s.paragraphs[0].runs[0].text : [])
  expect(visible).not.toContain('待补充')
  expect(visible).toEqual(expect.arrayContaining(['鞋履', '饮水', '外套']))
  expect(page.items[0].value).toBe('待补充')
  expect(deck.warnings.join('')).toMatch(/数值/)
})
