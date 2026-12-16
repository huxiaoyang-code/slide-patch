import JSZip from 'jszip'
import PptxGenJS from 'pptxgenjs'
import type { Box, Deck, PhotoSource, Shape } from '../contracts'
import { isPhotoDataUrl } from '../photos/raster'
import { photoSourceUrl } from '../photos/sourceUrl'
import { escapeText, parseXml, Patches } from './xml'

type TextShape = Extract<Shape, { kind: 'text' }>

function rgb(value: string) {
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw Error('颜色无效，请使用 #RRGGBB 格式。')
  return value.slice(1).toUpperCase()
}

// PptxGenJS escapes text, titles and object names itself. Check for forbidden
// XML characters before passing it the original, unescaped string.
function checked(value: string) {
  escapeText(value)
  return value
}

// PptxGenJS takes the virtual uncropped size and an absolute crop rectangle
// in that coordinate space. It writes the latter size as the picture extent
// and the margins as a:srcRect, leaving the embedded image intact.
function imageCrop({ w, h }: Box, crop?: Box) {
  if (crop === undefined) return
  if (!crop || ![crop.x, crop.y, crop.w, crop.h].every(Number.isFinite)
    || crop.x < 0 || crop.y < 0 || crop.w < 0.00001 || crop.h < 0.00001
    || crop.x + crop.w > 1 + Number.EPSILON || crop.y + crop.h > 1 + Number.EPSILON)
    throw Error('配图裁剪范围无效，请检查原图范围。')
  const width = w / crop.w
  const height = h / crop.h
  // The library interprets numeric lengths >= 100 as EMUs, not inches.
  const length = (inches: number) => inches < 100 ? inches : Math.round(inches * 914400)
  return {
    w: length(width), h: length(height),
    sizing: { type: 'crop' as const, w, h, x: length(width * crop.x), y: length(height * crop.y) },
  }
}

