import { z } from 'zod'
import type { Deck, EditState, Field, HistoryEntry, Lock, Proposal, Scope, Shape, Target } from '../contracts'
import { read, same, uniform, write, type Attribute, type AttributePatch } from './attributes'
import { authorize, check, locate, protectLiterals, proposalSchema, sameShape, validateValue } from './guards'
import { capture, output, rebuild, resolve, type TextPatch } from './pieces'
import { boundaries, checkFormatting, plain, replacements, selection, splice, type Span } from './text'

type Patch = TextPatch | AttributePatch
type Inverse = { version: 1; patches: Patch[]; themePredecessor?: string | null }
type Edit = { patch: Patch; start: number }
type ObjectEdit = { shape: Shape; locks: Lock[]; edits: Edit[]; ranges: Span[] }

const mode = z.enum(['light', 'dark'])
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const themeId = z.union([mode, z.strictObject({ mode, accent: color })])
const themeChange = z.strictObject({
  before: themeId, after: themeId, beforeBackground: color, afterBackground: color,
})

function patchesOf(entry: HistoryEntry): Patch[] {
  const record = entry.inverse as Inverse
  check(record?.version === 1 && Array.isArray(record.patches) && record.patches.length,
    '历史记录版本不兼容或已损坏。')
  return record.patches
}

function ensureDistinct(object: ObjectEdit, field: Field, range?: Span) {
  if (range) {
    check(!object.ranges.some(r => r.start === range.start ||
      (r.start < range.end && range.start < r.end)), '选区重复或重叠，请重新选择。')
    object.ranges.push(range)
  } else {
    check(!object.edits.some(e => e.patch.field === field), '同一属性不能重复提交。')
  }
}

// Only a confirmed useFirstRun grant can yield a patch with formatting
// differences. Keep the consent tied to that operation and its exact runs,
// even after a draft has been serialized. Never persist a preview as consent.
function recordConsent(shape: Shape, patch: TextPatch, undo: boolean) {
  if (!shape.source || !patch.formatting.length || patch.id.startsWith('preview/')) return
  const records = (shape.source.slidePatchRunConsent ?? {}) as Record<string, number[]>
  if (undo) delete records[patch.id]
  else records[patch.id] = [patch.paragraph, ...patch.slices.map(s => s.run)]
  if (Object.keys(records).length) shape.source.slidePatchRunConsent = records
  else delete shape.source.slidePatchRunConsent
}

// The transaction privately owns the touched shapes. Nothing is published
// until every selected change and every resulting literal lock has passed.
export class Transaction {
  private readonly deck: Deck
  private themePredecessor?: string | null
  private readonly objects = new Map<Shape, ObjectEdit>()
  private readonly active: { entryId: string; patch: Patch }[]
  private readonly tracks = new Map<Shape, ReturnType<typeof rebuild>>()

  constructor(private readonly state: EditState) {
    this.deck = { ...state.deck, slides: state.deck.slides.map(s => ({ ...s, shapes: s.shapes.slice() })) }
    this.active = state.history.flatMap(entry => entry.undone ? [] :
      patchesOf(entry).map(patch => ({ entryId: entry.id, patch })))
  }

  private object(target: Target, field: Field): ObjectEdit {
    const original = locate(this.state.deck, target)
    let object = this.objects.get(original)
    if (!object) {
      const shape = structuredClone(original)
      const slide = this.deck.slides.find(s => s.id === target.slideId)!
      slide.shapes[slide.shapes.indexOf(original)] = shape
      object = { shape, locks: this.state.locks.filter(l => sameShape(l, target)), edits: [], ranges: [] }
      this.objects.set(original, object)
    }
    authorize(object.shape, field, object.locks)
    return object
  }

