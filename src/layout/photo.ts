import type { Box, PagePlan, SlidePhoto } from '../contracts'
import { box, type Page } from './page'
import { compactSize, fits, textHeight } from './typography'

const frame = box(48, 40, 864, 460)

// Both the canvas and PowerPoint use this exact image rectangle. Leave any
// spare space outside it so neither renderer has to crop or stretch the bitmap.
function contain(photo: SlidePhoto, area: Box) {
  const scale = Math.min(area.w / photo.width, area.h / photo.height)
  const w = photo.width * scale
  const h = photo.height * scale
  return box(area.x + (area.w - w) / 2, area.y + (area.h - h) / 2, w, h)
}

function cover(p: Page, photo: SlidePhoto) {
  const { title, subtitle } = p.plan
  const short = fits(title, 304, 136, 48)
  const width = Math.min(short ? 496 : 448, Math.max(308, 440 * photo.width / photo.height))
  const art = contain(photo, box(904 - width, 50, width, 440))
  const corner = Math.min(116, art.w / 3, art.h / 3)
  const right = art.x + art.w
  const bottom = art.y + art.h
  p.graphic('edge', '照片边饰', box(right, bottom - corner, 12, corner), 'accent')
  p.graphic('base', '照片边饰', box(right - corner, bottom, corner + 12, 12), 'accent')
  p.photo(photo, art)

  const w = 904 - width - 56 - 48
  // Keep a short headline together; allow longer ones to wrap at display size.
  let size = compactSize(title, w, 64, short ? 43 : 37)
  while (size > 24 && !fits(title, w, 232, size)) size--
  const h = Math.min(232, textHeight(title, w, size))
  const subH = subtitle === undefined ? 0 : Math.min(148, textHeight(subtitle, w, 23))
  const y = 270 - (h + subH) / 2 + (subH ? 0 : 10)
  p.graphic('accent', '标题标记', box(56, y - 28, 68, 7), 'marker')
  p.title(box(56, y, w, h), size)
  p.subtitle(box(56, y + h + 16, w, subH))
}

// Measure before placing anything. Long copy gets a wider column, shorter
// gaps and finally smaller type. Only the chosen layout produces warnings.
function measure(plan: PagePlan, ratio: number, size: number, limit = frame.h) {
  const heightOf = (text: string, width: number, pt: number) => Math.min(limit, textHeight(text, width, pt))
  const { kind, title, subtitle, items } = plan
  const n = items.length
  const sideTitle = ratio < 1.16 && size >= 18
  const gap = size * 2
  const artW = Math.min(448 - (22 - size) * 28, Math.max(280, frame.h * ratio))
  const column = frame.w - gap - artW
  const indent = kind === 'timeline' ? 28 : 0
  const w = column - indent
  const headingW = sideTitle ? column : frame.w
  const titleSize = compactSize(title, headingW, size * 2 - 2, Math.max(24, size * 2 - 8))
  const titleH = heightOf(title, headingW, titleSize)
  const subH = subtitle === undefined ? 0 : heightOf(subtitle, headingW, size)
  const headingH = titleH + subH + size * 1.5
  const preferred = size + (n <= 2 ? 8 : 5)
  const labelSize = Math.min(...items.map(i => compactSize(i.label, w, preferred, preferred - 3)))
  const detailSize = Math.min(...items.map(i => compactSize(i.detail, w, size, Math.max(16, size - 3))))
  const metric = kind === 'metrics'
  const rows = items.map(({ label, detail, value }) => {
    // Short dates and figures can share the heading with their label.
    const valueW = Math.floor(w * 0.4)
    const inline = n > 1 && value !== undefined && fits(label, w - valueW - 16, 48, labelSize, true)
      && fits(value, valueW, 48, 16, true)
    const labelH = heightOf(label, w, labelSize)
    const detailH = heightOf(detail, w, detailSize)
    let valueSize = metric ? size * (n === 1 ? 4 : 2) : size
    const width = inline ? valueW : w
    while (value && valueSize > 16 && !fits(value, width, 130, valueSize, true)) valueSize--
    const valueH = value === undefined ? 0 : heightOf(value, width, valueSize)
    const headH = inline ? Math.max(labelH, valueH) : labelH + valueH
    return { inline, valueW: width, labelH, detailH, valueH, valueSize, headH, h: headH + detailH + 3 }
  })
  const rowH = rows.reduce((h, row) => h + row.h, 0)
  const minGap = size - 6
  const height = headingH + rowH + (n - 1) * minGap
  return { size, sideTitle, gap, artW, column, indent, w, headingW, titleSize, titleH, subH,
    headingH, labelSize, detailSize, rows, rowH, height }
}

