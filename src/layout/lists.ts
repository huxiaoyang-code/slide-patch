import type { Box } from '../contracts'
import { box, type Page } from './page'
import { itemHeading } from './structure'

// Reading down the page: a ruled list, a pair of contrasting bands, or a vertical timeline.
function rows(p: Page, { x, y, w, h }: Box) {
  const c = p.colors
  const n = p.plan.items.length
  const timeline = p.plan.kind === 'timeline'
  const compare = p.plan.kind === 'comparison'
  const step = Math.min(h / n, n === 1 ? 210 : 158)
  const top = y + (h - step * n) / 2
  const inset = timeline ? 52 : 30
  if (timeline) {
    p.graphic('spine', '阶段连线', box(x + 10, top + step / 2, 3, step * (n - 1)), c.mid)
  }
  for (let i = 0; i < n; i++) {
    const row = top + step * i
    const center = row + step / 2
    const inverse = compare && i === 1
    if (compare) {
      p.graphic('band' + i, '对比底色', box(x, row + 4, w, step - 8), inverse ? c.accent : c.pale)
    } else if (timeline) {
      p.graphic('dot' + i, '阶段节点', box(x + 2, center - 9.5, 19, 19), c.accent, 'ellipse')
    } else {
      p.graphic('bullet' + i, '要点标记', box(x, center - 6, 12, 12), c.accent)
      if (i) p.graphic('line' + i, '要点分隔线', box(x, row, w, 1), c.rule)
    }
    const pad = compare ? 12 : 4
    const label = box(x + inset, row + pad, 240, step - pad * 2)
    const detail = box(label.x + 264, label.y, w - inset - 264 - (compare ? 24 : 0), label.h)
    itemHeading(p, i, label, n <= 2 ? 33 : 26, inverse ? c.background : c.accent)
    p.item(i, 'detail', detail, n <= 2 ? 25 : 22, { color: inverse ? c.background : c.ink })
  }
}

// Reading across: connected milestones, a split comparison or open columns of key points.
function columns(p: Page, { x, y, w, h }: Box) {
  const c = p.colors
  const n = p.plan.items.length
  const timeline = p.plan.kind === 'timeline'
  const compare = p.plan.kind === 'comparison'
  const cols = !timeline && n === 4 ? 2 : n
  const step = h / Math.ceil(n / cols)
  const gap = cols > 2 ? 24 : 56
  const width = (w - gap * (cols - 1)) / cols
  const compact = step < 200
  const top = compact ? 8 : Math.min(62, step * 0.15)
  const labelH = compact ? 48 : cols > 2 ? 78 : 90
  const bodyY = top + (compact ? 10 : 20) + labelH

  if (timeline) {
    p.graphic('spine', '阶段连线', box(x + 10, y + top, w - width, 3), c.mid)
  } else if (compare) {
    p.graphic('divider', '对比分隔线', box(x + w / 2 - 1, y + 30, 2, h - 60), c.rule)
  }
  for (let i = 0; i < n; i++) {
    const left = x + (width + gap) * (i % cols)
    const row = y + step * Math.floor(i / cols)
    if (timeline) {
      p.graphic('dot' + i, '阶段节点', box(left, row + top - 9, 21, 21), c.accent, 'ellipse')
    } else if (!compare) {
      p.graphic('line' + i, '要点分隔线', box(left, row + top, width, 2), c.rule)
      p.graphic('start' + i, '要点标记', box(left, row + top - 2, 38, 6), c.accent)
    }
    const label = box(left, row + bodyY - labelH, width, labelH)
    itemHeading(p, i, label, compact || cols > 2 ? 28 : 38, compare && i === 0 ? c.body : c.accent)
    p.item(i, 'detail', box(left, row + bodyY, width, step - bodyY - 6), cols > 2 ? 21 : 25,
      { vertical: 'top', color: c.ink })
  }
}

export function list(p: Page, area: Box) {
  const { kind, items } = p.plan
  if (items.length === 0) return
  const across = kind === 'points' ? p.dark : !p.dark
  if (across && items.length > 1) columns(p, area)
  else rows(p, area)
}
