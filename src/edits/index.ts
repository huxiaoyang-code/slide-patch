import type { EditPort, EditResult, EditState, HistoryEntry, Proposal } from '../contracts'
import { check, EditFailure, MixedFormat } from './guards'
import { Transaction } from './transaction'

function attempt(state: EditState, change: (tx: Transaction) => EditState): EditResult {
  try {
    check(Number.isSafeInteger(state.revision) && state.revision >= 0 &&
      Number.isSafeInteger(state.revision + 1), '文稿版本无效。')
    return { ok: true, state: change(new Transaction(state)) }
  } catch (error) {
    if (error instanceof MixedFormat) return { ok: false, code: 'mixed-format', reason: error.message }
    return { ok: false, reason: error instanceof EditFailure ? error.message : '文稿或历史记录无效，未写入修改。' }
  }
}

export const preview: EditPort['preview'] = (state, proposal) => attempt(state, tx => {
  tx.plan(proposal, 'preview')
  return { ...state, deck: tx.finish().deck }
})

type ThemeChange = NonNullable<HistoryEntry['themeChange']>

function commit(state: EditState, proposal: Proposal, label: string, theme?: { themeChange: ThemeChange }) {
  return attempt(state, tx => {
    const revision = state.revision + 1
    const id = 'edit-' + revision
    check(!state.history.some(h => h.id === id), '历史编号重复，请检查草稿。')
    const { scope, changes } = tx.plan(proposal, id)
    const metadata = theme ? { themeChange: tx.recolor(scope, theme.themeChange) } : {}
    const { deck, inverse } = tx.finish()
    const entry = { id, label, scope, changes, inverse, undone: false, ...metadata }
    return { ...state, revision, deck, history: [...state.history, entry] }
  })
}

export const apply: EditPort['apply'] = (state, proposal, label) => commit(state, proposal, label)

export function recolor(state: EditState, proposal: Proposal, themeChange: ThemeChange): EditResult {
  return commit(state, proposal, '整稿配色', { themeChange })
}

function toggle(state: EditState, id: string, undo: boolean) {
  return attempt(state, tx => {
    const matches = state.history.filter(h => h.id === id)
    check(matches.length === 1, '找不到唯一的历史记录。')
    tx.restore(matches[0], undo)
    const { deck } = tx.finish(undo)
    const history = state.history.map(h => h.id === id ? { ...h, undone: undo } : h)
    return { ...state, deck, history, revision: state.revision + 1 }
  })
}

export const undo: EditPort['undo'] = (state, id) => toggle(state, id, true)
export const redo: EditPort['redo'] = (state, id) => toggle(state, id, false)
