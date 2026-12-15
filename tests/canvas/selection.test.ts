import { expect, test } from 'vitest'
import { phrase, sampleState, selected } from '../shared/sample'
import {
  literalRanges, plainText, rewriteIssue, sentenceAt, toggleObject, validRange,
} from '../../src/canvas/selection'

const state = sampleState()
const slide = state.deck.slides[0]
const body = slide.shapes[0]
if (body.kind !== 'text') throw new Error('Expected sample text')
const target = { slideId: slide.id, shapeId: body.id }

test('sample offsets preserve runs, adjacent punctuation and locked percentage', () => {
  const text = plainText(body)
  expect(selected.range).toEqual({ start: 5, end: 21 })
  expect(text.slice(selected.range!.start, selected.range!.end)).toBe(phrase)
  expect(text.slice(selected.range!.end)).toBe('80%。')
  expect(literalRanges(text + text, state.locks)).toEqual([
    { start: 21, end: 24 }, { start: 46, end: 49 },
  ])
  expect(rewriteIssue(slide, [selected], state.locks)).toBeUndefined()
})

test('count runs, empty paragraphs, spaces and astral characters in UTF-16', () => {
  const text = plainText({ ...body, paragraphs: [
    { runs: [{ text: '  甲' }, { text: '🍎 ' }] }, { runs: [] }, { runs: [{ text: '乙' }] },
  ] })
  expect(text).toBe('  甲🍎 \n\n乙')
  expect(validRange(text, { start: 3, end: 5 })).toBe(true)
  for (const [start, end] of [[-1, 1], [2, 4], [4, 5], [0, 10], [2, 2], [5, 2], [1.5, 5]]) {
    expect(validRange(text, { start, end })).toBe(false)
  }
})

test('sentence boundaries respect quotes, decimals, LF and whitespace', () => {
  const text = '完成了。  「增长 3.14%！」\n继续。'
  for (const [word, sentence] of [['增长', '「增长 3.14%！」'], ['继续', '继续。']]) {
    const range = sentenceAt(text, text.indexOf(word))!
    expect(text.slice(range.start, range.end)).toBe(sentence)
  }
  expect(sentenceAt('', 0)).toBeUndefined()
})

test('additive selection preserves the existing partial range', () => {
  const bar = { slideId: slide.id, shapeId: 's8-bar' }
  const next = toggleObject([selected], bar, true)
  expect(next).toEqual([selected, bar])
  expect(toggleObject(next, bar, true)).toEqual([selected])
  expect(toggleObject(next, target, true)).toEqual([bar])
  expect(toggleObject(next, target, false)).toEqual([target])
  expect(rewriteIssue(slide, next, [])).toBeTruthy()
})

test('reject stale, empty and locked requests without expanding or pruning targets', () => {
  for (const kind of ['all', 'content', 'style', 'position'] as const) {
    const issue = rewriteIssue(slide, [selected], [{ ...target, kind }])
    expect(Boolean(issue)).toBe(kind === 'all' || kind === 'content')
  }
  expect(rewriteIssue(slide, [selected], [{ ...target, slideId: 'other', kind: 'all' }])).toBeUndefined()
  expect(rewriteIssue(slide, [selected, { ...target, slideId: 'other' }], [])).toBeTruthy()
  expect(rewriteIssue(slide, [{ ...target, range: { start: 0, end: 100 } }], [])).toBeTruthy()
  expect(rewriteIssue(slide, [{ ...target, shapeId: 'missing' }], [])).toBeTruthy()
})

test('a protected literal alone cannot be rewritten, surrounding editable text retains its scope', () => {
  const issue = (start: number, end: number) =>
    rewriteIssue(slide, [{ ...target, range: { start, end } }], state.locks)
  expect(issue(21, 24)).toContain('保护')
  expect(issue(22, 23)).toContain('保护')
  expect(issue(5, 24)).toBeUndefined()
  expect(rewriteIssue(slide, [target], state.locks)).toBeUndefined()
})