  private latest(target: Target, field: Attribute) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const { patch, entryId } = this.active[i]
      if (sameShape(patch, target) && patch.field === field) return entryId
    }
    return null
  }

  // Even disjoint shape edits share one deck theme. A repeated palette is
  // not interchangeable with the predecessor on a different history branch.
  private latestTheme() {
    for (let i = this.state.history.length - 1; i >= 0; i--) {
      const entry = this.state.history[i]
      if (!entry.undone && entry.themeChange) return entry.id
    }
    return null
  }

  recolor(scope: Scope, change: NonNullable<HistoryEntry['themeChange']>, undo = false) {
    check(scope.grants.every(({ field, target, formatPolicy }) =>
      (field === 'color' || field === 'fill') && !target.range && !formatPolicy),
    '整稿配色只允许修改整框字色或填充色。')
    const parsed = themeChange.safeParse(change)
    check(parsed.success, '配色或背景颜色无效。')
    const { before, after, beforeBackground, afterBackground } = parsed.data
    const expected = undo ? after : before
    const current = this.deck.theme
    check(current === expected || (typeof expected === 'object' && typeof current === 'object' &&
      current.mode === expected.mode && current.accent === expected.accent), '文稿配色已变更，与当前操作冲突。')
    for (const slide of this.deck.slides) {
      check(slide.shapes.every(shape => shape.source === undefined), '导入的文稿不支持整稿配色。')
      check(slide.background === (undo ? afterBackground : beforeBackground), '页面背景已变更，与当前配色冲突。')
      slide.background = undo ? beforeBackground : afterBackground
    }
    this.deck.theme = structuredClone(undo ? before : after)
    this.themePredecessor = this.latestTheme()
    return parsed.data
  }

  private track(shape: Shape, target: Target) {
    check(shape.kind === 'text', '目标不是文本框。')
    let pieces = this.tracks.get(shape)
    if (!pieces) {
      const prior: TextPatch[] = []
      for (const { patch } of this.active) {
        if (patch.field === 'text' && sameShape(patch, target)) prior.push(patch)
      }
      pieces = rebuild(plain(shape).length, prior)
      this.tracks.set(shape, pieces)
    }
    return pieces
  }

  plan(input: Proposal, entryId: string) {
    const parsed = proposalSchema.safeParse(input)
    check(parsed.success, '授权、选区或修改值格式无效，请检查已勾选的建议。')
    const { scope, changes } = parsed.data
    check(scope.revision === this.state.revision, '建议已过期，请根据当前文稿重新确认。')
    const grants = new Map(scope.grants.map(g => [g.id, g]))
    check(grants.size === scope.grants.length, '授权编号重复。')
    const used = new Set<string>()
    let serial = 0
    for (const { grantId, value } of changes) {
      const grant = grants.get(grantId)
      check(grant, '建议超出本次授权范围。')
      check(!used.has(grantId), '同一建议重复提交。')
      used.add(grantId)
      const { target, field, formatPolicy } = grant
      const object = this.object(target, field)
      const { shape, locks, edits } = object
      validateValue(field, value)
      if (field === 'text') {
        check(shape.kind === 'text' && typeof value === 'string', '目标不是可编辑文字。')
        const span = selection(plain(shape), target.range)
        ensureDistinct(object, field, span)
        for (const { start, ...fragment } of replacements(shape, grant, span, value, locks)) {
          const origins = capture(this.track(shape, fragment), start, fragment.before.length)
          const patch = { ...fragment, id: entryId + '/' + serial++, origins }
          edits.push({ patch, start })
        }
      } else {
        check(!target.range && !formatPolicy, '样式或位置变更需要明确的整框属性授权。')
        ensureDistinct(object, field)
        const before = read(shape, field)
        const patch = {
          slideId: target.slideId, shapeId: target.shapeId,
          field, before, after: uniform(before, value), predecessor: this.latest(target, field),
        }
        edits.push({ patch, start: 0 })
      }
    }
    return parsed.data
  }

  restore(entry: HistoryEntry, undo: boolean) {
    check(entry.undone === !undo, undo ? '此操作已撤销。' : '此操作尚未撤销。')
    const patches = patchesOf(entry)
    const { themePredecessor } = entry.inverse as Inverse
    if (entry.themeChange !== undefined || themePredecessor !== undefined) {
      check(entry.themeChange && themePredecessor !== undefined &&
        patches.every(p => p.field === 'color' || p.field === 'fill'), '配色历史记录已损坏。')
      check(this.latestTheme() === (undo ? entry.id : themePredecessor),
        '整稿配色存在依赖冲突，请先处理相关历史记录。')
      this.recolor(entry.scope, entry.themeChange, undo)
    }
    for (const patch of patches) {
      const object = this.object(patch, patch.field)
      let start = 0
      if (patch.field === 'text') {
        check(object.shape.kind === 'text', '目标不是文本框。')
        checkFormatting(object.shape, patch, object.locks)
        const pieces = this.track(object.shape, patch)
        start = resolve(pieces, undo ? [output(patch)] : patch.origins)
      } else {
        ensureDistinct(object, patch.field)
        check(this.latest(patch, patch.field) === (undo ? entry.id : patch.predecessor),
          '该属性存在依赖冲突，请先处理相关历史记录。')
      }
      object.edits.push({ patch, start })
    }
  }

  finish(undo = false) {
    const inverse: Inverse = { version: 1, patches: [] }
    if (this.themePredecessor !== undefined) inverse.themePredecessor = this.themePredecessor
    for (const { shape, locks, edits } of this.objects.values()) {
      const before = shape.kind === 'text' ? plain(shape) : ''
      // Right to left in each shape. Stable order also restores adjacent
      // deletions at the same offset in their original order.
      edits.sort((a, b) => b.start - a.start)
      for (const { patch, start } of edits) {
        if (patch.field === 'text') {
          check(shape.kind === 'text', '目标不是文本框。')
          boundaries(before, start, start + (undo ? patch.after : patch.before).length)
          splice(shape, patch, start, undo)
          recordConsent(shape, patch, undo)
        } else {
          if (same(patch.before, patch.after)) continue
          check(same(read(shape, patch.field), undo ? patch.after : patch.before),
            '属性已被修改，与历史记录冲突。')
          write(shape, patch.field, undo ? patch.before : patch.after)
        }
        inverse.patches.push(patch)
      }
      if (shape.kind === 'text') {
        const after = plain(shape)
        protectLiterals(locks, before, after)
        let shift = 0
        for (let i = edits.length - 1; i >= 0; i--) {
          const { patch, start } = edits[i]
          if (patch.field !== 'text') continue
          const size = (undo ? patch.before : patch.after).length
          boundaries(after, start + shift, start + shift + size)
          shift += size - (undo ? patch.after : patch.before).length
        }
      }
    }
    check(inverse.patches.length > 0, '所选内容没有变化。')
    return { deck: this.deck, inverse }
  }
}
