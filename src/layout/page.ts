import type { Align, Box, PagePlan, Shape, Slide, ThemeId } from '../contracts'
import { fits } from './typography'

const palettes = {
  light: {
    background: '#FAF9F3', ink: '#112E27', body: '#39534C', accent: '#006549',
    rule: '#B8CCC3', mid: '#5BC69D', pale: '#D7EDE2',
  },
  dark: {
    background: '#081529', ink: '#F4FAFF', body: '#C0D3EA', accent: '#56EAF1',
    rule: '#315374', mid: '#187CAC', pale: '#113359',
  },
}

export function box(x: number, y: number, w: number, h: number): Box {
  return { x, y, w, h }
}

type TypeStyle = {
  min?: number
  color?: string
  bold?: boolean
  align?: Align
  vertical?: 'top' | 'middle' | 'bottom'
  single?: boolean
}

export class Page {
  readonly id: string
  readonly colors: typeof palettes.light
  readonly dark: boolean
  readonly warnings: string[] = []
  private readonly graphics: Shape[] = []
  private readonly copy: Shape[] = []

  constructor(readonly plan: PagePlan, theme: ThemeId, readonly number: number) {
    this.id = 's' + number
    this.colors = palettes[theme]
    this.dark = theme === 'dark'
  }

  finish(): Slide {
    return { id: this.id, background: this.colors.background, shapes: [...this.graphics, ...this.copy] }
  }

  warn(message: string) {
    this.warnings.push('第 ' + this.number + ' 页：' + message)
  }

  graphic(id: string, name: string, area: Box, fill: string, kind: 'rect' | 'ellipse' = 'rect') {
    this.graphics.push({
      id: this.id + '-' + id, name, kind, ...area, fill, editable: ['fill', 'x', 'y'],
    })
  }

  text(id: string, name: string, text: string, area: Box, size: number, style: TypeStyle = {}) {
    const { min = 16, color = this.colors.ink, bold = false, align = 'left', vertical = 'middle' } = style
    while (size > min && !fits(text, area.w, area.h, size, style.single)) size--
    if (!fits(text, area.w, area.h, size, style.single)) {
      this.warn(name + '可能换行或超出文本框，已保留原文，请检查排版。')
    }
    this.copy.push({
      id: this.id + '-' + id, name, kind: 'text', ...area,
      editable: ['text', 'fontSize', 'color', 'bold', 'align', 'x', 'y'],
      paragraphs: text.split('\n').map(line => ({ runs: [{ text: line }] })),
      font: { fontFamily: 'Microsoft YaHei', fontSize: size, color, bold },
      padding: [0, 0, 0, 0], align, vertical,
    })
  }

  title(area: Box, size: number, style: TypeStyle = {}) {
    this.text('title', '标题', this.plan.title, area, size, { bold: true, min: 24, ...style })
  }

  subtitle(area: Box, style: TypeStyle = {}) {
    if (this.plan.subtitle !== undefined) {
      this.text('subtitle', '副标题', this.plan.subtitle, area, 23, { color: this.colors.body, ...style })
    }
  }

  item(index: number, field: 'label' | 'detail' | 'value', area: Box, size: number, style: TypeStyle) {
    const content = this.plan.items[index][field]
    if (content === undefined) return
    const name = '第 ' + (index + 1) + ' 项' + { label: '标签', detail: '说明', value: '数值' }[field]
    this.text('i' + (index + 1) + '-' + field, name, content, area, size, {
      bold: field !== 'detail', color: field === 'detail' ? this.colors.body : this.colors.ink, ...style,
    })
  }
}
