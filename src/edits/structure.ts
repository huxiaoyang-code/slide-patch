import type { Deck, EditState, HistoryEntry, Scope, Shape, Structural } from '../contracts'
import { check, validateValue } from './guards'

// Save only inserted/removed shapes. Rebuilding a page snapshot on undo would
// silently discard subsequent edits to surviving objects.
type Side = { order: string[]; shapes: Shape[]; background?: string; dependencies?: string[] }
export type PagePatch = {
  slideId: string
  predecessor: string | null
  before: Side
  after: Side
}

const conflict = '页面结构或相关对象已修改，与历史记录冲突。'
const equalOrder = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => b[i] === id)

function pageOf(entry: HistoryEntry) {
  return (entry.inverse as { page?: PagePatch }).page
}

function latest(state: EditState, slideId: string) {
  for (let i = state.history.length - 1; i >= 0; i--) {
    const entry = state.history[i]
    if (!entry.undone && pageOf(entry)?.slideId === slideId) return entry.id
  }
  return null
}

function dependencies(state: EditState, slideId: string, deleted: Set<string>) {
  if (!deleted.size) return []
  return state.history.filter(h => !h.undone && h.scope.grants.some(g =>
    g.target.slideId === slideId && deleted.has(g.target.shapeId) &&
    h.changes.some(c => c.grantId === g.id))).map(h => h.id)
}

function page(state: EditState, scope: Scope, slideId: string) {
  check(scope.pageDesign === slideId && scope.grants.every(g => g.target.slideId === slideId),
    '请先明确授权本页设计，不能跨页调整结构。')
  check(!state.deck.slides.some(s => s.shapes.some(shape => shape.source !== undefined ||
    (shape.kind === 'readonly' && shape.previewKind === 'imported-photo'))),
  '导入稿仅支持原位调整，不能增删或重排对象。')
  const slides = state.deck.slides.filter(s => s.id === slideId)
  check(slides.length === 1, '找不到唯一的目标页。')
  return slides[0]
}

function checkNewShape(shape: Shape) {
  check(shape.source === undefined && typeof shape.id === 'string' && shape.id.trim() && typeof shape.name === 'string' &&
    Array.isArray(shape.editable) && shape.editable.length && ['text', 'rect', 'ellipse'].includes(shape.kind),
  '仅可新增原生文字和基础图形。')
  for (const field of ['x', 'y', 'w', 'h'] as const) validateValue(field, shape[field])
  if (shape.kind === 'rect' && shape.geometry === 'line') check(shape.h <= 1584, '线条粗细无效。')
  if (shape.rotation !== undefined) validateValue('rotation', shape.rotation)
  if (shape.fill !== undefined) validateValue('fill', shape.fill)
  if (shape.kind === 'rect' || shape.kind === 'ellipse') {
    if (shape.opacity !== undefined) check(Number.isFinite(shape.opacity) &&
      shape.opacity >= 0 && shape.opacity <= 1, '形状透明度无效。')
    if (shape.geometry !== undefined) check(['triangle', 'roundRect', 'chevron', 'diamond', 'rightArrow', 'line']
      .includes(shape.geometry), '不支持该形状类型。')
  }
  if (shape.kind !== 'text') return
  validateValue('align', shape.align)
  validateValue('color', shape.font.color)
  validateValue('bold', shape.font.bold)
  validateValue('fontSize', shape.font.fontSize)
  check(shape.paragraphs.length, '新增文本框缺少段落。')
  for (const paragraph of shape.paragraphs) {
    if (paragraph.align !== undefined) validateValue('align', paragraph.align)
    for (const run of paragraph.runs) {
      validateValue('text', run.text)
      for (const field of ['color', 'bold', 'fontSize'] as const) {
        if (run.style?.[field] !== undefined) validateValue(field, run.style[field])
      }
    }
  }
}

export function planPage(state: EditState, scope: Scope, change: Structural): PagePatch | undefined {
  const { slideId, add, remove, background } = change
  const slide = page(state, scope, slideId)
  const order = slide.shapes.map(s => s.id)
  const used = new Set(order)
  const deleted = new Set(remove)
  check(used.size === order.length && deleted.size === remove.length && remove.every(id => used.has(id)),
    '删除对象不存在或编号重复。')
  // A stale redo must never target a different shape that happens to reuse an ID.
  for (const h of state.history) {
    const patch = pageOf(h)
    if (patch?.slideId !== slideId) continue
    for (const shape of [...patch.before.shapes, ...patch.after.shapes]) used.add(shape.id)
  }
  for (const shape of add) {
    checkNewShape(shape)
    check(!used.has(shape.id), '新增对象编号重复或已使用过。')
    used.add(shape.id)
  }
  const before: Side = {
    order, shapes: structuredClone(slide.shapes.filter(s => deleted.has(s.id))),
    dependencies: dependencies(state, slideId, deleted),
  }
  const after: Side = {
    order: change.order ?? [...order.filter(id => !deleted.has(id)), ...add.map(s => s.id)],
    shapes: structuredClone(add),
  }
  if (background !== undefined && background !== slide.background) {
    before.background = slide.background
    after.background = background
  }
  if (!after.background && !add.length && !remove.length && equalOrder(before.order, after.order)) return
  return { slideId, predecessor: latest(state, slideId), before, after }
}

export function restorePage(state: EditState, entry: HistoryEntry, undo: boolean) {
  const patch = pageOf(entry)
  if (!patch) return
  page(state, entry.scope, patch.slideId)
  check(latest(state, patch.slideId) === (undo ? entry.id : patch.predecessor), conflict)
  return patch
}

export function writePage(state: EditState, deck: Deck, patch: PagePatch, undo: boolean) {
  const { slideId } = patch
  const [from, to] = undo ? [patch.after, patch.before] : [patch.before, patch.after]
  const slide = deck.slides.find(s => s.id === slideId)!
  check(equalOrder(from.order, slide.shapes.map(s => s.id)), conflict)
  const shapes = new Map(slide.shapes.map(s => [s.id, s]))
  const locks = state.locks.filter(l => l.slideId === slideId)
  const deleted = new Set(from.shapes.map(s => s.id))
  check(equalOrder(dependencies(state, slideId, deleted), from.dependencies ?? []), conflict)
  for (const removed of from.shapes) {
    const shape = shapes.get(removed.id)
    check(shape && shape.kind !== 'readonly' && shape.editable.length && !locks.some(l => l.shapeId === shape.id),
      '锁定对象、图片和只读对象不能删除。')
    check(JSON.stringify(shape) === JSON.stringify(removed), conflict)
    shapes.delete(removed.id)
  }
  for (const added of to.shapes) {
    check(!shapes.has(added.id), conflict)
    shapes.set(added.id, structuredClone(added))
  }
  check(to.order.length === shapes.size && new Set(to.order).size === shapes.size &&
    to.order.every(id => shapes.has(id)), '对象层级必须完整且不能重复。')
  const survivors = from.order.filter(id => shapes.has(id))
  const kept = new Set(survivors)
  const reordered = to.order.filter(id => kept.has(id))
  for (const lock of locks) {
    if (lock.kind !== 'position' && lock.kind !== 'all') continue
    const lower = new Set(survivors.slice(0, survivors.indexOf(lock.shapeId)))
    const index = reordered.indexOf(lock.shapeId)
    check(index === lower.size && reordered.slice(0, index).every(id => lower.has(id)), '锁定对象不能更改层级。')
  }
  if (from.background !== undefined) {
    check(slide.background === from.background && to.background, conflict)
    slide.background = to.background
  }
  slide.shapes = to.order.map(id => shapes.get(id)!)
}
