import { useLayoutEffect, useRef, useState } from 'react'
import type { HTMLAttributes, RefObject } from 'react'
import { AlertTriangle, LockKeyhole, Eye } from 'lucide-react'
import type { CanvasProps, FrameProps, Lock, Shape } from '../contracts'
import { literalRanges, lockLabel, plainText } from './selection'
import type { Interval, TextShape } from './selection'
import css from './canvas.module.css'

type Markers = { range?: Interval; locks: Lock[]; overflow?: boolean }

function Text({ shape, locks, range }: Markers & { shape: TextShape }) {
  const protectedText = locks.length ? literalRanges(plainText(shape), locks) : []
  const highlights = range ? [...protectedText, range] : protectedText
  const [top, right, bottom, left] = shape.padding ?? [0, 0, 0, 0]
  let offset = 0
  return <div data-viewport="" className={css.viewport} style={{
    top, right, bottom, left,
    fontSize: shape.font.fontSize, fontFamily: shape.font.fontFamily,
    color: shape.font.color, fontWeight: shape.font.bold ? 700 : 400,
    justifyContent: shape.vertical === 'middle' ? 'safe center'
      : shape.vertical === 'bottom' ? 'safe flex-end' : 'flex-start',
  }}>
    <div className={css.copy}>
      {shape.paragraphs.map((paragraph, p) => {
        if (p) offset++
        return <div key={p} data-paragraph={offset} className={css.paragraph}
          style={{ textAlign: paragraph.align ?? shape.align, whiteSpace: shape.noWrap ? 'pre' : undefined }}>
          {paragraph.runs.map(({ text, style }, r) => {
            const start = offset
            offset += text.length
            const ends = new Set<number>()
            for (const interval of highlights) {
              for (const point of [interval.start, interval.end]) {
                if (point > start && point < offset) ends.add(point)
              }
            }
            let from = start
            return <span key={r} style={{
              fontFamily: style?.fontFamily, fontSize: style?.fontSize, color: style?.color,
              fontWeight: style?.bold === undefined ? undefined : style.bold ? 700 : 400,
            }}>
              {!highlights.length ? text : [...ends, offset].sort((a, b) => a - b).map(to => {
                const at = from
                from = to
                const covers = (part: Interval) => at >= part.start && at < part.end
                return <span key={at} data-protected={protectedText.some(covers) || undefined}
                  data-highlight={range && covers(range) || undefined}>
                  {text.slice(at - start, to - start)}
                </span>
              })}
            </span>
          })}
        </div>
      })}
    </div>
  </div>
}

function Content({ shape, ...marks }: Markers & { shape: Shape }) {
  if (shape.kind === 'text') return <Text shape={shape} {...marks} />
  if (shape.kind !== 'readonly') return null
  // Never let an imported preview initiate external requests.
  const bitmap = /^data:image\/(?:png|jpeg|gif|webp|bmp);base64,/i
  // Only the PPTX reader's locally drawn cell grid can use SVG. Imported SVGs
  // are never marked as generated tables or inserted into the document.
  const table = shape.previewKind === 'generated-table' &&
    shape.previewDataUrl?.startsWith('data:image/svg+xml;base64,')
  if (shape.previewDataUrl && (bitmap.test(shape.previewDataUrl) || table)) {
    const crop = shape.previewKind === 'generated-photo' && shape.crop
    if (crop && crop.w > 0 && crop.h > 0) {
      return <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
        <img className={css.image} src={shape.previewDataUrl} alt={shape.name} draggable={false} style={{
          position: 'absolute', width: 100 / crop.w + '%', height: 100 / crop.h + '%',
          left: -100 * crop.x / crop.w + '%', top: -100 * crop.y / crop.h + '%',
        }} />
      </div>
    }
    return <img className={css.image} src={shape.previewDataUrl} alt={shape.name} draggable={false} />
  }
  return <div className={css.placeholder}>{shape.name}</div>
}

// Match the default proportions of PowerPoint's preset shapes. Clip only the
// paint layer so a rotated or translucent mark still has a legible lock badge.
function paint(shape: Shape) {
  if (shape.kind === 'text' || shape.kind === 'readonly') return { backgroundColor: shape.fill }
  const { w, h, geometry, opacity, fill } = shape
  const short = Math.min(w, h)
  const depth = short / 2 + 'px'
  const base = 'calc(100% - ' + depth + ')'
  const clipPath = geometry === 'triangle' ? 'polygon(50% 0,100% 100%,0 100%)'
    : geometry === 'diamond' ? 'polygon(50% 0,100% 50%,50% 100%,0 50%)'
    : geometry === 'chevron' ? `polygon(0 0,${base} 0,100% 50%,${base} 100%,0 100%,${depth} 50%)`
    : geometry === 'rightArrow' ? `polygon(0 25%,${base} 25%,${base} 0,100% 50%,${base} 100%,${base} 75%,0 75%)`
    : undefined
  const borderRadius = shape.kind === 'ellipse' ? '50%' : geometry === 'roundRect' ? short / 6 : undefined
  if (clipPath || (opacity !== undefined && opacity < 1)) {
    return { borderRadius, layer: { clipPath, opacity, backgroundColor: fill, borderRadius } }
  }
  return { borderRadius, backgroundColor: fill }
}

