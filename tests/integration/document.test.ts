import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import JSZip from 'jszip'
import { createAI } from '../../src/ai'
import type { EditResult, EditState, Field, Selection, Slide } from '../../src/contracts'
import { apply, preview, redo, undo } from '../../src/edits'
import { layout } from '../../src/layout'
import { exportPptx, openPptx } from '../../src/pptx'
import {
  authorize, checkedProposal, newDraft, prepareRewrite, startReview, toggleLock,
} from '../../src/studio/review'
import { reply, request } from '../ai/mock'
import { phrase, prefix, samplePlan, sampleState, shorter } from '../shared/sample'

function ok(result: EditResult) {
  if (!result.ok) throw Error(result.reason)
  return result.state
}

function edit(state: EditState, target: Selection, field: Field, value: string) {
  const scope = authorize(state, [target], field)
  return { scope, changes: [{ grantId: scope.grants[0].id, value }] }
}

function target(slide: Slide, name: string) {
  const shape = slide.shapes.find(s => s.name === name)
  if (!shape) throw Error('Missing shape: ' + name)
  return { slideId: slide.id, shapeId: shape.id }
}

test.each(['light', 'dark'] as const)('Anna plan → %s layout → native PPTX → edit and reopen', async theme => {
  // Only the model transport is replaced. Use the production parser, layout, editor and OOXML.
  const ai = createAI(async () => reply(samplePlan()))
  const plan = await ai.generate(request)
  const deck = layout(plan, theme)
  const bytes = await exportPptx({ deck })
  const imported = await openPptx(bytes)
  expect(imported.deck).toMatchObject({ title: plan.title, width: deck.width, height: deck.height })
  expect(imported.deck.slides).toHaveLength(plan.pages.length)
  for (const [i, slide] of imported.deck.slides.entries()) {
    const source = deck.slides[i]
    expect(slide.background).toBe(source.background)
    expect(slide.shapes).toHaveLength(source.shapes.length)
    for (const [j, shape] of slide.shapes.entries()) {
      const wanted = source.shapes[j]
      expect(shape).toMatchObject({ kind: wanted.kind, name: wanted.name })
      for (const key of ['x', 'y', 'w', 'h'] as const) expect(shape[key]).toBeCloseTo(wanted[key], 4)
      if (wanted.kind === 'text') {
        expect(shape).toMatchObject({
          editable: expect.arrayContaining(['text', 'bold', 'fontSize', 'color']),
          paragraphs: wanted.paragraphs, font: wanted.font, align: wanted.align,
          vertical: wanted.vertical, padding: wanted.padding,
        })
      } else {
        expect(shape.editable).toContain('fill')
        expect(shape.fill).toBe(wanted.fill)
      }
    }
  }

  const { state } = newDraft(imported)
  const title = target(state.deck.slides[0], '标题')
  const update = edit(state, title, 'text', '本周进度 & 后续计划')
  const edited = ok(apply(state, update, '改标题'))
  const output = await exportPptx({ original: imported.original, deck: edited.deck })
  expect((await openPptx(output)).deck).toEqual(edited.deck)
  const restored = ok(undo(edited, edited.history[0].id))
  expect(Buffer.from(await exportPptx({ original: imported.original, deck: restored.deck })).equals(bytes)).toBe(true)
}, 15000)

const fixture = process.env.SLIDEPATCH_FIXTURE || 'fixtures/external-20.pptx'
test('20-slide import → lock → AI review → save, independent undo and PPTX export', async () => {
  const bytes = await readFile(fixture)
  const { state, original } = newDraft(await openPptx(bytes))
  const slide = state.deck.slides[7]
  const body = target(slide, 'SP_CASE_08_EDIT')
  const bar = target(slide, 'SP_CASE_08_BAR_01')
  const start = prefix.length
  const end = start + phrase.length
  const locked = toggleLock(state, { ...body, kind: 'literal', value: '80%' })
  // The prefix and the selected sentence use different colors in this file.
  // Confirm just those runs, leaving the separately styled, locked value intact.
  const multi = edit(locked, { ...body, range: { start: 0, end } }, 'text', shorter)
  expect(preview(locked, multi).ok).toBe(false)
  multi.scope.grants[0].formatPolicy = 'useFirstRun'
  const united = ok(apply(locked, multi, '仅统一前两段'))
  const alternative = await openPptx(await exportPptx({ original, deck: united.deck }))
  const afterUnify = alternative.deck.slides[7].shapes.find(s => s.id === body.shapeId)
  if (afterUnify?.kind !== 'text') throw Error('Missing imported body')
  expect(afterUnify.paragraphs[0].runs.map(r => r.text)).toEqual([shorter, '', '80%', '。'])
  expect(afterUnify.paragraphs[0].runs[2].style).toMatchObject({ color: '#08795D', bold: true })

  const lockedNumber = { ...body, range: { start: end, end: end + 3 } }
  expect(() => prepareRewrite(locked, [lockedNumber], '改成90%')).toThrow('受保护')
  // Even if a caller bypasses the UI preflight and submits this grant, the engine must reject it.
  const bad = edit({ ...locked, locks: [] }, lockedNumber, 'text', '90%')
  expect(apply(locked, bad, '误改数字')).toMatchObject({ ok: false, reason: expect.stringContaining('锁定') })

  const prepared = prepareRewrite(locked, [{ ...body, range: { start, end } }], '精简表述')
  const grantId = prepared.scope.grants[0].id
  const ai = createAI(async () => reply([{ grantId, value: shorter }]))
  const review = startReview(prepared, await ai.rewrite(prepared.request))
  expect(review.rows).toEqual([{ grantId, before: phrase, value: shorter, checked: true }])
  const proposal = checkedProposal(review)
  const proposed = ok(preview(locked, proposal))
  expect(Buffer.from(await exportPptx({ original, deck: locked.deck })).equals(bytes)).toBe(true)
  const a = ok(apply(locked, proposal, 'A'))
  expect(a.deck).toEqual(proposed.deck)
  expect(apply(a, proposal, '陈旧建议')).toMatchObject({ ok: false })
  const b = ok(apply(a, edit(a, bar, 'fill', '#3477BC'), 'B'))
  const reopened: EditState = JSON.parse(JSON.stringify(ok(undo(b, a.history[0].id))))
  expect(reopened.locks).toEqual(locked.locks)
  const onlyB = await openPptx(await exportPptx({ original, deck: reopened.deck }))
  const expected = structuredClone(state.deck)
  expected.slides[7].shapes.find(s => s.id === bar.shapeId)!.fill = '#3477BC'
  expect(onlyB.deck).toEqual(expected)
  const both = ok(redo(reopened, a.history[0].id))
  const onlyA = ok(undo(both, b.history[1].id))
  expect(onlyA.deck).toEqual(a.deck)

  const output = await exportPptx({ original, deck: onlyA.deck })
  expect((await openPptx(output)).deck).toEqual(a.deck)
  expect(bytes.equals(original!)).toBe(true)
  const before = await JSZip.loadAsync(bytes)
  const after = await JSZip.loadAsync(output, { checkCRC32: true })
  expect(Object.keys(after.files).sort()).toEqual(Object.keys(before.files).sort())
  for (const [name, part] of Object.entries(before.files)) {
    const old = await part.async('nodebuffer')
    const expectedBytes = name === 'ppt/slides/slide8.xml'
      ? Buffer.from(old.toString().replace(phrase, shorter)) : old
    expect((await after.file(name)!.async('nodebuffer')).equals(expectedBytes), name).toBe(true)
  }
  await mkdir('tmp', { recursive: true })
  await writeFile('tmp/integration-document.pptx', output)
}, 30000)

