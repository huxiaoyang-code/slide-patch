import { loadArchive, readPart } from '../pptx/archive'

class SourceError extends Error {}
function invalid(): never {
  throw new SourceError('Office 文件损坏、加密或格式不支持，请另存为普通文档。')
}
function tooLarge(): never {
  throw new SourceError('Office 文件内容过多，请拆分后再添加。')
}

const children = (el: Element | undefined, tag: string) =>
  el ? Array.from(el.children).filter(child => child.localName === tag) : []
const first = (el: Element | undefined, tag: string) => children(el, tag)[0] as Element | undefined
const attr = (el: Element | undefined, name: string) =>
  el && Array.from(el.attributes).find(a => a.localName === name && !a.name.startsWith('xmlns'))?.value
const enabled = (value?: string | null) => /^(1|true|on)$/i.test(value ?? '')
const disabled = (value?: string | null) => /^(0|false|off)$/i.test(value ?? '')

type Xml = (path: string, tag: string) => Promise<Element>

// Follow only visible entries in the author's order. Don't scan the ZIP for slides,
// sheets, notes, comments or orphaned XML. Never resolve a link outside the package.
async function orderedParts(xml: Xml, ppt: boolean) {
  const dir = ppt ? 'ppt' : 'xl'
  const part = ppt ? 'presentation' : 'workbook'
  const doc = await xml(dir + '/' + part + '.xml', part)
  const rels = await xml(dir + '/_rels/' + part + '.xml.rels', 'Relationships')
  const refs = new Map<string, string>()
  for (const rel of children(rels, 'Relationship')) {
    const id = rel.getAttribute('Id')
    const target = rel.getAttribute('Target')
    if (!id || !target || refs.has(id)) invalid()
    const internal = (rel.getAttribute('TargetMode') ?? 'Internal') === 'Internal'
    refs.set(id, !internal ? '' : target.startsWith('/') ? target.slice(1) : dir + '/' + target)
  }
  const list = first(doc, ppt ? 'sldIdLst' : 'sheets')
  const seen = new Set<string>()
  const entries = []
  for (const item of children(list, ppt ? 'sldId' : 'sheet')) {
    if (!ppt && (item.getAttribute('state') ?? 'visible') !== 'visible') continue
    // p:sldId has both a numeric id and a relationship r:id.
    const id = Array.from(item.attributes).find(a => a.localName === 'id' && a.namespaceURI)
    const path = refs.get(id?.value ?? '')
    const allowed = ppt ? /^ppt\/slides\/[^/\\:]+\.xml$/ : /^xl\/worksheets\/[^/\\:]+\.xml$/
    if (!path || !allowed.test(path) || seen.has(path)) invalid()
    seen.add(path)
    entries.push({ path, name: item.getAttribute('name') ?? '' })
  }
  if (entries.length > 256) tooLarge()
  return { entries, date1904: enabled(first(doc, 'workbookPr')?.getAttribute('date1904')) }
}

// Extract visible runs only. Formatting, tracked deletions, field instructions,
// shapes' alt text and hidden paragraphs must never become source material.
function bodyText(body: Element, word: boolean, hiddenStyles = new Set<string>()) {
  const result: string[] = []
  function visit(el: Element, depth: number) {
    if (depth > 96) tooLarge()
    const tag = el.localName
    if (tag === 'AlternateContent') {
      const choice = first(el, 'Choice') ?? first(el, 'Fallback')
      if (choice) visit(choice, depth + 1)
      return
    }
    if (tag === 't') {
      result.push(el.textContent ?? '')
      return
    }
    if (tag === 'br' || tag === 'cr') return void result.push('\n')
    if (tag === 'tab') return void result.push('\t')
    if (/^(?:del|moveFrom|extLst|instrText|rubyBasePr|rt|comment|sdtPr|docPr|pic|blipFill)$/.test(tag)
      || tag.endsWith('Pr') || tag.startsWith('nv')) return
    if (word && (tag === 'r' || tag === 'p' || tag === 'tr')) {
      const props = first(el, tag + 'Pr')
      const hidden = first(props, 'hidden')
      if (tag === 'tr' && (first(props, 'del') || (hidden && !disabled(attr(hidden, 'val'))))) return
      if (hiddenStyles.has(attr(first(props, tag + 'Style'), 'val') ?? '')) return
      if (tag === 'r' && hiddenRun(props)) return
    }
    if (!word) {
      const nv = Array.from(el.children).find(child => child.localName.startsWith('nv'))
      if (enabled(first(nv, 'cNvPr')?.getAttribute('hidden'))) return
      if (tag === 'fld' && el.getAttribute('type') === 'slidenum') return
    }
    for (const child of el.children) visit(child, depth + 1)
    if (tag === 'p' || tag === 'tr') result.push('\n')
    if (tag === 'tc') {
      if (result.at(-1) === '\n') result.pop()
      result.push('\t')
    }
  }
  visit(body, 0)
  const text = result.join('')
  return text.trim() ? text.replace(/\t\n/g, '\n').replaceAll('\t', ' | ').trim() : ''
}

