import type { EditResult, EditState, Field, Grant, Shape } from '../../src/contracts'
import { apply } from '../../src/edits'
import { sampleState } from '../shared/sample'

export const body = { slideId: 's8', shapeId: 's8-body' }

export function ok(result: EditResult) {
  if (!result.ok) throw new Error(result.reason)
  return result.state
}

export function reopen(state: EditState): EditState {
  return JSON.parse(JSON.stringify(state))
}

export function frame(state: EditState): Extract<Shape, { kind: 'text' }> {
  const shape = state.deck.slides[0].shapes[0]
  if (shape.kind !== 'text') throw new Error('missing text shape')
  return shape
}

export function doc(text: string) {
  const state = sampleState()
  state.locks = []
  frame(state).paragraphs = [{ runs: [{ text }] }]
  return state
}

export function text(state: EditState) {
  return frame(state).paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n')
}

export function change(state: EditState, value: string | number | boolean, field: Field = 'text',
  range?: [number, number], unify = false, target = body) {
  const grant: Grant & { formatPolicy?: 'useFirstRun' } = { id: 'a', field, target: { ...target } }
  if (range) grant.target.range = { start: range[0], end: range[1] }
  if (unify) grant.formatPolicy = 'useFirstRun'
  return { scope: { revision: state.revision, grants: [grant] }, changes: [{ grantId: 'a', value }] }
}

export function edit(state: EditState, start: number, end: number, value: string) {
  return ok(apply(state, change(state, value, 'text', [start, end]), '改句子'))
}
