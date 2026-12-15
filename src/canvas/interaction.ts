import { useRef, useState } from 'react'
import type { HTMLAttributes, KeyboardEvent, PointerEvent } from 'react'
import type { CanvasProps, Selection, Shape } from '../contracts'
import { offsetAt, plainText, sentenceAt, toggleObject, validRange } from './selection'

type Pointer = PointerEvent<HTMLDivElement>
type Gesture = {
  id: number; x: number; y: number; anchor?: number; moved: boolean; additive: boolean
}

const characters = new Intl.Segmenter('zh', { granularity: 'grapheme' })

export function useInteraction({ selection, slide, onSelect }: CanvasProps) {
  const gesture = useRef<Gesture | null>(null)
  const didDrag = useRef(false)
  const keyboard = useRef<{ id: string; anchor: number; focus: number } | null>(null)
  const [drag, setDrag] = useState<Selection | null>(null)
  const [error, setError] = useState('')

  function clear(message = '') {
    gesture.current = null
    keyboard.current = null
    setDrag(null)
    setError(message)
    onSelect([])
  }

  function invalid() {
    clear('未能定位文字，请在同一个文本框内重新拖选')
  }

  function bind(shape: Shape): HTMLAttributes<HTMLDivElement> {
    const target = { slideId: slide.id, shapeId: shape.id }
    const current = selection.find(s => s.slideId === slide.id && s.shapeId === shape.id)
    const text = shape.kind === 'text' ? plainText(shape) : ''

    function selectObject(additive: boolean) {
      setError('')
      onSelect(toggleObject(selection, target, additive))
    }

    function selectText(anchor: number, focus: number, preview: boolean) {
      const range = { start: Math.min(anchor, focus), end: Math.max(anchor, focus) }
      if (!validRange(text, range)) {
        if (preview) setDrag(null)
        else invalid()
        return
      }
      if (preview) setDrag({ ...target, range })
      else {
        keyboard.current = { id: shape.id, anchor, focus }
        setError('')
        onSelect([{ ...target, range }])
      }
    }

    function track(event: Pointer, finish: boolean) {
      const pointer = gesture.current
      if (!pointer || pointer.id !== event.pointerId) return
      const { currentTarget: box, clientX: x, clientY: y } = event
      const focus = offsetAt(box, x, y)
      // Even very short drags can select a character when zoomed out.
      pointer.moved ||= focus !== pointer.anchor || Math.hypot(x - pointer.x, y - pointer.y) >= 3
      if (finish) {
        didDrag.current = pointer.moved
        gesture.current = null
        setDrag(null)
      }
      if (!pointer.moved) {
        if (finish) selectObject(pointer.additive)
        return
      }
      if (pointer.anchor === undefined || focus === undefined) {
        if (finish) invalid()
        else setDrag(null)
        return
      }
      selectText(pointer.anchor, focus, !finish)
    }

    function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
      if (event.nativeEvent.isComposing || event.keyCode === 229 || gesture.current) return
      const { key, ctrlKey, metaKey, shiftKey } = event
      if (key === ' ' || key === 'Enter') {
        event.preventDefault()
        if (!event.repeat) selectObject(ctrlKey || metaKey)
        return
      }
      if (!text) return
      if ((ctrlKey || metaKey) && key.toLowerCase() === 'a') {
        event.preventDefault()
        selectText(0, text.length, false)
        return
      }
      if (!shiftKey || !['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(key)) return
      event.preventDefault()
      const last = keyboard.current
      const resume = last?.id === shape.id && (current?.range
        ? current.range.start === Math.min(last.anchor, last.focus) &&
          current.range.end === Math.max(last.anchor, last.focus)
        : last.focus === last.anchor)
      const backwards = key === 'Home' || key === 'ArrowLeft'
      const anchor = resume ? last.anchor : backwards ? current?.range?.end ?? text.length : current?.range?.start ?? 0
      const from = resume ? last.focus : backwards ? current?.range?.start ?? anchor : current?.range?.end ?? anchor
      const part = characters.segment(text).containing(backwards ? from - 1 : from)
      const focus = key === 'Home' ? 0 : key === 'End' ? text.length
        : !part ? from : backwards ? part.index : part.index + part.segment.length
      if (focus === anchor) {
        clear()
        keyboard.current = { id: shape.id, anchor, focus }
      } else selectText(anchor, focus, false)
    }

    return {
      role: 'button', tabIndex: 0, 'aria-pressed': Boolean(current), onKeyDown,
      onPointerDown(event) {
        if (!event.isPrimary || event.button !== 0) return
        event.preventDefault()
        const { currentTarget: box, clientX: x, clientY: y } = event
        box.focus({ preventScroll: true })
        box.setPointerCapture(event.pointerId)
        const anchor = offsetAt(box, x, y)
        gesture.current = {
          id: event.pointerId, x, y, anchor, moved: false, additive: event.ctrlKey || event.metaKey,
        }
        keyboard.current = anchor === undefined ? null : { id: shape.id, anchor, focus: anchor }
        setError('')
      },
      onPointerMove(event) { track(event, false) },
      onPointerUp(event) { track(event, true) },
      onLostPointerCapture(event) {
        if (gesture.current?.id === event.pointerId) invalid()
      },
      onClick(event) {
        // Assistive technologies can activate a button without a pointer.
        if (event.detail === 0) selectObject(event.ctrlKey || event.metaKey)
      },
      onDoubleClick(event) {
        if (didDrag.current || !text || event.ctrlKey || event.metaKey) return
        event.preventDefault()
        const offset = offsetAt(event.currentTarget, event.clientX, event.clientY, true)
        const range = offset === undefined ? undefined : sentenceAt(text, offset)
        if (range) selectText(range.start, range.end, false)
        else invalid()
      },
      onCopy(event) {
        if (!current?.range || !validRange(text, current.range)) return
        event.preventDefault()
        event.clipboardData.setData('text/plain', text.slice(current.range.start, current.range.end))
      },
    }
  }

  return { bind, clear, drag, error, gesture }
}
