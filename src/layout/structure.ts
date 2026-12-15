import type { Box } from '../contracts'
import { box, type Page } from './page'
import { fits } from './typography'

// Two independent native-shape motifs, repeated at a smaller scale on the closing page.
function motif(page: Page, x: number, y: number, size: number) {
  const c = page.colors
  const tile = (id: string, dx: number, dy: number, w: number, h: number, fill: string, round = false) =>
    page.graphic(id, '主题图形', box(x + dx * size, y + dy * size, w * size, h * size), fill,
      round ? 'ellipse' : 'rect')

  if (page.dark) {
    // Offset rings share a focal point to the right of centre.
    const colors = [c.pale, c.mid, c.accent, c.background, c.accent]
    const diameters = [1, 0.79, 0.56, 0.39, 0.1]
    diameters.forEach((d, i) => {
      tile('orbit' + i, (1 - d) * 0.67, (1 - d) * 0.5, d, d, colors[i], true)
    })
    return
  }
  tile('square', 0, 0, 0.5, 0.5, c.accent)
  tile('hole', 0.125, 0.125, 0.25, 0.25, c.background, true)
  tile('disc', 0.5, 0, 0.5, 0.5, c.mid, true)
  for (let i = 0; i < 4; i++) tile('stripe' + i, i / 8, 0.5, 0.0625, 0.5, c.mid)
  tile('base', 0.5, 0.5, 0.5, 0.5, c.pale)
  tile('seal', 0.5, 0.5, 0.5, 0.5, c.accent, true)
}

export function cover(p: Page) {
  const { title, subtitle } = p.plan
  const art = fits(title, 470, 210, 44) ? 344 : 236
  const w = 848 - art - 36
  const hasSub = subtitle !== undefined
  const tall = !fits(title, w, 100, 54)
  const h = tall ? 228 : 106
  const y = 270 - h / 2 - (hasSub ? 34 : 0)
  motif(p, 904 - art, 270 - art / 2, art)
  p.graphic('accent', '标题标记', box(56, y - 26, 68, 7), p.colors.accent)
  p.title(box(56, y, w, h), p.dark ? 72 : 66)
  p.subtitle(box(56, y + h + 10, w, 86), {
    vertical: 'top', color: p.dark ? p.colors.accent : p.colors.body,
  })
}

export function heading(p: Page): Box {
  const centered = p.dark && p.plan.kind === 'metrics' && p.plan.items.length === 1
  const indent = p.dark && !centered ? 40 : 0
  const w = 848 - indent
  const align = centered ? 'center' : 'left'
  const { title, subtitle } = p.plan
  const h = fits(title, w, 64, 27) ? 64 : 106
  if (indent) {
    p.graphic('mark1', '标题标记', box(56, 36 + h / 2, 12, 12), p.colors.mid)
    p.graphic('mark2', '标题标记', box(68, 24 + h / 2, 12, 12), p.colors.accent)
  }
  p.title(box(56 + indent, 36, w, h), 40, { align })
  let y = 36 + h
  if (subtitle !== undefined) {
    const subH = fits(subtitle, w, 36, 18) ? 36 : 60
    p.subtitle(box(56 + indent, y, w, subH), { align })
    y += subH
  }
  if (!p.dark) {
    p.graphic('rule', '标题分隔线', box(56, y + 14, 848, 1.5), p.colors.rule)
    p.graphic('accent', '标题标记', box(56, y + 12, 72, 5), p.colors.accent)
  }
  y += p.dark ? 22 : 38
  return box(56, y, 848, 492 - y)
}

export function closing(p: Page) {
  const c = p.colors
  const n = p.plan.items.length
  if (p.dark) {
    // The conclusion fills the stage, with the next actions aligned beneath it.
    motif(p, 748, 52, 156)
    const hasSubtitle = p.plan.subtitle !== undefined
    p.title(box(56, 42, 654, hasSubtitle ? 140 : 192), 56)
    p.subtitle(box(56, 184, 654, 64), { vertical: 'top' })
    const width = 884 / Math.max(n, 1) - 36
    for (let i = 0; i < n; i++) {
      const x = 56 + (width + 36) * i
      p.graphic('line' + i, '行动分隔线', box(x, 264, width, 2), c.rule)
      itemHeading(p, i, box(x, 274, width, 82), n === 3 ? 28 : 34, c.accent)
      p.item(i, 'detail', box(x, 360, width, 132), n === 3 ? 21 : 25, { vertical: 'top' })
    }
    return
  }

  const left = 346
  const short = fits(p.plan.title, left, 100, 32, true)
  const titleH = short ? 90 : fits(p.plan.title, left, 124, 38) ? 124 : 212
  p.title(box(56, 52, left, titleH), 50, { vertical: 'top', single: short })
  p.subtitle(box(56, 62 + titleH, left, 296 - titleH), { vertical: 'top' })
  motif(p, 56, 376, 108)
  p.graphic('rule', '总结分隔线', box(428, 56, 2, 428), c.rule)
  const h = Math.min(452 / Math.max(n, 1), 220)
  const start = 270 - n * h / 2
  for (let i = 0; i < n; i++) {
    const y = start + h * i
    const labelH = n === 3 ? 48 : 78
    if (i > 0) p.graphic('line' + i, '行动分隔线', box(470, y - 2, 434, 1), c.rule)
    itemHeading(p, i, box(470, y + 4, 434, labelH), n === 3 ? 28 : 34, c.accent)
    p.item(i, 'detail', box(470, y + 12 + labelH, 434, h - labelH - 20), n === 3 ? 21 : 25,
      { vertical: 'top', color: c.ink })
  }
}

// A Plan can also carry an explicit value (e.g. a date) outside a metrics page.
export function itemHeading(p: Page, i: number, area: Box, size: number, color: string) {
  const { value } = p.plan.items[i]
  if (value === undefined) {
    p.item(i, 'label', area, size, { color })
    return
  }
  const oneLine = fits(value, area.w, 30, 16, true)
  const valueH = oneLine ? Math.min(30, area.h / 2) : area.h / 2
  const labelH = area.h - valueH
  p.item(i, 'label', { ...area, h: labelH }, size, { color })
  p.item(i, 'value', { ...area, y: area.y + labelH, h: valueH }, 21, { color })
}
