import type { Field, Shape, Slide } from '../contracts'
import type { Links, Parts, Template } from './parts'
import { canSetColor, color, enabled, inherited, palette, readText } from './styles'
import { tablePreview } from './table'
import type { Xml } from './xml'

function geometry(xfrm?: Xml) {
  const off = xfrm?.child('a:off')
  const ext = xfrm?.child('a:ext')
  const x = Number(off?.attr('x')) / 12700
  const y = Number(off?.attr('y')) / 12700
  const w = Number(ext?.attr('cx')) / 12700
  const h = Number(ext?.attr('cy')) / 12700
  const rotation = Number(xfrm?.attr('rot') ?? 0) / 60000
  if ([x, y, w, h, rotation].every(Number.isFinite) && w >= 0 && h >= 0)
    return { x, y, w, h, ...(rotation && { rotation }) }
}

function metadata(node: Xml) {
  return node.children.find(c => c.name.startsWith('p:nv'))?.child('p:cNvPr')
}
function transform(node?: Xml) { return node?.child('p:spPr')?.child('a:xfrm') }

// Geometry edits change existing attributes only. Never materialise an
// inherited placeholder or guess which of several transforms applies.
function mappedBox(node: Xml, xfrm?: Xml) {
  return node.all('p:spPr').length === 1 && node.one('p:spPr').all('a:xfrm').length === 1
    && xfrm?.all('a:off').length === 1 && xfrm.all('a:ext').length === 1
    && !enabled(xfrm.attr('flipH')) && !enabled(xfrm.attr('flipV'))
}

function plainPicture(node: Xml, blip: Xml) {
  const nv = node.child('p:nvPicPr')
  const pic = nv?.child('p:cNvPicPr')
  const locks = pic?.child('a:picLocks')
  const fill = node.child('p:blipFill')!
  const props = node.one('p:spPr')
  if (!pic || nv?.child('p:nvPr')?.children.length || pic.all('a:picLocks').length > 1 ||
    ['noMove', 'noSelect', 'noResize'].some(key => enabled(locks?.attr(key)))) return false
  if (node.all('p:blipFill').length !== 1 || fill.all('a:blip').length !== 1 ||
    blip.attr('r:link') !== undefined || fill.child('a:tile') || props.child('a:custGeom') ||
    (props.child('a:prstGeom')?.attr('prst') ?? 'rect') !== 'rect' ||
    props.child('a:effectLst')?.children.length || props.child('a:effectDag') ||
    props.child('a:sp3d') || props.child('a:scene3d')) return false
  // PowerPoint often embeds local-DPI metadata. Reject image effects and
  // alternate SVG sources, which a raster preview cannot represent.
  if (blip.children.some(child => child.name !== 'a:extLst' ||
    child.children.some(ext => ext.children.some(item => !item.name.endsWith(':useLocalDpi'))))) return false
  return [fill.child('a:srcRect'), fill.child('a:stretch')?.child('a:fillRect')]
    .every(rect => !rect || [...rect.attributes.values()].every(v => v.value === '0'))
}

function background(slide: Xml, { layout, master }: Template, colors: Map<string, string>, parts: Parts) {
  for (const layer of [slide, layout, master]) {
    const bg = layer?.child('p:cSld')?.child('p:bg')
    if (!bg) continue
    const value = color(bg.child('p:bgPr')?.child('a:solidFill') ?? bg.child('p:bgRef'), colors)
    if (!value) parts.warnings.add('复杂背景仅作近似预览，原背景保留在导出文件中。')
    return value ?? '#FFFFFF'
  }
  return '#FFFFFF'
}

type Context = {
  parts: Parts; links: Links; template: Template; colors: Map<string, string>; path: string; raw: string
}