function hiddenRun(props?: Element) {
  return ['vanish', 'webHidden', 'specVanish'].some(name => {
    const flag = first(props, name)
    return flag && !disabled(attr(flag, 'val'))
  })
}

function hiddenWordStyles(doc: Element) {
  const hidden = new Set<string>()
  const derived = new Map<string, string[]>()
  for (const style of children(doc, 'style')) {
    const id = attr(style, 'styleId')
    if (!id) continue
    if (hiddenRun(first(style, 'rPr'))) hidden.add(id)
    const base = attr(first(style, 'basedOn'), 'val')
    if (base) {
      if (!derived.has(base)) derived.set(base, [])
      derived.get(base)!.push(id)
    }
  }
  for (const id of hidden) for (const child of derived.get(id) ?? []) hidden.add(child)
  return hidden
}

function richText(el?: Element) {
  if (!el) return ''
  // Do not include phonetic guides (rPh) or formatting metadata.
  return Array.from(el.children, part => part.localName === 't' ? part.textContent :
    part.localName === 'r' ? first(part, 't')?.textContent : '').join('')
}

function numberFormats(styles: Element) {
  const codes = new Map<string, string>([['9', '0%'], ['10', '0.00%']])
  for (const fmt of children(first(styles, 'numFmts'), 'numFmt')) {
    codes.set(fmt.getAttribute('numFmtId') ?? '', fmt.getAttribute('formatCode') ?? '')
  }
  return children(first(styles, 'cellXfs'), 'xf').map(xf => {
    const id = xf.getAttribute('numFmtId') ?? '0'
    const code = codes.get(id) ?? ''
    if (/^;{3}$/.test(code)) return 'hidden'
    if (/^(?:14|15|16|17|22|27|28|29|30|31|34|35|36|50|51|52|53|54|55|56|57|58)$/.test(id)
      || /[yd]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*]/g, ''))) return 'date'
    return code.split(';')[0]
  })
}

const formatters = new Map<number, Intl.NumberFormat>()
function numeric(raw: string, format: string, date1904: boolean) {
  const value = Number(raw)
  if (!Number.isFinite(value)) invalid()
  if (format === 'date') {
    const day = Math.floor(value)
    if (!date1904 && day === 60) return '1900-02-29'
    const epoch = date1904 ? 24107 : day < 60 ? 25568 : 25569
    const date = new Date(Math.round((value - epoch) * 86400) * 1000).toISOString()
    return day === value ? date.slice(0, 10) : date.slice(0, 19).replace('T', ' ')
  }
  const percent = /[0#](?:\.([0#]+))?%/.exec(format)
  if (percent) {
    const places = Math.min(12, percent[1]?.length ?? 0)
    if (!formatters.has(places)) formatters.set(places, new Intl.NumberFormat('en-US', {
      style: 'percent', minimumFractionDigits: places, maximumFractionDigits: places, useGrouping: false,
    }))
    return formatters.get(places)!.format(value)
  }
  return raw
}

function columnIndex(ref: string | null, next: number) {
  if (!ref) return next <= 16384 ? next : invalid()
  const letters = /^([A-Z]{1,3})[1-9]\d*$/i.exec(ref)?.[1].toUpperCase()
  if (!letters) invalid()
  let n = 0
  for (const letter of letters) n = n * 26 + letter.charCodeAt(0) - 64
  if (n < next || n > 16384) invalid()
  return n
}

function sheetText(sheet: Element, shared: string[], formats: string[], date1904: boolean) {
  const hidden = new Uint8Array(16385)
  for (const col of children(sheet, 'cols').flatMap(cols => children(cols, 'col'))) {
    if (!enabled(col.getAttribute('hidden')) && Number(col.getAttribute('width') ?? '1') !== 0) continue
    const from = Number(col.getAttribute('min'))
    const to = Number(col.getAttribute('max'))
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > 16384 || from > to) invalid()
    hidden.fill(1, from, to + 1)
  }
  // Keep blanks aligned with headers, but don't allocate a full grid for sparse files.
  const used = new Set<number>()
  const rows: Map<number, string>[] = []
  let budget = 1_000_000
  const hiddenByDefault = enabled(first(sheet, 'sheetFormatPr')?.getAttribute('zeroHeight'))
  for (const row of children(first(sheet, 'sheetData') ?? invalid(), 'row')) {
    if (enabled(row.getAttribute('hidden')) || Number(row.getAttribute('ht') ?? '1') === 0) continue
    if (hiddenByDefault && !disabled(row.getAttribute('hidden')) && !row.hasAttribute('ht')) continue
    const values = new Map<number, string>()
    let column = 0
    for (const cell of children(row, 'c')) {
      column = columnIndex(cell.getAttribute('r'), column + 1)
      if (hidden[column]) continue
      const index = Number(cell.getAttribute('s'))
      const format = formats[index] ?? (index === 0 ? '' : invalid())
      if (format === 'hidden') continue
      const type = cell.getAttribute('t') ?? 'n'
      const raw = first(cell, 'v')?.textContent ?? ''
      // Never evaluate formulas or forward formulas (they may contain paths/links).
      if (!raw && first(cell, 'f')) throw new SourceError('表格有未计算的公式，请在 Excel 中重新计算并保存。')
      if (type === 's' && !/^\d+$/.test(raw)) invalid()
      if (!raw && type !== 'inlineStr') continue
      const value = type === 's' ? shared[Number(raw)] ?? invalid()
        : type === 'inlineStr' ? richText(first(cell, 'is'))
        : type === 'b' ? enabled(raw) ? 'TRUE' : 'FALSE'
        : type === 'n' ? numeric(raw, format, date1904) : raw
      if (!value.trim()) continue
      if ((budget -= value.length) < 0) tooLarge()
      used.add(column)
      values.set(column, value)
    }
    if (values.size) rows.push(values)
  }
  if (rows.length * used.size > 1_000_000) tooLarge()
  const order = [...used].sort((a, b) => a - b)
  return rows.map(row => order.map(n => row.get(n) ?? '').join(' | ')).join('\n')
}

