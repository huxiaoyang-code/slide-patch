import type { Field, FieldValues, Shape, Target } from '../contracts'
import { setFont } from './attributes'
import { check, validateValue } from './guards'
import { plain, selection, type Span, type TextShape } from './text'

type Style = 'color' | 'fontSize' | 'bold'
export type RunAddress = { paragraph: number; run: number }
export type RunPatch = Target & RunAddress & {
  field: Style
  before: FieldValues[Style] | null
  after: FieldValues[Style]
  predecessor: string | null
  keepEmptyStyle?: boolean
}

export function isRunField(field: Field): field is Style {
  return field === 'color' || field === 'fontSize' || field === 'bold'
}

export function sameRun(a: RunAddress, b: RunAddress) {
  return a.paragraph === b.paragraph && a.run === b.run
}

// Run indices survive text splices. Never widen a partial selection to its
// containing run or split an imported DrawingML node and lose its metadata.
export function selectedRuns(shape: TextShape, range: Span): RunAddress[] {
  const { start, end } = selection(plain(shape), range)
  let offset = 0
  const selected: RunAddress[] = []
  for (const [paragraph, p] of shape.paragraphs.entries()) {
    if (paragraph) offset++
    for (const [run, r] of p.runs.entries()) {
      const from = offset
      offset += r.text.length
      if (!r.text.length || offset <= start || from >= end) continue
      check(from >= start && offset <= end, '所选文字只覆盖了部分文字节点，无法安全单独调整样式。')
      selected.push({ paragraph, run })
    }
  }
  check(selected.length, '选区内没有可调整样式的文字。')
  return selected
}

export function writeRunStyle(shape: Shape, patch: RunPatch, undo: boolean) {
  check(shape.kind === 'text' && isRunField(patch.field), '文字格式记录无效。')
  const { paragraph, run, field, before, after } = patch
  const original = shape.paragraphs[paragraph]?.runs[run]
  check(original && (original.style?.[field] ?? null) === (undo ? after : before),
    '文字节点或其样式已变化，与历史记录冲突。')
  const node = { ...original, style: { ...original.style } }
  const value = undo ? before : after
  if (value === null) {
    delete node.style[field]
    if (!Object.keys(node.style).length && !patch.keepEmptyStyle) {
      shape.paragraphs[paragraph].runs[run] = { text: node.text }
      return
    }
  } else {
    validateValue(field, value)
    setFont(node.style, field, value)
  }
  shape.paragraphs[paragraph].runs[run] = node
}