export function ObjectView({ shape, interaction, range, locks, overflow }: Markers & {
  shape: Shape; interaction?: HTMLAttributes<HTMLDivElement>
}) {
  const readonly = !shape.editable.length
  const { layer, ...background } = paint(shape)
  const labels = [
    readonly ? '只读' : '', readonly && shape.kind === 'readonly' ? shape.reason : '',
    ...locks.map(lockLabel), overflow ? '文字溢出' : '',
  ].filter(Boolean).join(' · ')
  const Icon = readonly ? Eye : LockKeyhole
  const copy = interaction && shape.kind === 'text' ? plainText(shape) : undefined
  return <div className={css.shape} data-shape={shape.id} style={{
    left: shape.x, top: shape.y, width: shape.w, height: shape.h,
    ...background,
    transform: shape.rotation ? 'rotate(' + shape.rotation + 'deg)' : undefined,
  }} {...interaction} title={interaction && labels || undefined}
    aria-label={interaction ? [shape.name, labels].filter(Boolean).join(' · ') : undefined}
    aria-description={range ? '已选文字 ' + copy?.slice(range.start, range.end) : copy}>
    {layer && <div style={{ position: 'absolute', inset: 0, ...layer }} />}
    <Content shape={shape} range={range} locks={locks} />
    {interaction && (readonly || locks.length > 0 || overflow) && <div className={css.badges}
      style={{ top: 'max(calc(-21px * var(--sp-inverse)), ' + -shape.y + 'px)' }} aria-hidden>
      {(readonly || locks.length > 0) && <span className={readonly ? css.readonly : css.lock}>
        <Icon size={12} />{readonly && '只读'}
      </span>}
      {overflow && <span className={css.warning}><AlertTriangle size={12} />溢出</span>}
    </div>}
  </div>
}

// One layout unit per point; only the outer transform changes on resize.
// Keep annotation sizes constant in screen pixels, even on a narrow canvas.
export function Stage({ width, height, slide, children }: FrameProps & { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const resize = (pixels: number) => {
      if (pixels > 0) {
        el.style.setProperty('--sp-scale', String(pixels / width))
        el.style.setProperty('--sp-inverse', String(width / pixels))
      }
    }
    resize(el.clientWidth)
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [width])
  return <div ref={ref} className={css.stage} style={{ backgroundColor: slide.background }}>
    <div className={css.paper} style={{ width, height }}>{children}</div>
  </div>
}

export function textOverflows(box: HTMLElement) {
  return box.scrollHeight > box.clientHeight || box.scrollWidth > box.clientWidth
}

export function useOverflow(root: RefObject<HTMLDivElement | null>, { slide, onOverflow }: CanvasProps) {
  const [overflow, setOverflow] = useState<string[]>([])
  const reported = useRef<{ slideId: string; ids: string[] } | null>(null)
  const callback = useRef(onOverflow)
  useLayoutEffect(() => { callback.current = onOverflow }, [onOverflow])
  useLayoutEffect(() => {
    const frame = root.current!
    const boxes = Array.from(frame.querySelectorAll<HTMLElement>('[data-viewport]'))
    function measure() {
      const ids = boxes.filter(textOverflows)
        .map(box => box.parentElement!.dataset.shape!)
      const prev = reported.current
      if (prev?.slideId === slide.id && ids.length === prev.ids.length &&
          ids.every((id, i) => id === prev.ids[i])) return
      reported.current = { slideId: slide.id, ids }
      setOverflow(ids)
      callback.current?.([...ids])
    }
    const observer = new ResizeObserver(measure)
    for (const box of boxes) {
      observer.observe(box)
      observer.observe(box.firstElementChild!)
    }
    const fonts = frame.ownerDocument.fonts
    fonts.addEventListener('loadingdone', measure)
    measure()
    return () => {
      observer.disconnect()
      fonts.removeEventListener('loadingdone', measure)
    }
  }, [root, slide])
  return overflow
}
