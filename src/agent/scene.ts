import { z } from 'zod'
import type { Box, Field, Shape, Slide } from '../contracts'
import type { Palette } from '../layout/palette'

const length = z.number().positive().max(10000)
const unit = z.number().min(0).max(1)
const base = {
  name: z.string().trim().min(1).max(100).optional(),
  x: z.number().min(-10000).max(10000), y: z.number().min(-10000).max(10000),
  w: length, h: length, rotation: z.number().min(-360).max(360).optional(),
}
export const hex = z.string().regex(/^#[a-f0-9]{6}$/i).transform(s => s.toUpperCase())
const copy = z.strictObject({
  ...base, kind: z.literal('text'), text: z.string().trim().min(1).max(5000).optional(),
  ref: z.string().max(100).optional(), size: z.number().min(6).max(400),
  color: hex.optional(), bold: z.boolean().optional(), align: z.enum(['left','center','right']).optional(),
  vertical: z.enum(['top','middle','bottom']).optional(),
  font: z.string().trim().regex(/^[\p{L}\p{N} ._-]{1,64}$/u).optional(),
})
const graphic = z.strictObject({
  ...base, kind: z.enum(['rect','ellipse','triangle','roundRect','chevron','diamond','rightArrow','line']),
  fill: hex, opacity: unit.optional(),
})
const picture = z.strictObject({
  ...base, kind: z.literal('photo'),
  crop: z.strictObject({ x: unit, y: unit, w: unit.min(.01), h: unit.min(.01) }).optional(),
})
export const insert = z.discriminatedUnion('kind', [copy, graphic])
export const composition = z.strictObject({
  tool: z.literal('compose'),
  objects: z.array(z.discriminatedUnion('kind', [copy, graphic, picture])).min(1).max(120),
})
export type Element = z.infer<typeof composition>['objects'][number]
type Art = { slide: Slide; colors: Palette; photo?: Extract<Shape, {kind:'readonly'}> }
export const objectSpec = [
  '每个对象必填 kind,x,y,w,h，可选 name、rotation(顺时针角度)。所有颜色均为 #RRGGBB。',
  '文字 {"kind":"text","name":"标题","text":"内容","x":40,"y":40,"w":600,"h":75,"size":46,"bold":true,"color":"#102030"}。可选 font、align(left/center/right)、vertical(top/middle/bottom)，默认微软雅黑、左对齐、垂直居中。',
  '图形 kind 可用 rect/ellipse/triangle/roundRect/chevron/diamond/rightArrow/line，必填 fill，可选 opacity(0–1)。line 以 w 为长度，h 为线宽，绕中心旋转。',
].join('\n')
const geometry: Field[] = ['x', 'y', 'w', 'h', 'rotation']

// Keep figures individually addressable by the same run editor as an imported deck.
function paragraphs(text: string) {
  return text.split('\n').map(line => {
    const chunks = line.split(/([+-]?\d+(?:[.,]\d+)*[%％]?)/g).filter(Boolean)
    return { runs: (chunks.length ? chunks : ['']).map(text => ({ text })) }
  })
}

export function makeShape(element: Element, id: string, art: Art): Shape {
  const { x, y, w, h, name, rotation, kind } = element
  const common = { id, x, y, w, h, ...(rotation ? { rotation } : {}) }
  const role = (color: string) => Object.entries(art.colors).find(([, v]) => v === color)?.[0]
  if (element.kind === 'text') {
    const original = art.slide.shapes.find(s => s.id === element.ref)
    if (element.ref && (original?.kind !== 'text' || element.text)) throw Error('文字 ref 无效或同时提供了 text。')
    const content = original?.kind === 'text' ? original.paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n') : element.text
    if (!content) throw Error('文字缺少 text 或 ref。')
    const color = element.color ?? art.colors.ink
    return { ...common, kind: 'text', name: name ?? original?.name ?? '文字', paragraphs: paragraphs(content),
      align: element.align ?? 'left', vertical: element.vertical ?? 'middle', padding: [0,0,0,0],
      font: { fontFamily: element.font ?? 'Microsoft YaHei', fontSize: element.size, bold: element.bold ?? false, color },
      editable: ['text','fontSize','color','bold','align', ...geometry], paletteRole: role(color) }
  }
  if (element.kind === 'photo') {
    const p = art.photo
    if (!p?.previewDataUrl) throw Error('此页没有可用图片。')
    const crop = element.crop ?? { x: 0, y: 0, w: 1, h: 1 }
    if (crop.x + crop.w > 1 + Number.EPSILON || crop.y + crop.h > 1 + Number.EPSILON) throw Error('图片裁剪超出原图。')
    const scale = Math.min(w / (p.w * crop.w), h / (p.h * crop.h))
    const width = p.w * crop.w * scale, height = p.h * crop.h * scale
    return { ...p, ...common, name: name ?? '配图', editable: [...geometry], crop: element.crop,
      x: x + (w-width)/2, y: y + (h-height)/2, w: width, h: height }
  }
  return { ...common, name: name ?? '图形', kind: kind === 'ellipse' ? 'ellipse' : 'rect',
    geometry: element.kind === 'rect' || element.kind === 'ellipse' ? undefined : element.kind,
    opacity: element.opacity, fill: element.fill, paletteRole: role(element.fill), editable: ['fill', ...geometry] }
}

export function boxOf(item: Box) {
  return [item.x, item.y, item.w, item.h].map(n => +n.toFixed(2))
}
export function describe(s: Shape) {
  return { id: s.id, name: s.name, box: boxOf(s), rotation: s.rotation, fill: s.fill,
    ...(s.kind === 'text' ? { kind: 'text', ...s.font, align: s.align, vertical: s.vertical, noWrap: s.noWrap,
      text: s.paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n') }
    : s.kind === 'readonly' ? { kind: s.previewKind ?? 'readonly', crop: s.crop }
    : { kind: s.geometry ?? s.kind, opacity: s.opacity }) }
}
