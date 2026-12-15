// The browser and the Node test runner share this UTF-8 XML subset. Keep the
// original spans: serializing a DOM would also rewrite unrelated markup.
const namespaces = new Map([
  ['http://schemas.openxmlformats.org/presentationml/2006/main', 'p'],
  ['http://schemas.openxmlformats.org/drawingml/2006/main', 'a'],
  ['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'r'],
  ['http://purl.oclc.org/ooxml/presentationml/main', 'p'],
  ['http://purl.oclc.org/ooxml/drawingml/main', 'a'],
  ['http://purl.oclc.org/ooxml/officeDocument/relationships', 'r'],
  ['http://schemas.openxmlformats.org/package/2006/relationships', 'rel'],
  ['http://schemas.openxmlformats.org/package/2006/content-types', 'ct'],
  ['http://purl.org/dc/elements/1.1/', 'dc'],
])
export const drawingNS = 'http://schemas.openxmlformats.org/drawingml/2006/main'
type Scope = Map<string, string>
type Span = { start: number; end: number }
type Attribute = Span & { value: string }

export class Xml {
  readonly children: Xml[] = []
  readonly attributes = new Map<string, Attribute>()
  text = ''
  close = 0
  end = 0
  constructor(
    readonly name: string, readonly tag: string, readonly scope: Scope,
    readonly start: number, readonly openEnd: number, readonly empty: boolean,
  ) {}
  attr(key: string) { return this.attributes.get(key)?.value }
  all(name: string) { return this.children.filter(c => c.name === name) }
  child(name: string) { return this.children.find(c => c.name === name) }
  one(name: string): Xml {
    const items = this.all(name)
    if (items.length !== 1) throw Error('PPTX 结构损坏，找不到唯一的 ' + name)
    return items[0]
  }
}

const illegal = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u
function invalid(): never {
  throw Error('PPTX 的 XML 格式损坏或包含不支持的文档声明，请用 PowerPoint 另存后重试。')
}
function decode(s: string) {
  const names = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]])
  return s.replace(/&(?:([a-z]+|#\d+|#x[\da-fA-F]+);)?/g, (_, key?: string) => {
    if (!key) return invalid()
    if (!key.startsWith('#')) return names.get(key) ?? invalid()
    const n = key.startsWith('#x') ? parseInt(key.slice(2), 16) : Number(key.slice(1))
    if (n > 0x10ffff || illegal.test(String.fromCodePoint(n))) return invalid()
    return String.fromCodePoint(n)
  })
}

