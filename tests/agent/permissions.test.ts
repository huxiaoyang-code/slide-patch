import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { expect, test } from 'vitest'
import type { AgentTurn, EditState, Selection, Shape } from '../../src/contracts'
import { editPage, prepareEdit } from '../../src/agent/edit'
import * as edits from '../../src/edits'
import { exportPptx, openPptx } from '../../src/pptx'
import { afterDesign, checkedProposal, evaluate } from '../../src/studio/review'
import { body, ok, reopen } from '../edits/helpers'
import { phrase, sampleState, selected, shorter } from '../shared/sample'

const instruction = '突出 80%，说明压成一句，其他别动'
function request(state: EditState, selection: Selection[] = [body]) {
  return { state, selection, edits, instruction, page: 0, imported: false }
}
function model(turn: AgentTurn) {
  return { turn, signal: new AbortController().signal, vision: false, progress() {} }
}
const patch = (...changes: object[]) => ({ tool: 'patch', changes })
const row = (id: string, set: object, run?: number) => ({ id, set, ...(run && { run }) })

test('the real report edits only two runs on slide 8, despite identical IDs and text on slide 18', async () => {
  const bytes = new Uint8Array(await readFile('fixtures/external-20.pptx'))
  const { original, deck } = await openPptx(bytes)
  const slide = deck.slides[7]
  const box = slide.shapes.find(s => s.name === 'SP_CASE_08_EDIT')
  if (box?.kind !== 'text') throw Error('missing report body')
  const duplicate = deck.slides[17].shapes.find(s => s.name === 'SP_CASE_18_EDIT')
  expect(duplicate).toMatchObject({ id: box.id, paragraphs: box.paragraphs })
  const selection = [{ slideId: slide.id, shapeId: box.id }]
  const state: EditState = { deck, history: [], locks: [], revision: 3 }
  const params = { ...request(state, selection), page: 7, imported: true }
  const task = prepareEdit(params)
  expect(task.input.pageDesign).toBe(false)
  const answer = patch(row(box.id, { text: shorter }, 2), row(box.id, { fontSize: 32, color: '#006644' }, 3))
  const candidate = task.compile(answer)
  expect(candidate.result.scope.grants.every(g => g.target.slideId === slide.id &&
    g.target.shapeId === box.id && g.target.range)).toBe(true)
  const a = ok(edits.apply(state, candidate.result, '强调并精简'))
  const updated = a.deck.slides[7].shapes.find(s => s.id === box.id)
  const expected = structuredClone(box)
  expected.paragraphs[0].runs[1].text = shorter
  Object.assign(expected.paragraphs[0].runs[2].style!, { fontSize: 32, color: '#006644' })
  expect(updated).toStrictEqual(expected)
  expect(a.deck.slides[7]).toStrictEqual(candidate.frame.slide)
  expect(a.deck.slides[17]).toStrictEqual(deck.slides[17])
  const undone = ok(edits.undo(reopen(a), a.history[0].id))
  expect(undone.deck).toStrictEqual(deck)
  expect(ok(edits.redo(undone, a.history[0].id)).deck).toStrictEqual(a.deck)
  const restore = prepareEdit({ ...params, state: a, instruction: '恢复说明，保留样式' })
    .compile(patch(row(box.id, { text: phrase }, 2)))
  const b = ok(edits.apply(a, restore.result, '仅恢复原文'))
  expect(edits.apply(b, candidate.result, '过时建议').ok).toBe(false)
  const before = await JSZip.loadAsync(bytes)
  const after = await JSZip.loadAsync(await exportPptx({ deck: b.deck, original }))
  expect(Object.keys(after.files).sort()).toEqual(Object.keys(before.files).sort())
  for (const part of Object.values(before.files)) {
    if (part.dir) continue
    const output = after.file(part.name)!
    if (part.name === 'ppt/slides/slide8.xml') {
      const xml = await part.async('string')
      const styled = xml.replace('sz="2000" b="1"><a:solidFill><a:srgbClr val="08795D"',
        'sz="3200" b="1"><a:solidFill><a:srgbClr val="006644"')
      expect(styled).not.toBe(xml)
      expect(await output.async('string')).toBe(styled)
    } else expect((await part.async('nodebuffer')).equals(await output.async('nodebuffer')), part.name).toBe(true)
  }
  for (const action of [
    patch(...answer.changes, row('4', { x: 10 })),
    patch({ ...answer.changes[0], slideId: deck.slides[17].id }),
    { ...answer, remove: [box.id] },
  ]) expect(() => task.compile(action)).toThrow()
  const wholePage = prepareEdit({ ...params, selection: [], instruction: '突出 80%，标题别动' })
  expect(() => wholePage.compile({ ...answer, remove: [box.id] })).toThrow()
  const title = slide.shapes.find(s => s.name === 'SP_CASE_08_HEAD')!
  expect(() => wholePage.compile(patch(row(title.id, { fontSize: 42 })))).toThrow()
}, 20000)