function photoNotes(sources: PhotoSource[], page: number) {
  const lines: string[] = []
  for (const source of sources) {
    if (source.page !== page) continue
    const url = photoSourceUrl(source.url)
    if (!url) continue
    lines.push('配图来源：' + source.title, url)
    if (source.license) lines.push('授权信息：' + source.license)
  }
  // PptxGenJS escapes notes as plain text. Drop illegal XML characters
  // from third-party labels without making the rest of the deck unusable.
  return lines.join('\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, '')
}

function textRuns(shape: TextShape): PptxGenJS.TextProps[] {
  const paragraphs = shape.paragraphs.length ? shape.paragraphs : [{ runs: [] }]
  return paragraphs.flatMap(({ runs, align }) => {
    const items = runs.length ? runs : [{ text: '' }]
    return items.flatMap(({ text, style }, index) => {
      const font = { ...shape.font, ...style }
      if (!Number.isFinite(font.fontSize) || font.fontSize < 1 || font.fontSize > 4000) {
        throw Error('字号无效，请检查文本框「' + shape.name + '」。')
      }
      // Unlike text and object names, fontFace is interpolated into XML as-is.
      const fontFace = font.fontFamily && escapeText(font.fontFamily).replaceAll('"', '&quot;')
      const lines = checked(text).split(/\r\n?|\n/)
      return lines.map((line, i) => ({
        text: line,
        options: {
          fontFace, fontSize: font.fontSize, bold: font.bold, color: rgb(font.color),
          align: align ?? shape.align, lang: 'zh-CN',
          breakLine: i < lines.length - 1 || index === items.length - 1,
        },
      }))
    })
  })
}

// PptxGenJS 4.0.1 emits a:pPr before every run. DrawingML only permits one
// per paragraph. Only touch freshly generated slides with multi-run paragraphs.
async function normalizeParagraphs(bytes: Uint8Array, paths: string[]) {
  if (!paths.length) return bytes
  const zip = await JSZip.loadAsync(bytes)
  for (const path of paths) {
    const xml = await zip.file(path)!.async('string')
    const tree = parseXml(xml).one('p:cSld').one('p:spTree')
    const patches = new Patches()
    for (const shape of tree.all('p:sp')) {
      for (const p of shape.child('p:txBody')?.all('a:p') ?? []) {
        for (const duplicate of p.all('a:pPr').slice(1)) {
          patches.replace(duplicate.start, duplicate.end, '')
        }
      }
    }
    zip.file(path, patches.render(xml))
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

export async function generatePptx(deck: Deck): Promise<Uint8Array> {
  if (!deck.slides.length || ![deck.width, deck.height].every(n => Number.isFinite(n) && n > 0)) {
    throw Error('请检查文稿页数与页面尺寸。')
  }
  const pptx = new PptxGenJS()
  pptx.author = 'SlidePatch'
  pptx.title = checked(deck.title)
  pptx.defineLayout({ name: 'SlidePatch', width: deck.width / 72, height: deck.height / 72 })
  pptx.layout = 'SlidePatch'
  const multiRunSlides: string[] = []
  for (const [index, slide] of deck.slides.entries()) {
    const page = pptx.addSlide()
    page.background = { color: rgb(slide.background) }
    let hasRichText = false
    for (const shape of slide.shapes) {
      if (shape.source !== undefined || (shape.kind === 'readonly' && shape.previewKind !== 'generated-photo')) {
        throw Error('缺少原始 PPTX，无法保留导入对象。请重新导入原件。')
      }
      const { x, y, w, h, rotation } = shape
      if (![x, y, w, h, rotation ?? 0].every(Number.isFinite) || w < 0 || h < 0) {
        throw Error('第 ' + (index + 1) + ' 页存在无效的位置或尺寸。')
      }
      const box = {
        objectName: checked(shape.name), rotate: rotation,
        x: x / 72, y: y / 72, w: w / 72, h: h / 72,
        fill: shape.fill === undefined ? undefined : { color: rgb(shape.fill) },
      }
      if (shape.kind === 'readonly') {
        if (w === 0 || h === 0 || !isPhotoDataUrl(shape.previewDataUrl))
          throw Error('第 ' + (index + 1) + ' 页配图无效，请重新选择图片。')
        page.addImage({ ...box, ...imageCrop(box, shape.crop), data: shape.previewDataUrl })
      } else if (shape.kind === 'text') {
        hasRichText ||= shape.paragraphs.some(p => p.runs.length > 1)
        const [top, right, bottom, left] = shape.padding ?? [0, 0, 0, 0]
        page.addText(textRuns(shape), {
          ...box, isTextBox: true, valign: shape.vertical ?? 'top', fontSize: shape.font.fontSize,
          // In 4.0.1 text box margins are points in left/right/bottom/top order.
          margin: [left, right, bottom, top],
        })
      } else {
        const form = shape.geometry ?? shape.kind
        const opacity = shape.opacity ?? 1
        if (!['rect', 'ellipse', 'triangle', 'roundRect', 'chevron', 'diamond', 'rightArrow', 'line'].includes(form)
          || !Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw Error('形状或透明度无效。')
        const transparency = (1 - opacity) * 100
        if (form === 'line') {
          if (!w || !h || h > 1584) throw Error('线条的长度或粗细无效。')
          // Canvas bounds include the stroke. DrawingML rotates a zero-height
          // horizontal line about its centre and stores thickness in points.
          page.addShape('line', { ...box, y: box.y + box.h / 2, h: 0, fill: undefined,
            line: { color: box.fill?.color ?? '000000', width: h, transparency } })
        } else {
          page.addShape(form, { ...box, fill: box.fill && { ...box.fill, transparency } })
        }
      }
    }
    if (deck.photoSources?.length) {
      const notes = photoNotes(deck.photoSources, index + 1)
      if (notes) page.addNotes(notes)
    }
    if (hasRichText) multiRunSlides.push('ppt/slides/slide' + (index + 1) + '.xml')
  }
  const bytes = await pptx.write({ outputType: 'uint8array', compression: true })
  if (!(bytes instanceof Uint8Array)) throw Error('未能生成 PPTX 文件，请重试。')
  return normalizeParagraphs(bytes, multiRunSlides)
}
