import type { Align, Box, PagePlan, Shape, Slide, SlidePhoto } from '../contracts'
import type { Palette, PaletteRole } from './palette'
import { fits } from './typography'

export function box(x: number, y: number, w: number, h: number): Box {
  return { x, y, w, h }
}

type TypeStyle = {
  min?: number
  color?: PaletteRole
  bold?: boolean
  align?: Align
  vertical?: 'top' | 'middle' | 'bottom'
  single?: boolean
}

export class Page {
  readonly id: string
  readonly warnings: string[] = []
  private readonly graphics: Shape[] = []
  private readonly copy: Shape[] = []

  constructor(readonly plan: PagePlan, private readonly colors: Palette, readonly dark: boolean, readonly number: number) {
    this.id = 's' + number
  }

  finish(): Slide {
    return { id: this.id, background: this.colors.background, shapes: [...this.graphics, ...this.copy] }
  }

  warn(message: string) {
    this.warnings.push('第 ' + this.number + ' 页：' + message)
  }

  photo(photo: SlidePhoto, area: Box) {
    this.graphics.push({
      id: this.id + '-photo', name: '配图', kind: 'readonly', ...area, editable: ['x', 'y', 'w', 'h', 'rotation'],
      reason: '', previewKind: 'generated-photo', previewDataUrl: photo.dataUrl,
    })
  }

  graphic(id: string, name: string, area: Box, paletteRole: PaletteRole, kind: 'rect' | 'ellipse' = 'rect') {
    this.graphics.push({
      id: this.id + '-' + id, name, kind, ...area, paletteRole, fill: this.colors[paletteRole],
      editable: ['fill', 'x', 'y', 'w', 'h', 'rotation'],
    })
  }

  text(id: string, name: string, text: string, area: Box, size: number, style: TypeStyle = {}) {
    const { min = 16, color = 'ink', bold = false, align = 'left', vertical = 'middle' } = style
    while (size > min && !fits(text, area.w, area.h, size, style.single)) size--
    if (!fits(text, area.w, area.h, size, style.single)) {
      this.warn(name + '可能换行或超出文本框，已保留原文，请检查排版。')
    }
    this.copy.push({
      id: this.id + '-' + id, name, kind: 'text', ...area,
      editable: ['text', 'fontSize', 'color', 'bold', 'align', 'x', 'y', 'w', 'h', 'rotation'],
      paragraphs: text.split('\n').map(line => ({ runs: [{ text: line }] })),
      paletteRole: color, font: { fontFamily: 'Microsoft YaHei', fontSize: size, color: this.colors[color], bold },
      padding: [0, 0, 0, 0], align, vertical,
    })
  }

  title(area: Box, size: number, style: TypeStyle = {}) {
    this.text('title', '标题', this.plan.title, area, size, { bold: true, min: 24, ...style })
  }

  subtitle(area: Box, style: TypeStyle = {}) {
    if (this.plan.subtitle !== undefined) {
      this.text('subtitle', '副标题', this.plan.subtitle, area, 23, { color: 'body', ...style })
    }
  }

  item(index: number, field: 'label' | 'detail' | 'value', area: Box, size: number, style: TypeStyle) {
    const content = this.plan.items[index][field]
    if (content === undefined) return
    const name = '第 ' + (index + 1) + ' 项' + { label: '标签', detail: '说明', value: '数值' }[field]
    this.text('i' + (index + 1) + '-' + field, name, content, area, size, {
      bold: field !== 'detail', color: field === 'detail' ? 'body' : 'ink', ...style,
    })
  }
}
