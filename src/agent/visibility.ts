import type { Shape, Slide } from '../contracts'
import { contrast } from '../layout/palette'

// Only infer a background when it covers the complete text box. An image,
// gradient-like overlay or irregular edge needs the model's visual judgement.
function covers(base: Shape, box: Shape) {
  if (base.rotation || box.rotation || base.kind === 'readonly' || !base.w || !base.h) return false
  const dx = Math.max(Math.abs(box.x - base.x - base.w / 2), Math.abs(box.x + box.w - base.x - base.w / 2))
  const dy = Math.max(Math.abs(box.y - base.y - base.h / 2), Math.abs(box.y + box.h - base.y - base.h / 2))
  if (base.kind === 'ellipse') return (2 * dx / base.w) ** 2 + (2 * dy / base.h) ** 2 <= 1
  if (base.kind === 'rect' && base.geometry) return false
  return 2 * dx <= base.w && 2 * dy <= base.h
}

function surface(slide: Slide, index: number) {
  const text = slide.shapes[index]
  if (text.fill || text.rotation) return text.fill
  for (let i = index - 1; i >= 0; i--) {
    const b = slide.shapes[i]
    if (b.kind === 'text' && !b.fill) continue
    if (b.x + b.w <= text.x || b.x >= text.x + text.w || b.y + b.h <= text.y || b.y >= text.y + text.h) continue
    if (!b.fill || !covers(b, text) || ((b.kind === 'rect' || b.kind === 'ellipse') && (b.opacity ?? 1) < 1))
      return undefined
    return b.fill
  }
  return slide.background
}

// Apply a contrast floor only to new text generated from a blank page.
// Existing slides are checked without changing any pixels or grants.
export function visibility(slide: Slide, initialDesign = false) {
  const issues: string[] = []
  const adjustments: string[] = []
  const colors = initialDesign ? slide.shapes.flatMap(s => s.fill ? [s.fill] : s.kind === 'text' ? [s.font.color] : []) : []
  for (const [i, shape] of slide.shapes.entries()) {
    if (shape.kind !== 'text') continue
    const bg = surface(slide, i)
    if (bg && initialDesign && contrast(shape.font.color, bg) < 3) {
      const best = colors.filter(color => contrast(color, bg) >= 4.5)
      const candidates = best.length ? best : ['#FFFFFF', '#101010']
      const color = candidates.reduce((a, b) => contrast(a, bg) >= contrast(b, bg) ? a : b)
      adjustments.push(shape.id + ' 字色与底色过近，已改为 ' + color)
      shape.font = { ...shape.font, color }
      delete shape.paletteRole
    }
    if (bg && shape.paragraphs.some(p => p.runs.some(r => r.text.trim() &&
      contrast(r.style?.color ?? shape.font.color, bg) < 1.6))) {
      issues.push(shape.id + ' 字色与背景过近，请增大对比度')
    }
    if (!initialDesign) continue
    for (let j = i + 1; j < slide.shapes.length; j++) {
      const front = slide.shapes[j]
      if ((front.kind === 'rect' || front.kind === 'ellipse') && (front.opacity ?? 1) > .9 && covers(front, shape)) {
        issues.push(front.id + ' 遮挡文字 ' + shape.id + '，请把图形移至文字下方')
        break
      }
    }
  }
  return { issues, adjustments }
}