function fitColumn(plan: PagePlan, ratio: number) {
  for (let size = 22; size >= 16; size--) {
    const layout = measure(plan, ratio, size)
    if (layout.height <= frame.h) return layout
  }
  // If a field is exceptionally long, limit just the tallest boxes. Short
  // fields keep their natural height. Page warns and retains all source text.
  let low = 1
  let high = frame.h
  while (low < high) {
    const limit = Math.ceil((low + high) / 2)
    if (measure(plan, ratio, 16, limit).height > frame.h) high = limit - 1
    else low = limit
  }
  return measure(plan, ratio, 16, low)
}

export function illustrated(p: Page, photo: SlidePhoto) {
  if (![photo.width, photo.height].every(n => Number.isFinite(n) && n > 0)) {
    throw Error('第 ' + p.number + ' 页的配图尺寸无效，请重新选择图片。')
  }
  const { items, kind } = p.plan
  const n = items.length
  if (!n) return cover(p, photo)
  const { size, sideTitle, gap, artW, column, indent, w, headingW, titleSize,
    titleH, subH, headingH, labelSize, detailSize, rows, rowH } = fitColumn(p.plan, photo.width / photo.height)

  const rowGap = n === 1 ? 0 : Math.min(48, (frame.h - headingH - rowH) / (n - 1))
  const spare = Math.max(0, frame.h - headingH - rowH - rowGap * (n - 1))
  const photoLeft = kind === 'summary' || p.number % 2 === 0
  const left = frame.x + (photoLeft ? artW + gap : 0)
  const x = sideTitle ? left : frame.x
  const y = frame.y + (sideTitle ? spare / 2 : 0)
  const inset = sideTitle ? 0 : headingH
  const slot = box(photoLeft ? frame.x : left + column + gap, frame.y + inset, artW, frame.h - inset)
  p.photo(photo, contain(photo, slot))
  p.title(box(x, y, headingW, titleH), titleSize)
  p.subtitle(box(x, y + titleH, headingW, subH))
  const divider = y + titleH + subH + size * 0.65
  p.graphic('rule', '标题分隔线', box(x, divider, headingW, 1), 'rule')
  p.graphic('accent', '标题标记', box(x, divider - 2, 68, 5), 'accent')

  const metric = kind === 'metrics'
  let top = frame.y + headingH + spare / 2
  for (const [i, row] of rows.entries()) {
    if (kind === 'timeline') {
      const center = top + row.labelH / 2
      if (i + 1 < n) {
        const length = row.h + rowGap + (rows[i + 1].labelH - row.labelH) / 2
        p.graphic('spine' + i, '阶段连线', box(left + 6, center, 2, length), 'mid')
      }
      p.graphic('dot' + i, '阶段节点', box(left, center - 7, 14, 14), 'marker', 'ellipse')
    } else if (i) {
      p.graphic('line' + i, '要点分隔线', box(left, top - rowGap / 2, column, 1), 'rule')
    }
    const start = left + indent
    const labelArea = row.inline
      ? box(start, top, w - row.valueW - 16, row.headH)
      : box(start, top + (metric ? row.valueH : 0), w, row.labelH)
    const valueArea = row.inline
      ? box(start + w - row.valueW, top, row.valueW, row.headH)
      : box(start, top + (metric ? 0 : row.labelH), w, row.valueH)
    const value = () => p.item(i, 'value', valueArea, row.valueSize, {
      color: 'accentText', align: row.inline ? 'right' : 'left',
    })
    if (metric) {
      if (!items[i].value?.trim()) p.warn('第 ' + (i + 1) + ' 项缺少数值，已保留定性说明。')
      value()
    }
    const neutral = metric || (kind === 'comparison' && i === 0)
    p.item(i, 'label', labelArea, labelSize, { color: neutral ? 'ink' : 'accentText' })
    if (!metric) value()
    p.item(i, 'detail', box(start, top + row.headH + 3, w, row.detailH), detailSize, {})
    top += row.h + rowGap
  }
}
