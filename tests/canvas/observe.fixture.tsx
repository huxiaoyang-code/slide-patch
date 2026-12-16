import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SlideCanvas } from '../../src/canvas'
import type { FrameProps, Selection, Shape } from '../../src/contracts'

const bitmap = document.createElement('canvas')
bitmap.width = bitmap.height = 100
const paint = bitmap.getContext('2d')!
paint.fillStyle = 'red'
paint.fillRect(0, 0, 100, 100)
paint.fillStyle = 'blue'
paint.fillRect(50, 50, 50, 50)
const data = bitmap.toDataURL()

function text(id: string, x: number, w: number, h: number, start: string, end = ''): Shape {
  return {
    kind: 'text', id, name: id, editable: ['text'], x, y: 20, w, h, align: 'left',
    font: { fontSize: 24, bold: true, color: '#000000' },
    paragraphs: [{ runs: [{ text: start }, { text: end, style: { color: '#FF0000' } }] }],
  }
}

export const frame: FrameProps = {
  width: 640, height: 360, slide: { id: 'page', background: '#FFFFFF', shapes: [
    { id: 'map', name: '古图', kind: 'readonly', editable: ['x', 'y', 'w', 'h'], reason: '',
      previewKind: 'generated-photo', previewDataUrl: data, x: 20, y: 20, w: 100, h: 100,
      crop: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } },
    { id: 'photo', name: '导入照片', kind: 'readonly', editable: ['x', 'y'], reason: '',
      previewKind: 'imported-photo', previewDataUrl: data, x: 130, y: 20, w: 100, h: 100 },
    text('title', 245, 110, 66, '读图游西', '湖'),
    text('short', 360, 80, 20, '欢迎来到西湖'),
    text('single', 460, 32, 48, '章'),
    text('escape', 495, 130, 60, '<a> & <b>'),
    ...(['triangle', 'diamond', 'rightArrow', 'chevron', 'roundRect'] as const).map((geometry, i): Shape => ({
      kind: 'rect', id: geometry, name: geometry, editable: ['x'], fill: '#000000',
      geometry, x: 20 + i * 105, y: 164, w: 80, h: 60, opacity: 0.5,
    })),
    { kind: 'rect', id: 'line', name: '竖线', editable: ['x'], fill: '#000000',
      geometry: 'line', x: 573, y: 295, w: 80, h: 5, rotation: 90 },
    { kind: 'rect', id: 'edge', name: '越界', editable: ['x'], x: 620, y: 260, w: 30, h: 12 },
    { kind: 'readonly', id: 'blocked', name: '禁用外链', editable: [], reason: '不允许',
      x: 32, y: 260, w: 200, h: 30, previewDataUrl: 'https://invalid.example/never.png' },
  ] },
}

function Fixture() {
  const [selection, select] = useState<Selection[]>([])
  const [request, ask] = useState<Selection[]>([])
  return <>
    <SlideCanvas {...frame} selection={selection} locks={[]} externalToolbar
      onSelect={select} onRequestAI={ask} />
    <output id="observed">{JSON.stringify(request)}</output>
  </>
}

export function mount() {
  const container = document.body.appendChild(document.createElement('div'))
  container.id = 'fixture'
  container.style.width = '640px'
  createRoot(container).render(<Fixture />)
}
