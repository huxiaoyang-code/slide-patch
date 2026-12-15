import type { Lock, Shape, Target } from '../contracts'
import { authorize, check, MixedFormat, type Permission, validateValue } from './guards'

export type TextShape = Extract<Shape, { kind: 'text' }>
export type Span = { start: number; end: number }
type Slice = { run: number; length: number }
type StyleField = 'bold' | 'color' | 'fontSize'
export type Fragment = Target & {
  field: 'text'
  paragraph: number
  slices: Slice[]
  before: string
  after: string
  formatting: StyleField[]
}
type Replacement = Fragment & { start: number }

export function plain(shape: TextShape) {
  return shape.paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n')
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function boundaries(text: string, start: number, end: number) {
  const segments = graphemes.segment(text)
  const boundary = (i: number) => i === text.length || segments.containing(i)?.index === i
  check(boundary(start) && boundary(end), '选区会截断或拼接字符或表情，请重新选择。')
}

export function selection(text: string, range?: Span): Span {
  if (!range) return { start: 0, end: text.length }
  const { start, end } = range
  check(start < end && end <= text.length, '选区为空、方向错误或超出文本范围。')
  boundaries(text, start, end)
  return range
}

function differences(shape: TextShape, paragraph: number, slices: Slice[]) {
  const styles = slices.map(({ run }) => {
    const source = shape.paragraphs[paragraph]?.runs[run]
    check(source, '原文字节点已不存在。')
    return { ...shape.font, ...source.style }
  })
  check(styles.every(s => s.fontFamily === styles[0].fontFamily),
    '选区包含不同字体，当前无法可靠统一，请缩小选区。')
  return (['bold', 'color', 'fontSize'] as const).filter(
    key => styles.some(style => style[key] !== styles[0][key]))
}

export function checkFormatting(shape: TextShape, patch: Fragment, locks: Lock[]) {
  const current = differences(shape, patch.paragraph, patch.slices)
  for (const field of patch.formatting) authorize(shape, field, locks)
  check(current.every(field => patch.formatting.includes(field)),
    '选区内的格式差异已变化，请重新确认统一格式。')
}

// Split at hard and soft line boundaries, retaining run lengths to restore
// the exact distribution of characters without replacing any run or style.
export function replacements(shape: TextShape, grant: Permission, span: Span,
  value: string, locks: Lock[]): Replacement[] {
  const { slideId, shapeId } = grant.target
  const original = plain(shape).slice(span.start, span.end).split('\n')
  const lines = value.split('\n')
  check(original.length === lines.length, '请保留原有换行，或逐段选择修改。')
  const groups: { start: number; paragraph: number; slices: Slice[] }[] = []
  let offset = 0
  let index = 0
  function newline() {
    if (offset >= span.start && offset < span.end) index++
    offset++
  }
  shape.paragraphs.forEach((p, paragraph) => {
    if (paragraph) newline()
    p.runs.forEach((source, run) => {
      source.text.split('\n').forEach((line, i) => {
        if (i) newline()
        const start = Math.max(span.start, offset)
        const length = Math.min(span.end, offset + line.length) - start
        if (length > 0) {
          const group = groups[index] ??= { start, paragraph, slices: [] }
          group.slices.push({ run, length })
        }
        offset += line.length
      })
    })
  })
  if (offset === 0 && !grant.target.range) {
    groups[0] = { start: 0, paragraph: 0, slices: [{ run: 0, length: 0 }] }
  }

  const result: Replacement[] = []
  lines.forEach((after, i) => {
    const before = original[i]
    if (before === after && !grant.formatPolicy) return
    const group = groups[i]
    if (!group) {
      check(!after, '不能在选区之外的空行插入内容。')
      return
    }
    const formatting = differences(shape, group.paragraph, group.slices)
    if (before === after && !formatting.length) return
    if (formatting.length && grant.formatPolicy !== 'useFirstRun')
      throw new MixedFormat('选区包含多种格式，请缩小范围或确认统一为行内首段文字格式。')
    for (const field of formatting) authorize(shape, field, locks)
    result.push({ slideId, shapeId, field: 'text', ...group, before, after, formatting })
  })
  return result
}

// A logical selection can cross several runs. Track its dependencies in
// shape coordinates, then translate back to the first run at write time.
export function splice(shape: TextShape, patch: Fragment, start: number, undo: boolean) {
  const { paragraph, slices, before, after } = patch
  let local = start - paragraph
  for (let i = 0; i <= paragraph; i++) {
    const runs = shape.paragraphs[i].runs
    const count = i === paragraph ? slices[0].run : runs.length
    for (let j = 0; j < count; j++) local -= runs[j].text.length
  }
  let consumed = 0
  for (const [i, slice] of slices.entries()) {
    const run = shape.paragraphs[paragraph].runs[slice.run]
    const part = before.slice(consumed, consumed + slice.length)
    const replacement = i ? '' : after
    const from = undo ? replacement : part
    const to = undo ? part : replacement
    const at = i ? 0 : local
    check(at >= 0 && at <= run.text.length && run.text.slice(at, at + from.length) === from,
      '文字已被修改，与历史记录冲突。')
    run.text = run.text.slice(0, at) + to + run.text.slice(at + from.length)
    validateValue('text', run.text)
    consumed += slice.length
  }
  check(consumed === before.length, '文字片段记录不完整。')
}
