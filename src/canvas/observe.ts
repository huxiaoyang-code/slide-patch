import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { FrameProps, Shape } from '../contracts'
import { ObjectView, textOverflows } from './Frame'
import css from './canvas.module.css'
import sheet from './canvas.module.css?inline'

type Observation = { image?: string; issues: string[] }
type Options = { signal?: AbortSignal; image?: boolean }

function outOfBounds({ width, height }: FrameProps, shape: Shape) {
  const { x, y, w, h, rotation = 0 } = shape
  const angle = rotation * Math.PI / 180
  const c = Math.abs(Math.cos(angle))
  const s = Math.abs(Math.sin(angle))
  const dx = ((shape.kind === 'ellipse' ? Math.hypot(w * c, h * s) : w * c + h * s) - w) / 2
  const dy = ((shape.kind === 'ellipse' ? Math.hypot(h * c, w * s) : h * c + w * s) - h) / 2
  // Allow for rounding from PowerPoint's integer units.
  return x - dx < -0.001 || y - dy < -0.001 || x + w + dx > width + 0.001 || y + h + dy > height + 0.001
}

const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })

// Compare just the last two glyphs of each paragraph. Adjacent runs may have
// different fonts and share a baseline. Explicit one-character labels are OK.
function orphan(paragraph: HTMLElement) {
  const text = (paragraph.textContent ?? '').trimEnd()
  const last = graphemes.segment(text).containing(text.length - 1)
  if (!last || !/\p{Script=Han}/u.test(last.segment)) return false
  const prefix = text.slice(0, last.index).trimEnd()
  if (!prefix || text.slice(prefix.length, last.index).includes('\n')) return false
  const before = graphemes.segment(prefix).containing(prefix.length - 1)!
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let offset = 0
  let previous: DOMRect | undefined
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const end = offset + node.length
    const at = (i: number) => {
      range.setStart(node!, i - offset)
      range.setEnd(node!, i - offset + 1)
      return range.getBoundingClientRect()
    }
    if (before.index >= offset && before.index < end) previous = at(before.index)
    if (last.index < end) {
      const final = at(last.index)
      return !!previous && final.top > previous.top + previous.height / 2
    }
    offset = end
  }
  return false
}

// Rasterize the exact unmarked ObjectView tree with its scoped stylesheet.
// XML serialization escapes all slide text. Images have already passed the
// same data-URL allowlist as the editor. Never capture the surrounding UI.
async function raster(page: HTMLElement, { width, height }: FrameProps, signal?: AbortSignal) {
  const canvas = document.createElement('canvas')
  const scale = 1280 / Math.max(width, height)
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) return
  const content = new XMLSerializer().serializeToString(page)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="0 0 ${width} ${height}">
    <style>${sheet}</style><foreignObject width="100%" height="100%">${content}</foreignObject></svg>`
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  signal?.throwIfAborted()
  context.drawImage(image, 0, 0)
  return canvas.toDataURL('image/jpeg', 0.92)
}

export async function observePage(frame: FrameProps, { image = true, signal }: Options = {}): Promise<Observation> {
  signal?.throwIfAborted()
  const { slide, width, height } = frame
  const issues = slide.shapes.filter(shape => outOfBounds(frame, shape)).map(shape => shape.id + '：对象越界')
  if (typeof document === 'undefined' || !document.body) return { issues }

  // Use one CSS pixel per point, independent of zoom, selection and viewport.
  // Defer the temporary root until any current React commit has completed.
  await Promise.resolve()
  signal?.throwIfAborted()
  const host = document.createElement('div')
  host.inert = true
  host.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none;contain:strict'
  const page = host.appendChild(document.createElement('div'))
  page.className = css.thumbnail
  page.lang = 'zh-CN'
  Object.assign(page.style, { width: width + 'px', height: height + 'px', backgroundColor: slide.background })
  const root = createRoot(page)
  document.body.appendChild(host)
  try {
    flushSync(() => root.render(slide.shapes.map(shape =>
      createElement(ObjectView, { key: shape.id, shape, locks: [] }))))
    await document.fonts.ready
    signal?.throwIfAborted()
    const elements = page.querySelectorAll<HTMLElement>('[data-shape]')
    for (const [i, box] of elements.entries()) {
      const shape = slide.shapes[i]
      const viewport = box.querySelector<HTMLElement>('[data-viewport]')
      if (viewport) {
        if (textOverflows(viewport)) issues.push(shape.id + '：文字溢出')
        const rotation = box.style.transform
        if (rotation) box.style.transform = 'none'
        if (Array.from(viewport.querySelectorAll<HTMLElement>('[data-paragraph]')).some(orphan)) {
          issues.push(shape.id + '：末行孤字')
        }
        if (rotation) box.style.transform = rotation
      } else if (shape.kind === 'readonly' && !box.querySelector('img')) {
        issues.push(shape.id + '：缺少预览')
      }
    }
    if (!image) return { issues }
    await Promise.all(Array.from(page.querySelectorAll('img'), img => img.decode().catch(() => {
      issues.push(img.closest<HTMLElement>('[data-shape]')!.dataset.shape + '：缺少预览')
    })))
    signal?.throwIfAborted()
    try {
      const data = await raster(page, frame, signal)
      if (data) return { image: data, issues }
    } catch {
      // Some hosts disallow canvas readback of SVGs. Retain DOM diagnostics
      // without passing a broken image or making an external request.
      signal?.throwIfAborted()
    }
    return { issues }
  } finally {
    root.unmount()
    host.remove()
  }
}