test('dragged text allows only its full run and never expands to box, sibling, or forged grants', () => {
  const state = sampleState()
  const original = structuredClone(state)
  const { compile } = prepareEdit(request(state, [selected]))
  const allowed = row(body.shapeId, { text: shorter, bold: true }, 2)
  expect(compile(patch(allowed)).result.scope.grants.map(g => g.target)).toEqual([selected, selected])
  for (const invalid of [
    patch(allowed, row(body.shapeId, { fontSize: 36 }, 3)),
    patch(row(body.shapeId, { x: 20 })), patch(row('s8-bar', { fill: '#FF0000' })),
    patch(row('s18-body', { text: shorter })), patch({ ...allowed, range: { start: 0, end: 50 } }),
    patch({ ...allowed, grantId: 'a1' }), patch(allowed, allowed),
    { ...patch(allowed), remove: ['s8-bar'] }, { ...patch(allowed), order: ['s8-bar', body.shapeId] },
    { ...patch(allowed), scope: { pageDesign: 's8', grants: [] } },
  ]) expect(() => compile(invalid)).toThrow()
  expect(state).toStrictEqual(original)
})

test('partial runs advertise text replacement only and cannot silently enlarge the full run', () => {
  const state = sampleState()
  const start = selected.range!.start
  const part = { ...body, range: { start, end: start + 2 } }
  const { input, compile } = prepareEdit({ ...request(state, [part]), instruction: '只替换选中的两个字' })
  expect(input.objects.find(o => o.id === body.shapeId)?.editable).toEqual(['text'])
  expect(() => compile(patch(row(body.shapeId, { bold: true })))).toThrow()
  expect(() => compile(patch(row(body.shapeId, { text: '新' }, 2)))).toThrow()
  const { result } = compile(patch(row(body.shapeId, { text: '本月' })))
  expect(result.scope.grants[0].target).toEqual(part)
})

test('a shorter replacement keeps the next instruction inside the new text span', () => {
  const state = sampleState()
  const draft = prepareEdit(request(state, [selected])).compile(patch(row(body.shapeId, { text: shorter })))
  const next = ok(edits.apply(state, draft.result, '压缩说明'))
  const retained = afterDesign(state, next, [selected])
  const start = selected.range!.start
  expect(retained).toEqual([{ ...selected, range: { start, end: start + shorter.length } }])
  const follow = prepareEdit(request(next, retained))
  expect(() => follow.compile(patch(row(body.shapeId, { fontSize: 42 }, 3)))).toThrow()
  expect(follow.compile(patch(row(body.shapeId, { fontSize: 26 }, 2))).result.scope.grants[0].target).toEqual(retained[0])
})

test('style, position and protected-number locks are binding before a preview can be accepted', () => {
  const state = sampleState()
  state.locks.push({ ...body, kind: 'style' }, { ...body, kind: 'position' })
  const { compile } = prepareEdit(request(state))
  for (const invalid of [
    row(body.shapeId, { color: '#FF0000' }, 3), row(body.shapeId, { bold: true }),
    row(body.shapeId, { x: 2 }), row(body.shapeId, { text: '180%' }, 3),
  ]) expect(() => compile(patch(invalid))).toThrow()
  const draft = compile(patch(row(body.shapeId, { text: shorter }, 2)))
  state.locks.push({ ...body, kind: 'content' })
  expect(edits.apply(state, draft.result, '迟到建议').ok).toBe(false)
})

test('a stale selection, a locked selection or a cancelled request never reaches the model', async () => {
  const state = sampleState()
  let calls = 0
  const run = model(async () => { calls++; return { tool: 'blocked', reason: '意外请求' } })
  await expect(editPage(run, request(state, [{ slideId: 's18', shapeId: 's18-body' }]))).rejects.toThrow()
  state.locks.push({ ...body, kind: 'all' })
  await expect(editPage(run, request(state))).rejects.toThrow()
  await expect(editPage({ ...run, signal: AbortSignal.abort() }, request(sampleState()))).rejects.toThrow()
  expect(calls).toBe(0)
})

