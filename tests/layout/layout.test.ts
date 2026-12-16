import { expect, test } from 'vitest'
import type { Box, Deck, LayoutPort, PagePlan, Shape, Slide, SlidePhoto } from '../../src/contracts'
import * as module from '../../src/layout'
import { palette, type PaletteRole } from '../../src/layout/palette'
import { samplePlan } from '../shared/sample'
import { densePlan, sparsePlan } from './plans'

const { layout }: LayoutPort = module
const themes = ['light', 'dark'] as const
const textBoxes = (slide: Slide) => slide.shapes.filter(shape => shape.kind === 'text')
const text = (s: Extract<Shape, { kind: 'text' }>) =>
  s.paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n')

function content(page: PagePlan) {
  const headings = [page.title, page.subtitle]
  const items = page.items.flatMap(({ label, detail, value }) =>
    page.kind === 'metrics' ? [value, label, detail] : [label, value, detail])
  return [...headings, ...items].filter(v => v !== undefined)
}

function intersects(a: Box, b: Box) {
  return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.001
    && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.001
}

function checkShapes(slide: Slide, photo?: SlidePhoto) {
  expect(new Set(slide.shapes.map(s => s.id)).size).toBe(slide.shapes.length)
  expect(slide.background).toMatch(/^#[\dA-F]{6}$/)
  const boxes: Box[] = []
  const pictures = slide.shapes.filter(s => s.kind === 'readonly')
  expect(pictures).toHaveLength(photo ? 1 : 0)
  for (const s of slide.shapes) {
    expect(s).not.toHaveProperty('source')
    expect(s.name).toBeTruthy()
    expect([s.x, s.y, s.w, s.h].every(Number.isFinite)).toBe(true)
    expect(s.w > 0 && s.h > 0).toBe(true)
    expect(s.x >= 32 && s.x + s.w <= 928 && s.y >= 32 && s.y + s.h <= 508, s.id).toBe(true)
    if (s.kind === 'text') {
      expect(s.editable).toEqual(expect.arrayContaining(['text', 'fontSize', 'color', 'bold', 'align', 'x', 'y']))
      expect(s.font.fontSize).toBeGreaterThanOrEqual(16)
      expect(s.font.color).toMatch(/^#[\dA-F]{6}$/)
      expect(boxes.some(other => intersects(s, other)), s.id).toBe(false)
      boxes.push(s)
    } else if (s.kind === 'readonly') {
      expect(s).toMatchObject({
        id: slide.id + '-photo', name: '配图', reason: '', editable: ['x', 'y', 'w', 'h', 'rotation'],
        previewKind: 'generated-photo', previewDataUrl: photo!.dataUrl,
      })
      expect(s).not.toHaveProperty('paletteRole')
      expect(s.w / s.h).toBeCloseTo(photo!.width / photo!.height, 10)
      expect(slide.shapes.some(other => other !== s && intersects(s, other)), s.id).toBe(false)
    } else {
      expect(['rect', 'ellipse']).toContain(s.kind)
      expect(s.fill).toMatch(/^#[\dA-F]{6}$/)
      expect(s.editable).toEqual(expect.arrayContaining(['fill', 'x', 'y']))
      expect(boxes, 'all fills must be behind the text').toHaveLength(0)
    }
  }
}

// Layout needs only the intrinsic dimensions and an opaque reference. Decoding
// and validating the image are handled by the photo import and export tests.
const picture = (width: number, height: number) => ({ width, height, dataUrl: 'data:image/jpeg;base64,/9j/2Q==' })

test.each([[1600, 900], [900, 1600], [1080, 1080]])(
  'illustrated slides preserve proportions, editable copy and native theme roles at %i × %i',
  (width, height) => {
    const photo = picture(width, height)
    const pages = [...samplePlan().pages, ...densePlan().pages].map(page => ({ ...page, photo }))
    const plan = { title: '图文稿', pages }
    const original = structuredClone(plan)
    for (const mode of themes) {
      const theme = { mode, accent: '#AD465E' }
      const colors = palette(theme)
      const deck = layout(plan, theme)
      expect(deck.warnings).toEqual([])
      deck.slides.forEach((slide, i) => {
        checkShapes(slide, photo)
        expect(textBoxes(slide).map(text)).toEqual(content(pages[i]))
        expect(slide.shapes.some(s => s.fill === theme.accent)).toBe(true)
        for (const s of slide.shapes) {
          if (s.kind === 'readonly') continue
          expect(s.kind === 'text' ? s.font.color : s.fill).toBe(colors[s.paletteRole as PaletteRole])
        }
      })
    }
    expect(plan).toEqual(original)
  },
)

test('a photo changes only the assigned slide, including after unsupported numbers are downgraded', () => {
  const plan = samplePlan()
  plan.pages[3].items[0].value = '待补充'
  const before = layout(plan, 'light')
  plan.pages[3].photo = picture(720, 720)
  const deck = layout(plan, 'light')
  expect(deck.warnings).toEqual(before.warnings)
  expect(deck.slides.filter((_, i) => i !== 3)).toEqual(before.slides.filter((_, i) => i !== 3))
  checkShapes(deck.slides[3], plan.pages[3].photo)
  expect(textBoxes(deck.slides[3]).map(text)).toEqual(textBoxes(before.slides[3]).map(text))
})

test('a landscape cover keeps an eleven-character title on two lines without adding breaks', () => {
  const title = '企业品牌如何打造新叙事'
  const photo = picture(1600, 900)
  const deck = layout({ title, pages: [{ kind: 'cover', title, items: [], photo }] }, 'light')
  checkShapes(deck.slides[0], photo)
  const [heading] = textBoxes(deck.slides[0])
  expect(text(heading)).toBe(title)
  expect(heading.font.fontSize).toBeGreaterThanOrEqual(44)
  expect(heading.h).toBeLessThanOrEqual(Math.ceil(heading.font.fontSize * 1.4 * 2))
  expect(deck.warnings).toEqual([])
})

test('invalid photo dimensions cannot put non-finite coordinates in a draft', () => {
  const plan = samplePlan()
  for (const width of [0, -1, NaN, Infinity]) {
    plan.pages[1].photo = picture(width, 720)
    expect(() => layout(plan, 'light')).toThrow(/第 2 页.*尺寸无效/)
  }
})

test('maximum-length Chinese copy fits beside a photo without dropping dates or figures', () => {
  const plan = densePlan()
  for (const page of plan.pages) {
    page.title = '复核'.repeat(14)
    page.subtitle = '材料'.repeat(24)
    page.photo = picture(1200, 800)
    for (const item of page.items) {
      item.label = '标签'.repeat(6)
      item.detail = '流程验收'.repeat(12)
    }
  }
  const deck = layout(plan, 'dark')
  expect(deck.warnings).toEqual([])
  deck.slides.forEach((slide, i) => {
    checkShapes(slide, plan.pages[i].photo)
    expect(textBoxes(slide).map(text)).toEqual(content(plan.pages[i]))
  })
})

test('photo layouts keep unusually long fields intact and warn at the type size floor', () => {
  const page = samplePlan().pages[1]
  page.photo = picture(1024, 768)
  page.items[0].detail = '核对'.repeat(400)
  const deck = layout({ title: page.title, pages: [page] }, 'light')
  expect(deck.warnings).toEqual([expect.stringMatching(/第 1 项说明/)])
  checkShapes(deck.slides[0], page.photo)
  expect(textBoxes(deck.slides[0]).map(text)).toEqual(content(page))
})

for (const makePlan of [samplePlan, sparsePlan, densePlan]) {
  test(makePlan.name + ' preserves content, geometry and editable objects in both themes', () => {
    const plan = makePlan()
    const original = structuredClone(plan)
    const light = layout(plan, 'light')
    const dark = layout(plan, 'dark')
    for (const deck of [light, dark]) {
      expect(deck).toMatchObject({ width: 960, height: 540, title: original.title })
      expect(deck.slides).toHaveLength(original.pages.length)
      expect(new Set(deck.slides.map(s => s.id)).size).toBe(original.pages.length)
      expect(JSON.parse(JSON.stringify(deck))).toEqual(deck)
      deck.slides.forEach((s, i) => {
        checkShapes(s)
        expect(textBoxes(s).map(text)).toEqual(content(original.pages[i]))
      })
      if (makePlan === sparsePlan) {
        expect(deck.warnings).toEqual([expect.stringMatching(/第 3 页.*第 1 项.*缺少数值/)])
      } else expect(deck.warnings).toEqual([])
    }
    const ids = (deck: Deck) => deck.slides.map(s => [s.id, ...textBoxes(s).map(t => t.id)])
    expect(ids(light)).toEqual(ids(dark))
    expect(layout(plan, 'light')).toEqual(light)
    expect(layout(plan, 'dark')).toEqual(dark)
    expect(plan).toEqual(original)
  })
}

test('the sample changes reading direction and focal position across themes', () => {
  const plan = samplePlan()
  const light = layout(plan, 'light').slides
  const dark = layout(plan, 'dark').slides
  for (const i of [1, 2, 4, 5]) {
    const geometry = (slide: Slide) => textBoxes(slide).map(s => [s.x, s.y, s.w, s.h])
    expect(geometry(light[i])).not.toEqual(geometry(dark[i]))
  }
  expect(textBoxes(light[3])[1].align).toBe('left')
  expect(textBoxes(dark[3])[1].align).toBe('center')
})

test('repeated objects, repeated pages and separate layout calls do not share mutable state', () => {
  const plan = samplePlan()
  plan.pages[1].items[1] = plan.pages[1].items[0]
  plan.pages.splice(2, 0, plan.pages[1])
  const a = layout(plan, 'light')
  const b = layout(plan, 'light')
  const boxes = textBoxes(a.slides[1])
  const before = text(boxes[1])
  boxes[1].paragraphs[0].runs[0].text = '修改'
  boxes[1].editable.length = 0
  expect(text(boxes[3])).toBe(before)
  expect(boxes[3].editable).toContain('text')
  expect(text(textBoxes(a.slides[2])[1])).toBe(before)
  expect(text(textBoxes(b.slides[1])[1])).toBe(before)
  expect(plan.pages[1].items[0].label).toBe(before)
  expect(new Set(a.slides.map(s => s.id)).size).toBe(a.slides.length)
})

test('preserves explicit whitespace, Unicode, leading zeroes and values outside metrics', () => {
  const plan = samplePlan()
  const item = { label: '第二批 📋', value: '0012', detail: 'A  B\n  C\r\n80.0%  ' }
  plan.pages[4].items[1] = item
  plan.pages[5].items.push(item)
  for (const theme of themes) {
    const deck = layout(plan, theme)
    for (const i of [4, 5]) {
      checkShapes(deck.slides[i])
      expect(textBoxes(deck.slides[i]).map(text)).toEqual(content(plan.pages[i]))
    }
  }
})

test('never shortens overlong text or silently shrinks it below the readability floor', () => {
  const plan = densePlan()
  plan.pages[1].items[0].detail = '检查'.repeat(400)
  plan.pages[3].items[2].value = '9876543210'.repeat(12)
  plan.pages[4].items[1].label = 'Unbroken'.repeat(60)
  for (const theme of themes) {
    const deck = layout(plan, theme)
    expect(deck.warnings).toEqual(expect.arrayContaining([
      expect.stringMatching(/第 2 页.*第 1 项说明/),
      expect.stringMatching(/第 4 页.*第 3 项数值/),
      expect.stringMatching(/第 5 页.*第 2 项标签/),
    ]))
    for (const i of [1, 3, 4]) {
      checkShapes(deck.slides[i])
      expect(textBoxes(deck.slides[i]).map(text)).toEqual(content(plan.pages[i]))
    }
  }
})

test.each([
  ['进度', '0%'],
  ['完成率', '80.0%'],
  ['占比', '100％'],
  ['覆盖率', '120%'],
  ['门店数量', '3.5 万家'],
  ['增长率', '80%'],
  ['覆盖率同比增长', '80%'],
  ['Share price change', '5%'],
  ['Change in coverage', '5%'],
  ['Rollout progress', '42%'],
  ['进度', '-12%'],
  ['进度', '约 60%'],
] as const)('keeps a metric editable without an independent progress bar: %s %s', (label, value) => {
  const plan = samplePlan()
  plan.pages[3].items = [{ value, label, detail: '统计口径' }]
  const slide = layout(plan, 'light').slides[3]
  checkShapes(slide)
  expect(textBoxes(slide).map(text)).toContain(value)
  const track = slide.shapes.find(s => s.id.endsWith('-track'))
  const bar = slide.shapes.find(s => s.id.endsWith('-progress'))
  expect(track).toBeUndefined()
  expect(bar).toBeUndefined()
  expect(textBoxes(slide).map(text)).toContain('统计口径')
})

test('long labels and dates coexist on every step of a four-stage timeline', () => {
  const plan = densePlan()
  plan.pages[4].items.forEach(item => {
    item.label = '终端门店收银退款复核流程'
    item.value = '2026-12-15'
  })
  for (const theme of themes) {
    const deck = layout(plan, theme)
    expect(deck.warnings).toEqual([])
    checkShapes(deck.slides[4])
    expect(textBoxes(deck.slides[4]).map(text)).toEqual(content(plan.pages[4]))
  }
})

test('supports the recommended Chinese lengths on all six page types', () => {
  const plan = densePlan()
  for (const page of plan.pages) {
    page.title = '试点门店系统升级' + '复核'.repeat(10)
    for (const item of page.items) {
      item.label = '标签'.repeat(6)
      item.detail = '流程验收'.repeat(12)
    }
  }
  for (const theme of themes) {
    const deck = layout(plan, theme)
    expect(deck.warnings).toEqual([])
    deck.slides.forEach((slide, i) => {
      checkShapes(slide)
      expect(textBoxes(slide).map(text)).toEqual(content(plan.pages[i]))
    })
  }
})
