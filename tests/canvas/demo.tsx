import { StrictMode, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { SlideCanvas, Thumbnail } from '../../src/canvas'
import type { CanvasPort, FrameProps, Lock, Selection, Shape } from '../../src/contracts'
import { sampleState } from '../shared/sample'

const canvas: CanvasPort = { SlideCanvas, Thumbnail }
const { deck, locks } = sampleState()
const { slides, width, height } = deck

function label(id: string, text: string, x: number, y: number, w: number, size: number): Shape {
  return {
    id, name: id, kind: 'text', editable: ['text'], x, y, w, h: size * 1.7,
    font: { fontSize: size, bold: true, color: '#F4F9FF' }, align: 'left',
    paragraphs: [{ runs: [{ text }] }],
  }
}

const detail: FrameProps = {
  width: 800, height: 600,
  slide: {
    id: 'demo', background: '#102540', shapes: [
      { id: 'accent', name: '装饰圆', kind: 'ellipse', x: 600, y: 52, w: 120, h: 120,
        fill: '#137E79', editable: ['fill'] },
      { id: 'streak', name: '斜线', kind: 'rect', x: 611, y: 108, w: 98, h: 8,
        rotation: -30, fill: '#9DF3DB', editable: ['fill'] },
      label('heading', '试点进度。下一步怎么做？', 48, 46, 530, 34),
      label('subtitle', '门店升级跟踪', 48, 121, 374, 23),
      {
        id: 'details', name: '进度摘要', kind: 'text', x: 48, y: 212, w: 704, h: 180,
        editable: ['text'], fill: '#F7FAFF', padding: [12, 28, 12, 28], align: 'left', vertical: 'middle',
        font: { fontSize: 24, bold: false, color: '#142946' },
        paragraphs: [
          { runs: [{ text: '本周  ' }, { text: '🚀升级', style: { bold: true } },
            { text: ' 80', style: { color: '#087D68' } }, { text: '%。结果待复核。' }] },
          { runs: [] },
          { align: 'right', runs: [{ text: '下周跟踪 80% 的门店。' }] },
        ],
      },
      { id: 'chart', name: '进度图表', kind: 'readonly', x: 48, y: 427, w: 238, h: 112,
        editable: [], reason: '仅保留原始图表' },
      label('fixed', '口径已确认', 326, 425, 370, 21),
      { ...label('overflow', '这段文字需要精简，当前文本框放不下全部内容。', 326, 482, 380, 20), h: 30 },
    ],
  },
}
const pages: FrameProps[] = [{ width, height, slide: slides[0] }, detail, { width, height, slide: slides[1] }]
const demoLocks: Lock[] = [
  ...locks,
  { slideId: 'demo', shapeId: 'heading', kind: 'style' },
  { slideId: 'demo', shapeId: 'subtitle', kind: 'position' },
  { slideId: 'demo', shapeId: 'fixed', kind: 'content' },
  { slideId: 'demo', shapeId: 'details', kind: 'literal', value: '80%' },
]

function Demo() {
  const [page, setPage] = useState(0)
  const [selection, select] = useState<Selection[]>([])
  const [requests, request] = useState<Selection[][]>([])
  const [overflow, report] = useState<string[]>([])
  const input = useRef<HTMLInputElement>(null)
  const frame = pages[page]
  return <main>
    <header>
      <h1><b>SlidePatch</b>画布交互验收</h1>
      <nav aria-label="切换样稿">
        {pages.map((item, i) => <button key={item.slide.id} aria-label={'样稿 ' + (i + 1)}
          aria-current={page === i ? 'page' : undefined} onClick={() => { select([]); setPage(i) }}>
          <canvas.Thumbnail {...item} />
        </button>)}
      </nav>
    </header>
    <section>
      <strong>{['第 8 页 · 精确选区', '多段文字与导入限制', '第 18 页 · 相同文字'][page]}</strong>
      <span>拖选文字　双击选句　Ctrl / ⌘ 加选　Ctrl / ⌘ + K 发出指令</span>
    </section>
    <article>
      <canvas.SlideCanvas {...frame} selection={selection} locks={demoLocks}
        onSelect={select} onOverflow={report} onRequestAI={next => {
          request(prev => [...prev, next])
          input.current?.focus({ preventScroll: true })
        }} />
    </article>
    <footer>
      <div>
        <small>当前选区</small>
        <output id="selection">{JSON.stringify(selection)}</output>
        <small id="overflow">文字溢出　{overflow.join('、') || '无'}</small>
      </div>
      <div>
        <input ref={input} aria-label="模拟指令" placeholder="本地模拟输入，不会发送指令" />
        <small>回调次数　<span id="count">{requests.length}</span></small>
        <output id="request">{JSON.stringify(requests.at(-1) ?? [])}</output>
      </div>
    </footer>
  </main>
}

createRoot(document.getElementById('root')!).render(<StrictMode><Demo /></StrictMode>)
