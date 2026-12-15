import type { Box } from '../contracts'
import { box, type Page } from './page'

function progress(p: Page, value: string, area: Box) {
  const raw = value.trim()
  if (!/^\d+(?:\.\d+)?\s*[%％]$/.test(raw)) return
  const percent = Number(raw.slice(0, -1))
  const label = p.plan.items[0].label.trim()
  const share = /(?:进度|占比|完成率|覆盖率|\b(?:progress|share|completion|coverage)(?: rate)?)$/i
  const change = /同比|环比|增[长减幅]|降[低幅]|变化|变动|\b(?:change|growth|delta|increase|decrease)\b/i
  if (percent > 100 || !share.test(label) || change.test(label)) return
  const done = area.w * percent / 100
  if (done < area.w) p.graphic('track', '进度条底色', area, p.colors.pale)
  if (done > 0) p.graphic('progress', '完成比例', { ...area, w: done }, p.colors.accent)
}

function spotlight(p: Page, area: Box, value: string) {
  const { x, y, w, h } = area
  const color = p.colors.accent
  if (p.dark) {
    const valueH = Math.floor(h * 0.57)
    const labelH = Math.floor(h * 0.18)
    const align = 'center'
    p.item(0, 'value', box(x, y, w, valueH), 154, { align, color, single: true })
    p.item(0, 'label', box(x, y + valueH, w, labelH), 32, { align })
    p.item(0, 'detail', box(x, y + valueH + labelH + 4, w, h - valueH - labelH - 4), 22,
      { align, vertical: 'top' })
  } else {
    const center = y + h * 0.46
    p.item(0, 'value', box(x, y, 400, h - 38), 136, { color, single: true })
    p.item(0, 'label', box(x + 424, y, w - 424, center - y - 12), 32, { vertical: 'bottom' })
    p.item(0, 'detail', box(x + 424, center, w - 424, h - (center - y) - 32), 23, { vertical: 'top' })
    progress(p, value, box(x, y + h - 16, w, 10))
  }
}

export function metrics(p: Page, { x, y, w, h }: Box) {
  const n = p.plan.items.length
  const value = p.plan.items[0]?.value
  if (n === 1 && value?.trim()) return spotlight(p, box(x, y, w, h), value)
  const gap = 36
  const width = (w - gap * (n - 1)) / n
  const valueH = Math.floor(h * 0.36)
  const labelH = Math.floor(h * 0.22)
  p.plan.items.forEach((item, i) => {
    const left = x + i * (width + gap)
    const hasValue = Boolean(item.value?.trim())
    if (!hasValue) p.warn('第 ' + (i + 1) + ' 项缺少数值，已保留定性说明。')
    if (i) p.graphic('divider' + i, '指标分隔线', box(left - gap / 2, y + 24, 1, h - 48), p.colors.rule)
    const align = p.dark ? 'center' : 'left'
    const labelTop = item.value === undefined ? y : y + valueH
    p.item(i, 'value', box(left, y, width, valueH), n === 3 ? 68 : 86,
      { color: p.colors.accent, align, single: true })
    p.item(i, 'label', box(left, labelTop, width, valueH + labelH + y - labelTop), hasValue ? 28 : 34,
      { align, color: hasValue ? p.colors.ink : p.colors.accent })
    p.item(i, 'detail', box(left, y + valueH + labelH, width, h - valueH - labelH), 21,
      { align, vertical: 'top' })
  })
}