test('whole-page design combines native insertion, removal, ordering, and proportional photo edits', () => {
  const state = sampleState()
  const photo: Shape = {
    id: 'photo', name: '古图', kind: 'readonly', reason: '图片', previewKind: 'generated-photo',
    x: 40, y: 260, w: 200, h: 100, editable: ['x', 'y', 'w', 'h', 'rotation'],
  }
  state.deck.slides[0].shapes.push(photo)
  const { compile, input } = prepareEdit({ ...request(state, []), instruction: '放大图片并添加说明和引导线' })
  expect(input.pageDesign).toBe(true)
  const edit = {
    ...patch(row('photo', { w: 320, x: 54 })), remove: ['s8-bar'],
    add: [
      { kind: 'line', x: 390, y: 310, w: 80, h: 2, rotation: 15, fill: '#1A8850' },
      { kind: 'text', text: '请看地图', size: 22, x: 480, y: 300, w: 200, h: 40 },
    ],
    order: [body.shapeId, 'photo', 'new1', 'new2'],
  }
  const { result } = compile(edit)
  expect(result.scope.pageDesign).toBe('s8')
  const a = ok(edits.apply(state, result, '编辑布局'))
  expect(a.deck.slides[0].shapes).toMatchObject([
    { id: body.shapeId }, { id: 'photo', w: 320, h: 160, x: 54 },
    { kind: 'rect', geometry: 'line', rotation: 15 }, { kind: 'text', font: { fontSize: 22 } },
  ])
  const b = ok(edits.undo(structuredClone(a), a.history[0].id))
  expect(b.deck).toStrictEqual(state.deck)
  expect(ok(edits.redo(b, a.history[0].id)).deck).toStrictEqual(a.deck)
  expect(() => compile({ ...edit, remove: ['photo'] })).toThrow()
  expect(() => compile({ ...edit, remove: [body.shapeId] })).toThrow()
})

test('a protected title cannot be rewritten, removed or moved through the order tool', () => {
  const state = sampleState()
  state.locks = []
  state.deck.slides[0].shapes[0].name = '主标题'
  const { compile } = prepareEdit({ ...request(state, []), instruction: '重新排版，标题别动' })
  expect(() => compile(patch(row(body.shapeId, { text: '伪造标题' }, 1)))).toThrow()
  expect(() => compile({ tool: 'patch', remove: [body.shapeId] })).toThrow()
  expect(() => compile({ tool: 'patch', order: ['s8-bar', body.shapeId] })).toThrow()
})

test('explicit copy and object protections preserve geometry-only editing on the page', () => {
  const state = sampleState()
  state.locks = []
  const { compile } = prepareEdit({ ...request(state, []), instruction: '不要修改文案，不要增删对象，只调整位置' })
  expect(() => compile(patch(row(body.shapeId, { text: shorter }, 2)))).toThrow()
  expect(() => compile({ tool: 'patch', remove: ['s8-bar'] })).toThrow()
  expect(() => compile({ tool: 'patch', add: [
    { kind: 'ellipse', x: 500, y: 50, w: 10, h: 10, fill: '#118822' },
  ] })).toThrow()
  expect(compile(patch(row(body.shapeId, { x: 52 }))).frame.slide.shapes[0].x).toBe(52)
})

test('an insertion-only proposal survives the actual studio review gate and applies as one change', () => {
  const state = sampleState()
  const task = prepareEdit({ ...request(state, []), instruction: '加一条短横线' })
  const { result } = task.compile({ tool: 'patch', add: [
    { kind: 'line', x: 44, y: 300, w: 90, h: 2, fill: '#118822' },
  ] })
  const reviewed = checkedProposal({ scope: result.scope, design: result, rows: [] })
  expect(reviewed.changes).toHaveLength(0)
  const preview = ok(evaluate(state, reviewed, () => edits.preview(state, reviewed)))
  const next = ok(evaluate(state, reviewed, () => edits.apply(state, reviewed, '添加横线')))
  expect(next.deck).toStrictEqual(preview.deck)
  expect(next.history).toHaveLength(1)
  expect(ok(edits.undo(next, next.history[0].id)).deck).toStrictEqual(state.deck)
})

test('offline agent rejects unauthorized and off-page replies, then accepts only the repaired proposal', async () => {
  const state = sampleState()
  const original = structuredClone(state)
  const replies = [
    patch(row('s8-bar', { x: 10 })), patch(row(body.shapeId, { x: -80 })),
    { tool: 'finish' }, patch(row(body.shapeId, { fontSize: 28 }, 3)), { tool: 'finish' },
  ]
  const seen: object[] = []
  const proposal = await editPage(model(async (_, observation) => {
    seen.push(observation)
    return replies.shift()
  }), request(state))
  expect(seen).toHaveLength(5)
  expect(seen[1]).toMatchObject({ canFinish: false, feedback: [expect.stringContaining('未授权')] })
  expect(seen[2]).toMatchObject({ canFinish: false, mustFix: [expect.stringContaining('越界')] })
  expect(seen[4]).toMatchObject({ canFinish: true, mustFix: [] })
  expect(proposal.scope.grants.map(g => g.field)).toEqual(['fontSize'])
  expect(state).toStrictEqual(original)
})

test('offline agent cannot force finish after placing a foreground shape over protected text', async () => {
  const state = sampleState()
  const responses = [patch(row('s8-bar', { y: 160 })), { tool: 'finish' }, { tool: 'blocked', reason: '需重新选择范围' }]
  const seen: object[] = []
  const proposal = editPage(model(async (_, observation) => {
    seen.push(observation)
    return responses.shift()
  }), request(state, [{ ...body, shapeId: 's8-bar' }]))
  await expect(proposal).rejects.toThrow('需重新选择范围')
  expect(seen[1]).toMatchObject({ canFinish: false, mustFix: [expect.stringContaining('遮挡')] })
})