export function escapeText(s: string) {
  if (typeof s !== 'string' || illegal.test(s)) throw Error('文字包含无效字符，请检查选区。')
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function qualified(name: string, scope: Scope, attribute = false) {
  const sep = name.indexOf(':')
  if (attribute && sep === -1) return name
  const uri = scope.get(sep === -1 ? '' : name.slice(0, sep))
  if (sep !== -1 && !uri) return invalid()
  return (namespaces.get(uri ?? '') ?? '{' + (uri ?? '') + '}') + ':' + name.slice(sep + 1)
}

export function parseXml(xml: string): Xml {
  if (illegal.test(xml)) invalid()
  const stack: Xml[] = []
  const initial: Scope = new Map([['xml', 'http://www.w3.org/XML/1998/namespace']])
  const tagName = /[\p{L}_][\p{L}\p{N}_.-]*(?::[\p{L}_][\p{L}\p{N}_.-]*)?/uy
  const ws = /[ \t\r\n]*/y
  const quoted = /"[^"<]*"|'[^'<]*'/y
  let i = xml[0] === '\uFEFF' ? 1 : 0
  let root: Xml | undefined
  let count = 0
  function take(re: RegExp) {
    re.lastIndex = i
    const m = re.exec(xml) ?? invalid()
    i = re.lastIndex
    return m[0]
  }
  function until(delimiter: string, from: number) {
    const j = xml.indexOf(delimiter, from)
    if (j < 0) invalid()
    i = j + delimiter.length
    return xml.slice(from, j)
  }
  while (i < xml.length) {
    const parent = stack.at(-1)
    const start = i
    if (xml[i] !== '<') {
      const j = xml.indexOf('<', i)
      i = j < 0 ? xml.length : j
      const t = xml.slice(start, i)
      if (t.includes(']]>') || (!parent && t.trim())) invalid()
      if (parent) parent.text += decode(t.replace(/\r\n?/g, '\n'))
      continue
    }
    if (xml.startsWith('<!--', i)) {
      if (until('-->', i + 4).includes('--')) invalid()
      continue
    }
    if (xml.startsWith('<?', i)) {
      const instruction = until('?>', i + 2)
      if (/^xml\s/i.test(instruction) && (root || /encoding\s*=\s*["'](?!UTF-8["'])/i.test(instruction))) invalid()
      continue
    }
    if (xml.startsWith('<![CDATA[', i)) {
      if (!parent) invalid()
      parent.text += until(']]>', i + 9).replace(/\r\n?/g, '\n')
      continue
    }
    i++
    if (xml[i] === '/') {
      i++
      if (!parent || take(tagName) !== parent.tag) invalid()
      take(ws)
      if (xml[i++] !== '>') invalid()
      parent.close = start
      parent.end = i
      stack.pop()
      continue
    }
    if (++count > 100_000 || stack.length > 128) throw Error('PPTX 单个部件过于复杂，请拆分后重试。')
    const tag = take(tagName)
    const attrs = new Map<string, Attribute>()
    let scope = parent?.scope ?? initial
    while (true) {
      const space = take(ws)
      if (xml[i] === '>' || xml[i] === '/') break
      if (!space || attrs.size > 256) invalid()
      const key = take(tagName)
      if (attrs.has(key)) invalid()
      take(ws)
      if (xml[i++] !== '=') invalid()
      take(ws)
      const pos = i + 1
      const value = decode(take(quoted).slice(1, -1).replace(/\r\n|[\r\n\t]/g, ' '))
      attrs.set(key, { value, start: pos, end: i - 1 })
      if (key === 'xmlns' || key.startsWith('xmlns:')) {
        if (scope === (parent?.scope ?? initial)) scope = new Map(scope)
        scope.set(key === 'xmlns' ? '' : key.slice(6), value)
      }
    }
    const empty = xml[i] === '/'
    if (empty) i++
    if (xml[i++] !== '>') invalid()
    const node = new Xml(qualified(tag, scope), tag, scope, start, i, empty)
    for (const [key, attr] of attrs) {
      if (key === 'xmlns' || key.startsWith('xmlns:')) continue
      const name = qualified(key, scope, true)
      if (node.attributes.has(name)) invalid()
      node.attributes.set(name, attr)
    }
    if (parent) parent.children.push(node)
    else if (root) invalid()
    else root = node
    if (!empty) stack.push(node)
    else { node.close = i - 2; node.end = i }
  }
  if (stack.length || !root) invalid()
  return root
}

export class Patches {
  private edits: (Span & { value: string })[] = []
  replace(start: number, end: number, value: string) { this.edits.push({ start, end, value }) }
  attribute(node: Xml, key: string, value: string) {
    const at = node.attributes.get(key)
    const pos = node.openEnd - (node.empty ? 2 : 1)
    const safe = escapeText(value).replaceAll('"', '&quot;').replaceAll("'", '&apos;')
    if (at) this.replace(at.start, at.end, safe)
    else this.replace(pos, pos, ' ' + key + '="' + safe + '"')
  }
  insert(node: Xml, value: string, before = node.close) {
    if (node.empty) this.replace(node.close, node.end, '>' + value + '</' + node.tag + '>')
    else this.replace(before, before, value)
  }
  render(raw: string) {
    let cursor = 0
    const pieces: string[] = []
    for (const patch of this.edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
      if (patch.start < cursor || patch.end > raw.length) throw Error('修改范围重叠，无法安全导出。')
      pieces.push(raw.slice(cursor, patch.start), patch.value)
      cursor = patch.end
    }
    return pieces.join('') + raw.slice(cursor)
  }
}
