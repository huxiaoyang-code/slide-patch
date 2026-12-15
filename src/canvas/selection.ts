import type { Lock, Selection, Shape, Slide } from '../contracts'

export type TextShape = Extract<Shape, { kind: 'text' }>
export type Interval = NonNullable<Selection['range']>

export function plainText(shape: TextShape) {
  return shape.paragraphs.map(p => p.runs.map(run => run.text).join('')).join('\n')
}

function boundary(text: string, offset: number) {
  return Number.isInteger(offset) && offset >= 0 && offset <= text.length &&
    !(/[\uD800-\uDBFF]/.test(text.charAt(offset - 1)) && /[\uDC00-\uDFFF]/.test(text.charAt(offset)))
}

export function validRange(text: string, { start, end }: Interval) {
  return start < end && boundary(text, start) && boundary(text, end)
}

const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' })

export function sentenceAt(text: string, offset: number) {
  const part = sentences.segment(text).containing(Math.min(text.length - 1, offset))
  if (!part) return
  const start = part.index + part.segment.length - part.segment.trimStart().length
  const end = part.index + part.segment.trimEnd().length
  if (start < end) return { start, end }
}

// Each paragraph knows its start in the model, including the preceding LFs.
// DOM Range counts UTF-16 across nested runs without inventing visual line breaks.
export function offsetAt(box: HTMLElement, x: number, y: number, hitCharacter = false) {
  const doc = box.ownerDocument
  const hit = doc.elementFromPoint(x, y)?.closest<HTMLElement>('[data-paragraph]')
  if (!hit || !box.contains(hit)) return
  const caret = doc.caretPositionFromPoint?.(x, y)
  const fallback = caret ? null : doc.caretRangeFromPoint?.(x, y)
  const node = caret?.offsetNode ?? fallback?.startContainer
  const offset = caret?.offset ?? fallback?.startOffset
  if (!node || !hit.contains(node) || typeof offset !== 'number') return

  const range = doc.createRange()
  range.selectNodeContents(hit)
  range.setEnd(node, offset)
  const index = Number(hit.dataset.paragraph) + range.toString().length
  if (!hitCharacter) return index

  // The caret in the right half of a period is already in the next sentence.
  // A double click needs the character under the pointer instead.
  if (node.nodeType !== Node.TEXT_NODE) return
  for (const pos of [offset - 1, offset]) {
    if (pos < 0 || pos >= (node.textContent?.length ?? 0)) continue
    range.setStart(node, pos)
    range.setEnd(node, pos + 1)
    const rect = range.getBoundingClientRect()
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
      return index + pos - offset
    }
  }
}

export function toggleObject(current: Selection[], target: Selection, additive: boolean) {
  if (!additive) return [target]
  const other = current.filter(s => s.slideId === target.slideId && s.shapeId !== target.shapeId)
  return current.some(s => s.slideId === target.slideId && s.shapeId === target.shapeId)
    ? other : [...other, target]
}

export function literalRanges(text: string, locks: Lock[]) {
  const ranges: Interval[] = []
  for (const lock of locks) {
    if (lock.kind !== 'literal' || !lock.value) continue
    for (let i = text.indexOf(lock.value); i !== -1; i = text.indexOf(lock.value, i + 1)) {
      const interval = { start: i, end: i + lock.value.length }
      if (validRange(text, interval)) ranges.push(interval)
    }
  }
  return ranges
}

export function lockLabel(lock: Lock) {
  switch (lock.kind) {
    case 'literal': return '已保护 ' + lock.value
    case 'all': return '对象已锁定'
    case 'style': return '样式已锁定'
    case 'position': return '位置已锁定'
    case 'content': return '内容已锁定'
  }
}

// Check the entire set. Silently dropping a target would change the requested scope.
export function rewriteIssue(slide: Slide, selection: Selection[], locks: Lock[]) {
  for (const { slideId, shapeId, range } of selection) {
    const shape = slide.shapes.find(item => item.id === shapeId)
    if (!shape || slide.id !== slideId) return '请重新选择当前页文字'
    if (shape.kind === 'readonly') return '只读 · ' + shape.reason
    if (shape.kind !== 'text') return '改写仅支持文本框'
    if (!shape.editable.includes('text')) return '文字只读'
    const local = locks.filter(l => l.slideId === slideId && l.shapeId === shapeId)
    const lock = local.find(l => l.kind === 'all' || l.kind === 'content')
    if (lock) return lockLabel(lock)
    const text = plainText(shape)
    if (range !== undefined && !validRange(text, range)) return '选区已失效，请重新选择'
    const chosen = text.slice(range?.start, range?.end)
    if (!chosen.trim()) return '请选择有内容的文字'
    const start = (range?.start ?? 0) + chosen.length - chosen.trimStart().length
    const end = (range?.start ?? 0) + chosen.trimEnd().length
    if (literalRanges(text, local).some(l => l.start <= start && end <= l.end)) {
      return '选中文字已受保护'
    }
  }
}
