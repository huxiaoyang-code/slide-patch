import { expect, test } from 'vitest'
import type { Shape, Slide } from '../../src/contracts'
import { layout } from '../../src/layout'
import { palette, type PaletteRole } from '../../src/layout/palette'
import { exportPptx, openPptx } from '../../src/pptx'
import { samplePlan } from '../shared/sample'
import { densePlan } from './plans'

const colorOf = (shape: Shape) => shape.kind === 'text' ? shape.font.color : shape.fill

function contrast(a: string, b: string) {
  function lightness(hex: string) {
    const rgb = parseInt(hex.slice(1), 16)
    const [r, g, b] = [16, 8, 0].map(shift => {
      const v = ((rgb >> shift) & 255) / 255
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
  }
  const ratio = lightness(a) / lightness(b)
  return Math.max(ratio, 1 / ratio)
}

test('the built-in palettes retain their original colors and distinguish equal-valued roles', () => {
  expect(palette('light')).toEqual({
    background: '#FAF9F3', ink: '#112E27', body: '#39534C', accent: '#006549',
    rule: '#B8CCC3', mid: '#5BC69D', pale: '#D7EDE2', accentText: '#006549',
    marker: '#006549', cutout: '#FAF9F3', onAccent: '#FAF9F3',
  })
  expect(palette('dark')).toEqual({
    background: '#081529', ink: '#F4FAFF', body: '#C0D3EA', accent: '#56EAF1',
    rule: '#315374', mid: '#187CAC', pale: '#113359', accentText: '#56EAF1',
    marker: '#56EAF1', cutout: '#081529', onAccent: '#081529',
  })
})

test('a malformed custom accent cannot reach a shape or the exporter', () => {
  expect(() => layout(samplePlan(), { mode: 'dark', accent: '#GG5555' })).toThrow('#RRGGBB')
})

for (const mode of ['light', 'dark'] as const) {
  test(mode + ' uses stable roles to recolor every generated shape without reflow', () => {
    const plan = densePlan()
    const deck = layout(plan, mode)
    expect(deck.theme).toBe(mode)
    for (const accent of ['#C62828', '#000000', '#FFFFFF']) {
      const theme = { mode, accent }
      const colors = palette(theme)
      const slides = structuredClone(deck.slides)
      for (const slide of slides) {
        slide.background = colors.background
        for (const shape of slide.shapes) {
          const role = shape.paletteRole as PaletteRole
          expect(colorOf(shape)).toBe(palette(mode)[role])
          if (shape.kind === 'text') shape.font.color = colors[role]
          else shape.fill = colors[role]
        }
      }
      expect(layout(plan, theme)).toEqual({ ...deck, theme, slides })
      expect(slides[0].shapes.some(shape => shape.fill === accent)).toBe(true)
    }
  })

  test(mode + ' keeps text legible on the actual page, tint and accent surfaces', () => {
    for (const accent of ['#FFFFFF', '#000000', '#FFFF00', '#00FF00', '#FF0000', '#777777', '#111216', '#FFFDF9']) {
      const colors = palette({ mode, accent })
      expect(contrast(colors.marker, colors.background)).toBeGreaterThanOrEqual(3)
      expect(contrast(colors.cutout, accent)).toBeGreaterThanOrEqual(1.5)
      for (const slide of layout(samplePlan(), { mode, accent }).slides) {
        for (const s of slide.shapes) {
          if (s.kind !== 'text') continue
          const band = slide.shapes.find(b => b.kind === 'rect' && b.x <= s.x && b.y <= s.y &&
            b.x + b.w >= s.x + s.w && b.y + b.h >= s.y + s.h)
          expect(contrast(s.font.color, band?.fill ?? slide.background), s.id).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  test(mode + ' red theme keeps native fills, text colors and backgrounds through PPTX export', async () => {
    const deck = layout(samplePlan(), { mode, accent: '#c62828' })
    expect(deck.theme).toEqual({ mode, accent: '#C62828' })
    const { deck: imported } = await openPptx(await exportPptx({ deck }))
    const colors = (slide: Slide) => [slide.background, ...slide.shapes.map(colorOf)]
    expect(imported.slides.map(colors)).toEqual(deck.slides.map(colors))
    const used = new Set(imported.slides.flatMap(colors))
    expect(used.has('#C62828')).toBe(true)
    for (const original of Object.values(palette(mode))) expect(used.has(original)).toBe(false)
  })
}