export async function readOffice(file: File): Promise<string> {
  try {
    if (file.size > 12 * 1024 * 1024) tooLarge()
    // Reuse ZIP32 path checks, bounded inflation and CRC verification. Only read
    // whitelisted XML parts, never expand embedded media or load external resources.
    const zip = await loadArchive(new Uint8Array(await file.arrayBuffer()))
    if (Object.keys(zip.files).some(path => /(^|\/)vbaProject\.bin$/i.test(path))) invalid()
    let remaining = 20 * 1024 * 1024
    const xml: Xml = async (path, tag) => {
      const bytes = await readPart(zip, path)
      if ((remaining -= bytes.length) < 0) tooLarge()
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(raw)) invalid()
      let marks = 0
      for (let i = 0; i < raw.length; i++) if (raw[i] === '<' && ++marks > 300000) tooLarge()
      const root = new DOMParser().parseFromString(raw, 'application/xml').documentElement
      if (root.localName !== tag || root.getElementsByTagNameNS('*', 'parsererror').length) invalid()
      return root
    }

    const chunks: string[] = []
    let length = 0
    function append(text: string) {
      if ((length += text.length) > 1_000_000) tooLarge()
      if (text) chunks.push(text)
    }
    const ext = file.name.split('.').pop()?.toLowerCase()
    if (ext === 'docx') {
      const doc = await xml('word/document.xml', 'document')
      const hidden = zip.file('word/styles.xml') ? hiddenWordStyles(await xml('word/styles.xml', 'styles')) : undefined
      append(bodyText(first(doc, 'body') ?? invalid(), true, hidden))
    } else if (ext === 'pptx') {
      const { entries } = await orderedParts(xml, true)
      for (const { path } of entries) {
        const slide = await xml(path, 'sld')
        if (disabled(slide.getAttribute('show'))) continue
        const shapes = first(first(slide, 'cSld'), 'spTree') ?? invalid()
        append(bodyText(shapes, false))
      }
    } else if (ext === 'xlsx') {
      const { entries, date1904 } = await orderedParts(xml, false)
      const shared = zip.file('xl/sharedStrings.xml')
        ? children(await xml('xl/sharedStrings.xml', 'sst'), 'si').map(richText) : []
      const formats = zip.file('xl/styles.xml') ? numberFormats(await xml('xl/styles.xml', 'styleSheet')) : []
      for (const { path, name } of entries) {
        const body = sheetText(await xml(path, 'worksheet'), shared, formats, date1904)
        if (body) append(name ? name + '\n' + body : body)
      }
    } else invalid()
    const text = chunks.join('\n---\n').trim()
    if (!text) throw new SourceError('没有读到可见文字，请改用包含正文的文档。')
    return text
  } catch (e) {
    if (e instanceof SourceError) throw e
    if (e instanceof Error && e.message.includes('超过')) tooLarge()
    invalid()
  }
}
