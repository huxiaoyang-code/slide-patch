import type {
  Change, Draft, EditResult, EditState, Field, Lock, Project, Proposal, RewriteRequest,
  Scope, Selection, Shape, Target,
} from '../contracts'

export type TextShape = Extract<Shape, { kind: 'text' }>
export const lockNames = { all: '整个元素', content: '内容', style: '样式', position: '位置' }
export const fieldNames: Record<Field, string> = {
  text: '文字', fontSize: '字号', color: '字色', bold: '粗体', align: '对齐',
  x: '水平位置', y: '垂直位置', w: '宽度', h: '高度', rotation: '旋转角度', fill: '填充色',
}

export function newDraft({ deck, original }: Project): Draft {
  if (!deck.slides.length) throw new Error('文稿中没有可显示的幻灯片。')
  return {
    id: crypto.randomUUID(), title: deck.title || '未命名演示文稿', updatedAt: Date.now(),
    slideId: deck.slides[0].id, original, state: { deck, locks: [], revision: 0, history: [] },
  }
}

export function errorMessage(error: unknown) {
  return error instanceof Error && error.message ? error.message : '操作未完成，请稍后重试。'
}

export function sameObject(a: Target, b: Target) {
  return a.slideId === b.slideId && a.shapeId === b.shapeId
}

export function objectAt(state: EditState, target: Target) {
  return state.deck.slides.find(s => s.id === target.slideId)?.shapes.find(s => s.id === target.shapeId)
}

export function textOf(shape: TextShape) {
  return shape.paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n')
}

export function selectionText(shape: TextShape, { range }: Selection) {
  const text = textOf(shape)
  return range ? text.slice(range.start, range.end) : text
}

// A scoped design can change only the selected span in each object. Keep the
// active selection on the replacement, so the next request has the same scope.
export function afterDesign(before: EditState, after: EditState, selection: Selection[]): Selection[] {
  return selection.flatMap(target => {
    const next = objectAt(after, target)
    if (!next) return []
    if (!target.range) return [target]
    const prev = objectAt(before, target)
    if (prev?.kind !== 'text' || next.kind !== 'text') return []
    const { start, end } = target.range
    const source = textOf(prev), result = textOf(next)
    const last = end + result.length - source.length
    if (last <= start || source.slice(0, start) !== result.slice(0, start) ||
        source.slice(end) !== result.slice(last)) return []
    return [{ ...target, range: { start, end: last } }]
  })
}

export function protectedBy(state: EditState, target: Target, field: Field) {
  const kind = field === 'text' ? 'content' : ['x', 'y', 'w', 'h', 'rotation'].includes(field) ? 'position' : 'style'
  return state.locks.some(l => sameObject(l, target) && (l.kind === 'all' || l.kind === kind))
}

export function toggleLock(state: EditState, lock: Lock): EditState {
  const matches = (l: Lock) => sameObject(l, lock) && l.kind === lock.kind &&
    (l.kind !== 'literal' || (lock.kind === 'literal' && l.value === lock.value))
  const locks = state.locks.some(matches) ? state.locks.filter(l => !matches(l)) : [...state.locks, lock]
  return { ...state, locks, revision: state.revision + 1 }
}

// Screen a selection before disclosing any text, even when a canvas callback is stale.
export function unavailable(state: EditState, selection: Selection[], field: Field): string | undefined {
  if (!selection.length) return '请先选择要修改的内容。'
  for (const target of selection) {
    const shape = objectAt(state, target)
    if (!shape) return '选区已失效，请重新选择。'
    if (shape.kind === 'readonly' && !shape.editable.length) return shape.reason || '此对象只读。'
    if (!shape.editable.includes(field) || (field === 'text' && shape.kind !== 'text'))
      return '选区不支持修改' + fieldNames[field] + '。'
    if (protectedBy(state, target, field)) return fieldNames[field] + '已锁定，请先检查保护设置。'
    if (target.range) {
      if (field !== 'text' || shape.kind !== 'text') return '修改此属性需要先选中整个对象。'
      const { start, end } = target.range
      const text = textOf(shape)
      const splitsPair = (n: number) => /[\uD800-\uDBFF]/.test(text.charAt(n - 1)) &&
        /[\uDC00-\uDFFF]/.test(text.charAt(n))
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= end ||
          end > text.length || splitsPair(start) || splitsPair(end)) return '文字范围无效，请重新选择。'
    }
    if (field === 'text' && shape.kind === 'text') {
      const selected = selectionText(shape, target)
      if (!selected.trim()) continue
      const pos = (target.range?.start ?? 0) + selected.length - selected.trimStart().length
      const text = textOf(shape)
      if (state.locks.some(lock => {
        if (lock.kind !== 'literal' || !sameObject(lock, target) || !lock.value) return false
        const start = text.lastIndexOf(lock.value, pos)
        return start >= 0 && start + lock.value.length >= pos + selected.trim().length
      })) return '选中文字已受保护。'
    }
  }
}

