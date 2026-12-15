import { expect, test } from 'vitest'
import type { Slide } from '../../src/contracts'
import { apply } from '../../src/edits'
import { layout } from '../../src/layout'
import { exportPptx, openPptx } from '../../src/pptx'
import { authorize, newDraft, textOf } from '../../src/studio/review'
import { samplePlan } from '../shared/sample'

function titleOf(slide: Slide) {
  const title = slide.shapes.find(shape => shape.name === '标题')
  if (title?.kind !== 'text' || !title.editable.includes('text')) throw Error('缺少可编辑的标题')
  return title
}

test.each([1, 2, 37, 101])('%i 页排版 → 只改末页 → 草稿克隆 → 导出读回，页数与顺序不变', async count => {
  const { title, pages } = samplePlan()
  const body = pages.slice(1, -1)
  const plan = Array.from({ length: count }, (_, i) => {
    const item = count > 1 && i === 0 ? pages[0]
      : count > 1 && i === count - 1 ? pages[pages.length - 1] : body[i % body.length]
    return { ...item, title: '试点进展 ' + (i + 1) }
  })
  const draft = newDraft({ deck: layout({ title, pages: plan }, 'light') })
  const { slides } = draft.state.deck
  expect(new Set(slides.map(s => s.id)).size).toBe(count)
  const last = slides[count - 1]
  const target = { slideId: last.id, shapeId: titleOf(last).id }
  const scope = authorize(draft.state, [target], 'text')
  const changes = [{ grantId: scope.grants[0].id, value: '末页已核对' }]
  const result = apply(draft.state, { scope, changes }, '更新末页')
  if (!result.ok) throw Error(result.reason)

  const restored = structuredClone({ ...draft, slideId: last.id, state: result.state })
  expect(restored.state.deck.slides[count - 1].id).toBe(restored.slideId)
  const { deck } = await openPptx(await exportPptx({ deck: restored.state.deck }))
  expect(deck.slides).toHaveLength(count)
  expect(deck.slides.map(slide => textOf(titleOf(slide)))).toEqual([
    ...plan.slice(0, -1).map(page => page.title), '末页已核对',
  ])
}, 15000)