async function readShape(node: Xml, id: string, validId: boolean, context: Context): Promise<Shape> {
  const { parts, links, template, colors, path } = context
  const props = node.child('p:spPr')
  const cascade = inherited(node, template)
  const own = transform(node)
  const xfrm = own ?? node.child('p:xfrm') ?? node.child('p:grpSpPr')?.child('a:xfrm')
    ?? cascade.layers.map(transform).find(Boolean)
  const position = geometry(xfrm)
  const info = metadata(node)
  const common = {
    id, name: info?.attr('name') || '对象 ' + id,
    source: { part: path, shapeId: id },
    ...(position ?? { x: 0, y: 0, w: 0, h: 0 }),
  }
  function readonly(reason: string, previewDataUrl?: string): Shape {
    parts.warnings.add('部分对象仅支持预览或无法显示，导出时保留原始对象。')
    return { ...common, kind: 'readonly', editable: [], reason, ...(previewDataUrl && { previewDataUrl }) }
  }
  if (!validId) return readonly('对象标识缺失或重复，无法安全定位。')
  if (enabled(info?.attr('hidden'))) return readonly('隐藏对象，原件保留。')
  if (!position) return readonly('无法可靠确定对象位置，原件保留。')
  if (node.name === 'p:pic') {
    const blip = node.child('p:blipFill')?.child('a:blip')
    const image = await parts.picture(links, blip?.attr('r:embed') ?? '')
    if (image && blip && position.w > 0 && position.h > 0 && mappedBox(node, own) && plainPicture(node, blip))
      return { ...common, kind: 'readonly', previewKind: 'imported-photo', previewDataUrl: image,
        editable: ['x', 'y', 'w', 'h'], reason: '可移动、等比缩放，保留原图。' }
    return readonly(image ? '图片只读，裁剪或特效以 PowerPoint 为准。' : '图片无法预览，不加载外部资源。', image)
  }
  if (node.name === 'p:graphicFrame') {
    const data = node.child('a:graphic')?.child('a:graphicData')
    const table = data?.child('a:tbl')
    if (table) {
      const preview = tablePreview(table)
      const shape = readonly('表格只读，预览样式以原文件为准。', preview)
      if (preview && shape.kind === 'readonly') shape.previewKind = 'generated-table'
      return shape
    }
    return readonly('图表、SmartArt 或嵌入对象只读，原件保留。')
  }
  if (node.name !== 'p:sp') return readonly('组合或特殊对象只读，原件保留。')
  const locks = node.child('p:nvSpPr')?.child('p:cNvSpPr')?.child('a:spLocks')
  const locked = (name: string) => enabled(locks?.attr(name))
  const canTransform = mappedBox(node, own) && !locked('noSelect')
  const canMove = canTransform && !locked('noMove')
  const canResize = canTransform && !locked('noResize') && !locked('noChangeAspect')
    && !props?.child('a:custGeom') && position.w > 0 && position.h > 0
  const editable: Field[] = canMove ? ['x', 'y'] : []
  const rgb = color(props?.child('a:solidFill'), colors)
    ?? (!props?.child('a:noFill') && color(node.child('p:style')?.child('a:fillRef'), colors))
  const fill = rgb ? { fill: rgb } : {}
  const form = props?.child('a:prstGeom')?.attr('prst')
  const body = node.child('p:txBody')
  const ps = body?.all('a:p') ?? []
  if (ps.some(p => p.children.some(c => !['a:pPr', 'a:r', 'a:endParaRPr'].includes(c.name))))
    return readonly('含动态字段、软换行或特殊文字，暂不支持编辑。')
  if (body && ps.some(p => p.child('a:r'))) {
    const vertical = body.child('a:bodyPr')?.attr('vert')
    if ((vertical && vertical !== 'horz') || locked('noTextEdit') || locked('noSelect'))
      return readonly('竖排或受保护的文本框，只读。')
    if (ps.some(p => p.all('a:r').some(run => run.all('a:t').length !== 1 || run.child('a:t')?.children.length
      || run.all('a:rPr').length > 1))) return readonly('文字节点结构复杂，无法安全映射。')
    const { text, simpleColor, simpleAlign } = readText(body, cascade, colors)
    const special = ps.some(p => p.all('a:r').some(run => {
      const t = run.one('a:t')
      return /[\r\n]/.test(t.text) || (!t.empty && context.raw.slice(t.openEnd, t.close).includes('<'))
    }))
    if (special) parts.warnings.add('包含特殊标记或内嵌换行的文本框不可改写文字。')
    else editable.push('text')
    editable.push('fontSize', 'bold')
    if (simpleColor) editable.push('color')
    if (simpleAlign) editable.push('align')
    if (canResize && (!form || form === 'rect') && !body.child('a:bodyPr')?.child('a:spAutoFit'))
      editable.push('w', 'h')
    if (!own || !simpleColor || !simpleAlign || (form && form !== 'rect'))
      parts.warnings.add('部分文字的样式或位置来自模板或特殊效果，仅开放可安全写回的属性。')
    return { ...common, kind: 'text', ...text, ...fill, editable,
      ...(body.child('a:bodyPr')?.attr('wrap') === 'none' && { noWrap: true }) }
  }
  if ((form === 'rect' || form === 'ellipse') && props && !locked('noSelect')) {
    if (canResize) editable.push('w', 'h')
    if (canSetColor(props)) editable.push('fill')
    if (!editable.length) return readonly('形状的样式和位置无法安全修改。')
    return { ...common, kind: form, ...fill, editable }
  }
  return readonly('特殊图形或空占位符只读，原件保留。')
}

export async function readSlide(parts: Parts, path: string) {
  const { raw, root } = await parts.xml(path, 'p:sld')
  const links = await parts.relationships(path)
  const template = await parts.template(links)
  const colors = palette(root, template)
  const tree = root.one('p:cSld').one('p:spTree')
  const nodes = tree.children.filter(c => !['p:nvGrpSpPr', 'p:grpSpPr', 'p:extLst'].includes(c.name))
  const ids = nodes.map(node => metadata(node)?.attr('id'))
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const id of ids) {
    if (!id) continue
    if (seen.has(id)) duplicates.add(id)
    seen.add(id)
  }
  const shapes: Shape[] = []
  for (const [index, node] of nodes.entries()) {
    const id = ids[index]
    const validId = !!id && /^\d+$/.test(id) && !duplicates.has(id)
    shapes.push(await readShape(node, validId ? id : 'readonly-' + index, validId,
      { parts, links, template, colors, path, raw }))
  }
  if (root.child('p:timing') || root.child('p:transition'))
    parts.warnings.add('网页不播放动画和切换效果，导出时保留。')
  const slide: Slide = { id: path, background: background(root, template, colors, parts), shapes }
  return { slide, nodes, raw }
}
