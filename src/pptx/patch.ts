import type { Align, Field, Font, Run, Shape, Slide } from '../contracts'
import { canSetColor } from './styles'
import { drawingNS, escapeText, parseXml, Patches, type Xml } from './xml'

type Text = Extract<Shape, { kind: 'text' }>
type Permit = (field: Field) => void
const unmapped = '原稿与当前文稿的页面、对象或属性无法对应。请重新打开原稿，未写入任何修改。'
const mixed = '无法保留混合格式或跨段结构，请缩小选区到同一格式的文字。'
const alignments = new Map<Align, string>([['left', 'l'], ['center', 'ctr'], ['right', 'r']])

function check(ok: unknown, message = unmapped): asserts ok {
  if (!ok) throw Error(message)
}

function rgb(value?: string) {
  check(value && /^#[\da-f]{6}$/i.test(value), '颜色无效，请使用 #RRGGBB 格式。')
  return value.slice(1).toUpperCase()
}

// New DrawingML children must work even when the source uses a default
// namespace, a non-standard prefix, or strict OOXML.
function drawing(parent: Xml, tag: string, attrs = '', body = '') {
  const ns = [...parent.scope].find(([, uri]) => uri === drawingNS || uri === 'http://purl.oclc.org/ooxml/drawingml/main')
  const prefix = ns ? (ns[0] ? ns[0] + ':' : '') : 'a:'
  const decl = ns ? '' : ' xmlns:a="' + drawingNS + '"'
  const name = prefix + tag
  return '<' + name + decl + attrs + (body ? '>' + body + '</' + name + '>' : '/>')
}

function solid(parent: Xml, hex: string) {
  return drawing(parent, 'solidFill', '', drawing(parent, 'srgbClr', ' val="' + hex + '"'))
}

function setColor(edits: Patches, props: Xml, hex: string) {
  const fill = props.child('a:solidFill') ?? props.child('a:noFill')
  const current = fill?.child('a:srgbClr')
  if (current) edits.attribute(current, 'val', hex)
  else if (fill) edits.replace(fill.start, fill.end, solid(props, hex))
  else {
    // The fill follows the outline in CT_TextCharacterProperties, but
    // precedes it in CT_ShapeProperties.
    const prior = props.name === 'a:rPr' ? ['a:ln'] : ['a:xfrm', 'a:prstGeom', 'a:custGeom']
    const before = props.children.find(el => !prior.includes(el.name))
    edits.insert(props, solid(props, hex), before?.start)
  }
}

function setFont(edits: Patches, run: Xml, before: Font, after: Font, permit: Permit) {
  check(before.fontFamily === after.fontFamily, '本次不能更换原稿字体。')
  const attrs: [string, string][] = []
  if (before.fontSize !== after.fontSize) {
    permit('fontSize')
    check(Number.isFinite(after.fontSize) && after.fontSize >= 1 && after.fontSize <= 4000, '字号无效。')
    attrs.push(['sz', String(Math.round(after.fontSize * 100))])
  }
  if (before.bold !== after.bold) {
    permit('bold')
    check(typeof after.bold === 'boolean')
    attrs.push(['b', after.bold ? '1' : '0'])
  }
  let hex: string | undefined
  if (before.color !== after.color) {
    permit('color')
    hex = rgb(after.color)
  }
  if (!attrs.length && !hex) return
  const props = run.child('a:rPr')
  if (props) {
    for (const [attr, value] of attrs) edits.attribute(props, attr, value)
    if (hex) setColor(edits, props, hex)
  } else {
    const options = attrs.map(([key, value]) => ' ' + key + '="' + value + '"').join('')
    edits.insert(run, drawing(run, 'rPr', options, hex ? solid(run, hex) : ''), run.one('a:t').start)
  }
}

// A confirmed useFirstRun change may move text between runs with different
// size, boldness or simple foreground color. Compare everything else, including
// unmodeled attributes and child markup (italics, links, scripts, effects).
function protectedMarkup(raw: string, run: Xml) {
  const props = run.child('a:rPr')
  const attrs = (node?: Xml) => Array.from(node?.attributes ?? []).flatMap(([name, attr]) =>
    node === props && (name === 'sz' || name === 'b') ? [] : [[name, attr.value]])
  const markup = (node: Xml) => raw.slice(node.start, node.end)
  const others = run.children.filter(n => n !== props && n.name !== 'a:t')
  const keep = props?.children.filter(n => n.name !== 'a:solidFill' || !canSetColor(props))
  return JSON.stringify([attrs(run), attrs(run.one('a:t')), attrs(props), others.map(markup), keep?.map(markup) ?? []])
}

function confirmedBoundaries(raw: string, nodes: Xml[], shape: Text, paragraph: number) {
  const boundaries = new Set<number>()
  const records = shape.source?.slidePatchRunConsent
  if (!records) return boundaries
  check(typeof records === 'object' && !Array.isArray(records))
  for (const record of Object.values(records)) {
    check(Array.isArray(record) && record.length >= 3 && record.every(Number.isSafeInteger))
    const [p, first, ...rest] = record
    if (p !== paragraph) continue
    check(first >= 0 && first < nodes.length)
    const signature = protectedMarkup(raw, nodes[first])
    let previous = first
    for (const i of rest) {
      check(i > previous && i < nodes.length && protectedMarkup(raw, nodes[i]) === signature, mixed)
      if (i === previous + 1) boundaries.add(i)
      previous = i
    }
  }
  return boundaries
}

// Plain runs with identical markup are sometimes coalesced during editing.
// Preserve all original elements, including empty ones. If a boundary would
// erase information outside the shared Font model (links, italic, etc.), stop.
function mappedRuns(raw: string, nodes: Xml[], before: Run[], after: Run[], approved: Set<number>): Run[] {
  const markup = (i: number) => {
    const run = nodes[i]
    const text = run.one('a:t')
    return raw.slice(run.start, text.openEnd) + raw.slice(text.close, run.end)
  }
  if (before.length === after.length) {
    for (let i = 1; i < before.length; i++) {
      if (before[i].text !== after[i].text && before[i - 1].text !== after[i - 1].text
        && (!after[i].text || !after[i - 1].text)) check(approved.has(i) || markup(i) === markup(i - 1), mixed)
    }
    return after
  }
  check(before.length > after.length && after.length > 0, mixed)
  let start = 0
  let end = after.length
  const removed = before.length - after.length
  while (start < end && before[start].text === after[start].text) start++
  while (end > start && before[end - 1 + removed].text === after[end - 1].text) end--
  check(end === start + 1, mixed)
  const signature = markup(start)
  for (let i = 1; i <= removed; i++) check(markup(start + i) === signature, mixed)
  const empty = Array.from({ length: removed }, () => ({ ...after[start], text: '' }))
  return [...after.slice(0, end), ...empty, ...after.slice(end)]
}

function updateText(edits: Patches, raw: string, node: Xml, base: Text, next: Text, permit: Permit) {
  check(base.vertical === next.vertical && String(base.padding) === String(next.padding))
  check(base.paragraphs.length === next.paragraphs.length, mixed)
  const paragraphs = node.one('p:txBody').all('a:p')
  for (const [pi, p] of paragraphs.entries()) {
    const before = base.paragraphs[pi]
    const after = next.paragraphs[pi]
    const align = after.align ?? next.align
    if ((before.align ?? base.align) !== align) {
      permit('align')
      const value = alignments.get(align)
      check(value, '段落对齐方式无效。')
      const props = p.all('a:pPr')
      if (props.length) for (const el of props) edits.attribute(el, 'algn', value)
      else edits.insert(p, drawing(p, 'pPr', ' algn="' + value + '"'), p.openEnd)
    }
    const runs = p.all('a:r')
    const mapped = mappedRuns(raw, runs, before.runs, after.runs, confirmedBoundaries(raw, runs, next, pi))
    for (const [ri, run] of runs.entries()) {
      const prev = before.runs[ri]
      const curr = mapped[ri]
      if (prev.text !== curr.text) {
        permit('text')
        check(typeof curr.text === 'string' && !/[\r\n]/.test(curr.text), mixed)
        const t = run.one('a:t')
        const value = escapeText(curr.text)
        if (t.empty) edits.insert(t, value)
        else {
          check(!raw.slice(t.openEnd, t.close).includes('<'), '该段含特殊标记，无法安全替换文字。')
          edits.replace(t.openEnd, t.close, value)
        }
      }
      setFont(edits, run, { ...base.font, ...prev.style }, { ...next.font, ...curr.style }, permit)
    }
  }
}

function updateShape(edits: Patches, raw: string, node: Xml, base: Shape, next: Shape) {
  check(base.id === next.id && base.name === next.name && base.kind === next.kind
    && base.rotation === next.rotation
    && base.source?.part === next.source?.part && base.source?.shapeId === next.source?.shapeId)
  function permit(field: Field) {
    check(base.editable.includes(field), '「' + base.name + '」包含只读属性，已停止导出。')
  }
  if (base.kind === 'readonly' && next.kind === 'readonly') {
    // A pre-geometry draft has the old preview label and no previewKind.
    // Allow its unchanged photo through without promoting it to editable.
    const legacy = base.previewKind === 'imported-photo' && next.previewKind === undefined
      && !next.editable.length && next.reason === '图片只读，裁剪或特效以 PowerPoint 为准。'
      && base.x === next.x && base.y === next.y && base.w === next.w && base.h === next.h
    check(base.previewDataUrl === next.previewDataUrl &&
      (legacy || (base.reason === next.reason && base.previewKind === next.previewKind)),
    '只读对象已改变，无法安全导出。')
    if (base.previewKind === 'imported-photo' && (base.w !== next.w || base.h !== next.h)) {
      // Compare the actual exported extents, allowing for EMU rounding.
      const w = Math.round(next.w * 12700)
      const h = Math.round(next.h * 12700)
      check(Math.abs(w * base.h - h * base.w) <= base.w + base.h, '图片需要等比缩放。')
    }
  }
  if ((base.kind === 'rect' || base.kind === 'ellipse') && (next.kind === 'rect' || next.kind === 'ellipse'))
    check(base.geometry === next.geometry && base.opacity === next.opacity)
  for (const key of ['x', 'y', 'w', 'h'] as const) {
    if (base[key] === next[key]) continue
    permit(key)
    const emu = Math.round(next[key] * 12700)
    const size = key === 'w' || key === 'h'
    check(Number.isFinite(next[key]) && Number.isSafeInteger(emu) &&
      Math.abs(emu) <= 27273042316900 && (!size || emu > 0), '对象的位置或尺寸无效。')
    const target = node.one('p:spPr').one('a:xfrm').one(size ? 'a:ext' : 'a:off')
    edits.attribute(target, key === 'w' ? 'cx' : key === 'h' ? 'cy' : key, String(emu))
  }
  if (base.fill !== next.fill) {
    permit('fill')
    setColor(edits, node.one('p:spPr'), rgb(next.fill))
  }
  if (base.kind === 'text' && next.kind === 'text') updateText(edits, raw, node, base, next, permit)
}

export function patchSlide(raw: string, nodes: Xml[], base: Slide, next: Slide) {
  check(next && base.id === next.id && base.background === next.background && base.shapes.length === next.shapes.length)
  const edits = new Patches()
  for (const [index, shape] of base.shapes.entries())
    updateShape(edits, raw, nodes[index], shape, next.shapes[index])
  const output = edits.render(raw)
  if (output !== raw) parseXml(output)
  return output
}
