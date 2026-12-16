import { z } from 'zod'
import type { Deck, Field, Lock, Shape, Target } from '../contracts'

export class EditFailure extends Error {}
export class MixedFormat extends EditFailure {}

export function check(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new EditFailure(reason)
}

const id = z.string().refine(s => s.trim().length > 0)
const range = z.strictObject({ start: z.int().nonnegative(), end: z.int().nonnegative() })
const grant = z.strictObject({
  id,
  field: z.enum(['text', 'fontSize', 'color', 'bold', 'align', 'x', 'y', 'w', 'h', 'rotation', 'fill']),
  target: z.strictObject({ slideId: id, shapeId: id, range: range.optional() }),
  // Optional, studio-owned consent. Never accepted on a model Change.
  formatPolicy: z.literal('useFirstRun').optional(),
})
export const proposalSchema = z.strictObject({
  scope: z.strictObject({ revision: z.int().nonnegative(), grants: z.array(grant), pageDesign: id.optional() }),
  changes: z.array(z.strictObject({
    grantId: id, value: z.union([z.string(), z.number(), z.boolean()]),
  })),
  structural: z.strictObject({
    slideId: id, add: z.array(z.custom<Shape>(s => !!s && typeof s === 'object')),
    remove: z.array(id), order: z.array(id).optional(), background: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  }).optional(),
}).refine(p => p.structural || (p.scope.grants.length && p.changes.length))
export type Permission = z.infer<typeof grant>

export function sameShape(a: Target, b: Target) {
  return a.slideId === b.slideId && a.shapeId === b.shapeId
}

export function locate(deck: Deck, target: Target): Shape {
  const slides = deck.slides.filter(s => s.id === target.slideId)
  check(slides.length === 1, '找不到唯一的目标页，请重新选择。')
  const shapes = slides[0].shapes.filter(s => s.id === target.shapeId)
  check(shapes.length === 1, '找不到唯一的目标对象，请重新选择。')
  return shapes[0]
}

export function isGeometry(field: Field): field is 'x' | 'y' | 'w' | 'h' | 'rotation' {
  return field === 'x' || field === 'y' || field === 'w' || field === 'h' || field === 'rotation'
}

export function authorize(shape: Shape, field: Field, locks: Lock[]) {
  const geometry = isGeometry(field)
  const photo = shape.kind === 'readonly' && (shape.previewKind === 'generated-photo' ||
    shape.previewKind === 'imported-photo')
  check(shape.editable.includes(field) && (shape.kind !== 'readonly' || (photo && geometry)),
    '对象或属性只读，无法修改。')
  check(shape.kind === 'text' || geometry || field === 'fill',
    '该对象不支持此属性。')
  const kind = field === 'text' ? 'content' : geometry ? 'position' : 'style'
  check(!locks.some(l => l.kind === 'all' || l.kind === kind), '目标或属性已锁定，请先检查锁定设置。')
}

export function validateValue(field: Field, value: unknown) {
  switch (field) {
    case 'text':
      // Reject unpaired surrogates and control characters that cannot round-trip in PPTX.
      check(typeof value === 'string' && !/[\p{Cs}\x00-\x08\x0b-\x1f\ufffe\uffff]/u.test(value),
        '替换文字无效，请使用完整字符，换行请使用 LF。')
      break
    case 'fontSize':
      check(typeof value === 'number' && value >= 1 && value <= 4000, '字号须在 1 至 4000 磅之间。')
      break
    case 'x':
    case 'y':
      check(typeof value === 'number' && Math.abs(Math.round(value * 12700)) <= 27273042316900, '位置无效。')
      break
    case 'w':
    case 'h':
      check(typeof value === 'number' && Math.round(value * 12700) > 0 &&
        Math.round(value * 12700) <= 27273042316900, '宽度和高度须为有效正数。')
      break
    case 'rotation':
      check(typeof value === 'number' && Math.abs(Math.round(value * 60000)) <= 2147483647, '旋转角度无效。')
      break
    case 'bold':
      check(typeof value === 'boolean', '粗体设置须为布尔值。')
      break
    case 'color':
    case 'fill':
      check(typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value), '颜色须为 #RRGGBB。')
      break
    case 'align':
      check(value === 'left' || value === 'center' || value === 'right', '对齐方式无效。')
      break
    default:
      throw new EditFailure('未知属性。')
  }
}

// Count exact occurrences and standalone number/date tokens. For example,
// changing 80% to 180% preserves the substring but loses the protected number.
function counts(text: string, value: string) {
  const bins = [0, 0, 0, 0]
  for (let i = text.indexOf(value); i !== -1; i = text.indexOf(value, i + value.length)) {
    const left = text.slice(Math.max(0, i - 2), i)
    const right = text.slice(i + value.length, i + value.length + 2)
    const prefix = /^\p{Nd}/u.test(value) && /(?:\p{Nd}[.,，．]?|[+\-−])$/u.test(left)
    const suffix = /\p{Nd}$/u.test(value) && /^(?:[.,，．]?\p{Nd}|[%％])/u.test(right)
    bins[Number(prefix) * 2 + Number(suffix)]++
  }
  return bins.join('/')
}

export function protectLiterals(locks: Lock[], before: string, after: string) {
  for (const lock of locks) {
    if (lock.kind !== 'literal') continue
    check(typeof lock.value === 'string' && lock.value.length > 0, '锁定内容无效，请检查设置。')
    check(counts(before, lock.value) === counts(after, lock.value),
      '锁定的数字或日期发生变化，请保留原文与出现次数。')
  }
}
