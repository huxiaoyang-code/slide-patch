import type { Align, Field, FieldValues, Font, Shape, Target } from '../contracts'
import { check, isGeometry, validateValue } from './guards'

export type Attribute = Exclude<Field, 'text'>
type Value = FieldValues[Attribute]
type Snapshot = { value: Value | null; overrides?: (Value | null)[] }

export type AttributePatch = Target & {
  field: Attribute
  before: Snapshot
  after: Snapshot
  predecessor: string | null
}

export function read(shape: Shape, field: Attribute): Snapshot {
  if (field === 'fill' || isGeometry(field)) return { value: shape[field] ?? null }
  check(shape.kind === 'text', '目标不是文本框。')
  if (field === 'align') {
    return { value: shape.align, overrides: shape.paragraphs.map(p => p.align ?? null) }
  }
  return {
    value: shape.font[field],
    overrides: shape.paragraphs.flatMap(p => p.runs.map(r => r.style?.[field] ?? null)),
  }
}

export function same(a: Snapshot, b: Snapshot) {
  return a.value === b.value && a.overrides?.length === b.overrides?.length &&
    (a.overrides?.every((v, i) => v === b.overrides?.[i]) ?? true)
}

// Only modify existing overrides. New style records would alter unrelated
// runs and make it impossible to round-trip an absent style exactly.
export function uniform(before: Snapshot, value: Value): Snapshot {
  if (!before.overrides) return { value }
  return { value, overrides: before.overrides.map(v => v === null ? null : value) }
}

export function setFont(font: Partial<Font>, key: 'color' | 'bold' | 'fontSize', value: Value) {
  if (key === 'color') font.color = value as string
  else if (key === 'bold') font.bold = value as boolean
  else font.fontSize = value as number
}

export function write(shape: Shape, field: Attribute, snapshot: Snapshot) {
  const { value, overrides } = snapshot
  if ((field === 'fill' || field === 'rotation') && value === null) {
    delete shape[field]
    return
  }
  validateValue(field, value)
  if (field === 'fill') shape.fill = value as string
  else if (isGeometry(field)) shape[field] = value as number
  else {
    check(shape.kind === 'text' && value !== null && overrides, '格式记录无效。')
    let i = 0
    for (const p of shape.paragraphs) {
      if (field === 'align') {
        const align = overrides[i++]
        if (align !== null) {
          validateValue(field, align)
          p.align = align as Align
        }
      } else {
        for (const r of p.runs) {
          const v = overrides[i++]
          if (v === null) continue
          validateValue(field, v)
          check(r.style, '文字格式记录不匹配。')
          setFont(r.style, field, v)
        }
      }
    }
    check(i === overrides.length, '格式记录长度不匹配。')
    if (field === 'align') shape.align = value as Align
    else setFont(shape.font, field, value)
  }
}
