import { useRef } from 'react'
import { Sparkles } from 'lucide-react'
import type { CanvasProps, FrameProps } from '../contracts'
import { Stage, ObjectView, useOverflow } from './Frame'
import { useInteraction } from './interaction'
import { lockLabel, rewriteIssue } from './selection'
import css from './canvas.module.css'

export function Thumbnail(props: FrameProps) {
  return <div className={css.thumbnail} aria-hidden style={{ aspectRatio: props.width / props.height }}>
    <Stage {...props}>
      {props.slide.shapes.map(shape => <ObjectView key={shape.id} shape={shape} locks={[]} />)}
    </Stage>
  </div>
}

export function SlideCanvas(props: CanvasProps) {
  return <Canvas key={props.slide.id} {...props} />
}

function Canvas(props: CanvasProps) {
  const { slide, width, height, selection, locks, onRequestAI } = props
  const root = useRef<HTMLDivElement>(null)
  const overflow = useOverflow(root, props)
  const { bind, drag, clear, error, gesture } = useInteraction(props)
  const pageLocks = locks.filter(lock => lock.slideId === slide.id)
  const last = selection.at(-1)
  const active = last?.slideId === slide.id ? slide.shapes.find(s => s.id === last.shapeId) : undefined
  const issue = rewriteIssue(slide, selection, locks)
  const action = selection.length > 1 ? '改写 ' + selection.length + ' 处选区'
    : last?.range ? '改写所选文字' : '改写整个文本框'
  const protectedItems = pageLocks.filter(lock => selection.some(s =>
    s.slideId === slide.id && s.shapeId === lock.shapeId)).map(lockLabel)
  const info = [...new Set(protectedItems)].join(' · ')
  function request() {
    // The studio can also design with photos and graphics. Its editor decides
    // which fields are available. The standalone toolbar only rewrites text.
    const design = props.externalToolbar && selection.every(s =>
      s.slideId === slide.id && slide.shapes.some(shape => shape.id === s.shapeId && shape.editable.length) &&
      !pageLocks.some(lock => lock.shapeId === s.shapeId && lock.kind === 'all'))
    if (active && (!issue || design) && !gesture.current && !error) onRequestAI(selection)
  }

  // Keep controls outside the scaled paper so text and focus rings stay legible.
  const below = active && (active.y + active.h) / height < 0.78
  const placement = active && {
    left: 'clamp(4px, ' + active.x / width * 100 + '%, max(4px, 100% - 220px))',
    [below ? 'top' : 'bottom']: 'clamp(4px, calc(' +
      (below ? (active.y + active.h) / height : 1 - active.y / height) * 100 +
      '% + 6px), 100% - 40px)',
  }

  return <div ref={root} className={css.canvas} style={{ aspectRatio: width / height }}
    role="group" aria-label="幻灯片画布" tabIndex={-1} aria-keyshortcuts="Control+K Meta+K"
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary ||
          (event.target as Element).closest('[data-shape], button')) return
      event.currentTarget.focus({ preventScroll: true })
      clear()
    }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) request()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        clear()
      }
    }}>
    <Stage {...props}>
      {slide.shapes.map(shape => {
        const selected = drag ?? selection.find(s => s.slideId === slide.id && s.shapeId === shape.id)
        return <ObjectView key={shape.id} shape={shape} interaction={bind(shape)}
          range={selected?.shapeId === shape.id ? selected.range : undefined}
          locks={pageLocks.filter(lock => lock.shapeId === shape.id)}
          overflow={overflow.includes(shape.id)} />
      })}
    </Stage>
    {error && <div className={css.error} role="status">{error}</div>}
    {!props.externalToolbar && !drag && !error && active && <div className={css.tools} style={placement}>
      {issue ? <span className={css.note} role="status" title={issue}>{issue}</span>
        : <button type="button" className={css.action} onClick={request} title={action + ' (Ctrl/⌘ + K)'}>
          <Sparkles size={14} aria-hidden />{action}
        </button>}
      {!issue && info && <span className={css.note} title={info}>{info}</span>}
    </div>}
  </div>
}