export function authorize(state: EditState, selection: Selection[], field: Field): Scope {
  const reason = unavailable(state, selection, field)
  if (reason) throw new Error(reason)
  return {
    revision: state.revision,
    grants: selection.map(target => ({ id: crypto.randomUUID(), target: structuredClone(target), field })),
  }
}

export function prepareRewrite(state: EditState, selection: Selection[], instruction: string, includePage = false) {
  if (!instruction.trim()) throw new Error('请输入修改要求。')
  const scope = authorize(state, selection, 'text')
  const targets = scope.grants.map(({ id, target }) => {
    const shape = objectAt(state, target) as TextShape
    const text = selectionText(shape, target)
    if (!text.trim()) throw new Error('选区没有可改写的文字。')
    const protectedLiterals = state.locks.flatMap(l =>
      l.kind === 'literal' && sameObject(l, target) ? [l.value] : [])
    return { grantId: id, text, protectedLiterals }
  })
  const request: RewriteRequest = { instruction: instruction.trim(), targets }
  if (includePage) {
    const page = state.deck.slides.find(s => s.id === selection[0].slideId)!
    if (selection.some(t => t.slideId !== page.id)) throw new Error('请在同一页内选择改写目标。')
    const context = page.shapes.filter((s): s is TextShape => s.kind === 'text')
      .map(textOf).filter(Boolean).join('\n').slice(0, 600).replace(/[\uD800-\uDBFF]$/, '')
    if (context) request.context = context
  }
  return { scope, request }
}

export type Suggestion = { grantId: string; before: string; value: string; checked: boolean }
export type Review = { scope: Scope; rows: Suggestion[]; manual?: boolean; design?: Proposal }

export function startReview({ scope, request }: ReturnType<typeof prepareRewrite>, changes: Change[]): Review {
  // Never use model-supplied coordinates, fields or identifiers to create grants.
  const values = new Map(changes.map(c => [c.grantId, c.value]))
  const mismatch = new Error('建议与选区不匹配，已拦截本次回复。')
  if (changes.length !== scope.grants.length || values.size !== changes.length) throw mismatch
  const rows = scope.grants.map(({ id }, index) => {
    const value = values.get(id)
    if (typeof value !== 'string') throw mismatch
    return { grantId: id, before: request.targets[index].text, value, checked: true }
  })
  return { scope, rows }
}

/** A new grant for each checked target, issued only by an explicit user gesture. */
export function consentToFormat(review: Review): Review {
  const approved = new Map(review.rows.filter(row => row.checked).map(row => [row.grantId, crypto.randomUUID()]))
  const grants = review.scope.grants.map(grant => {
    const id = approved.get(grant.id)
    return id ? { ...grant, id, formatPolicy: 'useFirstRun' as const } : grant
  })
  return {
    ...review, scope: { ...review.scope, grants },
    rows: review.rows.map(row => ({ ...row, grantId: approved.get(row.grantId) ?? row.grantId })),
  }
}

export function checkedProposal(review: Review): Proposal {
  if (review.design) return review.design
  const changes = review.rows.filter(row => row.checked).map(({ grantId, value }) => ({ grantId, value }))
  return { scope: review.scope, changes }
}

export function evaluate(state: EditState, proposal: Proposal, edit: () => EditResult): EditResult {
  if (proposal.scope.revision !== state.revision)
    return { ok: false, reason: '文稿已变化，建议已过期，请重新核对。' }
  if (!proposal.changes.length && !proposal.structural) return { ok: false, reason: '请勾选要采纳的建议。' }
  try {
    return edit()
  } catch (error) {
    return { ok: false, reason: errorMessage(error) }
  }
}

// Explicit re-review after accepting only some rows. Never silently rebase a text range.
export function reconfirm(state: EditState, previous: Review): Review {
  const targets = previous.rows.map(row => {
    const target = previous.scope.grants.find(g => g.id === row.grantId)!.target
    const shape = objectAt(state, target)
    if (shape?.kind !== 'text' || selectionText(shape, target) !== row.before ||
        previous.scope.grants.some(g => sameObject(g.target, target) &&
          !previous.rows.some(r => r.grantId === g.id))) {
      throw new Error('原文字或同框内容已变，请放弃旧建议后重新选取。')
    }
    return target
  })
  const scope = authorize(state, targets, 'text')
  const rows = previous.rows.map((row, i) => ({ ...row, grantId: scope.grants[i].id, checked: true }))
  return { scope, rows }
}