test('unifying multiple runs requires explicit consent and round-trips through draft, undo and redo', async () => {
  const bytes = await exportPptx({ deck: sampleState().deck })
  const { state, original } = newDraft(await openPptx(bytes))
  const body = target(state.deck.slides[0], '正文')
  const start = prefix.length
  const range = { start, end: start + phrase.length + 3 }
  const proposal = edit(state, { ...body, range }, 'text', shorter + '80%')
  expect(preview(state, proposal)).toMatchObject({ ok: false, reason: expect.stringContaining('格式') })

  const approved = structuredClone(proposal)
  approved.scope.grants[0].formatPolicy = 'useFirstRun'
  const locked = toggleLock(state, { ...body, kind: 'style' })
  const blocked = structuredClone(approved)
  blocked.scope.revision = locked.revision
  expect(apply(locked, blocked, '受保护')).toMatchObject({ ok: false, reason: expect.stringContaining('锁定') })

  const previewOnly = ok(preview(state, approved))
  await expect(exportPptx({ original, deck: previewOnly.deck })).rejects.toThrow('混合格式')
  const edited = ok(apply(state, approved, '已确认选区采用首段格式'))
  const saved: EditState = JSON.parse(JSON.stringify(edited))
  const result = await exportPptx({ original, deck: saved.deck })
  const read = await openPptx(result)
  const shape = read.deck.slides[0].shapes[0]
  if (shape.kind !== 'text') throw Error('Expected editable text')
  expect(shape.paragraphs[0].runs.map(r => r.text)).toEqual([prefix, shorter + '80%', '', '。'])
  expect(shape.paragraphs[0].runs[2].style).toMatchObject({ color: '#008850', bold: true })
  const xml = async (data: Uint8Array) => (await JSZip.loadAsync(data)).file('ppt/slides/slide1.xml')!.async('string')
  expect(await xml(result)).toBe((await xml(bytes)).replace('<a:t>80%</a:t>', '<a:t></a:t>').replace(phrase, shorter + '80%'))

  const unauthorized = structuredClone(edited.deck)
  unauthorized.slides[0].shapes[0].source = state.deck.slides[0].shapes[0].source
  await expect(exportPptx({ original, deck: unauthorized })).rejects.toThrow('混合格式')
  const undone = ok(undo(saved, saved.history[0].id))
  expect(undone.deck).toStrictEqual(state.deck)
  expect(Buffer.from(await exportPptx({ original, deck: undone.deck })).equals(bytes)).toBe(true)
  const again = ok(redo(undone, saved.history[0].id))
  expect(await xml(await exportPptx({ original, deck: again.deck }))).toBe(await xml(result))

  // Other run pairs and formatting absent from the shared model stay protected.
  const extra = structuredClone(saved.deck)
  const extraShape = extra.slides[0].shapes[0]
  if (extraShape.kind !== 'text') throw Error('Expected editable text')
  extraShape.paragraphs[0].runs[3].text = '未授权'
  await expect(exportPptx({ original, deck: extra })).rejects.toThrow('混合格式')
  const linked = await JSZip.loadAsync(bytes)
  const slide = 'ppt/slides/slide1.xml'
  linked.file(slide, (await xml(bytes)).replace('</a:rPr><a:t>80%', '<a:hlinkClick r:id="rId3"/></a:rPr><a:t>80%'))
  const opaque = await openPptx(await linked.generateAsync({ type: 'uint8array' }))
  const unsafe = ok(apply(newDraft(opaque).state, approved, '不可统一的链接'))
  await expect(exportPptx({ original: opaque.original, deck: unsafe.deck })).rejects.toThrow('混合格式')
})
