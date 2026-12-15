import type JSZip from 'jszip'
import { readPart } from './archive'
import { parseXml, type Xml } from './xml'

export type Links = Map<string, { type: string; path: string }>
export type Template = { layout?: Xml; master?: Xml; theme?: Xml; defaults?: Xml }

// OPC targets are package-relative. Never hand a relationship to fetch or a
// browser URL resolver, even if the TargetMode in a broken file says Internal.
function resolvePart(from: string, target: string) {
  if (!target || /[:\\#?\u0000-\u001f]/.test(target) || target.startsWith('//')) return ''
  const parts = target.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const piece of target.split('/')) {
    if (piece === '..') {
      if (!parts.pop()) return ''
    } else if (piece && piece !== '.') parts.push(piece)
  }
  return parts.join('/')
}

function linked(links: Links, type: string) {
  return [...links.values()].find(item => item.type === type)?.path
}

export class Parts {
  private readonly layouts = new Map<string, Promise<Template>>()
  private readonly masters = new Map<string, Promise<Template>>()
  private readonly themes = new Map<string, Promise<Xml>>()
  private readonly images = new Map<string, string | undefined>()
  private imageBudget = 24 * 1024 * 1024
  private defaults?: Xml
  readonly warnings = new Set<string>()
  constructor(readonly zip: JSZip) {}

  async xml(path: string, expected?: string) {
    const data = await readPart(this.zip, path)
    let raw: string
    try {
      raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
    } catch { throw Error('PPTX 中有非 UTF-8 部件，请先用 PowerPoint 另存为 .pptx。') }
    const root = parseXml(raw)
    if (expected && root.name !== expected) throw Error('PPTX 部件类型错误：' + path)
    return { raw, root }
  }

  async relationships(path: string): Promise<Links> {
    const pos = path.lastIndexOf('/') + 1
    const part = path.slice(0, pos) + '_rels/' + path.slice(pos) + '.rels'
    const links: Links = new Map()
    if (!this.zip.file(part)) return links
    const { root } = await this.xml(part, 'rel:Relationships')
    for (const item of root.all('rel:Relationship')) {
      const id = item.attr('Id')
      if (!id || links.has(id)) throw Error('PPTX 内部引用缺失或重复。')
      const type = item.attr('Type')?.split('/').pop() ?? ''
      const mode = item.attr('TargetMode') ?? 'Internal'
      const target = mode === 'Internal' ? resolvePart(path, item.attr('Target') ?? '') : ''
      links.set(id, { type, path: target })
    }
    return links
  }

  async presentation() {
    const { root: types } = await this.xml('[Content_Types].xml', 'ct:Types')
    const rels = await this.relationships('')
    const path = linked(rels, 'officeDocument')
    if (!path) throw Error('找不到演示文稿，请选择有效的 .pptx 文件。')
    const kind = types.all('ct:Override').find(el => el.attr('PartName') === '/' + path)?.attr('ContentType')
    if (kind !== 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'
      || Object.keys(this.zip.files).some(p => /(^|\/)(?:vbaProject\.bin$|_xmlsignatures\/)/i.test(p)))
      throw Error('仅支持无宏、无数字签名的 .pptx 文件，请先另存为普通演示文稿。')

    const { root } = await this.xml(path, 'p:presentation')
    if (root.child('p:modifyVerifier')) throw Error('此文稿受编辑保护，请先在 PowerPoint 中解除保护。')
    const size = root.one('p:sldSz')
    const width = Number(size.attr('cx')) / 12700
    const height = Number(size.attr('cy')) / 12700
    if (!(width > 0 && height > 0 && width <= 4032 && height <= 4032)) throw Error('PPTX 页面尺寸无效。')
    this.defaults = root.child('p:defaultTextStyle')
    const links = await this.relationships(path)
    const used = new Set<string>()
    const slides = root.one('p:sldIdLst').all('p:sldId').map(entry => {
      const link = links.get(entry.attr('r:id') ?? '')
      if (link?.type !== 'slide' || !link.path || used.has(link.path)) throw Error('幻灯片引用缺失、重复或指向外部。')
      used.add(link.path)
      return link.path
    })
    if (!slides.length) throw Error('演示文稿中没有幻灯片。')
    const core = linked(rels, 'core-properties')
    const title = core && this.zip.file(core) && (await this.xml(core)).root.child('dc:title')?.text.trim()
    return { title: title || '导入的演示文稿', width, height, slides }
  }

  async template(links: Links): Promise<Template> {
    const path = linked(links, 'slideLayout')
    if (!path) return { defaults: this.defaults }
    if (!this.layouts.has(path)) this.layouts.set(path, this.layout(path))
    return this.layouts.get(path)!
  }

  private async layout(path: string): Promise<Template> {
    const { root: layout } = await this.xml(path, 'p:sldLayout')
    const master = linked(await this.relationships(path), 'slideMaster')
    if (!master) return { layout, defaults: this.defaults }
    if (!this.masters.has(master)) this.masters.set(master, this.master(master))
    return { ...await this.masters.get(master), layout }
  }

  private async master(path: string): Promise<Template> {
    const { root: master } = await this.xml(path, 'p:sldMaster')
    const theme = linked(await this.relationships(path), 'theme')
    if (theme && !this.themes.has(theme))
      this.themes.set(theme, this.xml(theme, 'a:theme').then(doc => doc.root))
    return { master, defaults: this.defaults, theme: theme ? await this.themes.get(theme) : undefined }
  }

  async picture(links: Links, id: string) {
    const link = links.get(id)
    if (link?.type !== 'image' || !link.path || !this.zip.file(link.path)) return
    if (!this.images.has(link.path)) {
      const url = await this.previewImage(link.path)
      this.images.set(link.path, url)
    }
    return this.images.get(link.path)
  }

  private async previewImage(path: string) {
    if (this.imageBudget <= 0 || !/\.(png|jpe?g|gif|webp)$/i.test(path)) return
    let bytes: Uint8Array
    try { bytes = await readPart(this.zip, path) }
    catch { return }
    this.imageBudget -= bytes.length
    if (this.imageBudget < 0) return
    const head = String.fromCharCode(...bytes.subarray(0, 12))
    const mime = head.startsWith('\x89PNG\r\n\x1a\n') ? 'png' : head.startsWith('\xff\xd8\xff') ? 'jpeg'
      : /^GIF8[79]a/.test(head) ? 'gif' : /^RIFF.{4}WEBP/s.test(head) ? 'webp' : ''
    if (!mime) return
    const chunks: string[] = []
    for (let i = 0; i < bytes.length; i += 24576)
      chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
    return 'data:image/' + mime + ';base64,' + chunks.join('')
  }
}
